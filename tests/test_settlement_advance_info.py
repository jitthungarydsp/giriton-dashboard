import unittest
from datetime import date
import importlib.util
from pathlib import Path
spec = importlib.util.spec_from_file_location('advance_info', Path(__file__).parents[1] / 'resources' / 'settlement_advance_info.py')
module = importlib.util.module_from_spec(spec)
spec.loader.exec_module(module)
add_settlement_advance_info = module.add_settlement_advance_info


class AdvanceInfoTest(unittest.TestCase):
    def test_december_deduplicates_and_preserves_payable(self):
        def read(_method, table, **kwargs):
            self.assertEqual(kwargs['params']['courier_id'], 'eq.7644')
            if table.endswith('_plan'):
                return [{'id':'p', 'status':'open', 'requested_amount_huf':300000, 'start_date':'2026-12-01'}]
            return [{'id':'r', 'plan_id':'p', 'status':'paid', 'requested_amount_huf':300000}, {'id':'u', 'plan_id':None, 'status':'paid', 'requested_amount_huf':10000}]
        result=add_settlement_advance_info({'available':True,'totalPayableHuf':500000,'cards':[{'key':'base'}]}, date(2026,12,1),'7644',read)
        self.assertEqual(result['totalPayableHuf'],500000)
        self.assertEqual(result['cards'][1]['amountHuf'],310000)
        self.assertTrue(result['cards'][1]['excludeFromTotal'])

    def test_november_untouched_and_unavailable_is_not_zero(self):
        def fail(*args, **kwargs): raise RuntimeError('unavailable')
        result={'available':True,'totalPayableHuf':0,'cards':[]}
        self.assertEqual(add_settlement_advance_info(result,date(2026,11,1),'1',fail)['cards'],[])
        card=add_settlement_advance_info(result,date(2027,1,1),'1',fail)['cards'][0]
        self.assertTrue(card['unavailable'])
        self.assertIsNone(card['amountHuf'])


if __name__ == '__main__': unittest.main()
