import importlib.util
import pathlib
import unittest
from unittest.mock import Mock
spec=importlib.util.spec_from_file_location('notice_module',pathlib.Path(__file__).parents[1]/'resources'/'hub_courier_email.py')
mod=importlib.util.module_from_spec(spec);spec.loader.exec_module(mod)
class PaymentNoticeTest(unittest.TestCase):
 def data(self):
  return {'notice_version':1,'invoice_number':'BE-1','company_invoice_numbers':['KI-1','KI-2'], 'income_huf':10000,'expense_huf':2000,'payable_huf':8000,'month':'2026-11','payment_date':'2026-12-18'}
 def test_valid(self):
  subject,body=mod.payment_notice(self.data());self.assertIn('KI-1, KI-2',body);self.assertNotIn('8 000 Ft',body);self.assertIn('10 000 Ft',body);self.assertIn('2 000 Ft',body);self.assertIn('BE-1',body)
 def test_missing_data_or_wrong_sum(self):
  for change in ({'company_invoice_numbers':[]},{'payable_huf':3},{'invoice_number':''}):
   with self.assertRaises(ValueError):mod.payment_notice({**self.data(),**change})
 def test_efo_notice_without_invoices(self):
  data={**self.data(), 'efo_invoice_exempt':True, 'invoice_number':'', 'company_invoice_numbers':[]}
  _,body=mod.payment_notice(data)
  self.assertIn('EFO esetén nem szükséges',body)
  self.assertIn('Céges kiadási számlák sorszámai: Nem szükséges',body)
  row={'id':'1','courier_id':'1','courier_name':'Test','template_key':'invoice_paid','actor':'admin','variables':data}
  claims=iter([[row],[]]); updates=[]
  def rest(method,table,**kw):
   if method=='POST':return next(claims)
   updates.append(kw['payload']);return []
  sender=Mock(return_value={});mod.deliver_pending(rest,sender,lambda _: {'is_active':True},sender_address=lambda:'system@jitt.hu')
  self.assertEqual(updates[0]['state'],'sent')
  sender.assert_called_once()
 def test_company_invoice_exemption_requires_reason(self):
  data={**self.data(), 'company_invoice_numbers':[], 'company_invoice_exempt':True}
  with self.assertRaises(ValueError):mod.payment_notice(data)
  _,body=mod.payment_notice({**data,'company_invoice_exemption_reason':'Nem szükséges'})
  self.assertIn('Céges kiadási számlák sorszámai: Nem szükséges',body)
  self.assertIn('BE-1',body)
 def test_wrong_sender_never_sends(self):
  row={'id':'1','courier_id':'1','courier_name':'Test','template_key':'invoice_paid','actor':'admin','variables':self.data()};claims=iter([[row],[]]);updates=[]
  def rest(method,table,**kw):
   if method=='POST':return next(claims)
   updates.append(kw['payload']);return []
  sender=Mock();mod.deliver_pending(rest,sender,lambda _: {'is_active':True},sender_address=lambda:'other@example.com')
  sender.assert_not_called();self.assertEqual(updates[0]['state'],'uncertain')
 def test_correct_sender_queues_send(self):
  row={'id':'1','courier_id':'1','courier_name':'Test','template_key':'invoice_paid','actor':'admin','variables':self.data()};claims=iter([[row],[]]);updates=[]
  def rest(method,table,**kw):
   if method=='POST':return next(claims)
   updates.append(kw['payload']);return []
  sender=Mock(return_value={});mod.deliver_pending(rest,sender,lambda _: {'is_active':True},sender_address=lambda:'system@jitt.hu')
  self.assertEqual(updates[0]['state'],'sent');self.assertIn('KI-1, KI-2',sender.call_args.kwargs['body_override'])
if __name__=='__main__':unittest.main()
