import ast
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
        namespace = {'date': date, 'Any': object, 'courier_identity': lambda user: ('7147', 'Horváth'), 'supabase_rest': read, 'HTTPException': Blocked}
        exec(compile(ast.fix_missing_locations(ast.Module(body=[function], type_ignores=[])), 'pwa_api.py', 'exec'), namespace)
        check = namespace['require_courier_workflow_unlocked']
        check({}, date(2026, 11, 1))
        self.assertEqual(read.call_args.kwargs['params']['courier_id'], 'eq.7147')
        self.assertEqual(read.call_args.kwargs['params']['document_month'], 'eq.2026-11-01')
        read.return_value = [{'status': 'done'}]
        with self.assertRaises(Blocked) as error:
            check({}, date(2026, 11, 1))
        self.assertEqual(error.exception.status_code, 409)


if __name__ == '__main__':
    unittest.main()
