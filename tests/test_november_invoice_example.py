import importlib.util
import unittest
from pathlib import Path

spec = importlib.util.spec_from_file_location('november_invoice_example', Path('resources/november_invoice_example.py'))
module = importlib.util.module_from_spec(spec)
spec.loader.exec_module(module)


class NovemberInvoiceExampleTests(unittest.TestCase):
    def test_income_is_used_without_expenses_or_duplicate_totals(self):
        calls = []
        def build(profile, amounts):
            calls.append((profile, amounts))
            service = amounts['payable'] - amounts['tip']
            gross = round(service * 1.27) if profile['vat_status'] == 'ÁFÁS' else service
            return {'rows': [{'key': 'transfer_service', 'grossHuf': gross}, {'key': 'tip', 'grossHuf': amounts['tip']}],
                    'finalTotalHuf': gross + amounts['tip'], 'transferServiceHuf': service, 'tipHuf': amounts['tip']}
        cards = [{'key': key, 'amountHuf': amount} for key, amount in [
            ('base', 100000), ('tip', 10000), ('delay_bonus', 2000), ('bonus', 3000),
            ('vehicle_fee', -40000), ('salary_advance', -20000), ('payable', 55000), ('bonus_malus', 3000)]]
        financial = {'hubPublished': True, 'month': '2026-11', 'cards': cards}
        result = module.november_income_invoice({'available': True, 'taxMode': 'aam', 'finalTotalHuf': 55000}, financial, build)
        self.assertEqual(calls[-1][1], {'payable': 115000, 'tip': 10000, 'cash': 0})
        self.assertEqual(result['finalTotalHuf'], 115000)
        vat = module.november_income_invoice({'available': True, 'taxMode': 'vat'}, financial, build)
        self.assertEqual(vat['finalTotalHuf'], 143350)

    def test_other_months_and_missing_income(self):
        tig = {'available': True, 'finalTotalHuf': 123}
        self.assertIs(module.november_income_invoice(tig, {'hubPublished': True, 'month': '2026-10'}, None), tig)
        missing = module.november_income_invoice(tig, {'hubPublished': True, 'month': '2026-11', 'cards': []}, None)
        self.assertFalse(missing['available'])


if __name__ == '__main__':
    unittest.main()
