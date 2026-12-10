"""Workbook sheet eligibility for settlement calculation."""
import re


def excluded_from_settlement(sheet_name: object) -> bool:
    return bool(re.search(r"(?:^|[\W_])no(?:$|[\W_])", str(sheet_name or ""), re.IGNORECASE))


def settlement_bonus_card_label(label: str, period_start: object) -> str:
    if label == "Szerződésen kívüli bónusz" and str(period_start or "")[:7] >= "2026-11":
        return "Cím alapú bónusz"
    return label
