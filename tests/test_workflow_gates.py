import importlib.util
import json
import unittest
from datetime import datetime, timezone
from pathlib import Path

spec = importlib.util.spec_from_file_location('workflow_gates', Path('resources/workflow_gates.py'))
module = importlib.util.module_from_spec(spec)
spec.loader.exec_module(module)


class WorkflowGatesTest(unittest.TestCase):
    def test_scheduled_release_is_exact_and_independent_per_gate(self):
        rows = [
            {'action_key': 'manual_gate_summary', 'status': 'done', 'status_note': json.dumps({'unlockAt': '2026-12-16T00:00:00+01:00'})},
            {'action_key': 'manual_gate_invoice_upload', 'status': 'done', 'status_note': ''},
        ]
        before = module.active_workflow_gates(rows, now=datetime(2026, 12, 15, 22, 59, tzinfo=timezone.utc))
        self.assertTrue(before['summary']['locked'])
        self.assertFalse(before['invoice_manage']['locked'])
        self.assertTrue(before['invoice_upload']['locked'])
        after = module.active_workflow_gates(rows, now=datetime(2026, 12, 15, 23, 0, tzinfo=timezone.utc))
        self.assertFalse(after['summary']['locked'])
        self.assertTrue(after['invoice_upload']['locked'])

    def test_invalid_date_remains_locked(self):
        rows = [{'action_key': 'manual_gate_summary', 'status': 'done', 'status_note': '{"unlockAt":"invalid"}'}]
        self.assertTrue(module.active_workflow_gates(rows)['summary']['locked'])


if __name__ == '__main__':
    unittest.main()
