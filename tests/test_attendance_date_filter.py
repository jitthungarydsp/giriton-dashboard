import ast
import unittest
from datetime import date
from pathlib import Path
from typing import Any

source = Path(__file__).resolve().parents[1] / 'pwa_api.py'
tree = ast.parse(source.read_text(encoding='utf-8'))
function = next(node for node in tree.body if isinstance(node, ast.FunctionDef) and node.name == 'read_giriton_attendance_login_rows')
calls = []
def read(table, **kwargs):
    calls.append((table, kwargs))
    return [{'work_date': '2026-11-30'}, {'work_date': '2026-12-01'}]
namespace = {'date': date, 'Any': Any, 'optional_supabase_rows_paged': read}
exec(compile(ast.Module(body=[function], type_ignores=[]), str(source), 'exec'), namespace)


class AttendanceDateFilterTest(unittest.TestCase):
    def test_range_is_bounded_in_database_and_response(self):
        rows = namespace['read_giriton_attendance_login_rows'](date(2026, 11, 1), date(2026, 11, 30))
        self.assertEqual(calls[-1][1]['params']['and'], '(work_date.gte.2026-11-01,work_date.lte.2026-11-30)')
        self.assertEqual(rows, [{'work_date': '2026-11-30'}])

    def test_single_day_uses_equality(self):
        namespace['read_giriton_attendance_login_rows'](date(2026, 11, 30), date(2026, 11, 30))
        self.assertEqual(calls[-1][1]['params']['work_date'], 'eq.2026-11-30')
