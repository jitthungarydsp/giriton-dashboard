import importlib.util
from io import BytesIO
from pathlib import Path
import unittest
from types import SimpleNamespace

ROOT=Path(__file__).resolve().parents[1]
def load(name,path):
 spec=importlib.util.spec_from_file_location(name,ROOT/path)
 module=importlib.util.module_from_spec(spec);spec.loader.exec_module(module);return module
forward=load('forward','resources/quality_form_forwarding.py')
worker=load('worker','scripts/run_quality_form_worker.py')


class PayloadTest(unittest.TestCase):
 def complaint(self):
  return dict(id='abc',courier_id='7644',courier_name='Futár',topic='uncleanedTimeWindowLate',message='Indoklás',
   affected_items=[dict(date='2026-10-31',routeId='1590606',label='Route 1590606',note='4 cím')])
 def test_all_category_specific_required_fields(self):
  for category in forward.CATEGORIES:
   payload=forward.build_payload(self.complaint(),category,license_plate='abc123')
   label,fields=forward.answers(payload)
   self.assertTrue(label);self.assertIn('abc',payload['description'])
   self.assertEqual(len(fields),2 if category=='Jármű' else 4 if category=='Túra alatti késés' else 3)
 def test_missing_route_or_plate_blocks_approval(self):
  row=self.complaint();row['affected_items'][0]['routeId']=''
  with self.assertRaises(ValueError):forward.build_payload(row,'Túra alatti késés')
  with self.assertRaises(ValueError):forward.build_payload(row,'Jármű')
 def test_one_day_only_and_invalid_category(self):
  row=self.complaint();row['affected_items'].append(dict(date='2026-11-01'))
  with self.assertRaises(ValueError):forward.build_payload(row)
  with self.assertRaises(ValueError):forward.build_payload(self.complaint(),'invalid')
 def test_identity_cannot_come_from_courier_free_text(self):
  row=self.complaint();payload=forward.build_payload(row)
  _,fields=forward.answers(payload)
  self.assertEqual(fields[238065601],'7644')
 def test_legacy_shift_default(self):
  row=self.complaint();row['topic']='noShow'
  self.assertEqual(forward.build_payload(row)['category'],'Műszak')
 def test_route_cannot_be_changed_and_approval_keeps_edited_description(self):
  complaint=self.complaint()
  edited='A jóváhagyó átírta ezt a szöveget.'
  approved=forward.build_payload(complaint,route_id='1590606',description=edited)
  self.assertEqual(approved['description'],edited)
  self.assertEqual(approved['courier_id'],'7644')
  with self.assertRaises(ValueError):forward.build_payload(complaint,route_id='123',description='')
  with self.assertRaises(ValueError):forward.build_payload(complaint,route_id='123')
  complaint['affected_items'].append(dict(date='2026-10-31',routeId='other'))
  with self.assertRaises(ValueError):forward.build_payload(complaint)


class WorkerTest(unittest.TestCase):
 def run_job(self,fill_error=None,start_rows=True,finish_error=False,confirmation_error=False,legacy_state=None):
  events=[]
  class DB:
   def delivery_state(self,complaint_id,lease_token):
    self_identity=(complaint_id,lease_token)
    events.append(('delivery_state',self_identity))
    return legacy_state
   def rpc(self,name,payload):
    events.append((name,payload.copy()))
    if name=='pwa_start_quality_auto_submission':return [{}] if start_rows else []
    if finish_error:raise OSError('Lost acknowledgement')
    if name=='pwa_finish_quality_delivery' and payload['p_state']=='sent' and legacy_state:
     raise worker.HTTPError('https://example.test',400,'Bad Request',None,BytesIO(b'{"code":"P0001","message":"Invalid transition"}'))
    if name=='pwa_manage_quality_complaint':return [{'status':'forwarded'}]
    return [{}]
  class Page:
   def fill(self,payload):
    events.append(('fill',payload))
    if fill_error:raise fill_error
    return SimpleNamespace(click=lambda:events.append(('click',None)))
   def wait_for_confirmation(self):
    if confirmation_error:raise TimeoutError()
    return "Google Forms receipt"
  job=dict(complaint_id='abc',lease_token='lease',payload={})
  return worker.process_job(DB(),job,Page),events
 def test_send_clicks_once_and_records_receipt(self):
  state,events=self.run_job()
  self.assertEqual(state,'sent')
  self.assertEqual([name for name,_ in events],['fill','pwa_start_quality_auto_submission','click','pwa_finish_quality_delivery'])
  self.assertEqual(events[-1][1]['p_confirmation'],'Google Forms receipt')
 def test_login_never_clicks(self):
  state,events=self.run_job(fill_error=worker.LoginRequired())
  self.assertEqual(state,'login_required');self.assertNotIn('click',[x[0] for x in events])
 def test_verified_receipt_updates_deployed_legacy_database_without_resending(self):
  state,events=self.run_job(legacy_state='processing')
  self.assertEqual(state,'sent')
  self.assertEqual([x[0] for x in events].count('click'),1)
  self.assertEqual(events[-2][1]['p_state'],'uncertain')
  self.assertEqual(events[-1],('pwa_manage_quality_complaint',dict(p_id='abc',p_action='forward',p_message='',
    p_actor='google-form-worker',p_reference='Google Forms receipt')))
 def test_already_saved_receipt_does_not_repeat_the_transition(self):
  state,events=self.run_job(legacy_state='sent')
  self.assertEqual(state,'sent')
  self.assertNotIn('pwa_manage_quality_complaint',[x[0] for x in events])
 def test_fill_failure_can_be_retried_without_clicking(self):
  state,events=self.run_job(fill_error=ValueError())
  self.assertEqual(state,'failed');self.assertNotIn('click',[x[0] for x in events])
 def test_unconfirmed_journal_never_clicks(self):
  state,events=self.run_job(start_rows=False)
  self.assertEqual(state,'failed');self.assertNotIn('click',[x[0] for x in events])
 def test_missing_receipt_is_uncertain_after_one_click(self):
  state,events=self.run_job(confirmation_error=True)
  self.assertEqual(state,'uncertain')
  self.assertEqual([x[0] for x in events].count('click'),1)
 def test_lost_final_db_ack_is_not_retried(self):
  with self.assertRaises(OSError):self.run_job(finish_error=True)
 def test_browser_profile_must_stay_outside_repo(self):
  with self.assertRaises(ValueError):worker.profile_path(str(ROOT/'tmp/private-profile'))
if __name__=='__main__':unittest.main()
