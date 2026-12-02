"""Retry Hub API overlap, already-assigned and API failures in Giriton."""

from __future__ import annotations

import argparse
import json
import subprocess
import sys
import os
import re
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


def sheet_names_by_email(rows, wanted_emails):
    matches: dict[str, dict[str, str]] = {}
    for row in rows:
        if not row:
            continue
        name = " ".join(clean(row[0]).split())
        if not name or "@" in name or not any(char.isalpha() for char in name):
            continue
        for cell in row[1:]:
            email = clean(cell).casefold()
            if email in wanted_emails:
                matches.setdefault(email, {})[name.casefold()] = name
    return {email: next(iter(names.values())) for email, names in matches.items() if len(names) == 1}


def read_sheet_fallback_candidates(path: Path) -> list[dict[str, Any]]:
    if not path.is_file():
        return []
    rows = json.loads(path.read_text(encoding="utf-8"))
    if not rows:
        return []
    from google_client import open_spreadsheet

    worksheet = open_spreadsheet("1xtvIH4fbO7C-q_BUdBaTuDnPKAwgq694l2k5TxVBxOg").get_worksheet_by_id(1737201057)
    names = sheet_names_by_email(worksheet.get_all_values(), {clean(row.get("email")).casefold() for row in rows})
    candidates = {}
    for row in rows:
        email = clean(row.get("email")).casefold()
        name = names.get(email)
        date = clean(row.get("work_date"))
        warehouse = clean(row.get("warehouse"))
        start = clean(row.get("muszakpro_shift_start"))
        if not name or warehouse not in {"BUD1", "BUD2"} or not re.fullmatch(r"\d{4}-\d{2}-\d{2}", date) or not re.fullmatch(r"\d{2}:\d{2}(?::\d{2})?", start):
            continue
        identifier = re.search(r"\bD?(\d{4,5})\b", name, re.IGNORECASE)
        courier_id = identifier.group(1) if identifier else ""
        key = (date, warehouse, start[:5], courier_id or email)
        candidates[key] = {
            "date": date, "warehouse": warehouse, "shift_start": start,
            "courier_id": courier_id, "courier_name": name, "email": email,
            "serial": f"{date[5:].replace('-', '/')}_{courier_id}_{warehouse}_{start[:5]}",
            "reason": "missing_hub_identity_resolved_from_sheet",
        }
    print(f"GIRITON_SHEET_IDENTITY matched_emails={len(names)} candidates={len(candidates)}", flush=True)
    return list(candidates.values())


def read_candidates(path: Path) -> list[dict[str, Any]]:
    payload = json.loads(path.read_text(encoding="utf-8"))
    if not isinstance(payload, list):
        raise ValueError(f"A failure fajl nem lista: {path}")
    candidates: list[dict[str, Any]] = []
    seen: set[str] = set()
    for row in payload:
        reason = clean(row.get("reason")).lower()
        if reason not in {"hub_api_rejected_overlap", "hub_api_rejected_already_assigned"} and not reason.startswith("api_booking_failed "):
            continue
        date = clean(row.get("work_date"))
        warehouse = clean(row.get("warehouse"))
        start = clean(row.get("muszakpro_shift_start")) or clean(row.get("hub_slot_from"))
        courier_id = clean(row.get("courier_id"))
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
        key = serial or "|".join((date, warehouse, courier_id, start))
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
    parser.add_argument("--dry-run", action="store_true")
    args = parser.parse_args()

    output_dir = Path(args.output_dir)
    trace_dir = Path(args.trace_dir)
    output_dir.mkdir(parents=True, exist_ok=True)
    trace_dir.mkdir(parents=True, exist_ok=True)
    candidates = read_candidates(Path(args.input))
    try:
        enrich_candidates_from_hub_identity(candidates)
    except Exception as exc:
        # Keep the batch running with the artifact's values if the optional
        # identity lookup is temporarily unavailable.
        print(
            f"GIRITON_OVERLAP_IDENTITY_ENRICH_FAILED {type(exc).__name__}: {exc}",
            flush=True,
        )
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
        try:
            completed = subprocess.run(command, check=False, capture_output=True, text=True, encoding='utf-8', errors='replace')
            if completed.stdout:
                print(completed.stdout, end='', flush=True)
            if completed.stderr:
                print(completed.stderr, end='', file=sys.stderr, flush=True)
            error = fallback_error(completed.stdout, completed.stderr, completed.returncode)
        except OSError as exc:
            completed = subprocess.CompletedProcess(command, 1)
            error = f'{type(exc).__name__}: {exc}'
        status = "success" if completed.returncode == 0 else "failed"
        log_status = persist_fallback_result(candidate, error, args.dry_run)
        results.append({**candidate, "status": status, "returncode": completed.returncode, "error": error, "log_status": log_status})
        print(
            f"GIRITON_OVERLAP_FALLBACK_{status.upper()} "
            f"date={candidate['date']} courier={candidate['courier_id']} "
            f"serial={candidate['serial']} returncode={completed.returncode}",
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
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
