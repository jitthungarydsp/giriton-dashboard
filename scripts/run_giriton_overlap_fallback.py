"""Retry Hub API overlap, already-assigned and API failures in Giriton."""

from __future__ import annotations

import argparse
import json
import subprocess
import sys
import os
import re
from functools import lru_cache
from itertools import zip_longest
from datetime import datetime
from pathlib import Path
from typing import Any

import requests

PROJECT_ROOT = Path(__file__).resolve().parents[1]
if str(PROJECT_ROOT) not in sys.path:
    sys.path.insert(0, str(PROJECT_ROOT))

from resources.supabase_raw import get_supabase_config
from resources.giriton_auto_booking import log_giriton_booking_result


def clean(value: Any) -> str:
    return str(value or "").strip()


def sheet_courier_id(name: str) -> str:
    match = re.search(r"\bD?(\d{4,5})\b", name, re.IGNORECASE)
    return match.group(1) if match else ""


def sheet_name_index(rows):
    by_id, by_email = {}, {}
    for raw_name, raw_email in rows:
        name = " ".join(clean(raw_name).split())
        email = clean(raw_email).casefold()
        if "@" in name or not any(char.isalpha() for char in name):
            continue
        courier_id = sheet_courier_id(name)
        if courier_id:
            by_id.setdefault(courier_id, {})[name.casefold()] = name
        if "@" in email:
            by_email.setdefault(email, {})[name.casefold()] = name
    return by_id, by_email


@lru_cache(maxsize=1)
def user_sheet_names():
    try:
        from google_client import open_spreadsheet

        worksheet = open_spreadsheet("1xtvIH4fbO7C-q_BUdBaTuDnPKAwgq694l2k5TxVBxOg").get_worksheet_by_id(1737201057)
        ranges = worksheet.batch_get(["A:A", "D:D", "G:G", "H:H", "K:K", "L:L"], major_dimension="COLUMNS")
        columns = [column[0] if column else [] for column in ranges]
        rows = (pair for i in range(0, len(columns), 2)
                for pair in zip_longest(columns[i], columns[i + 1], fillvalue=""))
        return sheet_name_index(rows)
    except Exception as exc:
        print(f"GIRITON_SHEET_IDENTITY_READ_FAILED {type(exc).__name__}", flush=True)
        return {}, {}


def sheet_courier_name(courier_id, email):
    by_id, by_email = user_sheet_names()
    id_matches = by_id.get(clean(courier_id), {})
    email_matches = by_email.get(clean(email).casefold(), {})
    if id_matches and email_matches:
        names = {key: name for key, name in id_matches.items() if key in email_matches}
    else:
        names = id_matches or email_matches
    if len(names) != 1:
        return ""
    name = next(iter(names.values()))
    embedded_id = sheet_courier_id(name)
    return "" if courier_id and embedded_id and embedded_id != clean(courier_id) else name


def read_sheet_fallback_candidates(path: Path) -> list[dict[str, Any]]:
    if not path.is_file():
        return []
    rows = json.loads(path.read_text(encoding="utf-8"))
    if not rows:
        return []
    candidates = {}
    for row in rows:
        email = clean(row.get("email")).casefold()
        name = sheet_courier_name("", email)
        date = clean(row.get("work_date"))
        warehouse = clean(row.get("warehouse"))
        start = clean(row.get("muszakpro_shift_start"))
        if not name or warehouse not in {"BUD1", "BUD2"} or not re.fullmatch(r"\d{4}-\d{2}-\d{2}", date) or not re.fullmatch(r"\d{2}:\d{2}(?::\d{2})?", start):
            continue
        courier_id = sheet_courier_id(name)
        key = (date, warehouse, start[:5], courier_id or email)
        candidates[key] = {
            "date": date, "warehouse": warehouse, "shift_start": start,
            "courier_id": courier_id, "courier_name": name, "email": email,
            "serial": f"{date[5:].replace('-', '/')}_{courier_id}_{warehouse}_{start[:5]}",
            "reason": "missing_hub_identity_resolved_from_sheet",
        }
    print(f"GIRITON_SHEET_IDENTITY candidates={len(candidates)}", flush=True)
    return list(candidates.values())


def read_candidates(path: Path, courier_day: tuple[str, str] | None = None) -> list[dict[str, Any]]:
    payload = json.loads(path.read_text(encoding="utf-8"))
    if not isinstance(payload, list):
        raise ValueError(f"A failure fajl nem lista: {path}")
    candidates: list[dict[str, Any]] = []
    seen: set[str] = set()
    for row in payload:
        reason = clean(row.get("reason")).lower()
        if courier_day:
            eligible = reason.startswith(("hub_api_rejected_", "api_booking_failed ", "missing_exact_hub_block ",
                                          "hub_block_not_open ", "no_free_slot "))
            eligible = eligible or reason == "hub_booking_not_started"
        else:
            eligible = reason in {"hub_api_rejected_overlap", "hub_api_rejected_already_assigned"} or reason.startswith("api_booking_failed ")
        if not eligible:
            continue
        date = clean(row.get("work_date"))
        warehouse = clean(row.get("warehouse"))
        start = clean(row.get("muszakpro_shift_start")) or clean(row.get("hub_slot_from"))
        courier_id = clean(row.get("courier_id"))
        if courier_day and ((date, courier_id) != courier_day or warehouse not in {"BUD1", "BUD2"}
                            or not re.fullmatch(r"(?:[01]\d|2[0-3]):[0-5]\d(?::[0-5]\d)?", start)):
            continue
        serial = clean(row.get("serial"))
        if not (date and warehouse and start and courier_id):
            continue
        hub_start = clean(row.get("hub_slot_from"))
        try:
            if hub_start and tuple(map(int, start.split(":")[:2])) != tuple(map(int, hub_start.split(":")[:2])):
                continue
        except ValueError:
            continue
        if row.get("match_diff_minutes") not in (None, "", 0, "0"):
            continue
        shift_key = "|".join((date, warehouse, courier_id, start[:5]))
        key = shift_key if courier_day else serial or "|".join((date, warehouse, courier_id, start))
        if key in seen:
            continue
        seen.add(key)
        candidates.append({
            "date": date,
            "warehouse": warehouse,
            "shift_start": start,
            "courier_id": courier_id,
            "courier_name": clean(row.get("courier_name")),
            "email": clean(row.get("email")),
            "serial": serial or f"{date[5:].replace('-', '/')}_{courier_id}_{warehouse}_{start[:5]}",
            "reason": clean(row.get("reason")),
        })
    return candidates


def enrich_candidates_from_hub_identity(candidates: list[dict[str, Any]]) -> int:
    """Use the Hub roster's exact Giriton display name for each candidate.

    The overlap artifact may contain the short MuszakPro name.  The Hub
    identity table contains the name Giriton actually searches, including the
    numeric courier ID (for example ``Komjáti 8185 Ákos``).
    """
    if not candidates:
        return 0

    supabase_url, service_role_key = get_supabase_config()
    if not supabase_url or not service_role_key:
        print("GIRITON_OVERLAP_IDENTITY_ENRICH_SKIPPED missing_supabase_config", flush=True)
        return 0

    courier_ids = sorted({clean(item.get("courier_id")) for item in candidates if clean(item.get("courier_id"))})
    if not courier_ids:
        return 0

    response = requests.get(
        f"{supabase_url.rstrip('/')}/rest/v1/courier_hub_courier_identity_raw",
        headers={
            "apikey": service_role_key,
            "Authorization": f"Bearer {service_role_key}",
        },
        params={
            "select": "courier_id,name_json,name_without_identifier,giriton_person_id,email",
            "dsp_id": "eq.8",
            "courier_id": f"in.({','.join(courier_ids)})",
            "limit": "1000",
        },
        timeout=60,
    )
    response.raise_for_status()
    identities = response.json()
    by_id = {
        clean(row.get("courier_id")): row
        for row in identities
        if isinstance(row, dict) and clean(row.get("courier_id"))
    }

    enriched = 0
    for candidate in candidates:
        identity = by_id.get(clean(candidate.get("courier_id")))
        if not identity:
            continue
        exact_name = clean(identity.get("name_json"))
        if exact_name and exact_name != clean(candidate.get("courier_name")):
            candidate["courier_name"] = exact_name
            enriched += 1
        if clean(identity.get("email")):
            candidate["email"] = clean(identity["email"])
        candidate["giriton_person_id"] = clean(identity.get("giriton_person_id"))

    print(
        f"GIRITON_OVERLAP_IDENTITY_ENRICH matched={len(by_id)} enriched={enriched}",
        flush=True,
    )
    return enriched


def fallback_error(stdout, stderr, returncode):
    if returncode == 0:
        return ""
    lines = (str(stdout or '') + '\n' + str(stderr or '')).splitlines()
    for line in reversed(lines):
        if 'GIRITON_UIDL_FAST_BOOK_ERROR=' in line:
            return line.split('GIRITON_UIDL_FAST_BOOK_ERROR=', 1)[1].strip()[:4000]
    return next((line.strip()[:4000] for line in reversed(lines) if line.strip()), f'Giriton process exit code: {returncode}')


def run_giriton(command):
    try:
        completed = subprocess.run(command, check=False, capture_output=True, text=True, encoding="utf-8", errors="replace")
    except OSError as exc:
        return 1, f"{type(exc).__name__}: {exc}", False
    if completed.stdout:
        print(completed.stdout, end="", flush=True)
    if completed.stderr:
        print(completed.stderr, end="", file=sys.stderr, flush=True)
    error = fallback_error(completed.stdout, completed.stderr, completed.returncode)
    not_found = completed.returncode != 0 and "GIRITON_UIDL_COURIER_NOT_FOUND" in completed.stderr.splitlines()
    return completed.returncode, error, not_found


def retry_candidates(candidates, failed_since):
    """Keep current source candidates with a recorded Giriton lookup failure."""
    since = datetime.fromisoformat(failed_since)
    if since.tzinfo is None:
        raise ValueError("--courier-search-failed-since requires a timezone")
    if not candidates:
        return []
    base, credential = get_supabase_config()
    if not base or not credential:
        raise RuntimeError("Missing Supabase configuration for the targeted Giriton run")
    headers = {"apikey": credential, "Authorization": f"Bearer {credential}"}
    ids = sorted({row["courier_id"] for row in candidates if row["courier_id"].isdigit()})
    dates = sorted(row["date"] for row in candidates)
    bounds = f"(work_date.gte.{dates[0]},work_date.lte.{dates[-1]})"

    def rows(table, fields, **filters):
        for start in range(0, len(ids), 100):
            batch_ids = ids[start:start + 100]
            offset = 0
            while True:
                response = requests.get(f"{base}/rest/v1/{table}", headers=headers, timeout=30, params={
                    "select": fields, "and": bounds, "courier_id": f"in.({','.join(batch_ids)})",
                    "order": "id.asc", "limit": 500, "offset": offset, **filters,
                })
                response.raise_for_status()
                batch = response.json()
                yield from batch
                if len(batch) < 500:
                    break
                offset += len(batch)

    def key(date, warehouse, start, courier):
        time = re.search(r"(?<!\d)(\d{1,2}:\d{2})", clean(start))
        return (date, clean(warehouse).upper()[:4], time[1].zfill(5) if time else "", clean(courier))

    def keys(records, time_field, warehouse_field="warehouse"):
        return {key(row["work_date"], row[warehouse_field], row[time_field], row["courier_id"]) for row in records}

    common = "work_date,courier_id,warehouse,shift_start"
    failed = keys(rows("ops_giriton_auto_booking_log", common, status="eq.GIRITON_FAILED",
                       created_at=f"gte.{since.isoformat()}", message="ilike.*nem adott talalatot*"), "shift_start")
    if not failed:
        return []
    active = keys(rows("raw_muszakpro_bookings", "work_date,courier_id,warehouse,shift_text",
                       status="eq.ACTIVE", cancelled_at="is.null"), "shift_text")
    booked = keys(rows("courier_hub_shift_bookings_raw", "work_date,courier_id,warehouse_code,slot_from",
                       dsp_id="eq.8", active="eq.true"), "slot_from", "warehouse_code")
    booked |= keys(rows("giriton_shifts_raw", "work_date,courier_id,warehouse,start_time",
                        status="eq.GIRITON_OK", source_name="neq.giriton-shifts-express"), "start_time")
    booked |= keys(rows("ops_giriton_auto_booking_log", common, created_at=f"gte.{since.isoformat()}",
                        status="in.(COURIER_ADDED,COURIER_ADDED_UNVERIFIED,ALREADY_BOOKED,GIRITON_COMPLETED)"), "shift_start")
    pending = failed & active - booked
    result = []
    for candidate in candidates:
        identity = key(candidate["date"], candidate["warehouse"], candidate["shift_start"], candidate["courier_id"])
        if identity not in pending:
            continue
        pending.remove(identity)
        name = sheet_courier_name(candidate["courier_id"], candidate["email"])
        if name:
            result.append({**candidate, "courier_name": name, "sheet_name_retry": True})
        else:
            print(f"GIRITON_SHEET_NAME_MISSING serial={candidate['serial']}", flush=True)
    print(f"GIRITON_TARGETED_RETRY_READY candidates={len(result)}", flush=True)
    return result


def persist_fallback_result(candidate, error, dry_run):
    if dry_run:
        return 'SKIPPED_DRY_RUN'
    status = 'GIRITON_FAILED' if error else 'GIRITON_COMPLETED'
    row = dict(candidate, work_date=candidate['date'], shift_text=candidate['shift_start'], booking_engine='giriton_uidl')
    if os.getenv('GITHUB_RUN_ID') and os.getenv('GITHUB_REPOSITORY'):
        row['run_url'] = f"https://github.com/{os.environ['GITHUB_REPOSITORY']}/actions/runs/{os.environ['GITHUB_RUN_ID']}"
    try:
        return log_giriton_booking_result(row, status, f'giriton_failed: {error}' if error else 'Giriton process completed; current Hub state is checked separately.')
    except Exception as exc:
        print(f'GIRITON_RESULT_LOG_FAILED {type(exc).__name__}: {exc}', flush=True)
        return f'LOG_FAILED: {type(exc).__name__}'


def main() -> int:
    parser = argparse.ArgumentParser()
    parser.add_argument("--input", required=True)
    parser.add_argument("--output-dir", default="results/giriton-overlap-fallback")
    parser.add_argument("--trace-dir", default="results/giriton-overlap-fallback/uidl-trace")
    parser.add_argument("--max-items", type=int, default=0)
    parser.add_argument("--courier-search-failed-since", default="")
    parser.add_argument("--dry-run", action="store_true")
    parser.add_argument("--courier-day", nargs=2, metavar=("DATE", "COURIER_ID"))
    args = parser.parse_args()

    output_dir = Path(args.output_dir)
    trace_dir = Path(args.trace_dir)
    output_dir.mkdir(parents=True, exist_ok=True)
    trace_dir.mkdir(parents=True, exist_ok=True)
    candidates = read_candidates(Path(args.input), tuple(args.courier_day)) if args.courier_day else read_candidates(Path(args.input))
    try:
        enrich_candidates_from_hub_identity(candidates)
    except Exception as exc:
        # Keep the batch running with the artifact's values if the optional
        # identity lookup is temporarily unavailable.
        print(
            f"GIRITON_OVERLAP_IDENTITY_ENRICH_FAILED {type(exc).__name__}: {exc}",
            flush=True,
        )
    if args.courier_search_failed_since:
        candidates = retry_candidates(candidates, args.courier_search_failed_since)
    elif not args.courier_day:
        try:
            sheet_candidates = read_sheet_fallback_candidates(Path(args.input).with_name("unresolved-couriers.json"))
        except Exception as exc:
            print(f"GIRITON_SHEET_IDENTITY_READ_FAILED {type(exc).__name__}", flush=True)
            sheet_candidates = []
        known = {(row["date"], row["warehouse"], row["shift_start"][:5], row["courier_id"]) for row in candidates}
        candidates.extend(row for row in sheet_candidates
                          if (row["date"], row["warehouse"], row["shift_start"][:5], row["courier_id"]) not in known)
    if args.max_items > 0:
        candidates = candidates[: args.max_items]

    results: list[dict[str, Any]] = []
    for index, candidate in enumerate(candidates, start=1):
        command = [
            sys.executable,
            "scripts/giriton_uidl_fast_book.py",
            "--date", candidate["date"],
            "--warehouse", candidate["warehouse"],
            "--shift-start", candidate["shift_start"],
            "--courier-id", candidate["courier_id"],
            "--serial", candidate["serial"],
            "--courier-name", candidate["courier_name"],
            "--email", candidate["email"],
            "--trace-dir", str(trace_dir),
            "--output-dir", str(output_dir / "robot"),
            "--live" if not args.dry_run else "--dry-run",
        ]
        print(
            "GIRITON_OVERLAP_FALLBACK_START "
            f"item={index}/{len(candidates)} date={candidate['date']} "
            f"courier={candidate['courier_id']} warehouse={candidate['warehouse']} "
            f"shift_start={candidate['shift_start']} serial={candidate['serial']}",
            flush=True,
        )
        if candidate.get("sheet_name_retry"):
            command.append("--exact-courier-name")
        returncode, error, not_found = run_giriton(command)
        sheet_name = sheet_courier_name(candidate["courier_id"], candidate["email"]) if not_found and not args.dry_run and not candidate.get("sheet_name_retry") else ""
        if sheet_name:
            print(f"GIRITON_SHEET_NAME_RETRY serial={candidate['serial']}", flush=True)
            retry_command = command.copy()
            retry_command[retry_command.index("--courier-name") + 1] = sheet_name
            retry_command.append("--exact-courier-name")
            returncode, error, _ = run_giriton(retry_command)
            candidate = {**candidate, "courier_name": sheet_name, "first_attempt_error": "courier_not_found", "sheet_name_retry": True}
        status = "success" if returncode == 0 else "failed"
        log_status = persist_fallback_result(candidate, error, args.dry_run)
        results.append({**candidate, "status": status, "returncode": returncode, "error": error, "log_status": log_status})
        print(
            f"GIRITON_OVERLAP_FALLBACK_{status.upper()} "
            f"date={candidate['date']} courier={candidate['courier_id']} "
            f"serial={candidate['serial']} returncode={returncode}",
            flush=True,
        )

    summary = {
        "candidate_count": len(candidates),
        "success_count": sum(item["status"] == "success" for item in results),
        "failure_count": sum(item["status"] == "failed" for item in results),
        "dry_run": args.dry_run,
        "results": results,
    }
    config_path = Path(args.input).parent / 'run-config.json'
    if config_path.exists():
        source_config = json.loads(config_path.read_text(encoding='utf-8'))
        summary['start_date'] = source_config.get('start_date')
        summary['end_date'] = source_config.get('end_date')
    summary_path = output_dir / "summary.json"
    summary_path.write_text(json.dumps(summary, ensure_ascii=False, indent=2), encoding="utf-8")
    print(
        "GIRITON_OVERLAP_FALLBACK_DONE "
        f"candidates={summary['candidate_count']} success={summary['success_count']} "
        f"failed={summary['failure_count']} output={summary_path}",
        flush=True,
    )
    # Individual booking failures belong in the result list; they should not
    # hide the rest of the batch or prevent artifact upload.
    if args.courier_day:
        failures = json.loads(Path(args.input).read_text(encoding="utf-8"))
        uncertain = sum(
            row.get("reason") == "hub_assignment_uncertain"
            and (clean(row.get("work_date")), clean(row.get("courier_id"))) == tuple(args.courier_day)
            for row in failures
        )
        if uncertain:
            print(f"HUB_JOB_AUTOBOOKING_UNCERTAIN count={uncertain}", flush=True)
        return int(bool(uncertain or summary["failure_count"]))
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
