import ast,unittest
from datetime import date
from pathlib import Path
from typing import Any

class HubPublishedMonth(unittest.TestCase):
 def test_individual_published_month_can_be_opened_without_devtest_session(self):
  tree=ast.parse(Path('pwa_api.py').read_text(encoding='utf8'))
  node=next(n for n in tree.body if isinstance(n,ast.FunctionDef) and n.name=='workflow_month_allowed_for_user')
  ns={'Any':Any,'date':date,'can_view_financial_amounts':lambda user:False,'is_unrestricted_legacy_settlement_month':lambda month:False,
      'read_hub_finance_config':lambda courier,month:{'source_mode':'excel','visibility_mode':'settlement_only'} if courier=='7644' else {},
      'courier_identity':lambda user:(user['courierId'],''),'visible_mobile_settlement_month_keys':lambda:[],'salary_advance_month_options':lambda user:[]}
  exec(compile(ast.Module(body=[node],type_ignores=[]),'pwa_api.py','exec'),ns)
  self.assertTrue(ns[node.name]({'courierId':'7644'},date(2026,11,1)))
  self.assertFalse(ns[node.name]({'courierId':'6909'},date(2026,11,1)))
