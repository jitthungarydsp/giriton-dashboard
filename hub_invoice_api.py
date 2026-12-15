"""JITT Hub workbook service. Own storage, with the shared workbook algorithms."""
import base64
from collections import defaultdict
from contextlib import contextmanager
from datetime import date, datetime, timedelta
import hashlib
import hmac
from io import BytesIO
import json
import math
import re
import os
import time
from uuid import UUID, NAMESPACE_URL, uuid5
from typing import Literal

from fastapi import Depends, FastAPI, File, Form, HTTPException, Query, Request, UploadFile
from fastapi.responses import JSONResponse
import pandas as pd
from pydantic import BaseModel, Field
from postgrest.exceptions import APIError
from starlette.concurrency import run_in_threadpool
from supabase import create_client

from resources.pwa_invoice_database import invoice_database
from resources.pwa_invoice_phase2 import compare_workbooks, delete_sources, get_working, select_working
from resources.pwa_invoice_raw import MAX_FILE_BYTES, RawImportError, list_workbooks, save_workbook
from resources.customer_rating_import import parse_customer_rating_excel_v2, save_customer_rating_upload
from resources.customer_rating_import import _normalized_field_key, _courier_id_key, _courier_match_key, parse_huf_value
from resources.hub_finance_workbook import normalize_finance_workbook
from resources import settlement_parameters
from resources.vehicle_rate_rules import validate_vehicle_rate, sync_vehicle_rates
from resources.loyalty_excel_import import read_booking_workbook


app = FastAPI(docs_url=None, redoc_url=None, openapi_url=None)
PREFIX = "/api/hub/invoice"
PARAMETER_TABLES = {
    "vehicle": ("cfg_jitt_vehicle_rates", "Rendszámonkénti alapdíjak", None),
    "base": ("cfg_jitt_base_rates", "Korábbi alapdíjak", settlement_parameters.validate_base_rate),
    "delay": ("cfg_jitt_delay_bonus_rules", "Késési bónusz", settlement_parameters.validate_performance_rule),
    "compliance": ("cfg_jitt_compliance_bonus_rules", "Túramegfelelési bónusz", settlement_parameters.validate_performance_rule),
    "days": ("cfg_jitt_day_definitions", "Naptípusok", settlement_parameters.validate_day_definition),
    "rating": ("cfg_jitt_customer_rating_rules", "Ügyfélértékelés", settlement_parameters.validate_customer_rating_rule),
    "periodic": ("cfg_jitt_periodic_fees", "Időszakos díjak", settlement_parameters.validate_periodic_fee),
    "loyalty": ("cfg_jitt_loyalty_bonus_rules", "Lojalitási bónusz", settlement_parameters.validate_loyalty_bonus_rule),
}
BUCKET = "hub-invoice-archive"
TABLE_NAMES = {"PWA_INVOICE_RAW": "HUB_INVOICE_RAW", "PWA_INVOICE_WORK": "HUB_INVOICE_WORK"}
FUNCTION_NAMES = {
    "pwa_invoice_raw_save": "hub_invoice_raw_save",
    "pwa_invoice_raw_delete": "hub_invoice_raw_delete",
    "pwa_invoice_work_select": "hub_invoice_work_select",
}


class HubInvoiceDatabase:
    def __init__(self, client):
        self.client = client

    @property
    def storage(self):
        return self.client.storage

    def schema(self, name):
        if name != "public":
            raise ValueError("The Hub invoice store uses only its public-schema objects.")
        return self

    def table(self, name):
        return self.client.schema("public").table(TABLE_NAMES[name])

    def rpc(self, name, params):
        return self.client.schema("public").rpc(FUNCTION_NAMES[name], params)


def hub_admin(request: Request) -> str:
    secret = os.getenv("HUB_INVOICE_API_SECRET", "").strip()
    token = request.headers.get("x-jitt-invoice-auth", "")
    try:
        if not secret or not token or len(token) > 4096:
            raise ValueError
        encoded, supplied = token.split(".", 1)
        digest = hmac.new(f"jitthub-invoice-v1:{secret}".encode(), encoded.encode("ascii"), hashlib.sha256).digest()
        expected = base64.urlsafe_b64encode(digest).rstrip(b"=")
        if not hmac.compare_digest(expected, supplied.encode()):
            raise ValueError
        claim = json.loads(base64.urlsafe_b64decode(encoded + "=" * (-len(encoded) % 4)))
        actor = claim["actor"]
        if (not 0 < claim["expires"] - time.time() <= 60 or claim["method"] != request.method
                or claim["path"] != request.url.path or claim["query"] != request.url.query
                or not isinstance(actor, str) or not actor.strip()
                or (str(claim["role"]).lower() not in {"admin", "superadmin"} and actor.strip().lower() != "admin")):
            raise ValueError
        return actor
    except (ValueError, KeyError, TypeError, OverflowError) as exc:
        raise HTTPException(403, "Érvénytelen Hub-hitelesítés.") from exc


@contextmanager
def hub_db(with_storage=False):
    url = os.getenv("SUPABASE_URL", "").strip().rstrip("/")
    key = os.getenv("SUPABASE_SERVICE_ROLE_KEY", "").strip()
    if not url or not key:
        raise RawImportError("Hiányzik a Hub Excel-tárolójának adatbázis-beállítása.", 503)
    if with_storage:
        yield HubInvoiceDatabase(create_client(url, key))
    else:
        with invoice_database(url, key) as client:
            yield HubInvoiceDatabase(client)


@app.exception_handler(RawImportError)
async def invoice_error(_request, error):
    message = str(error)
    if "sql/pwa_invoice_" in message:
        message = "A Hub Excel-tárolója még nincs telepítve. Futtasd a sql/hub_invoice_workbooks.sql migrációt."
    return JSONResponse({"detail":message}, status_code=error.status)


@app.exception_handler(APIError)
async def finance_database_error(_request, error):
    if str(error.code) in {"PGRST205", "42P01", "42703"}:
        return JSONResponse({"detail":"A Hub Excel-elszámolás adatbázisszerkezete még nincs telepítve. Szükséges migráció: sql/hub_finance_excel_parameters_v2.sql."}, status_code=503)
    return JSONResponse({"detail":"Az adatbázis-művelet nem sikerült. Frissítsd a nézetet, és próbáld újra."}, status_code=502)


class InvoiceCompare(BaseModel):
    month: str
    selected_ids: list[UUID] = Field(min_length=2, max_length=10)
    primary_id: UUID
    key_columns: dict[str, list[int]] = Field(default_factory=dict)
    detail_upload_id: UUID | None = None
    detail_sheet: str | None = None
    offset: int = Field(default=0, ge=0)
    limit: int = Field(default=50, ge=1, le=100)


class InvoiceWorking(BaseModel):
    month: str
    source_id: UUID
    request_id: UUID
    expected_id: UUID | None = None


class InvoiceDelete(BaseModel):
    month: str
    selected_ids: list[UUID] = Field(min_length=1, max_length=100)


@app.get("/api/health")
def health():
    return {"status":"ok"}


class ParameterEdit(BaseModel):
    table: str
    id: UUID
    expected_updated_at: str
    values: dict


@app.get(PREFIX + "/parameters")
def read_parameters(actor: str = Depends(hub_admin)):
    db = create_client(os.environ["SUPABASE_URL"], os.environ["SUPABASE_SERVICE_ROLE_KEY"])
    return {"tables": [{"key": key, "label": label, "rows":
        db.schema("settlement").table(table).select("*").is_("deleted_at", "null")
        .order("valid_from", desc=True).order("priority").order("id").execute().data}
        for key, (table, label, _) in PARAMETER_TABLES.items()]}


class VehicleRouteRateEdit(BaseModel):
    route_type: Literal["normal", "regional", "express"]
    expected_updated_at: datetime | None = None
    base_amount_huf: int | None = Field(default=None, strict=True, ge=0, le=2_147_483_647)
    vehicle_fee_huf: int | None = Field(default=None, strict=True, ge=0, le=2_147_483_647)
    valid_to: date | None = None
    is_active: bool


class VehicleRatesEdit(BaseModel):
    vehicle_plate: str = Field(pattern=r"^[A-Z0-9]{1,16}$")
    valid_from: date
    vehicle_class: Literal["L1", "L2"]
    fridge_type: Literal["active", "passive"]
    fridge_capacity_l: float | None = Field(default=None, gt=0, le=9_999_999.99)
    rates: list[VehicleRouteRateEdit] = Field(min_length=3, max_length=3)


@app.post(PREFIX + "/parameters/vehicles")
def save_parameter_vehicle(payload: VehicleRatesEdit, actor: str = Depends(hub_admin)):
    if {rate.route_type for rate in payload.rates} != {"normal", "regional", "express"}:
        raise HTTPException(422, "Mindhárom túratípushoz szükséges díjsor.")
    start = payload.valid_from.isoformat()
    try:
        for rate in payload.rates:
            validate_vehicle_rate({**rate.model_dump(), "vehicle_plate": payload.vehicle_plate, "valid_from": start})
    except ValueError as exc:
        raise HTTPException(422, str(exc)) from exc

    db = create_client(os.environ["SUPABASE_URL"], os.environ["SUPABASE_SERVICE_ROLE_KEY"])
    try:
        db.schema("settlement").rpc("hub_save_vehicle_rates", {
            "p_plate": payload.vehicle_plate, "p_start": start, "p_class": payload.vehicle_class,
            "p_fridge": payload.fridge_type, "p_capacity": payload.fridge_capacity_l,
            "p_rates": [rate.model_dump(mode="json") for rate in payload.rates], "p_actor": actor,
        }).execute()
    except APIError as exc:
        if str(exc.code) == "40001":
            raise HTTPException(409, "A jármű díjait közben módosították. Töltsd újra a listát.") from exc
        if str(exc.code) == "PGRST202":
            raise HTTPException(503, "Az autószerkesztő adatbázis-frissítése szükséges.") from exc
        raise
    return {"ok": True}


@app.post(PREFIX + "/parameters/vehicles/sync")
def sync_parameter_vehicles(actor: str = Depends(hub_admin)):
    db = create_client(os.environ["SUPABASE_URL"], os.environ["SUPABASE_SERVICE_ROLE_KEY"])
    return {"ok":True,"added":sync_vehicle_rates(db,actor)}


@app.post(PREFIX + "/loyalty-bookings/excel")
async def upload_loyalty_bookings(month: str = Form(...), excel_file: UploadFile = File(...), actor: str = Depends(hub_admin)):
    filename = excel_file.filename or ""
    if not filename.lower().endswith(".xlsx") or not re.fullmatch(r"\d{4}-(0[1-9]|1[0-2])", month):
        raise HTTPException(422, "Érvényes hónapot és .xlsx fájlt adj meg.")
    content = await excel_file.read(MAX_FILE_BYTES + 1)
    if len(content) > MAX_FILE_BYTES:
        raise HTTPException(413, "A fájl túl nagy.")
    try:
        rows, errors = await run_in_threadpool(read_booking_workbook, BytesIO(content))
    except Exception as exc:
        raise HTTPException(422, f"Az Excel nem olvasható: {exc}") from exc
    if errors:
        raise HTTPException(422, "Az Excel hibás sorokat tartalmaz: " + "; ".join(errors[:10]))
    if not rows or any(row["period_start"] != month + "-01" for row in rows):
        raise HTTPException(422, "A munkalap hónapja nem egyezik a kiválasztott hónappal.")
    identified = [row for row in rows if row["courier_id"]]
    ids = [row["courier_id"] for row in identified]
    if len(ids) != len(set(ids)):
        raise HTTPException(422, "Az Excelben többször szerepel ugyanaz a futárazonosító.")
    if not identified:
        raise HTTPException(422, "Nem található azonosítható futár.")
    db = create_client(os.environ["SUPABASE_URL"], os.environ["SUPABASE_SERVICE_ROLE_KEY"])
    known = set()
    for offset in range(0, len(ids), 200):
        matches = db.schema("public").table("courier_master").select("courier_id").in_("courier_id", ids[offset:offset + 200]).execute().data or []
        known.update(str(item["courier_id"]) for item in matches)
    identified = [row for row in identified if row["courier_id"] in known]
    if not identified:
        raise HTTPException(422, "Egyetlen futárazonosító sem található a futártörzsben.")
    entries = [{"period_start": row["period_start"], "courier_id": row["courier_id"],
                "courier_name": row["courier_name"], "advance_bookings": row["advance_bookings"],
                "source_filename": filename, "source_row": row["source_row"],
                "review_status": row["review_status"], "imported_by": actor,
                "imported_at": datetime.utcnow().isoformat() + "Z"} for row in identified]
    db.schema("settlement").table("hub_loyalty_booking_import").upsert(entries, on_conflict="period_start,courier_id").execute()
    return {"ok": True, "imported": len(entries), "skipped": len(rows)-len(entries)}


@app.post(PREFIX + "/parameters")
def update_parameter(payload: ParameterEdit, actor: str = Depends(hub_admin)):
    if payload.table not in PARAMETER_TABLES:
        raise HTTPException(422, "Ismeretlen paramétertábla.")
    table, _, validator = PARAMETER_TABLES[payload.table]
    db = create_client(os.environ["SUPABASE_URL"], os.environ["SUPABASE_SERVICE_ROLE_KEY"])
    query = db.schema("settlement").table(table)
    rows = query.select("*").eq("id", str(payload.id)).is_("deleted_at", "null").execute().data
    if not rows:
        raise HTTPException(404, "A paraméter már nem található.")
    current = rows[0]
    editable = {"valid_from", "valid_to", "priority", "is_active", "note", "courier_amount_huf",
                "company_amount_huf", "base_amount_huf", "vehicle_fee_huf",
                "threshold_min", "threshold_max", "threshold_min_inclusive", "threshold_max_inclusive",
                "rating_min_percent", "rating_max_percent"}
    if payload.table == "loyalty":
        editable |= {"loyalty_months_required", "previous_normal_routes_min", "bonus_amount_huf",
                     "require_advance_booking", "require_active_relationship"}
    if set(payload.values) - editable:
        raise HTTPException(422, "Nem szerkeszthető paramétermező.")
    merged = {**current, **payload.values}
    try:
        if validator:
            merged.update(duration_min=merged.get("duration_min_hours"), duration_max=merged.get("duration_max_hours"),
                          rating_min=merged.get("rating_min_percent"), rating_max=merged.get("rating_max_percent"))
            validator(merged)
        if payload.table == "vehicle":
            validate_vehicle_rate(merged)
        start = date.fromisoformat(merged["valid_from"])
        if merged.get("valid_to") and date.fromisoformat(merged["valid_to"]) < start:
            raise ValueError("A záró dátum korábbi a kezdő dátumnál.")
    except (ValueError, TypeError, KeyError) as exc:
        raise HTTPException(422, str(exc)) from exc
    saved = (query.update({**payload.values, "updated_by": actor, "updated_at": pd.Timestamp.now("UTC").isoformat()})
             .eq("id", str(payload.id)).eq("updated_at", payload.expected_updated_at).is_("deleted_at", "null").execute().data)
    if not saved:
        raise HTTPException(409, "A paramétert közben módosították. Töltsd újra a listát.")
    return {"ok": True}


def save_finance_workbook(content, filename, month, request_id, actor, courier_overrides):
    db = create_client(os.environ["SUPABASE_URL"], os.environ["SUPABASE_SERVICE_ROLE_KEY"])
    people = []
    for offset in range(0, 10000, 500):
        batch = db.table("courier_master").select("courier_id,courier_name").order("courier_id").range(offset, offset + 499).execute().data
        people.extend(batch)
        if len(batch) < 500:
            break
    else:
        raise ValueError("A futártörzs túl nagy.")
    normalized = normalize_finance_workbook(content, month, people, courier_overrides)
    fingerprint = hashlib.sha256(json.dumps(normalized, sort_keys=True, ensure_ascii=False).encode()).hexdigest()
    existing = db.table("hub_finance_workbook").select("id,normalization_sha256").eq("id", str(request_id)).execute().data
    if existing and existing[0]["normalization_sha256"] != fingerprint:
        raise HTTPException(409, "Ehhez a kérésazonosítóhoz eltérő futáregyeztetés tartozik.")
    archive = archive_workbook(content, filename, month, request_id, actor)
    if not existing:
        record = {"id": str(request_id), "settlement_month": month + "-01", "source_file_name": filename,
                  "created_by": actor, "created_at": archive["created_at"], "session_id": archive["session_id"], "normalization_sha256": fingerprint, **normalized}
        db.table("hub_finance_workbook").upsert(record, on_conflict="id", ignore_duplicates=True).execute()
        confirmed = db.table("hub_finance_workbook").select("id,normalization_sha256").eq("id", str(request_id)).execute().data
        if not confirmed or confirmed[0]["normalization_sha256"] != fingerprint:
            raise HTTPException(409, "Az Excel-munkapéldány mentése nem igazolható. Frissítsd a feltöltést.")
    return {"month": month, "count": len(normalized["routes"]), "warnings": normalized["warnings"], "id": str(request_id), "session_id": archive["session_id"]}


@app.post(PREFIX + "/finance/excel")
async def upload_finance_workbook(month: str = Form(...), request_id: UUID = Form(...),
                                 excel_file: UploadFile = File(...), courier_overrides: str = Form("{}"), actor: str = Depends(hub_admin)):
    if not (excel_file.filename or "").lower().endswith((".xlsx", ".xls")):
        raise HTTPException(415, "XLSX vagy XLS fájl szükséges.")
    content = await excel_file.read(MAX_FILE_BYTES + 1)
    if len(content) > MAX_FILE_BYTES:
        raise HTTPException(413, "A fájl legfeljebb 10 MB lehet.")
    try:
        overrides = json.loads(courier_overrides)
        if not isinstance(overrides, dict) or len(overrides) > 100 or any(not isinstance(name,str) or not re.fullmatch(r"[0-9]{1,12}",str(value)) for name,value in overrides.items()):
            raise ValueError("Érvénytelen futáregyeztetés.")
        return await run_in_threadpool(save_finance_workbook, content, excel_file.filename, month, str(request_id), actor, overrides)
    except ValueError as exc:
        raise HTTPException(422, str(exc)) from exc


def import_customer_rating(content, filename, month):
    start = date.fromisoformat(month + "-01")
    if start.isoformat()[:7] != month:
        raise ValueError("Érvénytelen hónap.")
    following = (start.replace(day=28) + timedelta(days=4)).replace(day=1)
    db = create_client(os.environ["SUPABASE_URL"], os.environ["SUPABASE_SERVICE_ROLE_KEY"])
    table = db.table("courier_hub_route_statistics")
    routes = defaultdict(set)
    for offset in range(0, 30000, 500):
        batch = (table.select("courier_id,warehouse_id,route_id").eq("dsp_id", 8).in_("warehouse_id", [1, 2])
                 .gte("work_date", start.isoformat()).lt("work_date", following.isoformat())
                 .not_.is_("returned_at", "null").order("courier_id").order("warehouse_id")
                 .order("route_id").range(offset, offset + 499).execute().data)
        for row in batch:
            if row["courier_id"] and row["route_id"]:
                routes[row["courier_id"]].add((row["warehouse_id"], row["route_id"]))
        if len(batch) < 500:
            break
    else:
        raise ValueError("A havi túraadatok lekérdezése túllépte a feldolgozási határt.")
    if not routes:
        raise ValueError("A kiválasztott hónaphoz még nincs mentett kifutott túra.")
    dashboard = pd.DataFrame([{"Courier ID": courier, "Futár": courier, "Kör": len(ids)}
                              for courier, ids in routes.items()])

    def load_rules(first, last):
        rows = (db.schema("settlement").table("cfg_jitt_customer_rating_rules").select("*")
                .eq("is_active", True).is_("deleted_at", "null").lte("valid_from", last.isoformat())
                .or_(f"valid_to.is.null,valid_to.gte.{first.isoformat()}").order("priority").order("id").execute().data)
        return pd.DataFrame(rows)

    workbook = BytesIO(content)
    workbook.name = filename
    ratings = parse_customer_rating_excel_v2(workbook, start, dashboard, load_rules)
    save_customer_rating_upload(ratings, start, db)
    return {"count": len(ratings), "month": month}


@app.post(PREFIX + "/customer-rating/excel")
async def upload_customer_rating(month: str = Form(...), excel_file: UploadFile = File(...),
                                 actor: str = Depends(hub_admin)):
    filename = excel_file.filename or ""
    if not filename.lower().endswith((".xlsx", ".xls", ".csv")):
        raise HTTPException(415, "XLSX, XLS vagy CSV fájl tölthető fel.")
    content = await excel_file.read(MAX_FILE_BYTES + 1)
    if len(content) > MAX_FILE_BYTES:
        raise HTTPException(413, "A fájl legfeljebb 10 MB lehet.")
    try:
        return await run_in_threadpool(import_customer_rating, content, filename, month)
    except ValueError as exc:
        raise HTTPException(422, str(exc)) from exc


def import_monthly_finance_items(content, filename, month, kind, actor):
    start = date.fromisoformat(month + "-01")
    if start.isoformat()[:7] != month or kind not in {"atm", "extra-bonus", "device-fee"}:
        raise ValueError("Érvénytelen hónap vagy tételtípus.")
    if filename.lower().endswith(".csv"):
        sheets = {"CSV": pd.read_csv(BytesIO(content), sep=None, engine="python")}
    else:
        sheets = pd.read_excel(BytesIO(content), sheet_name=None)
    db = create_client(os.environ["SUPABASE_URL"], os.environ["SUPABASE_SERVICE_ROLE_KEY"])
    names = defaultdict(set)
    for offset in range(0, 10000, 500):
        people = (db.table("courier_master").select("courier_id,courier_name")
                  .order("courier_id").range(offset, offset + 499).execute().data)
        for person in people:
            courier = _courier_id_key(person["courier_id"])
            names[_courier_match_key(person["courier_name"])].add(courier)
        if len(people) < 500:
            break
    else:
        raise ValueError("A futártörzs lekérdezése túllépte a feldolgozási határt.")
    amounts = defaultdict(float)
    device_routes = set()
    unmatched = []
    aliases = {"atm": {"atm", "atmhatas", "atmlevonas", "balance", "balancehuf", "osszeg"},
               "extra-bonus": ["osszesen", "bonus", "bonushuf", "bonusz", "szerzodesenkivulibonusz", "osszeg"],
               "device-fee": ["mobliefee", "mobilefee", "eszkozhasznalatidij", "osszeg"]}
    for frame in sheets.values():
        columns = {_normalized_field_key(column): column for column in frame.columns}
        identifier = next((columns[name] for name in ["courierid", "futarid", "driverid", "driver", "couriername", "futarnev"] if name in columns), None)
        amount = next((columns[name] for name in aliases[kind] if name in columns), None)
        if identifier is None or amount is None:
            continue
        period = next((columns[name] for name in ["honap", "billingmonth", "elszamolasihonap"] if name in columns), None)
        route_column = columns.get("routeuniqueid")
        for _, row in frame.iterrows():
            if pd.isna(row[identifier]) or _normalized_field_key(row[identifier]) in {"osszesen", "total", "grandtotal"}:
                continue
            if period is not None:
                parsed = pd.to_datetime(str(row[period]), errors="coerce")
                if pd.isna(parsed) or parsed.strftime("%Y-%m") != month:
                    continue
            courier = _courier_id_key(row[identifier])
            if not courier.isdigit():
                matches = names.get(_courier_match_key(row[identifier]), set())
                if not matches:
                    tokens = set(_courier_match_key(row[identifier]).split())
                    if len(tokens) >= 2:
                        matches = set().union(*(ids for name, ids in names.items()
                                               if tokens.issubset(set(name.split()))))
                courier = next(iter(matches)) if len(matches) == 1 else ""
            if not courier.isdigit():
                unmatched.append(str(row[identifier]).strip())
                continue
            if pd.isna(row[amount]) or not re.search(r"\d", str(row[amount])):
                raise ValueError(f"Hiányzó vagy hibás összeg a futárnál: {courier}")
            value = parse_huf_value(row[amount])
            if not math.isfinite(value):
                raise ValueError("Az összeg nem véges szám.")
            if kind == "device-fee" and route_column is not None:
                route = _courier_id_key(row[route_column])
                if not route.isdigit() or route in device_routes:
                    raise ValueError("Hiányzó vagy ismétlődő Route Unique ID az eszközhasználati díj fájlban.")
                device_routes.add(route)
            amounts[courier] += abs(value) if kind in {"atm", "device-fee"} else value
    if unmatched:
        raise ValueError("Nem azonosítható egyértelműen a futártörzsből: " + ", ".join(sorted(set(unmatched))[:15]))
    if not amounts:
        raise ValueError("Nem található adat. Szükséges oszlopok: courier_id és összeg. A hónap opcionális.")
    if kind == "extra-bonus" and any(value < 0 for value in amounts.values()):
        raise ValueError("A szerződésen kívüli bónusz összege nem lehet negatív.")
    last = (start.replace(day=28) + timedelta(days=4)).replace(day=1) - timedelta(days=1)
    records = [{
        "id": str(uuid5(NAMESPACE_URL, f"jitthub-monthly:{month}:{kind}:{courier}")),
        "session_id": None, "courier_id": courier,
        "source_key": f"hub_monthly_upload:{kind}:{month}:{courier}",
        "adjustment_type": {"atm": "atm_deduction", "device-fee": "other_expense", "extra-bonus": "bonus"}[kind],
        "amount_huf": value, "effective_date": start.isoformat(),
        "valid_from": start.isoformat(), "valid_to": last.isoformat(),
        "is_active": True, "deleted_at": None, "deleted_by": None,
        "created_by": actor, "updated_at": pd.Timestamp.now("UTC").isoformat(),
        "note": filename,
    } for courier, value in amounts.items()]
    if len(records) > 2000:
        raise ValueError("Legfeljebb 2000 futár tölthető fel egyszerre.")
    db.schema("settlement").table("courier_settlement_adjustment").upsert(records, on_conflict="id").execute()
    return {"count": len(records), "month": month}


@app.post(PREFIX + "/monthly-items/excel")
async def upload_monthly_finance_items(month: str = Form(...), kind: str = Form(...),
                                      excel_file: UploadFile = File(...), actor: str = Depends(hub_admin)):
    filename = excel_file.filename or ""
    if not filename.lower().endswith((".xlsx", ".xls", ".csv")):
        raise HTTPException(415, "XLSX, XLS vagy CSV fájl tölthető fel.")
    content = await excel_file.read(MAX_FILE_BYTES + 1)
    if len(content) > MAX_FILE_BYTES:
        raise HTTPException(413, "A fájl legfeljebb 10 MB lehet.")
    try:
        return await run_in_threadpool(import_monthly_finance_items, content, filename, month, kind, actor)
    except ValueError as exc:
        raise HTTPException(422, str(exc)) from exc


@app.get(PREFIX + "/raw")
def list_uploads(month: str, offset: int = Query(0, ge=0), limit: int = Query(50, ge=1, le=100),
                 actor: str = Depends(hub_admin)):
    with hub_db() as client:
        return list_workbooks(client, month, offset, limit)


def archive_workbook(content, filename, month, request_id, actor):
    with hub_db(with_storage=True) as client:
        return save_workbook(client, content, filename, month, request_id, actor,
                             storage_bucket=BUCKET, storage_prefix="workbooks")


@app.post(PREFIX + "/raw/excel")
async def upload_workbook(month: str = Form(...), request_id: UUID = Form(...), excel_file: UploadFile = File(...),
                          actor: str = Depends(hub_admin)):
    content = await excel_file.read(MAX_FILE_BYTES + 1)
    upload = await run_in_threadpool(archive_workbook, content, excel_file.filename or "", month, request_id, actor)
    return {"ok":True,"upload":upload}


@app.post(PREFIX + "/raw/compare")
def compare(payload: InvoiceCompare, actor: str = Depends(hub_admin)):
    with hub_db() as client:
        return compare_workbooks(client, payload.month, payload.selected_ids, payload.primary_id, payload.key_columns,
                                 payload.detail_upload_id, payload.detail_sheet, payload.offset, payload.limit)


@app.post(PREFIX + "/raw/delete")
def delete_uploads(payload: InvoiceDelete, actor: str = Depends(hub_admin)):
    with hub_db() as client:
        return delete_sources(client, payload.month, payload.selected_ids)


@app.get(PREFIX + "/working")
def read_working(month: str, working_id: UUID | None = None, sheet: str | None = None,
                 offset: int = Query(0, ge=0), limit: int = Query(30, ge=1, le=100), actor: str = Depends(hub_admin)):
    with hub_db() as client:
        return get_working(client, month, working_id, sheet, offset, limit)


@app.post(PREFIX + "/working")
def choose_working(payload: InvoiceWorking, actor: str = Depends(hub_admin)):
    with hub_db() as client:
        return select_working(client, payload.month, payload.source_id, payload.request_id, payload.expected_id, actor)
