"""Read retained advance bookings from the courier workbook's I column."""
from __future__ import annotations

import re

from openpyxl import load_workbook
from openpyxl.utils import get_column_letter


def _number(value):
    if isinstance(value, bool) or not isinstance(value, (int, float)) or int(value) != value or value < 0:
        raise ValueError("A foglalásszám nemnegatív egész szám legyen.")
    return int(value)


def _cell_value(sheet, cached, row, column, visiting=None):
    """Use Excel's saved result or resolve simple same-row addition/subtraction.

    Never evaluate arbitrary workbook formulas as Python code.
    """
    value = cached.cell(row, column).value
    if value is not None:
        return _number(value)
    value = sheet.cell(row, column).value
    if not isinstance(value, str) or not value.startswith('='):
        return _number(value)
    visiting = set(visiting or ())
    if column in visiting:
        raise ValueError("Körkörös Excel-képlet.")
    visiting.add(column)
    expr = value[1:].replace(' ', '').upper()
    if not re.fullmatch(r'[A-Z]+\d+(?:[+-][A-Z]+\d+)*', expr):
        raise ValueError("A képletet Excelben újra kell számolni és menteni.")
    terms = re.findall(r'([+-]?)([A-Z]+)(\d+)', expr)
    total = 0
    for sign, letters, source_row in terms:
        if int(source_row) != row:
            raise ValueError("A képlet másik sorra hivatkozik.")
        col = 0
        for ch in letters:
            col = col * 26 + ord(ch) - 64
        part = _cell_value(sheet, cached, row, col, visiting)
        total += -part if sign == '-' else part
    return _number(total)


def read_booking_workbook(file_obj):
    """Return preview rows and row-specific problems, without writing data."""
    file_obj.seek(0)
    formulas = load_workbook(file_obj, data_only=False, read_only=False)
    file_obj.seek(0)
    cached = load_workbook(file_obj, data_only=True, read_only=False)
    names = [name for name in formulas.sheetnames if name.startswith('Futár Előfoglalások')]
    if len(names) != 1:
        raise ValueError('Nem található egyértelmű Futár Előfoglalások munkalap.')
    sheet, saved = formulas[names[0]], cached[names[0]]
    title = str(sheet.cell(1, 1).value or '')
    match = re.search(r'(20\d{2})\.(\d{2})', names[0])
    if not match or not 1 <= int(match.group(2)) <= 12:
        raise ValueError('A munkalap nevéből nem állapítható meg a hónap.')
    month = f'{match.group(1)}-{match.group(2)}-01'
    if 'ELŐFOGLAL' not in title.upper() or 'NETTÓ' not in str(sheet.cell(4, 9).value or '').upper():
        raise ValueError('Az I oszlop nem a várt nettó előfoglalási oszlop.')
    rows, errors = [], []
    for row in range(5, sheet.max_row + 1):
        if not isinstance(sheet.cell(row, 1).value, int):
            continue
        raw_id = str(sheet.cell(row, 4).value or '').strip()
        match_id = re.fullmatch(r'[Dd]?(\d+)', raw_id)
        try:
            amount = _cell_value(sheet, saved, row, 9)
        except ValueError as exc:
            errors.append(f'{row}. sor, I oszlop: {exc}')
            continue
        rows.append({'source_row': row, 'period_start': month,
                     'courier_id': match_id.group(1) if match_id else None,
                     'courier_name': str(sheet.cell(row, 3).value or '').strip(),
                     'email': str(sheet.cell(row, 2).value or '').strip(),
                     'advance_bookings': amount,
                     'review_status': str(sheet.cell(row, 17).value or '').strip()})
    return rows, errors
