#!/usr/bin/env python3
"""Book each active MuszakPro row at exactly the same Hub start time.

No alternative times or courier-day/gap rules. Hub OVERLAP rejections are
exported for the existing exact-time Giriton fallback.
"""

from __future__ import annotations

import argparse
import json
from collections import defaultdict
from dataclasses import dataclass
from datetime import date, datetime, timedelta, timezone
from functools import lru_cache
import os
import re
import subprocess
import sys
from pathlib import Path
from typing import Any

import requests

PROJECT_ROOT = Path(__file__).resolve().parents[1]
if str(PROJECT_ROOT) not in sys.path:
    sys.path.insert(0, str(PROJECT_ROOT))

from resources.supabase_raw import get_supabase_config, raise_for_supabase_error  # noqa: E402
from scripts.courier_day_booking_plan import approved_shift_plan  # noqa: E402
from scripts.courier_hub_api_book_shift import (  # noqa: E402
    build_assign_url,
    build_shift_blocks_url,
    hub_headers,
    hub_request,
    HubApiBookingRejected,
    log_result,
    normalize_time,
    normalize_warehouse_id,
    response_payload,
)
from scripts.sync_courier_financial_overview import raise_for_response, refresh_courier_hub_headers  # noqa: E402
from scripts.sync_courier_hub_master import DEFAULT_BASE_URL, clean_text, int_or_none  # noqa: E402


WAREHOUSE_CODE_BY_ID = {
    1: "BUD1",
    2: "BUD2",
}


class HubBookingNotStarted(RuntimeError):
    pass


@lru_cache(maxsize=1)
def retry_targeted_hub_auth():
    if os.getenv("HUB_AUTH_MODE") != "cached":
        return False
    try:
        return bool(refresh_courier_hub_headers())
    except (OSError, TimeoutError, subprocess.TimeoutExpired):
        return False


@dataclass
class MuszakProRow:
    work_date: str
    courier_id: int
    courier_name: str
    email: str
    warehouse: str
    shift_start: str
    shift_text: str
    serial: str
    timestamp_text: str
    source_row: int
    fetched_at: str


@dataclass
class CourierIdentity:
    courier_id: int
    email: str
    name_without_identifier: str
    name_json: str
    warehouse: str


@dataclass
class HubBlock:
    work_date: str
    warehouse_id: int
    warehouse: str
    block_key: str
    shift_template_id: int
    slot_from: str
    status: str
    assigned: int
    opened: int
    free_slots: int


def supabase_headers(schema: str = "public") -> tuple[str, dict[str, str]]:
    supabase_url, service_role_key = get_supabase_config()
    if not supabase_url or not service_role_key:
        raise RuntimeError("Missing SUPABASE_URL or SUPABASE_SERVICE_ROLE_KEY.")
    headers = {
        "apikey": service_role_key,
        "Authorization": f"Bearer {service_role_key}",
    }
    if schema and schema != "public":
        headers["Accept-Profile"] = schema
        headers["Content-Profile"] = schema
    return supabase_url, headers


def supabase_get(
    table: str,
    params: dict[str, str] | list[tuple[str, str]],
    *,
    schema: str = "public",
    timeout: int = 60,
) -> list[dict[str, Any]]:
    supabase_url, headers = supabase_headers(schema=schema)
    response = requests.get(
        f"{supabase_url}/rest/v1/{table}",
        headers=headers,
        params=params,
        timeout=timeout,
    )
    raise_for_supabase_error(response)
    payload = response.json()
    return payload if isinstance(payload, list) else []


def without_paging_params(params: dict[str, str] | list[tuple[str, str]]) -> list[tuple[str, str]]:
    items = list(params.items()) if isinstance(params, dict) else list(params)
    return [(key, value) for key, value in items if key not in {"limit", "offset"}]


def supabase_get_paginated(
    table: str,
    params: dict[str, str] | list[tuple[str, str]],
    *,
    schema: str = "public",
    limit: int = 50000,
    page_size: int = 1000,
) -> list[dict[str, Any]]:
    base_params = without_paging_params(params)
    target_limit = max(int(limit), 0)
    current_page_size = max(min(int(page_size), 1000), 1)
    rows: list[dict[str, Any]] = []
    offset = 0

    while target_limit == 0 or len(rows) < target_limit:
        requested = current_page_size
        if target_limit:
            requested = min(requested, target_limit - len(rows))
        page = supabase_get(
            table,
            base_params + [("limit", str(requested)), ("offset", str(offset))],
            schema=schema,
        )
        if not page:
            break
        rows.extend(page)
        if len(page) < requested:
            break
        offset += len(page)

    return rows[:target_limit] if target_limit else rows


def optional_supabase_get(
    table: str,
    params: dict[str, str] | list[tuple[str, str]],
    *,
    schema: str = "public",
) -> list[dict[str, Any]]:
    try:
        return supabase_get(table, params, schema=schema)
    except requests.HTTPError as exc:
        text = str(exc).lower()
        if "could not find" in text or "column" in text or "pgrst" in text:
            return []
        raise


def optional_supabase_get_paginated(
    table: str,
    params: dict[str, str] | list[tuple[str, str]],
    *,
    schema: str = "public",
    limit: int = 50000,
) -> list[dict[str, Any]]:
    try:
        return supabase_get_paginated(table, params, schema=schema, limit=limit)
    except requests.HTTPError as exc:
        text = str(exc).lower()
        if "could not find" in text or "column" in text or "pgrst" in text:
            return []
        raise


def normalize_db_time(value: Any) -> str:
    text = clean_text(value)
    if not text:
        return ""
    match = re.search(r"(?<!\d)(\d{1,2}):(\d{2})(?::\d{2})?(?!\d)", text)
    if not match:
        return ""
    return f"{int(match.group(1)):02d}:{int(match.group(2)):02d}:00"


def time_minutes(value: Any) -> int | None:
    normalized = normalize_db_time(value)
    if not normalized:
        return None
    hour, minute, *_ = normalized.split(":")
    return int(hour) * 60 + int(minute)


def diff_minutes(left: Any, right: Any) -> int | None:
    left_minutes = time_minutes(left)
    right_minutes = time_minutes(right)
    if left_minutes is None or right_minutes is None:
        return None
    diff = right_minutes - left_minutes
    if diff > 720:
        diff -= 1440
    elif diff < -720:
        diff += 1440
    return diff


def shift_start_from_text(value: Any) -> str:
    return normalize_db_time(value)


def normalize_muszakpro_warehouse(value: Any) -> str:
    text = clean_text(value).upper()
    if not text:
        return ""
    if "BUD1" in text:
        return "BUD1"
    if "BUD2" in text:
        return "BUD2"
    if text in {"1", "1.0"}:
        return "BUD1"
    if text in {"2", "2.0"}:
        return "BUD2"
    return text


def normalize_lookup_text(value: Any) -> str:
    return re.sub(r"\s+", " ", clean_text(value)).casefold()


def read_courier_identities(dsp_id: int, limit: int) -> tuple[dict[str, CourierIdentity], dict[str, CourierIdentity]]:
    rows = supabase_get_paginated(
        "courier_hub_courier_identity_raw",
        [
            ("select", "courier_id,dsp_id,warehouse_id,warehouse_code,email,name_without_identifier,name_json"),
            ("dsp_id", f"eq.{int(dsp_id)}"),
        ],
        limit=limit,
    )
    by_email: dict[str, CourierIdentity] = {}
    by_name: dict[str, CourierIdentity] = {}
    for row in rows:
        courier_id = int_or_none(row.get("courier_id")) or 0
        warehouse_id = int_or_none(row.get("warehouse_id")) or 0
        warehouse = clean_text(row.get("warehouse_code")).upper() or WAREHOUSE_CODE_BY_ID.get(warehouse_id, "")
        if not courier_id:
            continue
        identity = CourierIdentity(
            courier_id=int(courier_id),
            email=clean_text(row.get("email")).casefold(),
            name_without_identifier=clean_text(row.get("name_without_identifier")),
            name_json=clean_text(row.get("name_json")),
            warehouse=warehouse,
        )
        if identity.email:
            by_email.setdefault(identity.email, identity)
        for name_value in (identity.name_json, identity.name_without_identifier):
            key = normalize_lookup_text(name_value)
            if key:
                by_name.setdefault(key, identity)
    return by_email, by_name


def parse_timestamp(value: Any) -> datetime:
    text = clean_text(value)
    if not text:
        return datetime.max.replace(tzinfo=timezone.utc)
    normalized = text.replace("Z", "+00:00")
    for candidate in [normalized, normalized[:19], normalized[:16]]:
        try:
            parsed = datetime.fromisoformat(candidate)
            return parsed if parsed.tzinfo else parsed.replace(tzinfo=timezone.utc)
        except ValueError:
            pass
    for fmt in ("%Y.%m.%d. %H:%M:%S", "%Y.%m.%d %H:%M:%S", "%Y-%m-%d %H:%M:%S"):
        try:
            return datetime.strptime(text, fmt).replace(tzinfo=timezone.utc)
        except ValueError:
            pass
    return datetime.max.replace(tzinfo=timezone.utc)


def booking_order_key(rows: list[MuszakProRow]) -> tuple[datetime, int, str]:
    first = min(rows, key=lambda row: (parse_timestamp(row.timestamp_text), row.source_row or 999999))
    return (
        parse_timestamp(first.timestamp_text),
        first.source_row or 999999,
        f"{first.work_date}|{first.courier_id}|{first.email}",
    )


def read_muszakpro_rows(
    start_date: date,
    end_date: date,
    limit: int,
    identities_by_email: dict[str, CourierIdentity],
    identities_by_name: dict[str, CourierIdentity],
    unresolved: list[dict[str, Any]] | None = None,
    resolve_sheet_identity=None,
) -> list[MuszakProRow]:
    select_with_optional = (
        "work_date,email,shift_text,warehouse,booking_code,courier_id,courier_name,"
        "serial,timestamp_text,source_row,fetched_at,status,cancelled_at"
    )
    table_rows_by_key: dict[tuple[str, str, str, str, str], dict[str, Any]] = {}
    source_counts: list[str] = []
    for schema, table_name in (
        ("muszakpro", "bookings"),
        ("public", "raw_muszakpro_bookings"),
        ("public", "foglalasok_raw"),
    ):
        rows = optional_supabase_get_paginated(
            table_name,
            [
                ("select", select_with_optional),
                ("work_date", f"gte.{start_date.isoformat()}"),
                ("work_date", f"lte.{end_date.isoformat()}"),
                ("order", "work_date.asc,timestamp_text.asc,source_row.asc"),
            ],
            schema=schema,
            limit=limit,
        )
        if not rows:
            rows = optional_supabase_get_paginated(
                table_name,
                [
                    ("select", (
                        "work_date,email,shift_text,warehouse,booking_code,courier_id,courier_name,"
                        "serial,timestamp_text,source_row,fetched_at"
                    )),
                    ("work_date", f"gte.{start_date.isoformat()}"),
                    ("work_date", f"lte.{end_date.isoformat()}"),
                    ("order", "work_date.asc,timestamp_text.asc,source_row.asc"),
                ],
                schema=schema,
                limit=limit,
            )
        source_counts.append(f"{schema}.{table_name}:{len(rows)}")
        for row in rows:
            key = (
                clean_text(row.get("work_date"))[:10],
                clean_text(row.get("email")).casefold(),
                clean_text(row.get("shift_text")),
                clean_text(row.get("warehouse")).upper(),
                clean_text(row.get("booking_code")),
            )
            if key[0] and key[2]:
                table_rows_by_key.setdefault(key, row)

    table_rows = list(table_rows_by_key.values())

    print(
        "HUB_JOB_AUTOBOOKING_MUSZAKPRO_SOURCE "
        f"sources={','.join(source_counts)} merged_rows={len(table_rows)} "
        f"start={start_date.isoformat()} end={end_date.isoformat()}",
        flush=True,
    )

    result: list[MuszakProRow] = []
    rejected_counts: dict[str, int] = defaultdict(int)
    rejected_samples: dict[str, str] = {}
    for row in table_rows:
        status = clean_text(row.get("status")).casefold()
        if status in {"cancelled", "deleted", "torolve", "törölve"} or clean_text(row.get("cancelled_at")):
            rejected_counts["inactive_status"] += 1
            rejected_samples.setdefault("inactive_status", json.dumps(row, ensure_ascii=False)[:300])
            continue
        shift_start = shift_start_from_text(row.get("shift_text"))
        email = clean_text(row.get("email")).casefold()
        courier_name = clean_text(row.get("courier_name"))
        identity = identities_by_email.get(email) if email else None
        if identity is None and courier_name and resolve_sheet_identity is None:
            identity = identities_by_name.get(normalize_lookup_text(courier_name))
        courier_id = int_or_none(row.get("courier_id")) or (identity.courier_id if identity else 0)
        if not courier_id and email and resolve_sheet_identity is not None:
            courier_id, sheet_name = resolve_sheet_identity(email)
            courier_name = courier_name or sheet_name
        warehouse = normalize_muszakpro_warehouse(row.get("warehouse"))
        if not warehouse and identity:
            warehouse = identity.warehouse
        work_date = clean_text(row.get("work_date"))[:10]
        if not work_date:
            rejected_counts["missing_work_date"] += 1
            rejected_samples.setdefault("missing_work_date", json.dumps(row, ensure_ascii=False)[:300])
            continue
        if not shift_start:
            rejected_counts["missing_shift_start"] += 1
            rejected_samples.setdefault("missing_shift_start", json.dumps(row, ensure_ascii=False)[:300])
            continue
        if not courier_id:
            rejected_counts["missing_courier_id"] += 1
            rejected_samples.setdefault("missing_courier_id", json.dumps(row, ensure_ascii=False)[:300])
            if unresolved is not None and email and warehouse in {"BUD1", "BUD2"}:
                unresolved.append({
                    "work_date": work_date, "warehouse": warehouse,
                    "muszakpro_shift_start": shift_start, "email": email,
                })
            continue
        if warehouse not in {"BUD1", "BUD2"}:
            rejected_counts["invalid_warehouse"] += 1
            rejected_samples.setdefault("invalid_warehouse", json.dumps(row, ensure_ascii=False)[:300])
            continue
        result.append(
            MuszakProRow(
                work_date=work_date,
                courier_id=int(courier_id),
                courier_name=courier_name or (identity.name_json if identity else ""),
                email=email or (identity.email if identity else ""),
                warehouse=warehouse,
                shift_start=shift_start,
                shift_text=clean_text(row.get("shift_text")),
                serial=clean_text(row.get("serial")),
                timestamp_text=clean_text(row.get("timestamp_text")),
                source_row=int_or_none(row.get("source_row")) or 0,
                fetched_at=clean_text(row.get("fetched_at")),
            )
        )
    print(
        "HUB_JOB_AUTOBOOKING_MUSZAKPRO_FILTER "
        f"accepted={len(result)} rejected={sum(rejected_counts.values())} "
        f"reasons={','.join(f'{key}:{value}' for key, value in sorted(rejected_counts.items())) or '-'}",
        flush=True,
    )
    for reason, sample in sorted(rejected_samples.items()):
        print(
            "HUB_JOB_AUTOBOOKING_MUSZAKPRO_FILTER_SAMPLE "
            f"reason={reason} row={sample}",
            flush=True,
        )
    return result


def read_missing_active_hub_mismatch_rows(start_date: date, end_date: date, limit: int) -> list[MuszakProRow]:
    rows = optional_supabase_get_paginated(
        "vw_muszakpro_hub_shift_time_mismatch",
        [
            (
                "select",
                (
                    "work_date,warehouse_code,courier_id,courier_name,muszakpro_email,"
                    "muszakpro_shift_text,muszakpro_shift_start_time,muszakpro_serial,"
                    "muszakpro_source_row,comparison_generated_at,comparison_status"
                ),
            ),
            ("work_date", f"gte.{start_date.isoformat()}"),
            ("work_date", f"lte.{end_date.isoformat()}"),
            ("comparison_status", "eq.NINCS_AKTIV_HUB_FOGLALAS_ERRE_AZ_IDOPONTRA"),
            ("order", "work_date.asc,warehouse_code.asc,courier_name.asc,muszakpro_shift_start_time.asc"),
        ],
        limit=limit,
    )
    result: list[MuszakProRow] = []
    rejected_counts: dict[str, int] = defaultdict(int)
    for row in rows:
        work_date = clean_text(row.get("work_date"))[:10]
        warehouse = clean_text(row.get("warehouse_code")).upper()
        courier_id = int_or_none(row.get("courier_id")) or 0
        shift_start = normalize_db_time(row.get("muszakpro_shift_start_time"))
        if not work_date:
            rejected_counts["missing_work_date"] += 1
            continue
        if warehouse not in {"BUD1", "BUD2"}:
            rejected_counts["invalid_warehouse"] += 1
            continue
        if not courier_id:
            rejected_counts["missing_courier_id"] += 1
            continue
        if not shift_start:
            rejected_counts["missing_shift_start"] += 1
            continue
        result.append(
            MuszakProRow(
                work_date=work_date,
                courier_id=int(courier_id),
                courier_name=clean_text(row.get("courier_name")),
                email=clean_text(row.get("muszakpro_email")).casefold(),
                warehouse=warehouse,
                shift_start=shift_start,
                shift_text=clean_text(row.get("muszakpro_shift_text")) or shift_start,
                serial=clean_text(row.get("muszakpro_serial")),
                timestamp_text=clean_text(row.get("comparison_generated_at")),
                source_row=int_or_none(row.get("muszakpro_source_row")) or 0,
                fetched_at=clean_text(row.get("comparison_generated_at")),
            )
        )
    print(
        "HUB_JOB_AUTOBOOKING_MISMATCH_SOURCE "
        f"status=NINCS_AKTIV_HUB_FOGLALAS_ERRE_AZ_IDOPONTRA rows={len(rows)} "
        f"accepted={len(result)} rejected={sum(rejected_counts.values())} "
        f"reasons={','.join(f'{key}:{value}' for key, value in sorted(rejected_counts.items())) or '-'}",
        flush=True,
    )
    return result


def read_hub_blocks(start_date: date, end_date: date, dsp_id: int, limit: int) -> dict[tuple[str, str, str], HubBlock]:
    rows = supabase_get_paginated(
        "courier_hub_shift_blocks_raw",
        [
            ("select", (
                "work_date,warehouse_id,warehouse_code,dsp_id,block_key,shift_template_id,"
                "slot_from,status,assigned,opened,free_slots"
            )),
            ("work_date", f"gte.{start_date.isoformat()}"),
            ("work_date", f"lte.{end_date.isoformat()}"),
            ("dsp_id", f"eq.{int(dsp_id)}"),
            ("order", "work_date.asc,warehouse_id.asc,slot_from.asc"),
        ],
        limit=limit,
    )
    blocks: dict[tuple[str, str, str], HubBlock] = {}
    for row in rows:
        work_date = clean_text(row.get("work_date"))[:10]
        warehouse_id = int_or_none(row.get("warehouse_id")) or 0
        warehouse = clean_text(row.get("warehouse_code")).upper() or WAREHOUSE_CODE_BY_ID.get(warehouse_id, "")
        slot_from = normalize_db_time(row.get("slot_from"))
        shift_template_id = int_or_none(row.get("shift_template_id")) or 0
        if not work_date or warehouse not in {"BUD1", "BUD2"} or not slot_from or not shift_template_id:
            continue
        free_slots = int_or_none(row.get("free_slots"))
        assigned = int_or_none(row.get("assigned")) or 0
        opened = int_or_none(row.get("opened")) or 0
        if free_slots is None:
            free_slots = max(opened - assigned, 0)
        key = (work_date, warehouse, slot_from)
        block = HubBlock(
            work_date=work_date,
            warehouse_id=warehouse_id,
            warehouse=warehouse,
            block_key=clean_text(row.get("block_key")),
            shift_template_id=int(shift_template_id),
            slot_from=slot_from,
            status=clean_text(row.get("status")).upper(),
            assigned=int(assigned),
            opened=int(opened),
            free_slots=int(free_slots),
        )
        existing = blocks.get(key)
        if existing is None or block.free_slots > existing.free_slots:
            blocks[key] = block
    return blocks


def read_existing_subscriptions(start_date: date, end_date: date, dsp_id: int, limit: int, *, fresh_only=False) -> set[tuple[str, int, str, str]]:
    rows = optional_supabase_get_paginated(
        "courier_hub_shift_bookings_raw",
        [
            ("select", "work_date,dsp_id,courier_id,warehouse_code,warehouse_id,slot_from,shift_template_id,status,active"),
            ("work_date", f"gte.{start_date.isoformat()}"),
            ("work_date", f"lte.{end_date.isoformat()}"),
            ("dsp_id", f"eq.{int(dsp_id)}"),
            ("active", "eq.true"),
        ],
        limit=limit,
    )
    if not rows and not fresh_only:
        rows = supabase_get_paginated(
            "courier_hub_roster_shift_subscribers_raw",
            [
                ("select", "work_date,dsp_id,courier_id,warehouse_code,warehouse_id,slot_from,shift_template_id,status"),
                ("work_date", f"gte.{start_date.isoformat()}"),
                ("work_date", f"lte.{end_date.isoformat()}"),
                ("dsp_id", f"eq.{int(dsp_id)}"),
            ],
            limit=limit,
        )
    existing: set[tuple[str, int, str, str]] = set()
    for row in rows:
        work_date = clean_text(row.get("work_date"))[:10]
        courier_id = int_or_none(row.get("courier_id")) or 0
        warehouse_id = int_or_none(row.get("warehouse_id")) or 0
        warehouse = clean_text(row.get("warehouse_code")).upper() or WAREHOUSE_CODE_BY_ID.get(warehouse_id, "")
        slot_from = normalize_db_time(row.get("slot_from"))
        if work_date and courier_id and warehouse and slot_from:
            existing.add((work_date, int(courier_id), warehouse, slot_from))
    return existing


def unique_shift_rows(rows: list[MuszakProRow]) -> list[MuszakProRow]:
    by_key: dict[tuple[str, str], MuszakProRow] = {}
    for row in sorted(rows, key=lambda item: (parse_timestamp(item.timestamp_text), item.source_row or 999999)):
        key = (row.warehouse, row.shift_start)
        by_key.setdefault(key, row)
    return list(by_key.values())


def build_groups(rows: list[MuszakProRow]) -> list[tuple[tuple[str, int], list[MuszakProRow]]]:
    grouped: dict[tuple[str, int], list[MuszakProRow]] = defaultdict(list)
    for row in rows:
        grouped[(row.work_date, row.courier_id)].append(row)
    return sorted(grouped.items(), key=lambda item: booking_order_key(item[1]))


def failure_records_for_group(
    rows: list[MuszakProRow],
    reason: str,
    matches: list[tuple[MuszakProRow, HubBlock, bool, str, int]],
) -> list[dict[str, Any]]:
    run_at = datetime.now(timezone.utc).isoformat()
    match_by_key = {
        (row.warehouse, row.shift_start): (block, match_kind, match_diff)
        for row, block, _already_booked, match_kind, match_diff in matches
    }
    records: list[dict[str, Any]] = []
    for row in unique_shift_rows(rows):
        block, match_kind, match_diff = match_by_key.get((row.warehouse, row.shift_start), (None, "", ""))
        records.append({
            "run_at": run_at,
            "work_date": row.work_date,
            "courier_id": row.courier_id,
            "courier_name": row.courier_name,
            "email": row.email,
            "warehouse": row.warehouse,
            "muszakpro_shift_start": row.shift_start,
            "hub_slot_from": block.slot_from if block else "",
            "shift_template_id": block.shift_template_id if block else "",
            "block_key": block.block_key if block else "",
            "match_kind": match_kind,
            "match_diff_minutes": match_diff,
            "reason": reason,
            "timestamp_text": row.timestamp_text,
            "source_row": row.source_row,
            "serial": row.serial,
        })
    return records


def write_failure_output(records: list[dict[str, Any]], output_path: str) -> None:
    path = Path(output_path)
    path.parent.mkdir(parents=True, exist_ok=True)
    path.write_text(
        json.dumps(records, ensure_ascii=False, indent=2),
        encoding="utf-8",
    )


def args_for_log(row: MuszakProRow, block: HubBlock, base_url: str, dsp_id: int) -> argparse.Namespace:
    return argparse.Namespace(
        date=row.work_date,
        warehouse=row.warehouse,
        dsp_id=int(dsp_id),
        shift_template_id=int(block.shift_template_id),
        slot_from=block.slot_from,
        shift_start=block.slot_from,
        courier_id=int(row.courier_id),
        courier_name=row.courier_name,
        email=row.email,
        serial=row.serial,
        base_url=base_url,
    )


def book_one(
    row: MuszakProRow,
    block: HubBlock,
    *,
    base_url: str,
    dsp_id: int,
    dry_run: bool,
    match_kind: str,
    match_diff: int,
    verify: bool = False,
) -> bool:
    if normalize_db_time(row.shift_start) != normalize_db_time(block.slot_from) or match_kind != "exact" or match_diff != 0:
        raise ValueError("Only exact MuszakPro/Hub start times may be booked")
    log_args = args_for_log(row, block, base_url, dsp_id)
    match_log_payload = {
        "blockKey": block.block_key,
        "shiftTemplateId": block.shift_template_id,
        "slotFrom": block.slot_from,
        "hubSlotFrom": block.slot_from,
        "muszakproShiftStart": row.shift_start,
        "matchKind": match_kind,
        "matchDiffMinutes": match_diff,
    }
    if dry_run:
        log_result(
            log_args,
            "HUB_AUTOBOOK_DRY_RUN_OK",
            f"HUB_JOB_AUTOBOOKING dry-run {match_kind} per-row match.",
            match_log_payload,
        )
        print(
            "HUB_JOB_AUTOBOOKING_DRY_RUN_BOOK "
            f"date={row.work_date} courier={row.courier_id} warehouse={row.warehouse} "
            f"muszakpro_slot={row.shift_start} hub_slot={block.slot_from} "
            f"template={block.shift_template_id} match={match_kind} diff={match_diff}",
            flush=True,
        )
        return True

    warehouse_id = normalize_warehouse_id(row.warehouse)
    if verify:
        from resources.schedule_direct_actions import execute_hub_assignment

        base = build_shift_blocks_url(base_url, warehouse_id, dsp_id, row.work_date).split("?", 1)[0]
        item = {
            "action": "book", "work_date": row.work_date, "slot_from": block.slot_from,
            "shift_template_id": int(block.shift_template_id), "courier_id": int(row.courier_id),
        }
        status, message = execute_hub_assignment(item, base, hub_headers())
        if status == "not_started" and retry_targeted_hub_auth():
            status, message = execute_hub_assignment(item, base, hub_headers())
        if status == "failed":
            log_result(log_args, "HUB_API_REJECTED_CONFIRMED", message, match_log_payload)
            raise HubApiBookingRejected("confirmed", {})
        if status == "not_started":
            raise HubBookingNotStarted(message)
        if status != "succeeded":
            log_result(log_args, "HUB_AUTOBOOK_UNCERTAIN", message, match_log_payload)
            raise RuntimeError(message)
        log_result(log_args, "COURIER_ADDED", message, match_log_payload)
        return True

    url = build_assign_url(base_url, warehouse_id, int(dsp_id))
    request_body = {
        "date": row.work_date,
        "shiftTemplateId": int(block.shift_template_id),
        "slotFrom": block.slot_from,
        "courierIds": [int(row.courier_id)],
    }
    response = hub_request("POST", url, json=request_body)
    payload = response_payload(response)
    log_payload = dict(match_log_payload)
    log_payload["hubResponse"] = payload
    if response.ok:
        # A HUB 200-as válasz üzleti elutasítást is tartalmazhat. A tömeges
        # foglalási ágban is ugyanúgy kezeljük, mint az önálló API-szkriptben,
        # hogy az OVERLAP sor Giriton-fallback jelöltté váljon.
        decisions = payload.get("results") if isinstance(payload, dict) else None
        rejected = [
            item for item in (decisions or [])
            if isinstance(item, dict) and clean_text(item.get("decision")).upper() == "REJECTED"
        ]
        if rejected:
            reason = clean_text(rejected[0].get("reason")).casefold() or "unknown"
            log_result(
                log_args,
                f"HUB_API_REJECTED_{reason.upper()}",
                f"Hub API rejected booking: {reason}",
                log_payload,
            )
            print(
                "HUB_API_BOOK_REJECTED "
                f"status={response.status_code} date={row.work_date} courier={row.courier_id} "
                f"warehouse={row.warehouse} muszakpro_slot={row.shift_start} "
                f"hub_slot={block.slot_from} template={block.shift_template_id} reason={reason}",
                flush=True,
            )
            raise HubApiBookingRejected(reason, payload)
        log_result(log_args, "COURIER_ADDED", "HUB_JOB_AUTOBOOKING API booking accepted.", log_payload)
        print(
            "HUB_JOB_AUTOBOOKING_BOOKED "
            f"status={response.status_code} date={row.work_date} courier={row.courier_id} "
            f"warehouse={row.warehouse} muszakpro_slot={row.shift_start} hub_slot={block.slot_from} "
            f"template={block.shift_template_id} match={match_kind} diff={match_diff}",
            flush=True,
        )
        return True

    log_result(log_args, "HUB_AUTOBOOK_ERROR", f"HTTP {response.status_code}", log_payload)
    raise_for_response(response, "HUB_JOB_AUTOBOOKING assign")
    return False


def parse_args() -> argparse.Namespace:
    today = date.today()
    parser = argparse.ArgumentParser(description="HUB_JOB_AUTOBOOKING exact per-row Courier Hub booking.")
    parser.add_argument("--start-date", default=today.isoformat())
    parser.add_argument("--days", type=int, default=30)
    parser.add_argument("--dsp-id", type=int, default=8)
    parser.add_argument("--max-courier-days", type=int, default=300)
    parser.add_argument("--source-limit", type=int, default=50000)
    parser.add_argument("--tolerance-minutes", type=int, choices=[0], default=0, help="Exact matches only; alternatives are disabled.")
    parser.add_argument("--min-gap-minutes", type=int, default=0, help="Legacy option; no local gap rule is applied.")
    parser.add_argument(
        "--courier-ids",
        default="",
        help="Optional comma separated courier_id allowlist for targeted courier-day booking.",
    )
    parser.add_argument(
        "--failure-output",
        default="results/hub-job-autobooking/failures.json",
        help="JSON output for individual rows that were not bookable.",
    )
    parser.add_argument("--base-url", default=DEFAULT_BASE_URL)
    parser.add_argument("--dry-run", action="store_true")
    parser.add_argument("--courier-day", action="store_true")
    parser.add_argument("--approved-shifts", default="")
    parser.add_argument("--hub-unavailable", action="store_true")
    parser.add_argument("--live", action="store_true")
    return parser.parse_args()


def run_exact_bookings(rows, blocks, existing_subscriptions, args, dry_run):
    verify = getattr(args, "courier_day", False)
    planned_by_block = defaultdict(int)
    seen = set()
    selected_days = set()
    failures = []
    booked_rows = failed_rows = skipped_rows = simulated_rows = 0
    ordered = sorted(rows, key=lambda row: (parse_timestamp(row.timestamp_text), row.source_row or 999999, row.work_date, row.shift_start))
    for row in ordered:
        target = (row.work_date, row.courier_id, row.warehouse, row.shift_start)
        if target in seen:
            continue
        seen.add(target)
        block = blocks.get((row.work_date, row.warehouse, row.shift_start))
        reason = ""
        if target in existing_subscriptions:
            skipped_rows += 1
            print(f"HUB_JOB_AUTOBOOKING_SKIP date={row.work_date} courier={row.courier_id} warehouse={row.warehouse} muszakpro_slot={row.shift_start} reason=already_booked", flush=True)
            continue
        if getattr(args, "hub_unavailable", False):
            reason = "hub_booking_not_started"
        elif block is None:
            reason = f"missing_exact_hub_block {row.warehouse} {row.shift_start}"
        elif block.status and block.status != "OPEN":
            reason = f"hub_block_not_open {block.block_key} status={block.status}"
        elif block.free_slots - planned_by_block[block.block_key] <= 0:
            reason = f"no_free_slot {block.block_key}"
        day = (row.work_date, row.courier_id)
        if not reason and day not in selected_days and len(selected_days) >= max(int(args.max_courier_days), 1):
            reason = f"max_courier_days_reached limit={args.max_courier_days}"
        matches = [(row, block, False, "exact", 0)] if block else []
        if reason:
            skipped_rows += 1
            failures.extend(failure_records_for_group([row], reason, matches))
            print(f"HUB_JOB_AUTOBOOKING_SKIP date={row.work_date} courier={row.courier_id} warehouse={row.warehouse} muszakpro_slot={row.shift_start} reason={reason}", flush=True)
            continue
        selected_days.add(day)
        try:
            booked = book_one(row, block, base_url=args.base_url, dsp_id=args.dsp_id, dry_run=dry_run, match_kind="exact", match_diff=0, verify=verify)
            if not booked:
                raise RuntimeError("api_booking_returned_false")
        except Exception as exc:
            failed_rows += 1
            if isinstance(exc, HubApiBookingRejected):
                reason = f"hub_api_rejected_{exc.reason}"
            elif verify and isinstance(exc, HubBookingNotStarted):
                reason = "hub_booking_not_started"
            elif verify:
                reason = "hub_assignment_uncertain"
            else:
                reason = f"api_booking_failed {type(exc).__name__}: {str(exc)[:500]}"
            failures.extend(failure_records_for_group([row], reason, matches))
            print(f"HUB_JOB_AUTOBOOKING_BOOK_FAILED date={row.work_date} courier={row.courier_id} warehouse={row.warehouse} muszakpro_slot={row.shift_start} hub_slot={block.slot_from} reason={reason}", flush=True)
            continue
        planned_by_block[block.block_key] += 1
        if dry_run:
            simulated_rows += 1
        else:
            booked_rows += 1
    return {"selected_groups": len(selected_days), "booked_rows": booked_rows, "simulated_rows": simulated_rows,
            "failed_booking_rows": failed_rows, "skipped_rows": skipped_rows, "failure_records": failures}


def main() -> int:
    args = parse_args()
    start_date = datetime.strptime(args.start_date, "%Y-%m-%d").date()
    end_date = start_date + timedelta(days=max(int(args.days), 1) - 1)
    dry_run = bool(args.dry_run or not args.live)
    target_ids = {int(parsed) for value in re.split(r"[\s,;]+", clean_text(args.courier_ids)) if (parsed := int_or_none(value))}
    resolve_sheet_identity = None
    approved = {}
    if args.hub_unavailable and (not args.courier_day or not args.approved_shifts):
        raise SystemExit("Hub-kapcsolat nélkül csak jóváhagyott célzott műszakok küldhetők a Giritonba.")
    if args.courier_day:
        if args.days != 1 or args.max_courier_days != 1 or not re.fullmatch(r"[1-9]\d{0,11}", args.courier_ids):
            raise SystemExit("A célzott foglaláshoz pontosan egy nap és egy futár szükséges.")
        from scripts.run_giriton_overlap_fallback import sheet_courier_id, sheet_courier_name

        if args.approved_shifts:
            approved = approved_shift_plan(args.approved_shifts)
        master = optional_supabase_get_paginated(
            "courier_master",
            [("select", "courier_id,courier_name,email"), ("courier_id", f"eq.{args.courier_ids}")],
            limit=1,
        )
        master = master[0] if master else {}

        def resolve_sheet_identity(email):
            name = sheet_courier_name("", email)
            courier_id = int_or_none(sheet_courier_id(name))
            if not courier_id and email and clean_text(master.get("email")).casefold() == email.casefold():
                return int(args.courier_ids), clean_text(master.get("courier_name"))
            return courier_id or 0, name
    identities_by_email, identities_by_name = read_courier_identities(args.dsp_id, args.source_limit)
    unresolved: list[dict[str, Any]] = []
    rows = read_muszakpro_rows(start_date, end_date, args.source_limit, identities_by_email, identities_by_name,
                              unresolved if not target_ids else None, resolve_sheet_identity)
    if target_ids:
        rows = [row for row in rows if row.courier_id in target_ids]
    if args.courier_day:
        rows = [row for row in rows if row.work_date == start_date.isoformat()]
        missing = approved.keys() - {(row.warehouse, row.shift_start[:5]) for row in rows}
        if missing:
            from scripts.muszakpro_box_bookings import read_active_box_bookings

            for warehouse, start, email, text, stamp in read_active_box_bookings(start_date.isoformat()):
                if (warehouse, start) not in missing:
                    continue
                identity = identities_by_email.get(email)
                courier_id, name = (identity.courier_id, identity.name_json) if identity else resolve_sheet_identity(email)
                if courier_id in target_ids:
                    rows.append(MuszakProRow(
                        work_date=start_date.isoformat(), courier_id=courier_id, courier_name=name, email=email,
                        warehouse=warehouse, shift_start=start+":00", shift_text=text, serial="",
                        timestamp_text=stamp, source_row=0, fetched_at="",
                    ))
        if not rows:
            raise SystemExit("A kiválasztott futárhoz és naphoz nincs azonosítható aktív MűszakPro-foglalás.")
    blocks = {} if args.hub_unavailable else read_hub_blocks(start_date, end_date, args.dsp_id, args.source_limit)
    existing = read_existing_subscriptions(start_date, end_date, args.dsp_id, args.source_limit, fresh_only=args.courier_day)
    if approved:
        rows = [row for row in rows if (row.warehouse, row.shift_start[:5]) in approved]
        if {(row.warehouse, row.shift_start[:5]) for row in rows} != approved.keys():
            raise SystemExit("A jóváhagyott MűszakPro-lista megváltozott. Kérj új előnézetet.")
    if approved and not args.hub_unavailable:
        for row in rows:
            if (row.work_date, row.courier_id, row.warehouse, row.shift_start) in existing:
                continue
            block = blocks.get((row.work_date, row.warehouse, row.shift_start))
            if (int(block.shift_template_id) if block else 0) != approved[row.warehouse, row.shift_start[:5]]:
                raise SystemExit("A jóváhagyott Hub-műszak megváltozott. Kérj új előnézetet.")
    print(f"HUB_JOB_AUTOBOOKING_START start={start_date} end={end_date} dry_run={dry_run} muszakpro_rows={len(rows)} hub_blocks={len(blocks)} existing_subscriptions={len(existing)} rule=exact_per_row", flush=True)
    result = run_exact_bookings(rows, blocks, existing, args, dry_run)
    write_failure_output(result['failure_records'], args.failure_output)
    write_failure_output(unresolved, str(Path(args.failure_output).with_name("unresolved-couriers.json")))
    print("HUB_JOB_AUTOBOOKING_DONE " + " ".join(f"{key}={value}" for key, value in result.items() if key != 'failure_records') + f" failure_records={len(result['failure_records'])} failure_output={args.failure_output} dry_run={dry_run}", flush=True)
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
