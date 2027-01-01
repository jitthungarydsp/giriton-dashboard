import os
import ast
import unittest
from datetime import date, datetime, timedelta, timezone
from types import SimpleNamespace
from typing import Any
from pathlib import Path
from unittest.mock import patch

source = (Path(__file__).resolve().parents[1] / 'scripts' / 'sync_courier_hub_performance_ranges.py').read_text(encoding='utf-8')
tree = ast.parse(source)
nodes = [n for n in tree.body if isinstance(n, ast.FunctionDef) and n.name in {'read_courier_refs_for_range', 'endpoint_already_synced'}]
ns = {'Any': Any, 'date': date, 'datetime': datetime, 'timedelta': timedelta, 'timezone': timezone,
      'os': os, 'requests': SimpleNamespace(get=None), 'COURIER_HUB_DSP_ID': 8,
      'supabase_headers': lambda: {}, 'raise_for_response': lambda *_: None,
      'read_courier_refs': None}
exec(compile(ast.Module(body=nodes, type_ignores=[]), 'performance_ranges', 'exec'), ns)
sync = SimpleNamespace(**ns)



class PerformanceRangeRefreshTest(unittest.TestCase):
    def test_cross_month_couriers_are_combined_per_warehouse(self):
        def refs(year, month, *_):
            return ([{'warehouse_id': 2, 'courier_id': 1}, {'warehouse_id': 1, 'courier_id': 2}]
                    if month == 12 else [{'warehouse_id': 2, 'courier_id': 1}, {'warehouse_id': 2, 'courier_id': 3}])
        with patch.dict(ns, {'read_courier_refs': refs}):
            result = sync.read_courier_refs_for_range(date(2026, 12, 3), date(2027, 1, 1), None, None)
        self.assertEqual([(r['warehouse_id'], r['courier_id']) for r in result], [(1, 2), (2, 1), (2, 3)])

    def test_max_age_limits_which_successful_snapshot_is_reused(self):
        class Response:
            status_code = 200
            def json(self): return []
        with patch.dict(os.environ, {'SUPABASE_URL': 'https://example.test'}), \
             patch.object(sync.requests, 'get', return_value=Response()) as get:
            self.assertFalse(sync.endpoint_already_synced('routes', 1, 2, date(2026, 12, 3), date(2026, 12, 9), 1))
        self.assertTrue(get.call_args.kwargs['params']['fetched_at'].startswith('gte.'))
        self.assertEqual(get.call_args.kwargs['params']['status_code'], 'eq.200')


if __name__ == '__main__':
    unittest.main()
