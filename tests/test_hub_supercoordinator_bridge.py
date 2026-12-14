import ast,asyncio,base64,hashlib,hmac,json,time,unittest
from pathlib import Path
class HttpError(Exception):
 def __init__(self,status_code,detail):self.status_code=status_code
class TestBridge(unittest.TestCase):
 def test_signed_supercoordinator_can_manage_reki_without_global_admin_role(self):
  tree=ast.parse(Path('pwa_api.py').read_text(encoding='utf-8')); fn=next(x for x in tree.body if isinstance(x,ast.AsyncFunctionDef) and x.name=='hub_quality_complaint_action');fn.decorator_list=[]
  import typing
  async def run(fn,*args,**kw):return fn(*args,**kw)
  def record(kind,signal,user,**kw):return {'actor':user['username'],'internal_role':user['role'],'kind':kind}
  ns={'Request':typing.Any,'load_setting':lambda _: 'secret','hmac':hmac,'hashlib':hashlib,'base64':base64,'json':json,'time':time,'HTTPException':HttpError,'quality_complaint_manager':lambda u:u['role'] in {'admin','superadmin'},'run_in_threadpool':run,'record_route_signal_complaint':record}
  exec(compile(ast.fix_missing_locations(ast.Module(body=[fn],type_ignores=[])),'pwa_api.py','exec'),ns)
  body=json.dumps({'actor':'Zsolt','role':'supercoordinator','operation':'record','id':'signal:route:4','expires':time.time()+30}).encode()
  sign=base64.urlsafe_b64encode(hmac.new(b'jitthub-quality-v1:secret',body,hashlib.sha256).digest()).rstrip(b'=').decode()
  class Request:
   headers={'x-jitt-quality-signature':sign}
   async def body(self):return body
  result=asyncio.run(ns['hub_quality_complaint_action'](Request()));self.assertEqual(result['actor'],'Zsolt');self.assertEqual(result['kind'],'route')
  Request.headers={'x-jitt-quality-signature':'invalid'}
  with self.assertRaises(HttpError):asyncio.run(ns['hub_quality_complaint_action'](Request()))
if __name__=='__main__':unittest.main()
