import unittest
from types import SimpleNamespace
from resources.hub_pwa_finance import load_hub_finance,hub_financial_breakdown

class HubPwaFinance(unittest.TestCase):
 def payload(self):
  return {'source':'excel','phase':'hidden','row':{'source':'Excel','courierId':'6909','baseFeeHuf':10000,'vehicleUsageFeeHuf':5000,'finalAmountHuf':7300,'tipHuf':1000,'bonus':1000,'malus':200,'activeAdvanceHuf':0,'deviceFeeHuf':300,'otherEffectHuf':0,'usageDetails':{'vehicle':[{'label':'ABC123','quantity':2,'unit':'túra','amount':-5000}],'device':[{'label':'Mobiltelefon','quantity':1,'unit':'nap','amount':-300}]},'adjustments':[{'category':'bonus','amount':1000,'note':'Új bónusz'}]}}
 def test_hidden_has_no_financial_values(self):
  def get(*args,**kwargs):return SimpleNamespace(status_code=200,json=self.payload)
  hidden=load_hub_finance('https://hub.test','secret','2026-11','6909',get)
  self.assertFalse(hidden['available']);self.assertEqual(hidden['cards'],[]);self.assertIsNone(hidden['totalPayableHuf'])
  preview=load_hub_finance('https://hub.test','secret','2026-11','6909',get,preview=True)
  self.assertTrue(preview['available']);self.assertEqual(preview['totalPayableHuf'],7300)
 def test_live_updates_details_and_unknown_values(self):
  payload=self.payload();first=hub_financial_breakdown(payload,'2026-11','6909')
  cards={c['key']:c for c in first['cards']}
  self.assertEqual(cards['vehicle_fee']['amountHuf'],-5000)
  self.assertIn('2 túra',cards['vehicle_fee']['items'][0]['note'])
  self.assertIn('1 nap',cards['device_fee']['items'][0]['note'])
  self.assertTrue(cards['loyalty_bonus']['unavailable'])
  payload['row']['finalAmountHuf']=8300;payload['row']['bonus']=2000
  second=hub_financial_breakdown(payload,'2026-11','6909')
  self.assertEqual(second['totalPayableHuf'],8300);self.assertNotEqual(first['hubFingerprint'],second['hubFingerprint'])
 def test_identity_and_upstream_failure(self):
  with self.assertRaises(ValueError):hub_financial_breakdown(self.payload(),'2026-11','7000')
  with self.assertRaises(ValueError):load_hub_finance('https://hub.test','secret','2026-11','6909',lambda *a,**k:SimpleNamespace(status_code=503))
