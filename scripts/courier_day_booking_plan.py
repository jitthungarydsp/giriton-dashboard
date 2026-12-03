"""Validate the approved shift list without loading booking clients."""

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
