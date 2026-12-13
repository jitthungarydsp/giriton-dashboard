import unittest
from unittest.mock import Mock
from resources.hub_courier_email import deliver_pending

class OutboxTests(unittest.TestCase):
 def test_send_once_and_uncertain_is_not_requeued(self):
  row={'id':'1','courier_id':'1','courier_name':'Test','template_key':'complaint_response','actor':'admin','variables':{'month':'2026-11'}}
  claimed=iter([[row],[]]); calls=[]
  def rest(method,table,**kw):
   calls.append((method,table,kw));return next(claimed) if method=='POST' else []
  sender=Mock(return_value={'error':'transport'})
  self.assertEqual(deliver_pending(rest,sender,lambda _: {'is_active':True}),0)
  self.assertEqual(calls[-2][2]['payload']['state'],'uncertain')
  self.assertEqual(sender.call_count,1)
 def test_inactive_template_is_skipped(self):
  row={'id':'1','courier_id':'1','courier_name':'Test','template_key':'complaint_response','actor':'admin','variables':{}}
  claimed=iter([[row],[]]);calls=[]
  def rest(method,table,**kw):
   calls.append((method,table,kw));return next(claimed) if method=='POST' else []
  sender=Mock();deliver_pending(rest,sender,lambda _: {'is_active':False})
  sender.assert_not_called();self.assertEqual(calls[-2][2]['payload']['state'],'skipped')
