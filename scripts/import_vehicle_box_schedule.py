"""Import fleet and daily vehicle bookings from the operations workbook."""

import argparse
import os
import re
import sys
from datetime import date
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT))
SHEET_ID = "1xtvIH4fbO7C-q_BUdBaTuDnPKAwgq694l2k5TxVBxOg"
SOURCES = (
    ("BOX_NAPI", "vehicle_box_schedule", ("work_date", "warehouse", "box_id"),
     ("car_id", "display_plate", "dedicated_email", "booked_email", "box_status")),
    ("FLOTTA_TORZS", "vehicle_fleet_registry", ("car_id",),
     ("display_plate", "warehouse", "status")),
)


def parse_rows(values, keys, fields):
    if not values:
        raise ValueError("Worksheet is empty")
    header, *body = values
    header = [column.strip() for column in header]
    if not set(keys + fields).issubset(header) or len(set(filter(None, header))) != len(list(filter(None, header))):
        raise ValueError("Worksheet headers are missing or duplicated")
    rows = {}
    for number, cells in enumerate(body, 2):
        data = {field: value.strip() for field, value in zip(header, cells) if field}
        if not any(data.values()):
            continue
        key = tuple(data.get(field, "") for field in keys)
        if not all(key) or key in rows:
            raise ValueError(f"Missing or duplicate key at row {number}")
        if "work_date" in keys:
            date.fromisoformat(data["work_date"])
        display_plate = data.get("display_plate", "").partition("(")[0].strip().upper()
        plate = re.sub(r"[\s-]", "", display_plate)
        if not re.fullmatch(r"(?:[A-Z]{3,4}[0-9]{3}|[A-Z]{2}[0-9]{5})", plate):
            plate = None
        rows[key] = (*key, *(data.get(field) or None for field in fields), plate, data)
    if not rows:
        raise ValueError("Worksheet has no rows")
    return list(rows.values())


def persist(snapshots):
    import requests

    url = os.environ["SUPABASE_URL"].rstrip("/")
    key = os.environ["SUPABASE_SERVICE_ROLE_KEY"]
    payload = {
        table: [dict(zip(keys + fields + ("plate_key", "source_data"), row)) for row in rows]
        for table, keys, fields, rows in snapshots
    }
    response = requests.post(
        f"{url}/rest/v1/rpc/import_vehicle_box_snapshot",
        headers={"apikey": key, "Authorization": f"Bearer {key}"},
        json=payload,
        timeout=60,
    )
    if not response.ok:
        error = response.json()
        if error.get("code") == "PGRST202":
            raise RuntimeError("Run sql/vehicle_box_schedule.sql in the Supabase SQL Editor first.")
        raise RuntimeError(f"Supabase import failed (HTTP {response.status_code}, {error.get('code', 'unknown')}).")
    print(response.json(), flush=True)


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--dry-run", action="store_true")
    args = parser.parse_args()
    from google_client import open_spreadsheet

    workbook = open_spreadsheet(SHEET_ID)
    snapshots = []
    for title, table, keys, fields in SOURCES:
        rows = parse_rows(workbook.worksheet(title).get_all_values(), keys, fields)
        snapshots.append((table, keys, fields, rows))
        print(f"{title}: {len(rows)} rows validated", flush=True)
    if not args.dry_run:
        persist(snapshots)
        print("Vehicle bookings and fleet registry imported.", flush=True)


if __name__ == "__main__":
    main()
