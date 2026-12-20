import ast,asyncio,base64,hashlib,hmac,json,time,typing,unittest
from pathlib import Path
from uuid import UUID

class HttpError(Exception):
 def __init__(self,status_code,detail):self.status_code=status_code;self.detail=detail
class Action:
 def __init__(self,**kw):self.__dict__.update(kw)
class DecisionBridgeTest(unittest.TestCase):
 def setUp(self):
  tree=ast.parse(Path('pwa_api.py').read_text(encoding='utf-8'))
  fn=next(x for x in tree.body if isinstance(x,ast.AsyncFunctionDef) and x.name=='hub_quality_complaint_action');fn.decorator_list=[]
  async def run(fn,*args,**kw):return fn(*args,**kw)
  def apply(cid,payload,user):return {'action':payload.action,'message':payload.message,'actor':user['username']}
  self.ns={'Request':typing.Any,'load_setting':lambda _:'secret','hmac':hmac,'hashlib':hashlib,'base64':base64,'json':json,'time':time,'HTTPException':HttpError,'quality_complaint_manager':lambda u:True,'run_in_threadpool':run,'UUID':UUID,'apply_quality_complaint_action':apply,'QualityComplaintActionRequest':Action}
  exec(compile(ast.fix_missing_locations(ast.Module(body=[fn],type_ignores=[])),'pwa_api.py','exec'),self.ns)
 def send(self,data,operation='close'):
  raw=json.dumps({'actor':'admin','role':'admin','operation':operation,'id':'00000000-0000-0000-0000-000000000001','data':data,'expires':time.time()+30}).encode()
  sign=base64.urlsafe_b64encode(hmac.new(b'jitthub-quality-v1:secret',raw,hashlib.sha256).digest()).rstrip(b'=').decode()
  class Request:
   headers={'x-jitt-quality-signature':sign}
   async def body(self):return raw
  return asyncio.run(self.ns['hub_quality_complaint_action'](Request()))
 def test_both_decisions_and_reply(self):
  for decision,label in [('accepted','Elfogadott'),('rejected','Elutasított')]:
   self.assertEqual(self.send({'decision':decision,'message':'Indoklás'})['message'],f'Döntés: {label}\nIndoklás')
  self.assertEqual(self.send({'message':'Válasz'},'reply')['message'],'Válasz')
 def test_decision_and_message_required(self):
  for data in ({'message':'Indoklás'},{'decision':'wrong','message':'Indoklás'},{'decision':'accepted','message':'x'}):
   with self.assertRaises(HttpError) as error:self.send(data)
   self.assertEqual(error.exception.status_code,422)
if __name__=='__main__':unittest.main()
