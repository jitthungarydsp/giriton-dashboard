import ast
import unittest
from datetime import datetime
from pathlib import Path

source = Path(__file__).resolve().parents[1] / 'scripts/rebuild_verified_settlement_metrics.py'
tree = ast.parse(source.read_text(encoding='utf-8'))
function = next(node for node in tree.body if isinstance(node, ast.FunctionDef) and node.name == 'metrics_unchanged')
namespace = {'datetime': datetime, 'validate': lambda *_: None}
exec(compile(ast.Module(body=[function], type_ignores=[]), str(source), 'exec'), namespace)
unchanged = namespace['metrics_unchanged']


class MetricUnchangedTests(unittest.TestCase):
    def test_only_complete_identical_generation_is_skipped(self):
        summary = {'period_start': '2026-12-01', 'total': 4, 'calculated_at': 'new'}
        details = [{'courier_id': '1', 'amount': 4}]
        old = {'period_start': '2026-12-01', 'total': 4, 'summary_id': 's', 'calculated_at': '2026-12-01T00:00:00+00:00'}
        row = {'courier_id': '1', 'amount': 4, 'summary_id': 's', 'calculated_at': old['calculated_at']}
        self.assertTrue(unchanged(summary, details, [old], [row]))
        self.assertFalse(unchanged(summary, [{'courier_id': '1', 'amount': 5}], [old], [row]))
        self.assertFalse(unchanged(summary, details, [old], [{**row, 'calculated_at': '2026-12-02T00:00:00+00:00'}]))
        self.assertFalse(unchanged(summary, details, [old], []))
