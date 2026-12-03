"""Candidate selection without importing browser/DB dependencies."""
import argparse
import ast
import contextlib
from io import StringIO
from datetime import datetime
import json
import re
import subprocess
import sys
import tempfile
import unittest
from pathlib import Path
from typing import Any
from unittest.mock import Mock, patch


def load_fallback_functions(*names):
    source = Path(__file__).resolve().parents[1] / 'scripts/run_giriton_overlap_fallback.py'
    tree = ast.parse(source.read_text(encoding='utf-8'))
    functions = [node for node in tree.body if isinstance(node, ast.FunctionDef) and node.name in names]
    scope = dict(globals())
    exec(compile(ast.Module(body=functions, type_ignores=[]), str(source), 'exec'), scope)
    return scope


class CandidatesTest(unittest.TestCase):
    def read(self, rows, courier_day=None):
        scope = load_fallback_functions('clean', 'read_candidates')
        with tempfile.TemporaryDirectory() as folder:
            path = Path(folder) / 'failures.json'
            path.write_text(json.dumps(rows), encoding='utf-8')
            return scope['read_candidates'](path, courier_day)

    def row(self, reason, **changes):
        return dict(work_date='2026-11-18', warehouse='BUD1', courier_id=9458,
                    muszakpro_shift_start='07:45:00', hub_slot_from='07:45:00',
                    match_diff_minutes=0, reason=reason, **changes)

    def test_routes_requested_rejections_and_api_errors(self):
        for reason in ['hub_api_rejected_overlap', 'hub_api_rejected_already_assigned',
                       'api_booking_failed HTTPError: 400 Client Error: Bad Request']:
            with self.subTest(reason=reason):
                result = self.read([self.row(reason)])
                self.assertEqual(len(result), 1)
                self.assertEqual(result[0]['reason'], reason)
                self.assertEqual(result[0]['shift_start'], '07:45:00')

    def test_capacity_skips_and_other_rejections_are_not_routed(self):
        for reason in ['no_free_slot block', 'hub_block_not_open block', 'already_booked',
                       'hub_api_rejected_unknown', 'missing_exact_hub_block BUD1 07:45:00']:
            self.assertEqual(self.read([self.row(reason)]), [])

    def test_preserves_exact_match_and_duplicate_guards(self):
        row = self.row('hub_api_rejected_already_assigned')
        self.assertEqual(len(self.read([row, row])), 1)
        self.assertEqual(self.read([{**row, 'hub_slot_from': '08:00:00'}]), [])
        self.assertEqual(self.read([{**row, 'match_diff_minutes': 15}]), [])
        self.assertEqual(self.read([{**row, 'courier_id': ''}]), [])

    def test_courier_day_only_routes_exact_failed_shifts_for_the_selected_courier(self):
        row = self.row('no_free_slot block')
        missing = {**row, 'muszakpro_shift_start': '08:45:00', 'hub_slot_from': '',
                   'reason': 'missing_exact_hub_block BUD1 08:45:00'}
        result = self.read([row, row, missing, {**row, 'work_date': '2026-11-19'},
                            {**row, 'courier_id': 1234}, {**row, 'reason': 'already_booked'},
                            {**row, 'hub_slot_from': '07:50:00'}], ('2026-11-18', '9458'))
        self.assertEqual([item['shift_start'] for item in result], ['07:45:00', '08:45:00'])


class SheetRetryTest(unittest.TestCase):
    def test_selects_an_exact_sheet_identity_and_rejects_conflicts(self):
        scope = load_fallback_functions('clean', 'sheet_courier_id', 'sheet_name_index', 'sheet_courier_name')
        scope['user_sheet_names'] = lambda: scope['sheet_name_index']([
            ('Example 9808 Courier', 'courier@example.test'),
            ('Different 9458 Courier', 'other@example.test'),
            ('Conflicting 9458 Courier', 'another@example.test'),
            ('Courier Without ID', 'standalone@example.test'),
        ])
        lookup = scope['sheet_courier_name']
        self.assertEqual(lookup('9808', ''), 'Example 9808 Courier')
        self.assertEqual(lookup('9808', 'COURIER@example.test'), 'Example 9808 Courier')
        self.assertEqual(lookup('9808', 'other@example.test'), '')
        self.assertEqual(lookup('0912', 'other@example.test'), '')
        self.assertEqual(lookup('9458', ''), '')
        self.assertEqual(lookup('', 'standalone@example.test'), 'Courier Without ID')

    def test_restarts_giriton_only_after_the_courier_not_found_marker(self):
        for marker in ('GIRITON_UIDL_COURIER_NOT_FOUND', 'GIRITON_UIDL_FAST_BOOK_ERROR=network error'):
            with self.subTest(marker=marker), tempfile.TemporaryDirectory() as folder:
                scope = load_fallback_functions('main', 'run_giriton', 'fallback_error')
                candidate = dict(date='2026-12-17', warehouse='BUD2', shift_start='09:30',
                                 courier_id='9808', courier_name='Short Name', email='', serial='12/17_9808_BUD2_09:30')
                scope.update(read_candidates=lambda path: [candidate], enrich_candidates_from_hub_identity=lambda rows: 0,
                             read_sheet_fallback_candidates=lambda path: [], sheet_courier_name=lambda courier_id, email: 'Full 9808 Name',
                             persist_fallback_result=lambda row, error, dry_run: 'TEST')
                args = ['fallback', '--input', 'failures.json', '--output-dir', folder, '--trace-dir', folder]
                first = subprocess.CompletedProcess([], 1, '', marker+'\n')
                second = subprocess.CompletedProcess([], 0, '', '')
                with patch.object(sys, 'argv', args), patch.object(subprocess, 'run', side_effect=[first, second]) as run:
                    with contextlib.redirect_stdout(StringIO()), contextlib.redirect_stderr(StringIO()):
                        self.assertEqual(scope['main'](), 0)
                result = json.loads((Path(folder) / 'summary.json').read_text(encoding='utf-8'))['results'][0]
                if marker == 'GIRITON_UIDL_COURIER_NOT_FOUND':
                    self.assertEqual(run.call_count, 2)
                    original, retry = [call.args[0] for call in run.call_args_list]
                    expected = original.copy()
                    expected[expected.index('--courier-name') + 1] = 'Full 9808 Name'
                    self.assertEqual(retry, expected + ['--exact-courier-name'])
                    self.assertEqual(result['status'], 'success')
                    self.assertTrue(result['sheet_name_retry'])
                else:
                    self.assertEqual(run.call_count, 1)
                    self.assertEqual(result['status'], 'failed')

    def test_targeted_retry_requires_failed_lookup_and_active_unbooked_shift(self):
        scope = load_fallback_functions('clean', 'retry_candidates')
        date = '2026-12-17'
        def candidate(hour):
            return dict(date=date, warehouse='BUD2', shift_start=f'{hour}:30:00',
                        courier_id='9808', email='', serial=f'serial-{hour}')
        def records(hours, clock, warehouse_field='warehouse'):
            return [{'work_date': date, 'courier_id': 9808, warehouse_field: 'BUD2',
                     clock: f'BUD2_{hour}:30'} for hour in hours]
        def read(url, *, params, **kwargs):
            table = url.rsplit('/', 1)[-1]
            if params.get('status') == 'eq.GIRITON_FAILED':
                self.assertIn('nem adott talalatot', params['message'])
                data = records([9, 10, 11, 12], 'shift_start')
            elif table == 'raw_muszakpro_bookings':
                data = records([9, 10, 11, 13], 'shift_text')
            elif table == 'courier_hub_shift_bookings_raw':
                data = records([10], 'slot_from', 'warehouse_code')
            elif table == 'giriton_shifts_raw':
                data = records([11], 'start_time')
            else:
                data = []
            return Mock(**{'json.return_value': data})
        scope.update(requests=Mock(get=read), get_supabase_config=lambda: ('https://test', 'test'),
                     sheet_courier_name=lambda courier_id, email: 'Full 9808 Name')
        candidates = [candidate(i) for i in range(9, 14)] + [candidate(9)]
        with contextlib.redirect_stdout(StringIO()):
            result = scope['retry_candidates'](candidates, '2026-12-02T00:00:00+01:00')
        self.assertEqual(result, [{**candidate(9), 'courier_name': 'Full 9808 Name', 'sheet_name_retry': True}])


if __name__ == '__main__':
    unittest.main()
