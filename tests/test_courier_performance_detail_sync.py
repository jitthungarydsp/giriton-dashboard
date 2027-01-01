import ast
import unittest
from datetime import date, timedelta
from pathlib import Path


class PerformanceDetailSyncTests(unittest.TestCase):
    def test_snapshot_dates_include_today_and_previous_sundays_without_duplicates(self):
        source = Path('scripts/sync_courier_performance_details.py').read_text(encoding='utf-8-sig')
        tree = ast.parse(source)
        node = next(n for n in tree.body if isinstance(n, ast.FunctionDef) and n.name == 'snapshot_dates')
        module = ast.Module(body=[node], type_ignores=[])
        ns = {'date': date, 'timedelta': timedelta}
        exec(compile(ast.fix_missing_locations(module), '<snapshot_dates>', 'exec'), ns)
        actual = ns['snapshot_dates'](date(2027, 1, 1), 2)
        self.assertEqual(actual, [date(2026, 12, 20), date(2026, 12, 27), date(2027, 1, 1)])
        self.assertEqual(ns['snapshot_dates'](date(2026, 12, 27), 1), [date(2026, 12, 27)])


if __name__ == '__main__':
    unittest.main()
