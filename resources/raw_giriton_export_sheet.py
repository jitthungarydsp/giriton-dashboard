import os
import re
import sys
import unicodedata
from collections import defaultdict
from datetime import datetime, timedelta

PROJECT_ROOT = os.path.dirname(os.path.dirname(__file__))

if PROJECT_ROOT not in sys.path:
    sys.path.insert(0, PROJECT_ROOT)

from google_client import open_spreadsheet


SOURCE_SPREADSHEET_ID = "1xtvIH4fbO7C-q_BUdBaTuDnPKAwgq694l2k5TxVBxOg"
TARGET_SPREADSHEET_ID = "1s6M4qSBp7KjGsEtrD8oNCs5Opq7-xRDJ1fupCQLMABE"

SOURCE_FOGLALASOK_SHEET = "Foglalasok"
SOURCE_ID_SHEET = "ID"
TARGET_FOGLALASOK_SHEET = "Foglalasok"
GIRITON_RAW_SHEET = "Giriton"
GIRITON_LOG_SHEET = "Giriton_Log"
FOGLALASOK_LOG_SHEET = "Foglalasok_Log"
GIRITON_ATTENDANCE_SHEET = "Giriton_Attendance"
COURIER_LOGIN_STATS_SHEET = "Futar_Bejelentkezes_Statisztika"
CHANGE_LOG_SHEET = "Valtozasok"
SNAPSHOT_PREFIX = "_snapshot_"


source_spreadsheet = open_spreadsheet(SOURCE_SPREADSHEET_ID)
target_spreadsheet = open_spreadsheet(TARGET_SPREADSHEET_ID)


def _get_or_create_worksheet(spreadsheet, title, rows=1000, cols=30):
    try:
        return spreadsheet.worksheet(title)
    except Exception:
        return spreadsheet.add_worksheet(
            title=title,
            rows=rows,
            cols=cols,
        )


def _update_from_a1(ws, values):
    ws.clear()
    if values:
        ws.update(
            "A1",
            values,
            value_input_option="USER_ENTERED",
        )


def _sheet_error_text(error):
    return str(error).replace("\n", " ")[:500]


def _now_text():
    return datetime.now().strftime("%Y-%m-%d %H:%M:%S")


def _normalize_cell(value):
    return str(value or "").strip()


def _normalize_name(value):
    text = unicodedata.normalize(
        "NFKD",
        str(value or "").strip().casefold(),
    )
    text = "".join(char for char in text if not unicodedata.combining(char))
    return re.sub(r"[^a-z0-9]+", " ", text).strip()


def _name_without_courier_id(value):
    return _normalize_name(
        re.sub(r"\b\d{4,5}\b", " ", str(value or "").strip())
    )


def _courier_id_from_text(value):
    match = re.search(r"\b(\d{4,5})\b", str(value or "").strip())
    return match.group(1) if match else ""


def _normalize_email(value):
    return str(value or "").strip().casefold()


def _normalize_header(value):
    text = unicodedata.normalize(
        "NFKD",
        str(value or "").strip().casefold(),
    )
    text = "".join(char for char in text if not unicodedata.combining(char))
    return re.sub(r"[^a-z0-9]+", "", text)


def _header_index_any(header, *names):
    normalized_names = {
        _normalize_header(name)
        for name in names
    }
    for index, column in enumerate(header):
        if _normalize_header(column) in normalized_names:
            return index
    return None


def _normalize_time(value):
    text = str(value or "").strip()

    if not text:
        return ""

    parts = text.split(":")

    if len(parts) >= 2:
        try:
            return f"{int(parts[0])}:{int(parts[1]):02d}"
        except ValueError:
            return text

    return text


def _month_day(work_date):
    text = str(work_date or "").strip()

    try:
        return datetime.strptime(text, "%Y-%m-%d").strftime("%m/%d")
    except ValueError:
        if len(text) >= 10:
            return f"{text[5:7]}/{text[8:10]}"

    return text


def _shift_serial(work_date, courier_id, warehouse, start):
    courier_id = str(courier_id or "").strip()

    if not courier_id:
        return ""

    return "_".join(
        [
            _month_day(work_date),
            courier_id,
            str(warehouse or "").strip(),
            _normalize_time(start),
        ]
    )


def _header_index(header, names):
    normalized = {
        _normalize_name(name): index
        for index, name in enumerate(header)
    }

    for name in names:
        index = normalized.get(
            _normalize_name(name)
        )

        if index is not None:
            return index

    return None


def _cell(row, index):
    if index is None or index >= len(row):
        return ""

    return str(row[index] or "").strip()


def _empty_driver_lookup():
    return {
        "by_name": {},
        "by_email": {},
        "by_id": {},
    }


def _header_index_normalized(header, names):
    normalized = {
        _normalize_header(name): index
        for index, name in enumerate(header)
    }

    for name in names:
        index = normalized.get(_normalize_header(name))
        if index is not None:
            return index

    return None


def _add_driver_to_lookup(lookup, courier_id, name, email="", phone="", warehouse=""):
    courier_id = str(courier_id or "").strip()
    name = str(name or "").strip()
    email = _normalize_email(email)

    if not courier_id:
        return

    current = lookup["by_id"].get(courier_id, {})
    record = {
        "courier_id": courier_id,
        "name": name or current.get("name", ""),
        "email": email or current.get("email", ""),
        "phone": phone or current.get("phone", ""),
        "warehouse": warehouse or current.get("warehouse", ""),
    }

    lookup["by_id"][courier_id] = record

    for name_key in {_normalize_name(record["name"]), _name_without_courier_id(record["name"])}:
        if name_key:
            lookup["by_name"][name_key] = record

    if record["email"]:
        lookup["by_email"][record["email"]] = record


def _merge_id_sheet_lookup(lookup):
    try:
        ws = source_spreadsheet.worksheet(SOURCE_ID_SHEET)
        rows = ws.get_all_values()
    except Exception:
        return lookup

    if not rows:
        return lookup

    header = rows[0]
    id_index = _header_index_normalized(header, ["courier_id", "futar id", "futár id", "id"])
    name_index = _header_index_normalized(header, ["courier_name", "nev", "név", "name"])
    email_index = _header_index_normalized(header, ["email", "e-mail", "email cim", "e-mail cím"])

    for row in rows[1:]:
        _add_driver_to_lookup(
            lookup,
            _cell(row, id_index),
            _cell(row, name_index),
            _cell(row, email_index),
        )

    return lookup


def _read_driver_lookup():
    lookup = _empty_driver_lookup()

    try:
        ws = target_spreadsheet.worksheet("DSP_Drivers")
        rows = ws.get_all_values()
    except Exception:
        return _merge_id_sheet_lookup(lookup)

    if not rows:
        return _merge_id_sheet_lookup(lookup)

    header = rows[0]
    id_index = _header_index(
        header,
        ["driver_id", "courier_id", "Courier ID", "ID"],
    )
    name_index = _header_index(
        header,
        ["name", "nev", "név"],
    )
    email_index = _header_index(
        header,
        ["contact_email", "email", "e-mail"],
    )
    phone_index = _header_index(
        header,
        ["contact_number", "phone", "telefon", "telefonszam"],
    )
    warehouse_index = _header_index(
        header,
        ["warehouse_name", "warehouse", "raktar", "raktár"],
    )
    for row in rows[1:]:
        _add_driver_to_lookup(
            lookup,
            _cell(row, id_index),
            _cell(row, name_index),
            _cell(row, email_index),
            _cell(row, phone_index),
            _cell(row, warehouse_index),
        )

    return _merge_id_sheet_lookup(lookup)


def _driver_by_name(driver_lookup, name):
    courier_id = _courier_id_from_text(name)
    if courier_id:
        driver = driver_lookup.get("by_id", {}).get(courier_id)
        if driver:
            return driver

    for key in (_normalize_name(name), _name_without_courier_id(name)):
        if key:
            driver = driver_lookup.get("by_name", {}).get(key)
            if driver:
                return driver

    return {}


def _driver_by_email(driver_lookup, email):
    return driver_lookup["by_email"].get(
        _normalize_email(email),
        {},
    )


def _driver_name_pattern(value):
    tokens = _name_without_courier_id(value).split()
    if len(tokens) < 2:
        return ""
    separator = r"(?:\s+\d{4,5})?\s+"
    return r"\b" + separator.join(re.escape(token) for token in tokens) + r"\b"


def _driver_lookup_names(driver_lookup):
    records = {}
    for record in (driver_lookup or {}).get("by_id", {}).values():
        name = str(record.get("name") or "").strip()
        key = _name_without_courier_id(name)
        if name and key:
            records[key] = name

    return sorted(records.values(), key=lambda name: len(_name_without_courier_id(name)), reverse=True)


def _split_subscribed_names_by_lookup(value, driver_lookup):
    text = str(value or "").strip()
    normalized_text = _normalize_name(text)
    if not normalized_text or not driver_lookup:
        return []

    matches = []
    seen = set()
    for driver_name in _driver_lookup_names(driver_lookup):
        pattern = _driver_name_pattern(driver_name)
        if not pattern:
            continue
        for match in re.finditer(pattern, normalized_text):
            match_key = (match.start(), match.end(), driver_name)
            if match_key in seen:
                continue
            seen.add(match_key)
            matches.append((match.start(), match.end(), driver_name))

    if len(matches) < 2:
        return []

    selected = []
    occupied = []
    for start, end, driver_name in sorted(matches, key=lambda item: (item[0], -(item[1] - item[0]))):
        if any(start < occupied_end and end > occupied_start for occupied_start, occupied_end in occupied):
            continue
        selected.append((start, end, driver_name))
        occupied.append((start, end))

    selected = sorted(selected)
    if len(selected) < 2:
        return []

    return [driver_name for _start, _end, driver_name in selected]


def _split_subscribed_names(value, driver_lookup=None):
    text = str(value or "").strip()

    if not text:
        return []

    text = re.sub(r"^\s*Subscribed users\s*:\s*", "", text, flags=re.IGNORECASE)

    parts = [
        name.strip()
        for name in re.split(r"\s*(?:,|;|\||\r?\n)+\s*", text)
        if name.strip()
    ]

    if len(parts) == 1:
        lookup_parts = _split_subscribed_names_by_lookup(parts[0], driver_lookup)
        if lookup_parts:
            print(
                "GIRITON_RAW_EXPORT_SPLIT_SUBSCRIBED_USERS "
                f"source={parts[0]} "
                f"split_count={len(lookup_parts)} "
                f"names={'; '.join(lookup_parts)}"
            )
            return lookup_parts

    return parts


def _normalize_row(row):
    return [
        _normalize_cell(value)
        for value in row
    ]


def _row_signature(row):
    return " | ".join(_normalize_row(row))


def _get_snapshot_sheet_name(sheet_name):
    return f"{SNAPSHOT_PREFIX}{sheet_name}"[:100]


def _read_snapshot(sheet_name):
    snapshot_ws = _get_or_create_worksheet(
        target_spreadsheet,
        _get_snapshot_sheet_name(sheet_name),
        rows=1000,
        cols=30,
    )

    return snapshot_ws.get_all_values()


def _write_snapshot(sheet_name, values):
    snapshot_ws = _get_or_create_worksheet(
        target_spreadsheet,
        _get_snapshot_sheet_name(sheet_name),
        rows=max(len(values) + 100, 1000),
        cols=max((len(row) for row in values), default=20),
    )

    _update_from_a1(snapshot_ws, values)


def _append_change_rows(change_rows):
    if not change_rows:
        return 0

    ws = _get_or_create_worksheet(
        target_spreadsheet,
        CHANGE_LOG_SHEET,
        rows=50000,
        cols=10,
    )

    values = ws.get_all_values()
    header = [
        "timestamp",
        "sheet",
        "change_type",
        "key",
        "field",
        "old_value",
        "new_value",
    ]

    if not values:
        ws.update(
            "A1",
            [header],
            value_input_option="USER_ENTERED",
        )

    ws.append_rows(
        change_rows,
        value_input_option="USER_ENTERED",
    )

    return len(change_rows)


def _diff_rowset(sheet_name, old_values, new_values, key_columns=None):
    if not old_values and not new_values:
        return []

    timestamp = _now_text()
    old_header = old_values[0] if old_values else []
    new_header = new_values[0] if new_values else []
    header = new_header or old_header

    if key_columns is None:
        key_columns = []

    def make_key(row, row_number):
        normalized = _normalize_row(row)
        if key_columns:
            parts = []
            for column in key_columns:
                if column < len(normalized):
                    parts.append(normalized[column])
            key = " | ".join(parts).strip()
            if key:
                return key

        return _row_signature(row) or f"row:{row_number}"

    old_map = {}
    new_map = {}

    for index, row in enumerate(old_values[1:], start=2):
        old_map[make_key(row, index)] = _normalize_row(row)

    for index, row in enumerate(new_values[1:], start=2):
        new_map[make_key(row, index)] = _normalize_row(row)

    changes = []

    for key in sorted(set(new_map) - set(old_map)):
        changes.append([
            timestamp,
            sheet_name,
            "ADDED",
            key,
            "",
            "",
            _row_signature(new_map[key]),
        ])

    for key in sorted(set(old_map) - set(new_map)):
        changes.append([
            timestamp,
            sheet_name,
            "REMOVED",
            key,
            "",
            _row_signature(old_map[key]),
            "",
        ])

    for key in sorted(set(old_map) & set(new_map)):
        old_row = old_map[key]
        new_row = new_map[key]
        max_len = max(len(old_row), len(new_row), len(header))

        for index in range(max_len):
            old_value = old_row[index] if index < len(old_row) else ""
            new_value = new_row[index] if index < len(new_row) else ""

            if old_value == new_value:
                continue

            field = header[index] if index < len(header) else f"col_{index + 1}"
            changes.append([
                timestamp,
                sheet_name,
                "CHANGED",
                key,
                field,
                old_value,
                new_value,
            ])

    return changes


def _diff_matrix(sheet_name, old_values, new_values):
    if not old_values and not new_values:
        return []

    timestamp = _now_text()

    def matrix_cells(values):
        if not values:
            return {}

        header = values[0]
        cells = {}

        for row in values[1:]:
            if not row:
                continue

            shift_name = _normalize_cell(row[0])

            if not shift_name or shift_name == "Befoglalt muszakok":
                continue

            for index in range(3, len(header)):
                date_text = _normalize_cell(header[index])

                if not date_text:
                    continue

                value = _normalize_cell(row[index] if index < len(row) else "")
                cells[(shift_name, date_text)] = value

        return cells

    old_cells = matrix_cells(old_values)
    new_cells = matrix_cells(new_values)
    changes = []

    for key in sorted(set(old_cells) | set(new_cells)):
        old_value = old_cells.get(key, "")
        new_value = new_cells.get(key, "")

        if old_value == new_value:
            continue

        shift_name, date_text = key
        changes.append([
            timestamp,
            sheet_name,
            "CHANGED",
            shift_name,
            date_text,
            old_value,
            new_value,
        ])

    return changes


def _log_sheet_changes(sheet_name, new_values, key_columns=None, matrix=False):
    old_values = _read_snapshot(sheet_name)

    if matrix:
        change_rows = _diff_matrix(
            sheet_name,
            old_values,
            new_values,
        )
    else:
        change_rows = _diff_rowset(
            sheet_name,
            old_values,
            new_values,
            key_columns=key_columns,
        )

    written = _append_change_rows(change_rows)
    _write_snapshot(sheet_name, new_values)
    return written


def _write_log_sheet(sheet_name, values):
    ws = _get_or_create_worksheet(
        target_spreadsheet,
        sheet_name,
        rows=max(len(values) + 100, 1000),
        cols=max((len(row) for row in values), default=12),
    )

    _update_from_a1(ws, values)


def _enrich_foglalasok_values(values, driver_lookup):
    if not values:
        return values, [[
            "sorszam",
            "datum",
            "courier_id",
            "nev",
            "email",
            "raktar",
            "kezdes",
            "foglalasi_kod",
        ]]

    header = values[0]
    enriched_header = [
        *header,
        "courier_id",
        "nev",
        "sorszam",
    ]
    output = [enriched_header]
    log_rows = [[
        "sorszam",
        "datum",
        "courier_id",
        "nev",
        "email",
        "raktar",
        "kezdes",
        "foglalasi_kod",
    ]]
    def index_or_default(default_index, *names):
        index = _header_index_any(header, *names)
        return default_index if index is None else index

    date_index = index_or_default(1, "Dátum", "Datum", "Date", "Work date")
    email_index = index_or_default(2, "Email", "E-mail", "Email cím", "E-mail cím")
    shift_index = index_or_default(3, "Műszak", "Muszak", "Shift", "Shift text")
    warehouse_index = index_or_default(4, "Raktár", "Raktar", "Warehouse", "Depó", "Depo")
    booking_code_index = index_or_default(5, "Foglalási kód", "Foglalasi kod", "Booking code", "Code", "Kód", "Kod")

    for row in values[1:]:
        work_date = _cell(row, date_index)
        email = _normalize_email(
            _cell(row, email_index)
        )
        shift = _cell(row, shift_index)
        warehouse = _cell(row, warehouse_index)
        start = shift.split("_", 1)[1] if "_" in shift else ""
        driver = _driver_by_email(
            driver_lookup,
            email,
        )
        courier_id = driver.get("courier_id", "")
        name = driver.get("name", "")
        serial = _shift_serial(
            work_date,
            courier_id,
            warehouse,
            start,
        )

        enriched_row = [
            *row,
            courier_id,
            name,
            serial,
        ]
        output.append(enriched_row)
        log_rows.append([
            serial,
            work_date,
            courier_id,
            name,
            email,
            warehouse,
            _normalize_time(start),
            _cell(row, booking_code_index),
        ])

    return output, log_rows


def copy_foglalasok(driver_lookup=None):
    driver_lookup = driver_lookup or _read_driver_lookup()
    source_ws = source_spreadsheet.worksheet(SOURCE_FOGLALASOK_SHEET)
    values = source_ws.get_all_values()
    values, foglalasok_log = _enrich_foglalasok_values(
        values,
        driver_lookup,
    )

    from resources.foglalasok_db import upsert_foglalasok_rows

    db_result = upsert_foglalasok_rows(
        values
    )
    changes = "sheet_skipped"

    try:
        target_ws = _get_or_create_worksheet(
            target_spreadsheet,
            TARGET_FOGLALASOK_SHEET,
            rows=max(len(values) + 100, 1000),
            cols=max((len(row) for row in values), default=20),
        )

        _update_from_a1(target_ws, values)
        _write_log_sheet(
            FOGLALASOK_LOG_SHEET,
            foglalasok_log,
        )
        changes = _log_sheet_changes(
            TARGET_FOGLALASOK_SHEET,
            values,
        )
    except Exception as error:
        changes = f"sheet_error={_sheet_error_text(error)}"

    return len(values), changes, db_result


def _enrich_giriton_rows(rows, driver_lookup):
    from scripts.parse_giriton_uidl_shift_list import is_express_shift

    output = [[
        "datum",
        "kezdes",
        "vege",
        "raktar",
        "foglaltsag",
        "foglalt",
        "maximum",
        "nev",
        "email",
        "sorszam",
        "statusz",
        "courier_id",
    ]]
    log_rows = [[
        "sorszam",
        "datum",
        "courier_id",
        "nev",
        "email",
        "raktar",
        "kezdes",
        "vege",
    ]]

    for row in rows:
        work_date = _cell(row, 0)
        start = _normalize_time(_cell(row, 1))
        end = _normalize_time(_cell(row, 2))
        warehouse = _cell(row, 3)
        occupancy = _cell(row, 4)

        if len(row) >= 8:
            booked = _cell(row, 5)
            maximum = _cell(row, 6)
            name = _cell(row, 7)
        else:
            booked = ""
            maximum = ""
            name = _cell(row, 5)

        names = _split_subscribed_names(name, driver_lookup)
        if not names:
            names = ["URES"]

        for current_name in names:
            driver = (
                {}
                if _normalize_name(current_name) == _normalize_name("ÜRES")
                else _driver_by_name(driver_lookup, current_name)
            )
            courier_id = driver.get("courier_id", "")
            email = driver.get("email", "")
            serial = _shift_serial(
                work_date,
                courier_id,
                warehouse,
                start,
            )
            status = (
                "URES"
                if _normalize_name(current_name) == _normalize_name("ÜRES")
                else "GIRITON_OK"
            )

            if status == "GIRITON_OK" and not courier_id:
                print(
                    "GIRITON_RAW_EXPORT_MISSING_COURIER_ID "
                    f"name={current_name or '-'} "
                    f"work_date={work_date or '-'} "
                    f"warehouse={warehouse or '-'} "
                    f"start={start or '-'}"
                )

            record = [
                work_date,
                start,
                end,
                warehouse,
                occupancy,
                booked,
                maximum,
                current_name,
                email,
                serial,
                status,
                courier_id,
            ]
            express = False
            if len(row) >= 10:
                title, department = _cell(row, 8), _cell(row, 9)
                express = is_express_shift(title, department)
                record.append({"shift_title": title, "express": express})
            output.append(record)

            if status == "GIRITON_OK" and not express:
                log_rows.append([
                    serial,
                    work_date,
                    courier_id,
                    current_name,
                    email,
                    warehouse,
                    start,
                    end,
                ])

    return output, log_rows


def write_giriton_raw(rows, driver_lookup=None):
    driver_lookup = driver_lookup or _read_driver_lookup()
    output, giriton_log = _enrich_giriton_rows(
        rows,
        driver_lookup,
    )

    from resources.giriton_open_shift_snapshots_db import (
        insert_giriton_open_shift_snapshot,
    )
    from resources.giriton_shifts_db import upsert_giriton_shift_rows

    db_result = upsert_giriton_shift_rows(
        output[1:]
    )
    output = [output[0], *[row[:12] for row in output[1:] if len(row) == 12 or not row[12]["express"]]]
    snapshot_result = insert_giriton_open_shift_snapshot(
        output[1:]
    )
    db_result = {
        **db_result,
        "open_shift_snapshot": snapshot_result,
    }
    changes = "sheet_skipped"

    try:
        ws = _get_or_create_worksheet(
            target_spreadsheet,
            GIRITON_RAW_SHEET,
            rows=max(len(rows) + 100, 1000),
            cols=12,
        )

        _update_from_a1(ws, output)
        _write_log_sheet(
            GIRITON_LOG_SHEET,
            giriton_log,
        )
        changes = _log_sheet_changes(
            GIRITON_RAW_SHEET,
            output,
            key_columns=[9],
        )
    except Exception as error:
        changes = f"sheet_error={_sheet_error_text(error)}"

    return len(rows), changes, db_result


def write_giriton_attendance(rows):
    ws = _get_or_create_worksheet(
        target_spreadsheet,
        GIRITON_ATTENDANCE_SHEET,
        rows=max(len(rows) + 100, 1000),
        cols=10,
    )

    header = [
        "datum",
        "nev",
        "muszak",
        "statusz",
        "bejelentkezes_kezdete",
        "bejelentkezes_vege",
        "raw_details",
    ]
    normalized_rows = [
        list(row) + [""] * max(0, len(header) - len(row))
        for row in rows
        if row and str(row[0] or "").strip()
    ]
    refreshed_dates = {
        str(row[0] or "").strip()
        for row in normalized_rows
        if row
    }
    existing_values = ws.get_all_values()
    existing_rows = []

    if existing_values:
        for row in existing_values[1:]:
            row_values = list(row) + [""] * max(0, len(header) - len(row))
            work_date = str(row_values[0] or "").strip()

            if not work_date or work_date in refreshed_dates:
                continue

            existing_rows.append(row_values[:len(header)])

    output_rows = existing_rows + [
        row[:len(header)]
        for row in normalized_rows
    ]
    output_rows = sorted(
        output_rows,
        key=lambda item: (
            str(item[0] or ""),
            str(item[1] or "").casefold(),
        ),
    )
    output = [header] + output_rows

    _update_from_a1(ws, output)
    return len(normalized_rows)


def _format_sheet_date(date_value):
    return f"{date_value[5:7]}.{date_value[8:10]}."


def _sort_shift_key(value):
    try:
        time_part = value.split("_", 1)[1]
        hour, minute = time_part.split(":", 1)
        return int(hour), int(minute)
    except Exception:
        return 99, 99


def write_open_shift_matrices(rows):
    warehouses = [
        ("BUD1", "BUD1_PROD2.0"),
        ("BUD2", "BUD2_PROD2.0"),
    ]
    summaries = []

    for warehouse, sheet_name in warehouses:
        ws = _get_or_create_worksheet(
            target_spreadsheet,
            sheet_name,
            rows=300,
            cols=40,
        )

        matrix = {}
        dates = sorted(set(row[0] for row in rows if row[3] == warehouse))

        for row in rows:
            if row[3] != warehouse:
                continue

            datum = row[0]
            kezdes = row[1]

            try:
                foglalt = int(row[5])
                maximum = int(row[6])
                szabad = max(maximum - foglalt, 0)
            except (TypeError, ValueError):
                szabad = 0

            shift = f"{warehouse}_{kezdes}"
            matrix.setdefault(shift, {})
            matrix[shift][datum] = szabad

        header = ["muszak neve", "", ""]
        for work_date in dates:
            header.append(_format_sheet_date(work_date))

        output = [header]

        for shift in sorted(matrix.keys(), key=_sort_shift_key):
            output_row = [shift, "", ""]
            for work_date in dates:
                output_row.append(matrix[shift].get(work_date, 0))
            output.append(output_row)

        output.append(["Befoglalt muszakok"])

        ws.clear()
        ws.update(
            "A4",
            output,
            value_input_option="USER_ENTERED",
        )

        changes = _log_sheet_changes(
            sheet_name,
            output,
            matrix=True,
        )

        summaries.append(
            f"{sheet_name}: shifts={len(matrix)}, dates={len(dates)}, rows={len(output)}, changes={changes}"
        )

    return summaries


def write_raw_export(rows):
    if not rows:
        raise ValueError("Nincs feldolgozhato Giriton sor.")

    driver_lookup = _read_driver_lookup()
    copied_foglalasok_rows, foglalasok_changes, foglalasok_db = copy_foglalasok(
        driver_lookup
    )
    giriton_rows, giriton_changes, giriton_db = write_giriton_raw(
        rows,
        driver_lookup,
    )
    try:
        from scripts.parse_giriton_uidl_shift_list import is_express_shift

        matrix_summaries = write_open_shift_matrices([
            row for row in rows
            if not is_express_shift(_cell(row, 8), _cell(row, 9))
        ])
    except Exception as error:
        matrix_summaries = [
            f"Open shift matrix sheet_error={_sheet_error_text(error)}"
        ]

    result = (
        "OK | "
        f"Foglalasok copied={copied_foglalasok_rows}, changes={foglalasok_changes}, DB={foglalasok_db.get('status')} rows={foglalasok_db.get('rows')} | "
        f"Giriton rows={giriton_rows}, changes={giriton_changes}, DB={giriton_db.get('status')} rows={giriton_db.get('rows')} | "
        + " | ".join(matrix_summaries)
    )
    print(result)
    return result


def write_attendance_export(rows):
    attendance_rows = write_giriton_attendance(rows)
    db_result = "skipped"

    try:
        from resources.giriton_attendance_db import upsert_giriton_attendance_rows

        db_sync = upsert_giriton_attendance_rows(rows)
        db_result = f"{db_sync.get('status')} rows={db_sync.get('rows')}"
    except Exception as error:
        db_result = f"error={error}"

    result = (
        f"OK | Giriton_Attendance rows={attendance_rows} | "
        f"DB={db_result}"
    )
    print(result)
    return result


def _parse_time(value):
    value = str(value or "").strip()
    if not value:
        return None

    for fmt in ["%H:%M:%S", "%H:%M"]:
        try:
            return datetime.strptime(value, fmt)
        except ValueError:
            pass

    return None


def _worked_hours(start_value, end_value):
    start = _parse_time(start_value)
    end = _parse_time(end_value)

    if not start or not end:
        return ""

    if end < start:
        end = end + timedelta(days=1)

    hours = (end - start).total_seconds() / 3600
    return round(hours, 2)


def _read_sheet_records(sheet_name):
    try:
        ws = target_spreadsheet.worksheet(sheet_name)
    except Exception:
        return []

    values = ws.get_all_values()
    if not values:
        return []

    header = values[0]
    records = []

    for row in values[1:]:
        record = {}
        for index, column in enumerate(header):
            record[column] = row[index] if index < len(row) else ""
        records.append(record)

    return records


def _db_cell(value):
    if value is None:
        return ""

    try:
        if value != value:
            return ""
    except Exception:
        pass

    return str(value or "").strip()


def _read_attendance_records():
    records = _read_sheet_records(GIRITON_ATTENDANCE_SHEET)

    try:
        from resources.giriton_attendance_db import read_giriton_attendance_raw

        db_rows = read_giriton_attendance_raw(limit=20000)
    except Exception as error:
        print(f"Giriton attendance DB olvasas kihagyva: {error}")
        return records

    if db_rows is None or db_rows.empty:
        return records

    for _, row in db_rows.iterrows():
        records.append({
            "datum": _db_cell(row.get("work_date", ""))[:10],
            "nev": _db_cell(row.get("courier_name", "")),
            "muszak": _db_cell(row.get("shift_text", "")),
            "statusz": _db_cell(row.get("activity_status", "")),
            "bejelentkezes_kezdete": _db_cell(row.get("checkin_start", "")),
            "bejelentkezes_vege": _db_cell(row.get("checkin_end", "")),
            "raw_details": _db_cell(row.get("raw_details", "")),
            "fetched_at": _db_cell(row.get("fetched_at", "")),
            "updated_at": _db_cell(row.get("updated_at", "")),
        })

    return records


def _record_freshness(record):
    return (
        str(record.get("updated_at", "") or ""),
        str(record.get("fetched_at", "") or ""),
    )


def build_courier_login_stats():
    giriton_records = _read_sheet_records(GIRITON_RAW_SHEET)
    attendance_records = _read_attendance_records()

    planned_counts = defaultdict(int)

    for record in giriton_records:
        name = str(record.get("nev", "")).strip()
        work_date = str(record.get("datum", "")).strip()

        if not name or name == "URES" or re.fullmatch(r"\d+\s+persons?", name, re.I) or not work_date:
            continue

        planned_counts[(work_date, name)] += 1

    attendance_by_key = {}

    for record in attendance_records:
        name = str(record.get("nev", "")).strip()
        work_date = str(record.get("datum", "")).strip()

        if not name or re.fullmatch(r"\d+\s+persons?", name, re.I) or not work_date:
            continue

        key = (work_date, name)
        existing = attendance_by_key.get(key)

        if not existing or _record_freshness(record) >= _record_freshness(existing):
            attendance_by_key[key] = record

    all_keys = sorted(
        set(planned_counts.keys()) | set(attendance_by_key.keys()),
        key=lambda item: (item[0], item[1].casefold()),
    )

    output = [[
        "datum",
        "futar_nev",
        "tervezett_muszak_db_giriton",
        "bejelentkezes_kezdete",
        "bejelentkezes_vege",
        "ledolgozott_ora",
        "attendance_statusz",
        "attendance_muszak",
    ]]

    for work_date, name in all_keys:
        attendance = attendance_by_key.get((work_date, name), {})
        planned_count = planned_counts.get((work_date, name), 0)
        attendance_status = attendance.get("statusz", "")

        if planned_count == 0 and attendance_status == "Didn't come":
            continue

        checkin_start = attendance.get("bejelentkezes_kezdete", "")
        checkin_end = attendance.get("bejelentkezes_vege", "")

        output.append([
            work_date,
            name,
            planned_count,
            checkin_start,
            checkin_end,
            _worked_hours(checkin_start, checkin_end),
            attendance_status,
            attendance.get("muszak", ""),
        ])

    ws = _get_or_create_worksheet(
        target_spreadsheet,
        COURIER_LOGIN_STATS_SHEET,
        rows=max(len(output) + 100, 1000),
        cols=len(output[0]),
    )
    _update_from_a1(ws, output)

    result = f"OK | {COURIER_LOGIN_STATS_SHEET} rows={len(output) - 1}"
    print(result)
    return result
