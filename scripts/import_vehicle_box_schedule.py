"""Import fleet and daily vehicle bookings from the operations workbook."""

import argparse
import os
import re
import sys
from contextlib import closing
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
    import psycopg2
    from psycopg2.extras import Json, execute_values

    dsn = os.getenv("DATABASE_URL") or os.getenv("SUPABASE_DB_URL")
    if not dsn:
        raise RuntimeError("DATABASE_URL or SUPABASE_DB_URL is required")
    with closing(psycopg2.connect(dsn, connect_timeout=15)) as conn, conn, conn.cursor() as cursor:
        cursor.execute("select pg_advisory_xact_lock(hashtext('daily-vehicle-box-import'))")
        cursor.execute(Path(ROOT / "sql/vehicle_box_schedule.sql").read_text(encoding="utf-8-sig"))
        for table, keys, fields, rows in snapshots:
            columns = keys + fields + ("plate_key", "source_data")
            assignments = ", ".join(f"{field} = excluded.{field}" for field in columns if field not in keys)
            template = "(" + ", ".join(["%s"] * len(columns)) + ", now(), true)"
            execute_values(
                cursor,
                f"insert into public.{table} ({', '.join(columns)}, last_seen_at, is_current) values %s "
                f"on conflict ({', '.join(keys)}) do update set {assignments}, last_seen_at = now(), is_current = true",
                [(*row[:-1], Json(row[-1])) for row in rows],
                template=template,
            )
            cursor.execute(f"update public.{table} set is_current = false where is_current and last_seen_at < now()")
        cursor.execute("notify pgrst, 'reload schema'")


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
