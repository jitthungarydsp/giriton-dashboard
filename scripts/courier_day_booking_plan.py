"""Validate the approved shift list without loading booking clients."""

from datetime import date
import re


def approved_shift_plan(value):
    shifts = value.split(",")
    plan = {}
    if len(shifts) > 100:
        raise SystemExit("Legfeljebb 100 jóváhagyott műszak küldhető be.")
    for shift in shifts:
        match = re.fullmatch(r"(BUD[12])@((?:[01][0-9]|2[0-3]):[0-5][0-9])@(0|[1-9][0-9]{0,14})", shift)
        if not match or match.group(1, 2) in plan:
            raise SystemExit("Érvénytelen vagy ismétlődő műszak a jóváhagyott listában.")
        plan[match.group(1, 2)] = int(match.group(3))
    return plan


def approved_cart(entries):
    if not isinstance(entries, list) or not 1 <= len(entries) <= 10:
        raise SystemExit("A kosárba 1–10 futárnap tehető.")
    seen = set()
    total = 0
    for entry in entries:
        if not isinstance(entry, dict) or set(entry) != {"work_date", "courier_id", "approved_shifts"}:
            raise SystemExit("Érvénytelen kosártétel.")
        day, courier, shifts = (entry[key] for key in ("work_date", "courier_id", "approved_shifts"))
        if (not all(isinstance(value, str) for value in (day, courier, shifts))
                or not re.fullmatch(r"20[0-9]{2}-[0-9]{2}-[0-9]{2}", day)
                or not re.fullmatch(r"[1-9][0-9]{0,11}", courier)):
            raise SystemExit("A kosár minden tételéhez érvényes nap és Courier ID szükséges.")
        try:
            date.fromisoformat(day)
        except ValueError:
            raise SystemExit("Érvénytelen nap a kosárban.") from None
        if (day, courier) in seen:
            raise SystemExit("Egy futár napja csak egyszer szerepelhet a kosárban.")
        seen.add((day, courier))
        total += len(approved_shift_plan(shifts))
    if total > 100:
        raise SystemExit("A kosárból legfeljebb 100 műszak küldhető be.")
    return entries
