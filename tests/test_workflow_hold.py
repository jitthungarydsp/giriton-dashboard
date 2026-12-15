import ast
import importlib.util
import unittest
from datetime import date
from pathlib import Path
from unittest.mock import Mock


class WorkflowHoldTests(unittest.TestCase):
    def test_only_saved_courier_month_hold_blocks_progress(self):
        tree = ast.parse(Path('pwa_api.py').read_text(encoding='utf-8'))
        function = next(node for node in tree.body if isinstance(node, ast.FunctionDef) and node.name == 'require_courier_workflow_unlocked')
        class Blocked(Exception):
            def __init__(self, status_code, detail):
                self.status_code = status_code
        read = Mock(return_value=[])
        spec = importlib.util.spec_from_file_location('workflow_gates', Path('resources/workflow_gates.py'))
        gates = importlib.util.module_from_spec(spec); spec.loader.exec_module(gates)
        namespace = {'date': date, 'Any': object, 'courier_identity': lambda user: ('7147', 'Horváth'), 'supabase_rest': read, 'HTTPException': Blocked, 'active_workflow_gates': gates.active_workflow_gates, 'GLOBAL_GATE_COURIER': gates.GLOBAL_GATE_COURIER}
        exec(compile(ast.fix_missing_locations(ast.Module(body=[function], type_ignores=[])), 'pwa_api.py', 'exec'), namespace)
        check = namespace['require_courier_workflow_unlocked']
        check({}, date(2026, 11, 1))
        self.assertEqual(read.call_args.kwargs['params']['courier_id'], 'in.(7147,__workflow_gate__)')
        self.assertEqual(read.call_args.kwargs['params']['document_month'], 'eq.2026-11-01')
        read.return_value = [{'courier_id': '7147', 'action_key': 'manual_process_hold', 'status': 'done'}]
        with self.assertRaises(Blocked) as error:
            check({}, date(2026, 11, 1))
        self.assertEqual(error.exception.status_code, 409)
        read.return_value = [{'courier_id': '__workflow_gate__', 'action_key': 'manual_gate_invoice_upload', 'status': 'done'}]
        check({}, date(2026, 11, 1), 'summary')
        with self.assertRaises(Blocked):
            check({}, date(2026, 11, 1), 'invoice_upload')
        read.return_value = [{'courier_id': '__workflow_gate__', 'action_key': 'manual_gate_summary', 'status': 'done'}]
        with self.assertRaises(Blocked):
            check({}, date(2026, 11, 1), 'invoice_upload')
        read.return_value = [{'courier_id': '__workflow_gate__', 'action_key': 'manual_gate_invoice_upload', 'status': 'done', 'status_note': '{"unlockAt":"2020-01-01T00:00:00Z"}'}]
        check({}, date(2026, 11, 1), 'invoice_upload')


if __name__ == '__main__':
    unittest.main()
