import ast
import unittest
from pathlib import Path
from typing import Any

path = Path(__file__).resolve().parents[1] / 'pwa_api.py'
tree = ast.parse(path.read_text(encoding='utf-8'))
function = next(node for node in tree.body if isinstance(node, ast.FunctionDef) and node.name == 'acceptance_financial_sections')
namespace = {'Any': Any}
exec(compile(ast.Module(body=[function], type_ignores=[]), str(path), 'exec'), namespace)
sections = namespace['acceptance_financial_sections']


class FinancialSectionsTest(unittest.TestCase):
    def test_income_and_tip_are_separate_and_expenses_are_excluded(self):
        cards = [
            {'key': 'base', 'amountHuf': 125000}, {'key': 'tip', 'amountHuf': 42250},
            {'key': 'vehicle_fee', 'amountHuf': -75000}, {'key': 'device_fee', 'amountHuf': -3900},
            {'key': 'deductions', 'amountHuf': -78900}, {'key': 'payable', 'amountHuf': 166350},
            {'key': 'bonus_malus', 'amountHuf': -2000}, {'key': 'malus', 'amountHuf': -2000},
        ]
        groups = dict(sections({'cards': cards}))
        self.assertEqual([c['key'] for c in groups['Bevételi tételek']], ['base'])
        self.assertEqual([c['key'] for c in groups['Borravaló']], ['tip'])
        self.assertNotIn('Kiadási tételek', groups)

    def test_only_deductions_do_not_appear(self):
        groups = dict(sections({'cards': [{'key': 'deductions', 'amountHuf': -10}]}))
        self.assertEqual(groups['Bevételi tételek'], [])
        self.assertEqual(groups['Borravaló'], [])
