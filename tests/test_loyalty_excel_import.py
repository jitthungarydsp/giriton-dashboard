import importlib.util
from io import BytesIO
from pathlib import Path
import unittest

from openpyxl import Workbook


spec = importlib.util.spec_from_file_location(
    'loyalty_excel_import', Path(__file__).parents[1] / 'resources' / 'loyalty_excel_import.py'
)
module = importlib.util.module_from_spec(spec)
spec.loader.exec_module(module)


def workbook(formula='=G5-H5'):
    book = Workbook()
    sheet = book.active
    sheet.title = 'Futár Előfoglalások (2026.11)'
    sheet['A1'] = '2026. NOVEMBERI ELŐFOGLALÁSOK'
    sheet['I4'] = 'NETTÓ MEGMARADT ELŐFOGLALÁS (db)'
    for cell, value in {'A5': 1, 'B5': 'test@example.com', 'C5': 'Futár',
                        'D5': 'D9136', 'E5': 65, 'F5': 1, 'G5': '=E5+F5',
                        'H5': 2, 'I5': formula}.items():
        sheet[cell] = value
    result = BytesIO()
    book.save(result)
    result.seek(0)
    return result


class BookingWorkbookTest(unittest.TestCase):
    def test_formula_without_cached_value(self):
        rows, errors = module.read_booking_workbook(workbook())
        self.assertEqual(errors, [])
        self.assertEqual(rows[0]['advance_bookings'], 64)
        self.assertEqual(rows[0]['courier_id'], '9136')
        self.assertEqual(rows[0]['period_start'], '2026-11-01')

    def test_unsupported_formula_is_reported(self):
        rows, errors = module.read_booking_workbook(workbook('=SUM(E5:F5)'))
        self.assertEqual(rows, [])
        self.assertEqual(len(errors), 1)


if __name__ == '__main__':
    unittest.main()
