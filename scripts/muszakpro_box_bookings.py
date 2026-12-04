"""Replay the MűszakPro BOX events for a single booking date."""

import csv
from datetime import datetime
from io import StringIO
import re
import unicodedata

import requests

LOG_EXPORT_URL = "https://docs.google.com/spreadsheets/d/1xtvIH4fbO7C-q_BUdBaTuDnPKAwgq694l2k5TxVBxOg/gviz/tq"


def active_box_bookings(rows, work_date):
    latest, deletions = {}, {}
    for row in rows:
        if len(row) < 4:
            continue
        at, user, operation, details = row[:4]
        action = "".join(char for char in unicodedata.normalize("NFD", operation.casefold())
                         if not unicodedata.combining(char)).strip()
        plain_deletion = action in {"torles", "radir torles"}
        if action not in {"foglalas (box)", "torles (box)"} and not plain_deletion:
            continue
        day = re.search(r"D[áa]tum:\s*(20\d{2}-\d{2}-\d{2})", details, re.I)
        warehouse = re.search(r"Rakt[áa]r:\s*(BUD[12])\b", details, re.I)
        shift = re.search(r"M[űu]szak:\s*([^,]+)", details, re.I)
        start = re.search(r"(?<!\d)([01]?\d|2[0-3]):([0-5]\d)(?!\d)", shift[1]) if shift else None
        person = re.search(r"Fut.r:\s*([^\s,)]+@[^\s,)]+)", details, re.I)
        proxy = re.search(r"Proxy:\s*([^\s,)]+@[^\s,)]+)", details, re.I)
        email = (person[1] if person else (proxy[1] if proxy else user) if plain_deletion else "").strip().casefold()
        if not day or day[1] != work_date or not warehouse or not start or "@" not in email:
            continue
        try:
            stamp = datetime.strptime(at.strip(), "%Y.%m.%d. %H:%M:%S")
        except ValueError:
            continue
        key = (warehouse[1].upper(), f"{int(start[1]):02d}:{start[2]}", email)
        if plain_deletion:
            deletions[key] = max(stamp, deletions.get(key, datetime.min))
            continue
        box = re.search(r"Box:\s*(BOX_BUD[12]_\d{8}_\d+)\b", details, re.I)
        if not box:
            continue
        event_key = (key, box[1].upper())
        booked = action == "foglalas (box)"
        previous = latest.get(event_key)
        if previous is None or stamp > previous[0] or stamp == previous[0] and not booked:
            latest[event_key] = (stamp, booked, shift[1].strip())
    return [(warehouse, start, email, text, stamp.isoformat())
            for ((warehouse, start, email), _), (stamp, booked, text) in latest.items()
            if booked and stamp > deletions.get((warehouse, start, email), datetime.min)]


def read_active_box_bookings(work_date):
    query = (f"select A,B,C,D where D contains '{work_date}' and "
             "(C = 'FOGLALÁS (BOX)' or C = 'TÖRLÉS (BOX)' or C = 'TÖRLÉS' or C = 'RADÍR TÖRLÉS')")
    response = requests.get(
        LOG_EXPORT_URL,
        params={"gid": "1961182696", "tqx": "out:csv", "headers": "1", "tq": query},
        timeout=12,
    )
    response.raise_for_status()
    rows = csv.reader(StringIO(response.content.decode("utf-8-sig"), newline=""))
    if next(rows, []) != ["Időpont", "Felhasználó", "Művelet", "Adatok"]:
        raise ValueError("Érvénytelen MűszakPro LOG export.")
    return active_box_bookings(rows, work_date)
