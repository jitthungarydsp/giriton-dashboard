"""JITT Hub workbook service. Own storage, with the shared workbook algorithms."""
import base64
from contextlib import contextmanager
import hashlib
import hmac
from io import BytesIO
import json
import logging
import os
from threading import Lock
import time
from uuid import UUID

from fastapi import Depends, FastAPI, File, Form, HTTPException, Query, Request, UploadFile
from fastapi.responses import JSONResponse
from pydantic import BaseModel, Field
from starlette.concurrency import run_in_threadpool
from supabase import create_client

from resources.pwa_invoice_database import invoice_database
from resources.pwa_invoice_phase2 import compare_workbooks, delete_sources, get_working, select_working
from resources.pwa_invoice_raw import MAX_FILE_BYTES, RawImportError, list_workbooks, save_workbook
from resources.settlement_excel_import import get_supabase_client, save_excel_to_supabase
from resources.settlement_parameters import recalculate_excel_base_rates
from resources.settlement_processor import process_settlement_session


app = FastAPI(docs_url=None, redoc_url=None, openapi_url=None)
PREFIX = "/api/hub/invoice"
BUCKET = "hub-invoice-archive"
calculation_lock = Lock()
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


class InvoiceCalculation(BaseModel):
    month: str
    working_id: UUID


@app.get("/api/health")
def health():
    return {"status":"ok"}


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


@app.post(PREFIX + "/working/calculate")
def calculate_working(payload: InvoiceCalculation, actor: str = Depends(hub_admin)):
    if not calculation_lock.acquire(blocking=False):
        raise HTTPException(409, "Egy elszámolás számítása már folyamatban van.")
    try:
        with hub_db(with_storage=True) as archive:
            current = get_working(archive, payload.month, None, None, 0, 30).get("working")
            if not current or current["id"] != str(payload.working_id):
                raise HTTPException(409, "Az előszoba időközben megváltozott. Frissítsd a listát.")
            source = (
                archive.table("PWA_INVOICE_RAW").select("original_storage_path,source_file_name")
                .eq("id", current["source_upload_id"]).is_("deleted_at", "null").maybe_single().execute()
            )
            if not source or not source.data:
                raise HTTPException(409, "Az előszoba eredeti Excel-fájlja már nem érhető el.")
            db = get_supabase_client(os.environ["SUPABASE_URL"], os.environ["SUPABASE_SERVICE_ROLE_KEY"])
            session_id = str(payload.working_id)
            processed = db.table("courier_settlement_summary").select("session_id").eq(
                "session_id", session_id
            ).eq("period_start", payload.month + "-01").limit(1).execute().data
            if processed:
                recalculate_excel_base_rates(db, session_id)
                return {"ok": True, "session_id": session_id}
            existing = db.table("excel_import").select("session_id").eq(
                "session_id", session_id
            ).limit(1).execute().data
            if not existing:
                book = BytesIO(archive.storage.from_(BUCKET).download(source.data["original_storage_path"]))
                book.name = source.data["source_file_name"]
                save_excel_to_supabase(book, db, session_id=payload.working_id)
            report = process_settlement_session(db, session_id)
            if report.status not in {"completed", "completed_with_warnings"}:
                raise HTTPException(422, "A közös elszámolás számítása hibával zárult.")
            recalculate_excel_base_rates(db, session_id)
            saved = db.table("courier_settlement_summary").select("session_id").eq(
                "session_id", session_id
            ).eq("period_start", payload.month + "-01").limit(1).execute().data
            if not saved:
                raise HTTPException(422, "A kiválasztott hónaphoz nem készült mentett futárösszesítő.")
            return {"ok": True, "session_id": session_id}
    except (HTTPException, RawImportError):
        raise
    except Exception:
        logging.getLogger(__name__).exception("Hub settlement calculation failed")
        raise HTTPException(502, "Az elszámolás mentése vagy számítása nem fejeződött be.")
    finally:
        calculation_lock.release()
