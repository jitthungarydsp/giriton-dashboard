"""Shared DevTest and Hub customer rating workbook parser."""
from datetime import date, timedelta
import hashlib
import json
import re
import unicodedata

import pandas as pd

CUSTOMER_RATING_UPLOAD_TABLE = "bill_jitt_invoice_customer_rating_bonus"


def _numeric_series(df: pd.DataFrame, column: str) -> pd.Series:
    if column not in df.columns:
        return pd.Series(0.0, index=df.index, dtype="float64")
    return pd.to_numeric(df[column], errors="coerce").fillna(0.0)


def _courier_match_key(value: object) -> str:
    """Stable match key for DB and Excel courier names.

    Names can differ only by accents, whitespace, word order, or a copied
    numeric identifier. These differences must not hide a DB-calculated row.
    """
    text = unicodedata.normalize("NFKD", str(value or "").casefold())
    text = "".join(character for character in text if not unicodedata.combining(character))
    tokens = re.findall(r"[a-z0-9]+", text)
    tokens = [token for token in tokens if not (token.isdigit() and 3 <= len(token) <= 6)]
    return " ".join(sorted(tokens))


def _courier_id_from_text(value: object) -> str:
    match = re.search(r"(?<!\d)(\d{4,6})(?!\d)", str(value or ""))
    return match.group(1) if match else ""


def _courier_id_key(value: object) -> str:
    """Normalize Courier ID values such as ``7056`` and ``7056.0``."""
    if pd.isna(value):
        return ""
    text = str(value or "").strip().casefold()
    if not text or text in {"nan", "none", "null"}:
        return ""
    try:
        numeric = float(text.replace(" ", "").replace(",", "."))
        return str(int(numeric)) if numeric.is_integer() else str(numeric)
    except ValueError:
        return _courier_id_from_text(text) or text


def _normalized_field_key(value: object) -> str:
    """Normalize Excel/JSON field names, including Hungarian accents."""
    text = unicodedata.normalize("NFKD", str(value or "").casefold())
    text = "".join(character for character in text if not unicodedata.combining(character))
    return re.sub(r"[^a-z0-9]", "", text)


def parse_huf_value(value: object) -> float:
    """Accept numeric DB values and formatted Hungarian money strings."""
    if value is None or value == "":
        return 0.0
    try:
        if pd.isna(value):
            return 0.0
    except (TypeError, ValueError):
        pass
    if isinstance(value, (int, float)):
        return float(value)
    text = (
        str(value)
        .strip()
        .replace("\u2212", "-")
        .replace("\u2013", "-")
        .replace("\u2014", "-")
        .replace("Ft", "")
        .replace("ft", "")
    )
    text = re.sub(r"\s+", "", text)
    text = re.sub(r"[^0-9,.-]", "", text)
    if "," in text and "." in text:
        text = text.replace(".", "").replace(",", ".")
    elif "," in text:
        text = text.replace(",", ".")
    try:
        return float(text)
    except ValueError:
        return 0.0


def normalize_customer_rating_route_type(value: object) -> str:
    text = _normalized_field_key(value)
    if "express" in text:
        return "express"
    if "regional" in text or "region" in text:
        return "regional"
    return "normal"


def customer_rating_rule_amount(average_rating: float, rules: pd.DataFrame, route_type: str = "normal") -> float:
    if rules.empty:
        return 0.0
    rating_5 = float(average_rating or 0.0)
    route_type = normalize_customer_rating_route_type(route_type)
    for _, rule in rules.iterrows():
        try:
            min_value = float(rule["rating_min_percent"]) if pd.notna(rule.get("rating_min_percent")) else None
            max_value = float(rule["rating_max_percent"]) if pd.notna(rule.get("rating_max_percent")) else None
        except (TypeError, ValueError):
            continue
        rule_route_type = normalize_customer_rating_route_type(rule.get("route_type") or "normal")
        if rule_route_type not in {route_type, "any"}:
            continue
        if min_value is not None and rating_5 < min_value:
            continue
        if max_value is not None and rating_5 > max_value:
            continue
        return parse_huf_value(rule.get("courier_amount_huf"))
    return 0.0


def customer_rating_source_id(uploaded_file, billing_month: date) -> str:
    """Return a stable ID so adding the same file twice replaces only that file."""
    try:
        current_position = uploaded_file.tell()
        uploaded_file.seek(0)
        file_bytes = uploaded_file.read()
        uploaded_file.seek(current_position)
    except Exception:
        file_bytes = b""
    digest = hashlib.sha256(file_bytes).hexdigest()[:20]
    return f"customer_rating_upload_{billing_month.replace(day=1):%Y_%m}_{digest}"


def parse_customer_rating_excel(uploaded_file, billing_month: date, dashboard_data: pd.DataFrame, load_customer_rating_rules_for_month) -> pd.DataFrame:
    raw = pd.read_excel(uploaded_file)
    normalized_columns = {_normalized_field_key(column): column for column in raw.columns}
    required = {
        "courier_id": ["courierid", "futarid", "driverid"],
        "courier_name": ["couriername", "futarneve", "futarnev", "drivername"],
        "courier_rating": ["courierrating", "rating", "ertekeles", "ugyfelertekeles", "courierrating"],
        "deliver_at": ["deliverat", "deliverydate", "datum", "date"],
    }
    resolved: dict[str, str] = {}
    for output_name, aliases in required.items():
        source_column = next((normalized_columns[alias] for alias in aliases if alias in normalized_columns), "")
        if not source_column:
            raise ValueError(f"Hiányzó oszlop az ügyfélértékelés Excelben: {output_name}")
        resolved[output_name] = source_column
    warehouse_column = next((normalized_columns[alias] for alias in ["warehousename", "raktar", "warehouse"] if alias in normalized_columns), "")

    data = raw.copy()
    data["courier_id"] = data[resolved["courier_id"]].map(_courier_id_key)
    data["driver_name"] = data[resolved["courier_name"]].astype(str).str.strip()
    data["courier_rating"] = pd.to_numeric(data[resolved["courier_rating"]], errors="coerce")
    data["deliver_at"] = pd.to_datetime(data[resolved["deliver_at"]], errors="coerce")
    data = data.dropna(subset=["courier_rating"])
    if data.empty:
        raise ValueError("Nem található feldolgozható ügyfélértékelés sor.")
    month_start = billing_month.replace(day=1)
    next_month = (month_start.replace(day=28) + timedelta(days=4)).replace(day=1)
    data = data.loc[(data["deliver_at"].dt.date >= month_start) & (data["deliver_at"].dt.date < next_month)].copy()
    if data.empty:
        raise ValueError("A feltöltött Excelben nincs sor a kiválasztott hónapra.")

    routes_by_id = pd.Series(dtype=float)
    routes_by_name = pd.Series(dtype=float)
    if not dashboard_data.empty:
        dash = dashboard_data.copy()
        dash["id_key"] = dash["Courier ID"].map(_courier_id_key)
        dash["name_key"] = dash["Futár"].map(_courier_match_key)
        route_source = _numeric_series(dash, "Útvonalak")
        if route_source.eq(0).all() and "Számolt túrák" in dash.columns:
            route_source = _numeric_series(dash, "Számolt túrák")
        dash["_routes"] = route_source
        routes_by_id = dash.groupby("id_key")["_routes"].sum()
        routes_by_name = dash.groupby("name_key")["_routes"].sum()

    rules = load_customer_rating_rules_for_month(month_start, next_month - timedelta(days=1))
    grouped = (
        data.groupby(["courier_id", "driver_name"], dropna=False)
        .agg(rating_count=("courier_rating", "count"), average_rating=("courier_rating", "mean"))
        .reset_index()
    )
    grouped["name_key"] = grouped["driver_name"].map(_courier_match_key)
    grouped["completed_routes"] = grouped["courier_id"].map(routes_by_id).fillna(grouped["name_key"].map(routes_by_name)).fillna(0).astype(int)
    route_records: list[dict[str, object]] = []
    for _, row in grouped.iterrows():
        completed_routes = int(row["completed_routes"] or 0)
        if completed_routes <= 0:
            continue
        bonus_per_route = customer_rating_rule_amount(row["average_rating"], rules, "normal")
        route_records.append({
            **row.to_dict(),
            "route_type": "normal",
            "completed_routes": completed_routes,
            "bonus_per_route_huf": bonus_per_route,
            "bonus_total_huf": bonus_per_route * completed_routes,
        })
    grouped = pd.DataFrame(route_records)
    if grouped.empty:
        raise ValueError("Nem található számolható Normál vagy Express túra az ügyfélértékeléshez.")
    grouped["billing_month"] = month_start.isoformat()
    grouped["worksheet_name"] = data[warehouse_column].astype(str).str.strip().mode().iloc[0] if warehouse_column else "Ügyfélértékelés"
    grouped["source_row_number"] = range(2, len(grouped) + 2)
    source_id = customer_rating_source_id(uploaded_file, month_start)
    grouped["source_spreadsheet_id"] = source_id
    grouped["row_data"] = grouped.apply(
        lambda row: {
            "rating_count": int(row["rating_count"]),
            "average_rating": float(row["average_rating"]),
            "route_type": str(row["route_type"]),
            "source_file": getattr(uploaded_file, "name", "uploaded.xlsx"),
            "source_id": source_id,
        },
        axis=1,
    )
    now = pd.Timestamp.now("UTC").isoformat()
    grouped["imported_at"] = now
    grouped["updated_at"] = now
    return grouped[[
        "source_spreadsheet_id", "worksheet_name", "source_row_number", "billing_month",
        "courier_id", "driver_name", "route_type", "rating_count", "average_rating",
        "bonus_per_route_huf", "completed_routes", "bonus_total_huf", "row_data",
        "imported_at", "updated_at",
    ]]


def _customer_rating_dashboard_routes(dashboard_data: pd.DataFrame) -> tuple[pd.Series, pd.Series]:
    routes_by_id = pd.Series(dtype=float)
    routes_by_name = pd.Series(dtype=float)
    if dashboard_data.empty:
        return routes_by_id, routes_by_name

    dash = dashboard_data.copy()
    dash["id_key"] = dash["Courier ID"].map(_courier_id_key)
    dash["name_key"] = dash["Futár"].map(_courier_match_key)
    route_candidates: list[pd.Series] = []
    for route_column in ["Kör", "Számolt túrák", "Útvonalak", "route_count", "routes"]:
        if route_column not in dash.columns:
            continue
        route_candidates.append(_numeric_series(dash, route_column))
    if route_candidates:
        route_source = pd.concat(route_candidates, axis=1).max(axis=1).fillna(0.0)
    else:
        route_source = pd.Series(0.0, index=dash.index, dtype="float64")
    dash["_routes"] = route_source
    routes_by_id = dash.groupby("id_key")["_routes"].sum()
    routes_by_name = dash.groupby("name_key")["_routes"].sum()
    return routes_by_id, routes_by_name


def _finalize_customer_rating_monthly_rows(
    grouped: pd.DataFrame,
    uploaded_file,
    billing_month: date,
    dashboard_data: pd.DataFrame,
    worksheet_name: str,
    load_customer_rating_rules_for_month,
) -> pd.DataFrame:
    month_start = billing_month.replace(day=1)
    next_month = (month_start.replace(day=28) + timedelta(days=4)).replace(day=1)
    rules = load_customer_rating_rules_for_month(month_start, next_month - timedelta(days=1))
    routes_by_id, routes_by_name = _customer_rating_dashboard_routes(dashboard_data)

    grouped = grouped.copy()
    grouped["courier_id"] = grouped.get("courier_id", pd.Series(dtype=str)).map(_courier_id_key)
    grouped["driver_name"] = grouped.get("driver_name", pd.Series(dtype=str)).astype(str).str.strip()
    grouped["rating_count"] = pd.to_numeric(grouped.get("rating_count"), errors="coerce").fillna(0).astype(int)
    grouped["average_rating"] = pd.to_numeric(grouped.get("average_rating"), errors="coerce")
    grouped = grouped.dropna(subset=["average_rating"])
    if grouped.empty:
        raise ValueError("Nem található feldolgozható havi ügyfélértékelési sor.")

    grouped["name_key"] = grouped["driver_name"].map(_courier_match_key)
    grouped["completed_routes"] = (
        grouped["courier_id"].map(routes_by_id)
        .fillna(grouped["name_key"].map(routes_by_name))
        .fillna(0)
        .astype(int)
    )

    route_records: list[dict[str, object]] = []
    for _, row in grouped.iterrows():
        completed_routes = int(row["completed_routes"] or 0)
        if completed_routes <= 0:
            continue
        bonus_per_route = customer_rating_rule_amount(row["average_rating"], rules, "normal")
        route_records.append({
            **row.to_dict(),
            "route_type": "normal",
            "completed_routes": completed_routes,
            "bonus_per_route_huf": bonus_per_route,
            "bonus_total_huf": bonus_per_route * completed_routes,
        })

    result = pd.DataFrame(route_records)
    if result.empty:
        raise ValueError("Nem található elszámolható túra az ügyfélértékeléshez.")

    result["billing_month"] = month_start.isoformat()
    result["worksheet_name"] = worksheet_name or "Feltoltes_havi"
    result["source_row_number"] = range(2, len(result) + 2)
    source_id = customer_rating_source_id(uploaded_file, month_start)
    result["source_spreadsheet_id"] = source_id
    result["row_data"] = result.apply(
        lambda row: {
            "rating_count": int(row["rating_count"]),
            "average_rating": float(row["average_rating"]),
            "route_type": str(row["route_type"]),
            "source_file": getattr(uploaded_file, "name", "uploaded.xlsx"),
            "source_format": "monthly_upload",
            "source_id": source_id,
        },
        axis=1,
    )
    now = pd.Timestamp.now("UTC").isoformat()
    result["imported_at"] = now
    result["updated_at"] = now
    return result[[
        "source_spreadsheet_id", "worksheet_name", "source_row_number", "billing_month",
        "courier_id", "driver_name", "route_type", "rating_count", "average_rating",
        "bonus_per_route_huf", "completed_routes", "bonus_total_huf", "row_data",
        "imported_at", "updated_at",
    ]]


def _finalize_customer_rating_value_rows(
    grouped: pd.DataFrame,
    uploaded_file,
    billing_month: date,
    worksheet_name: str,
    dashboard_data: pd.DataFrame | None,
    load_customer_rating_rules_for_month,
) -> pd.DataFrame:
    month_start = billing_month.replace(day=1)
    next_month = (month_start.replace(day=28) + timedelta(days=4)).replace(day=1)
    rules = load_customer_rating_rules_for_month(month_start, next_month - timedelta(days=1))

    result = grouped.copy()
    result["courier_id"] = result.get("courier_id", pd.Series(dtype=str)).map(_courier_id_key)
    result["driver_name"] = result.get("driver_name", pd.Series(dtype=str)).astype(str).str.strip()
    result["rating_count"] = pd.to_numeric(result.get("rating_count"), errors="coerce").fillna(0).astype(int)
    result["average_rating"] = pd.to_numeric(result.get("average_rating"), errors="coerce")
    result = result.dropna(subset=["average_rating"])
    result = result.loc[result["courier_id"].astype(str).str.len() > 0].copy()
    if result.empty:
        raise ValueError("Nem található feldolgozható havi ügyfélértékelés sor.")

    result["route_type"] = "normal"
    # Value-based uploads do not contain the monthly route count. Use the
    # dashboard count for every uploaded source; only fall back to one when
    # the courier is missing from the dashboard.
    route_dashboard = dashboard_data if dashboard_data is not None else pd.DataFrame()
    routes_by_id, routes_by_name = _customer_rating_dashboard_routes(route_dashboard)
    result["name_key"] = result["driver_name"].map(_courier_match_key)
    dashboard_routes = result["courier_id"].map(routes_by_id)
    dashboard_routes = dashboard_routes.fillna(result["name_key"].map(routes_by_name))
    # Standard rating sheets have no completed_routes column. Use an aligned
    # Series instead of a scalar default so fillna and row matching work.
    existing_routes = _numeric_series(result, "completed_routes")
    result["completed_routes"] = dashboard_routes.where(dashboard_routes.gt(0), existing_routes)
    result["completed_routes"] = pd.to_numeric(result["completed_routes"], errors="coerce").fillna(0).astype(int)
    result["bonus_per_route_huf"] = result["average_rating"].map(
        lambda value: customer_rating_rule_amount(value, rules, "normal")
    )
    result["bonus_total_huf"] = result["bonus_per_route_huf"] * result["completed_routes"]
    result["billing_month"] = month_start.isoformat()
    result["worksheet_name"] = worksheet_name or "Ügyfélértékelés"
    result["source_row_number"] = range(2, len(result) + 2)
    source_id = customer_rating_source_id(uploaded_file, month_start)
    result["source_spreadsheet_id"] = source_id
    result["row_data"] = result.apply(
        lambda row: {
            "rating_count": int(row["rating_count"]),
            "average_rating": float(row["average_rating"]),
            "source_file": getattr(uploaded_file, "name", "uploaded.xlsx"),
            "source_format": "average_rating_value",
            "source_id": source_id,
        },
        axis=1,
    )
    now = pd.Timestamp.now("UTC").isoformat()
    result["imported_at"] = now
    result["updated_at"] = now
    return result[[
        "source_spreadsheet_id", "worksheet_name", "source_row_number", "billing_month",
        "courier_id", "driver_name", "route_type", "rating_count", "average_rating",
        "bonus_per_route_huf", "completed_routes", "bonus_total_huf", "row_data",
        "imported_at", "updated_at",
    ]]


def parse_customer_rating_excel_v2(uploaded_file, billing_month: date, dashboard_data: pd.DataFrame, load_customer_rating_rules_for_month) -> pd.DataFrame:
    try:
        uploaded_file.seek(0)
    except Exception:
        pass

    filename = str(getattr(uploaded_file, "name", "") or "").casefold()
    if filename.endswith(".csv"):
        try:
            rating_raw = pd.read_csv(uploaded_file)
        except UnicodeDecodeError:
            try:
                uploaded_file.seek(0)
            except Exception:
                pass
            rating_raw = pd.read_csv(uploaded_file, encoding="cp1250")
        rating_columns = {_normalized_field_key(column): column for column in rating_raw.columns}
        rating_resolved = {
            "courier_id": next((rating_columns[name] for name in ["courierid", "couriername", "courier_id", "futarid"] if name in rating_columns), ""),
            "first_delivery": next((rating_columns[name] for name in ["firstdelivery", "elsokiszallitas", "elsokezbesites"] if name in rating_columns), ""),
            "last_delivery": next((rating_columns[name] for name in ["lastdelivery", "utolsokiszallitas", "utolsokezbesites"] if name in rating_columns), ""),
            "rating_count": next((rating_columns[name] for name in ["courierratingscount", "courierratingcount", "ertekelesdb", "ratingcount", "ertekelesekszama"] if name in rating_columns), ""),
            "average_rating": next((rating_columns[name] for name in ["averagecourierrating", "averagerating", "atlagosertekeles", "ugyfelertekeles", "courierrating"] if name in rating_columns), ""),
        }
        if not all(rating_resolved.values()):
            raise ValueError("A CSV-ből hiányzik a futárazonosító, az első/utolsó kiszállítás, az értékelések száma vagy az átlagos értékelés oszlop.")

        month_start = billing_month.replace(day=1)
        next_month = (month_start.replace(day=28) + timedelta(days=4)).replace(day=1)
        first_delivery = pd.to_datetime(rating_raw[rating_resolved["first_delivery"]], errors="coerce").dt.date
        last_delivery = pd.to_datetime(rating_raw[rating_resolved["last_delivery"]], errors="coerce").dt.date
        rating_data = rating_raw.loc[
            (first_delivery < next_month)
            & (last_delivery >= month_start)
        ].copy()
        if rating_data.empty:
            raise ValueError(f"A CSV-ben nincs sor a kiválasztott hónapra: {month_start:%Y-%m}.")

        name_by_id = pd.Series(dtype=object)
        if not dashboard_data.empty and {"Courier ID", "Futár"}.issubset(dashboard_data.columns):
            dashboard_lookup = dashboard_data.copy()
            dashboard_lookup["_courier_id_key"] = dashboard_lookup["Courier ID"].map(_courier_id_key)
            name_by_id = dashboard_lookup.dropna(subset=["_courier_id_key"]).drop_duplicates("_courier_id_key").set_index("_courier_id_key")["Futár"]

        courier_ids = rating_data[rating_resolved["courier_id"]].map(_courier_id_key)
        grouped = pd.DataFrame({
            "courier_id": courier_ids,
            "driver_name": courier_ids.map(name_by_id).fillna(courier_ids),
            "rating_count": rating_data[rating_resolved["rating_count"]],
            "average_rating": rating_data[rating_resolved["average_rating"]],
        })
        grouped = grouped.loc[grouped["courier_id"].astype(str).str.len() > 0].copy()
        if grouped.empty:
            raise ValueError("A CSV-ben nincs feldolgozható futársor.")
        return _finalize_customer_rating_value_rows(
            grouped,
            uploaded_file,
            billing_month,
            "CSV ügyfélértékelés",
            dashboard_data,
            load_customer_rating_rules_for_month,
        )

    excel_file = pd.ExcelFile(uploaded_file)
    month_start = billing_month.replace(day=1)
    next_month = (month_start.replace(day=28) + timedelta(days=4)).replace(day=1)

    for rating_sheet in excel_file.sheet_names:
        rating_raw = pd.read_excel(excel_file, sheet_name=rating_sheet)
        rating_columns = {_normalized_field_key(column): column for column in rating_raw.columns}
        rating_resolved = {
            "courier_id": next((rating_columns[name] for name in ["couriername", "courierid", "driverid", "futarid"] if name in rating_columns), ""),
            "first_delivery": next((rating_columns[name] for name in ["firstdelivery", "elsokiszallitas", "elsokezbesites"] if name in rating_columns), ""),
            "last_delivery": next((rating_columns[name] for name in ["lastdelivery", "utolsokiszallitas", "utolsokezbesites"] if name in rating_columns), ""),
            "rating_count": next((rating_columns[name] for name in ["courierratingscount", "courierratingcount", "ertekelesdb", "ratingcount", "ertekelesekszama"] if name in rating_columns), ""),
            "average_rating": next((rating_columns[name] for name in ["averagecourierrating", "averagerating", "atlagosertekeles", "ugyfelertekeles", "courierrating"] if name in rating_columns), ""),
        }
        if not all(rating_resolved.values()):
            continue

        rating_data = rating_raw.copy()
        first_delivery = pd.to_datetime(rating_data[rating_resolved["first_delivery"]], errors="coerce").dt.date
        last_delivery = pd.to_datetime(rating_data[rating_resolved["last_delivery"]], errors="coerce").dt.date
        rating_data = rating_data.loc[
            (first_delivery < next_month)
            & (last_delivery >= month_start)
        ].copy()
        if rating_data.empty:
            continue

        name_by_id = pd.Series(dtype=object)
        if not dashboard_data.empty and {"Courier ID", "Futár"}.issubset(dashboard_data.columns):
            dashboard_lookup = dashboard_data.copy()
            dashboard_lookup["_courier_id_key"] = dashboard_lookup["Courier ID"].map(_courier_id_key)
            name_by_id = dashboard_lookup.dropna(subset=["_courier_id_key"]).drop_duplicates("_courier_id_key").set_index("_courier_id_key")["Futár"]

        courier_ids = rating_data[rating_resolved["courier_id"]].map(_courier_id_key)
        grouped = pd.DataFrame({
            "courier_id": courier_ids,
            "driver_name": courier_ids.map(name_by_id).fillna(rating_data[rating_resolved["courier_id"]].astype(str).str.strip()),
            "rating_count": rating_data[rating_resolved["rating_count"]],
            "average_rating": rating_data[rating_resolved["average_rating"]],
        })
        grouped = grouped.loc[grouped["courier_id"].astype(str).str.len() > 0].copy()
        if grouped.empty:
            continue
        return _finalize_customer_rating_value_rows(
            grouped,
            uploaded_file,
            billing_month,
            rating_sheet,
            dashboard_data,
            load_customer_rating_rules_for_month,
        )

    simple_aliases = {
        "billing_month": ["datum", "date", "honap", "month", "elszamolasihonap", "billingmonth"],
        "courier_id": ["id", "futarid", "courierid", "driverid"],
        "driver_name": ["nev", "futarnev", "futarneve", "couriername", "drivername"],
        "average_rating": [
            "ertek",
            "ertekszam",
            "ugyfelertekeles",
            "ugyfelertekeleshaviatlag",
            "ertekeles",
            "averagerating",
            "atlag",
            "rating",
        ],
        "rating_count": ["ertekelesdb", "ratingcount", "darab", "count"],
    }
    recognized_simple_months: set[str] = set()
    recognized_simple_sheets: list[str] = []
    for simple_sheet in excel_file.sheet_names:
        simple_raw = pd.read_excel(excel_file, sheet_name=simple_sheet)
        simple_columns = {_normalized_field_key(column): column for column in simple_raw.columns}
        simple_resolved: dict[str, str] = {}
        for output_name, names in simple_aliases.items():
            source_column = next((simple_columns[name] for name in names if name in simple_columns), "")
            if source_column:
                simple_resolved[output_name] = source_column
        required_simple = {"billing_month", "courier_id", "driver_name", "average_rating"}
        if not required_simple.issubset(simple_resolved):
            continue

        recognized_simple_sheets.append(simple_sheet)
        month_start = billing_month.replace(day=1)
        simple_data = simple_raw.copy()
        month_text = simple_data[simple_resolved["billing_month"]].astype(str).str.strip()
        parsed_months = pd.to_datetime(
            month_text.where(month_text.str.len() > 7, month_text + "-01"),
            errors="coerce",
        ).dt.date
        recognized_simple_months.update(
            value.replace(day=1).isoformat()
            for value in parsed_months.dropna().unique()
            if pd.notna(value)
        )
        simple_data["billing_month"] = parsed_months.map(lambda value: value.replace(day=1) if pd.notna(value) else None)
        simple_data = simple_data.loc[simple_data["billing_month"] == month_start].copy()
        if simple_data.empty:
            continue

        grouped = pd.DataFrame({
            "courier_id": simple_data[simple_resolved["courier_id"]],
            "driver_name": simple_data[simple_resolved["driver_name"]],
            "rating_count": (
                simple_data[simple_resolved["rating_count"]]
                if simple_resolved.get("rating_count")
                else pd.Series(1, index=simple_data.index)
            ),
            "average_rating": simple_data[simple_resolved["average_rating"]],
        })
        return _finalize_customer_rating_monthly_rows(
            grouped,
            uploaded_file,
            billing_month,
            dashboard_data,
            simple_sheet,
            load_customer_rating_rules_for_month,
        )

    monthly_sheet = next(
        (
            sheet_name
            for sheet_name in excel_file.sheet_names
            if _normalized_field_key(sheet_name) in {"feltolteshavi", "havisablon", "forrasmindenhonap"}
        ),
        "",
    )
    if not monthly_sheet:
        if recognized_simple_sheets:
            available_months = ", ".join(sorted(recognized_simple_months)) or "nincs felismerhető hónap"
            raise ValueError(
                "Az ügyfélértékelés havi sablon felismerhető, de nincs sor a kiválasztott hónapra. "
                f"Kiválasztott hónap: {billing_month.replace(day=1).isoformat()}; "
                f"Excelben talált hónapok: {available_months}."
            )
        try:
            uploaded_file.seek(0)
        except Exception:
            pass
        return parse_customer_rating_excel(uploaded_file, billing_month, dashboard_data, load_customer_rating_rules_for_month)

    raw = pd.read_excel(excel_file, sheet_name=monthly_sheet)
    normalized_columns = {_normalized_field_key(column): column for column in raw.columns}
    aliases = {
        "billing_month": ["elszamolasihonap", "billingmonth", "honap", "month"],
        "courier_id": ["futarid", "courierid", "driverid"],
        "driver_name": ["futarnev", "futarneve", "couriername", "drivername"],
        "average_rating": ["ugyfelertekeleshaviatlag", "ugyfelertekeles", "averagerating", "atlag", "rating"],
        "rating_count": ["ertekelesdb", "ratingcount", "darab", "count"],
    }
    resolved: dict[str, str] = {}
    for output_name, names in aliases.items():
        source_column = next((normalized_columns[name] for name in names if name in normalized_columns), "")
        if not source_column:
            raise ValueError(f"Hiányzó oszlop a havi ügyfélértékelés sablonban: {output_name}")
        resolved[output_name] = source_column

    data = raw.copy()
    month_text = data[resolved["billing_month"]].astype(str).str.strip()
    parsed_months = pd.to_datetime(month_text.where(month_text.str.len() > 7, month_text + "-01"), errors="coerce").dt.date
    data["billing_month"] = parsed_months
    month_start = billing_month.replace(day=1)
    matching_month = data.loc[data["billing_month"] == month_start].copy()
    if matching_month.empty:
        for candidate_sheet in excel_file.sheet_names:
            if candidate_sheet == monthly_sheet:
                continue
            if _normalized_field_key(candidate_sheet) not in {"feltolteshavi", "havisablon", "forrasmindenhonap"}:
                continue
            candidate_raw = pd.read_excel(excel_file, sheet_name=candidate_sheet)
            candidate_columns = {_normalized_field_key(column): column for column in candidate_raw.columns}
            candidate_resolved: dict[str, str] = {}
            for output_name, names in aliases.items():
                source_column = next((candidate_columns[name] for name in names if name in candidate_columns), "")
                if not source_column:
                    candidate_resolved = {}
                    break
                candidate_resolved[output_name] = source_column
            if not candidate_resolved:
                continue
            candidate_data = candidate_raw.copy()
            candidate_month_text = candidate_data[candidate_resolved["billing_month"]].astype(str).str.strip()
            candidate_months = pd.to_datetime(
                candidate_month_text.where(candidate_month_text.str.len() > 7, candidate_month_text + "-01"),
                errors="coerce",
            ).dt.date
            candidate_data["billing_month"] = candidate_months
            candidate_matching = candidate_data.loc[candidate_data["billing_month"] == month_start].copy()
            if candidate_matching.empty:
                continue
            monthly_sheet = candidate_sheet
            resolved = candidate_resolved
            data = candidate_data
            matching_month = candidate_matching
            break
    if not matching_month.empty:
        data = matching_month
    else:
        raise ValueError("A havi sablonban nincs adat a kiválasztott hónapra.")
    if data.empty:
        raise ValueError("A havi ugyfelertekeles sablonban nincs felismerheto elszamolasi_honap.")

    grouped = pd.DataFrame({
        "courier_id": data[resolved["courier_id"]],
        "driver_name": data[resolved["driver_name"]],
        "rating_count": data[resolved["rating_count"]],
        "average_rating": data[resolved["average_rating"]],
    })
    return _finalize_customer_rating_monthly_rows(
        grouped,
        uploaded_file,
        billing_month,
        dashboard_data,
        monthly_sheet,
        load_customer_rating_rules_for_month,
    )


def _json_clean_value(value: object) -> object:
    if isinstance(value, dict):
        return {str(key): _json_clean_value(item) for key, item in value.items()}
    if isinstance(value, list):
        return [_json_clean_value(item) for item in value]
    if pd.isna(value):
        return None
    return value


def save_customer_rating_upload(rows: pd.DataFrame, billing_month: date, db) -> None:
    month_text = billing_month.replace(day=1).isoformat()
    payload = rows.copy()
    if "courier_id" in payload.columns:
        payload["courier_id"] = payload["courier_id"].map(_courier_id_key).replace("", None)
    for column in ["average_rating", "bonus_per_route_huf", "bonus_total_huf"]:
        payload[column] = pd.to_numeric(payload[column], errors="coerce").fillna(0).astype(float)
    if "route_type" in payload.columns:
        payload["route_type"] = payload["route_type"].map(normalize_customer_rating_route_type)
    payload["rating_count"] = pd.to_numeric(payload["rating_count"], errors="coerce").fillna(0).astype(int)
    payload["completed_routes"] = pd.to_numeric(payload["completed_routes"], errors="coerce").fillna(0).astype(int)
    payload = payload.astype(object).where(pd.notna(payload), None)
    records = [_json_clean_value(record) for record in payload.to_dict("records")]

    # A month can contain multiple rating files. Replace only a file with the
    # same content, leaving previously uploaded sources in place.
    source_ids = {
        str(record.get("source_spreadsheet_id") or "").strip()
        for record in records
        if str(record.get("source_spreadsheet_id") or "").strip()
    }
    source_files = {
        str((record.get("row_data") or {}).get("source_file") or "").strip()
        for record in records
        if str((record.get("row_data") or {}).get("source_file") or "").strip()
    }
    table = db.schema("public").table(CUSTOMER_RATING_UPLOAD_TABLE)
    try:
        existing_rows = table.select("source_spreadsheet_id,row_data").eq("billing_month", month_text).execute().data or []
    except BaseException:
        existing_rows = []
    for existing in existing_rows:
        existing_source_id = str(existing.get("source_spreadsheet_id") or "").strip()
        existing_row_data = existing.get("row_data") or {}
        if isinstance(existing_row_data, str):
            try:
                existing_row_data = json.loads(existing_row_data)
            except json.JSONDecodeError:
                existing_row_data = {}
        existing_source_file = str(existing_row_data.get("source_file") or "").strip() if isinstance(existing_row_data, dict) else ""
        if existing_source_id in source_ids or (
            existing_source_file in source_files
            and existing_source_id.startswith("customer_rating_")
            and not re.search(r"_[0-9a-f]{20}$", existing_source_id)
        ):
            source_ids.add(existing_source_id)
    for source_id in source_ids:
        if source_id:
            table.delete().eq("billing_month", month_text).eq("source_spreadsheet_id", source_id).execute()
    for start in range(0, len(records), 500):
        table.insert(records[start:start + 500]).execute()
