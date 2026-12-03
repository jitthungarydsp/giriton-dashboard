"""Compare courier contact data by Courier ID and fill verified missing data."""

import argparse
import csv
import io
import json
import os
import re
import unicodedata
from collections import Counter, defaultdict
from datetime import datetime, timedelta, timezone
from pathlib import Path
from urllib.parse import urlencode
from urllib.request import Request, urlopen
from zoneinfo import ZoneInfo


USER_SHEET = "https://docs.google.com/spreadsheets/d/1xtvIH4fbO7C-q_BUdBaTuDnPKAwgq694l2k5TxVBxOg/export?format=csv&gid=1737201057"
ORGANIZATION_ID = "f24ea2a1-4ff6-49e0-9f3b-4ef0b6cb3bbc"
COURIER_ID = re.compile(r"[1-9]\d{0,11}")
EMAIL = re.compile(r"[^\s@,;<>]+@[^\s@,;<>]+\.[^\s@,;<>]+")


def clean(value):
    return str(value or "").strip()


def courier_id(row):
    value = clean(row.get("courier_id"))
    return value if COURIER_ID.fullmatch(value) else ""


def email_key(value):
    value = clean(value).casefold()
    return value if EMAIL.fullmatch(value) else ""


def clean_name(value, identifier):
    value = re.sub(rf"\bD?{re.escape(identifier)}\b", "", clean(value), flags=re.I)
    return " ".join(value.split()).strip(" -") if "@" not in value else ""


def name_key(name):
    return "".join(character for character in unicodedata.normalize("NFD", name.casefold())
                   if not unicodedata.combining(character) and character.isalnum())


def phone_key(value):
    digits = re.sub(r"\D", "", clean(value))
    if digits.startswith("0036"):
        digits = digits[2:]
    elif digits.startswith("06"):
        digits = "36" + digits[2:]
    return digits if len(digits) >= 8 else ""


def warehouse_key(value):
    match = re.match(r"BUD[12]\b|BUD[12](?=_)", clean(value).upper())
    return match.group() if match else ""


def user_sheet_rows(text):
    for row in csv.reader(io.StringIO(text)):
        for name_column, email_column in ((0, 3), (6, 7), (10, 11)):
            if name_column >= len(row):
                continue
            name = clean(row[name_column])
            tokens = set(re.findall(r"\bD?([1-9]\d{3,4})\b", name, flags=re.I))
            if len(tokens) == 1:
                identifier = next(iter(tokens))
                yield {"courier_id": identifier, "name": clean_name(name, identifier),
                       "email": row[email_column] if email_column < len(row) else ""}


class Supabase:
    def __init__(self):
        self.base = os.environ["SUPABASE_URL"].rstrip("/")
        key = os.environ["SUPABASE_SERVICE_ROLE_KEY"].strip()
        self.headers = {"apikey": key, "Authorization": "Bearer " + key}

    def request(self, path, params=None, *, method="GET", body=None, prefer=""):
        url = self.base + path + ("?" + urlencode(params) if params else "")
        headers = dict(self.headers)
        if body is not None:
            headers["Content-Type"] = "application/json"
        if prefer:
            headers["Prefer"] = prefer
        data = json.dumps(body).encode() if body is not None else None
        with urlopen(Request(url, data=data, method=method, headers=headers), timeout=25) as response:
            return json.loads(response.read())

    def read_rows(self, table, **params):
        for offset in range(0, 100000, 500):
            page = self.request("/rest/v1/" + table, {**params, "limit": 500, "offset": offset})
            yield from page
            if len(page) < 500:
                return
        raise RuntimeError("A lapozási határ miatt nem teljes a forrás.")

    def stored_portraits(self):
        for offset in range(0, 100000, 500):
            page = self.request("/storage/v1/object/list/pwa-attachments", method="POST",
                                body={"prefix": "hub-courier-portraits", "limit": 500, "offset": offset,
                                      "sortBy": {"column": "name", "order": "asc"}})
            for item in page:
                match = re.fullmatch(r"([1-9]\d{0,11})\.jpg", item.get("name", ""))
                if match and item.get("id"):
                    yield match[1]
            if len(page) < 500:
                return
        raise RuntimeError("A profilképek listája nem teljes.")


def build_report(master, sources, active_ids, portraits, selected):
    registered = {courier_id(row): row for row in master if courier_id(row)}
    by_id = defaultdict(list)
    email_ids = defaultdict(set)
    for source, rows in sources.items():
        for row in rows:
            identifier = courier_id(row)
            if not identifier:
                continue
            by_id[identifier].append((source, row))
            if email := email_key(row.get("email")):
                email_ids[email].add(identifier)
    for identifier, row in registered.items():
        if email := email_key(row.get("email")):
            email_ids[email].add(identifier)
    counts = Counter()
    proposals = []
    issues = {}
    for identifier in sorted(selected or (registered.keys() | by_id.keys() | active_ids), key=int):
        master_row = registered.get(identifier)
        records = by_id[identifier]
        current_email = email_key(master_row.get("email")) if master_row else ""
        names = {name_key(name): name for _, row in records
                 if (name := clean_name(row.get("name"), identifier)) and name_key(name)}
        if master_row and (name := clean_name(master_row.get("courier_name"), identifier)):
            names.setdefault(name_key(name), name)
        emails = {email for _, row in records if (email := email_key(row.get("email")))}
        if current_email:
            emails.add(current_email)
        warehouses = {warehouse for _, row in records if (warehouse := warehouse_key(row.get("warehouse")))}
        phones = {phone for _, row in records if (phone := phone_key(row.get("phone_number")))}
        if master_row:
            if warehouse := warehouse_key(master_row.get("warehouse_name")):
                warehouses.add(warehouse)
            if phone := phone_key(master_row.get("phone_number")):
                phones.add(phone)
        flags = []
        if not master_row:
            flags.append("missing_master")
        if not current_email:
            flags.append("missing_email")
        if len(emails) > 1:
            flags.append("email_conflict")
        if any(len(email_ids[email]) > 1 for email in emails):
            flags.append("shared_email")
        if len(names) > 1:
            flags.append("name_conflict")
        if len(warehouses) > 1:
            flags.append("warehouse_difference")
        if len(phones) > 1:
            flags.append("phone_conflict")
        if (master_row or identifier in active_ids) and portraits is not None and identifier not in portraits:
            flags.append("missing_portrait")
        if flags:
            issues[identifier] = flags
        counts.update(flags)
        if current_email or len(emails)!=1 or len(names)>1 or "shared_email" in flags:
            continue
        email = next(iter(emails))
        if master_row and not clean(master_row.get("email")):
            proposals.append(("email", identifier, email, master_row))
        elif not master_row and selected and identifier in active_ids and len(names)==1:
            proposals.append(("insert", identifier, email, {"courier_name": next(iter(names.values())),
                              "warehouse_name": next(iter(warehouses)) if len(warehouses)==1 else None}))
    return counts, issues, proposals


def apply_proposals(db, proposals):
    saved = Counter()
    for action, identifier, email, row in proposals:
        if action == "email":
            old = row.get("email")
            updated = db.request("/rest/v1/courier_master",
                                 {"courier_id": "eq." + identifier, "email": "is.null" if old is None else "eq." + old,
                                  "select": "courier_id"},
                                 method="PATCH", body={"email": email, "updated_at": datetime.now(timezone.utc).isoformat()},
                                 prefer="return=representation")
        else:
            updated = db.request("/rest/v1/courier_master", {"on_conflict": "courier_id", "select": "courier_id"},
                                 method="POST", body={**row, "courier_id": int(identifier), "email": email, "active": True,
                                                      "organization_id": ORGANIZATION_ID, "dsp_id": "JIT",
                                                      "source_name": "courier_directory_reconciliation"},
                                 prefer="resolution=ignore-duplicates,missing=default,return=representation")
        saved[action] += len(updated)
    return saved


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--apply", action="store_true")
    parser.add_argument("--courier-ids", default="", help="Optional comma-separated Courier IDs. Required to add missing records.")
    parser.add_argument("--report", type=Path, help="Local report with Courier IDs and issue codes.")
    args = parser.parse_args()
    selected = set(filter(None, (item.strip() for item in args.courier_ids.split(","))))
    if any(not COURIER_ID.fullmatch(identifier) for identifier in selected):
        parser.error("Érvénytelen Courier ID.")
    db = Supabase()
    today = datetime.now(ZoneInfo("Europe/Budapest")).date()
    master = list(db.read_rows("courier_master", select="courier_id,courier_name,email,warehouse_name,phone_number", order="courier_id.asc"))
    hub = list(db.read_rows("courier_hub_courier_identity_raw", dsp_id="eq.8",
                            select="courier_id,name_without_identifier,email,warehouse_code,phone_number", order="id.asc"))
    roster = list(db.read_rows("courier_hub_master", dsp_id="eq.8", roster_date=f"gte.{today-timedelta(days=1)}",
                               select="courier_id,courier_name,email,warehouse_code,phone_number", order="roster_date.desc,courier_id.asc,warehouse_id.asc"))
    bookings = list(db.read_rows("courier_hub_shift_bookings_raw", dsp_id="eq.8", active="eq.true",
                                 select="courier_id,courier_name,warehouse_code,email", order="id.asc",
                                 **{"and": f"(work_date.gte.{today},work_date.lt.{today+timedelta(days=30)})"}))
    pwa = list(db.read_rows("pwa_users", active="eq.true", role="eq.user",
                            select="courier_id,username", order="id.asc"))
    with urlopen(USER_SHEET, timeout=25) as response:
        if response.headers.get_content_type() != "text/csv":
            raise RuntimeError("A Felhasználók lap exportja nem olvasható.")
        users = list(user_sheet_rows(response.read().decode("utf-8-sig")))
    if not users:
        raise RuntimeError("A Felhasználók lapon nincsenek egyértelmű Courier ID-k.")
    sources = {
        "Hub azonosítók": [{**row, "name": row["name_without_identifier"], "warehouse": row["warehouse_code"]} for row in hub],
        "Hub futárlista": [{**row, "name": row["courier_name"], "warehouse": row["warehouse_code"]} for row in roster],
        "Hub foglalások": [{**row, "name": row["courier_name"], "warehouse": row["warehouse_code"]} for row in bookings],
        "PWA aktív fiókok": [{**row, "email": row["username"]} for row in pwa],
        "MűszakPro Felhasználók": users,
    }
    active_ids = {courier_id(row) for row in [*bookings,*pwa]} - {""}
    try:
        portraits = set(db.stored_portraits())
    except Exception:
        portraits = None
    counts, issues, proposals = build_report(master,sources,active_ids,portraits,selected)
    saved = apply_proposals(db, proposals) if args.apply else Counter()
    summary = {"sources": {name: len({courier_id(row) for row in rows} - {""}) for name,rows in sources.items()},
               "master": len(master), "issues": dict(counts),
               "eligible": dict(Counter(action for action, *_ in proposals)),
               "saved": dict(saved), "portraits_available": portraits is not None}
    if args.report:
        args.report.write_text(json.dumps({**summary,"couriers":issues},ensure_ascii=False,indent=2),encoding="utf-8")
    print(json.dumps(summary,ensure_ascii=False),flush=True)
    if path := os.environ.get("GITHUB_STEP_SUMMARY"):
        with open(path,"a",encoding="utf-8") as file:
            file.write("## Futártörzs napi ellenőrzése\n\n")
            for label, count in {**summary["sources"], "Futártörzs": len(master),
                                 "Hiányzó törzsrekord": counts["missing_master"], "Hiányzó e-mail": counts["missing_email"],
                                 "Eltérő e-mail": counts["email_conflict"], "Több futárhoz kapcsolt e-mail": counts["shared_email"],
                                 "Névütközés": counts["name_conflict"], "Eltérő raktár": counts["warehouse_difference"],
                                 "Eltérő telefonszám": counts["phone_conflict"], "Mentett e-mail": saved["email"]}.items():
                file.write(f"- {label} · {count}\n")
            file.write(f"- Hiányzó profilkép · {counts['missing_portrait']}\n" if portraits is not None
                       else "- A profilképek tárhelye nem volt ellenőrizhető.\n")


if __name__ == "__main__":
    main()
