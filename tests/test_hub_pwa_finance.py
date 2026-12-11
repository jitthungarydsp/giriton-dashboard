import unittest
from pathlib import Path
from types import SimpleNamespace
from resources.hub_pwa_finance import hub_financial_breakdown,unavailable

class HubPwaFinance(unittest.TestCase):
 def test_published_manual_items_are_detailed_without_double_counting(self):
  payload=self.payload();row=payload['row'];row['baseFeeHuf']=10500;row['vehicleUsageFeeHuf']=5200;row['finalAmountHuf']=7600
  row['manualCardItems']=[{'id':'one','key':'base','label':'Pótdíj','amount':500,'note':'Érvényes: november'}, {'id':'two','key':'vehicle_fee','label':'Autó korrekció','amount':-200,'note':'Érvényes: november'}]
  cards={c['key']:c for c in hub_financial_breakdown(payload,'2026-11','6909')['cards']}
  self.assertEqual(sum(r['amountHuf'] or 0 for r in cards['base']['items']),10500)
  self.assertEqual(sum(r['amountHuf'] or 0 for r in cards['vehicle_fee']['items']),-5200)
  self.assertEqual(sum(r['amountHuf'] or 0 for r in cards['payable']['items']),7600)
  self.assertEqual(cards['vehicle_fee']['items'][-1]['label'],'Autó korrekció')
 def payload(self):
  return {'source':'excel','phase':'hidden','row':{'source':'Excel','courierId':'6909','baseFeeHuf':10000,'vehicleUsageFeeHuf':5000,'finalAmountHuf':7300,'tipHuf':1000,'bonus':1000,'malus':200,'activeAdvanceHuf':0,'deviceFeeHuf':300,'otherEffectHuf':0,'usageDetails':{'vehicle':[{'label':'ABC123','quantity':2,'unit':'túra','amount':-5000}],'device':[{'label':'Mobiltelefon','quantity':1,'unit':'nap','amount':-300}]},'adjustments':[{'category':'bonus','amount':1000,'note':'Új bónusz'}]}}
 def test_hidden_has_no_financial_values(self):
  hidden=unavailable('2026-11','Még rejtett')
  self.assertFalse(hidden['available']);self.assertEqual(hidden['cards'],[]);self.assertIsNone(hidden['totalPayableHuf'])
  saved=hub_financial_breakdown(self.payload(),'2026-11','6909')
  self.assertTrue(saved['available']);self.assertEqual(saved['totalPayableHuf'],7300)
 def test_live_updates_details_and_unknown_values(self):
  payload=self.payload();first=hub_financial_breakdown(payload,'2026-11','6909')
  cards={c['key']:c for c in first['cards']}
  self.assertEqual(cards['vehicle_fee']['amountHuf'],-5000)
  self.assertEqual(cards['address_bonus_kifli']['label'],'Cím alapú bónusz')
  self.assertEqual(cards['vehicle_fee']['items'][0]['label'],'ABC123')
  self.assertEqual(cards['vehicle_fee']['items'][0]['quantity'],2)
  self.assertEqual(cards['device_fee']['items'][0]['unit'],'nap')
  self.assertIn('2 túra',cards['vehicle_fee']['items'][0]['note'])
  self.assertIn('1 nap',cards['device_fee']['items'][0]['note'])
  self.assertTrue(cards['loyalty_bonus']['unavailable'])
  payload['row']['finalAmountHuf']=8300;payload['row']['bonus']=2000
  second=hub_financial_breakdown(payload,'2026-11','6909')
  self.assertEqual(second['totalPayableHuf'],8300);self.assertNotEqual(first['hubFingerprint'],second['hubFingerprint'])
 def test_identity_and_upstream_failure(self):
  with self.assertRaises(ValueError):hub_financial_breakdown(self.payload(),'2026-11','7000')


 def test_pwa_reads_saved_snapshot_without_live_http(self):
  import ast
  from datetime import date
  tree=ast.parse(Path('pwa_api.py').read_text(encoding='utf8'))
  fn=next(node for node in tree.body if isinstance(node,ast.FunctionDef) and node.name=='build_financial_breakdown_from_snapshot')
  namespace={'Any':object,'date':date,'courier_identity':lambda user:(user['courierId'],'Test')}
  exec(compile(ast.Module(body=[fn],type_ignores=[]),'pwa_api.py','exec'),namespace)
  payload=self.payload()
  snapshot={'source':'hub_finance','id':'saved-version','version':2,'metadata':{'hub_row':payload['row'],'file_name':'Hub.xlsx'},'session_id':'HUB_ONLY'}
  result=namespace[fn.name]({'courierId':'6909'},date(2026,11,1),snapshot)
  self.assertEqual(result['totalPayableHuf'],7300);self.assertEqual(result['snapshotId'],'saved-version');self.assertEqual(result['snapshotVersion'],2)
  self.assertEqual(result['source'],'settlement.courier_finance_snapshot')
