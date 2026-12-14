import base64
from datetime import datetime, timezone
from email.message import EmailMessage
import importlib.util
from pathlib import Path
import sys
import unittest

sys.path.insert(0,str(Path(__file__).resolve().parents[1] / 'scripts'))
spec=importlib.util.spec_from_file_location('receipt',Path(__file__).resolve().parents[1]/'scripts/reconcile_quality_form_receipts.py')
m=importlib.util.module_from_spec(spec);spec.loader.exec_module(m)
ID='ab232bdd-71d1-40fb-8de5-ee88367c7d02'
def mail(text, sender=m.SENDER, subject='Köszönjük, hogy kitöltötte ezt az űrlapot: December büntetési panaszok'):
 msg=EmailMessage();msg['From']=sender;msg['Subject']=subject;msg['Authentication-Results']='mx.google.com; dkim=pass header.i=@google.com; dmarc=pass header.from=google.com';msg.set_content(text)
 return {'id':'abc123','raw':base64.urlsafe_b64encode(msg.as_bytes()).decode().rstrip('='),'internalDate':'1797227043000','labelIds':['INBOX']}
class Receipts(unittest.TestCase):
 def test_valid_and_wrong_sender_or_ambiguous(self):
  self.assertEqual(m.parse_receipt(mail('JITT reklamáció: '+ID))['id'],ID)
  self.assertIsNone(m.parse_receipt(mail('JITT reklamáció: '+ID,sender='other@example.com')))
  self.assertIsNone(m.parse_receipt(mail('JITT reklamáció: '+ID+' JITT reklamáció: 3227fb90-d633-4632-8c23-e7192430f618')))
  self.assertIsNone(m.parse_receipt(mail('no identifier')))
 def test_only_uncertain_with_prior_submission_is_forwarded_and_idempotent(self):
  item=mail('JITT reklamáció: '+ID); state={'status':'open','delivery':{'state':'uncertain','submit_started_at':'2026-12-14T05:44:00+00:00'}};writes=[]
  get=lambda path,**kw: {'messages':[{'id':'abc123'},{'id':'abc123'}]} if path=='messages' else item
  def mark(receipt,mailbox): writes.append((receipt['id'],mailbox));state['status']='forwarded'
  for mailbox in m.MAILBOXES:
   state['status']='open'; result=m.reconcile(get,lambda _:state,mark,mailbox=mailbox);self.assertEqual(result['updated'],1)
  self.assertEqual(len(writes),2)
  state['status']='open';state['delivery']['state']='processing';self.assertEqual(m.reconcile(get,lambda _:state,mark,mailbox=m.MAILBOXES[0])['updated'],0)
  state['delivery']={'state':'uncertain','submit_started_at':'2026-12-14T05:45:00+00:00'};self.assertEqual(m.reconcile(get,lambda _:state,mark,mailbox=m.MAILBOXES[0])['updated'],0)
  state['delivery']['submit_started_at']='2026-12-14T05:44:00+00:00';self.assertEqual(m.reconcile(get,lambda _:state,mark,mailbox=m.MAILBOXES[0],dry_run=True)['matched'],1);self.assertEqual(len(writes),2)
if __name__=='__main__':unittest.main()
