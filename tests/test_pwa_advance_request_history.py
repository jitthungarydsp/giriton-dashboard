import ast
import unittest
from datetime import date, datetime, timezone
from pathlib import Path
from types import SimpleNamespace

class HTTPError(Exception):
    def __init__(self,status_code,detail):
        self.status_code=status_code
        self.detail=detail

class NewAdvanceAfterClosureTest(unittest.TestCase):
    def handler(self, statuses):
        tree=ast.parse((Path(__file__).resolve().parents[1]/'pwa_api.py').read_text(encoding='utf-8'))
        node=next(n for n in tree.body if isinstance(n,ast.FunctionDef) and n.name=='create_salary_advance_request')
        node.decorator_list=[]
        calls=[]
        def db(method,table,**kw):
            calls.append((method,table,kw))
            if method=='GET':
                assert kw['params']['status']=='not.in.(closed,rejected)'
                return [{'id':'existing','status':s} for s in statuses if s not in ('closed','rejected')][:1]
            return [{'id':'new',**kw['payload']}]
        ns={'date':date,'datetime':datetime,'timezone':timezone,'HTTPException':HTTPError,'Cookie':lambda **kw:None,
            'require_user':lambda _:{},'courier_identity':lambda _:('7644','Gurzó Balázs'),'supabase_rest':db,
            'salary_advance_installment_amounts':lambda amount,months:[amount//months]*months,
            'clean_text':lambda value,**_:value,'salary_advance_requests':lambda **_: {'requests':[]},
            'normalize_salary_advance_request':lambda row:row}
        module=ast.Module(body=[ast.ImportFrom(module='__future__',names=[ast.alias(name='annotations')],level=0),node],type_ignores=[])
        exec(compile(ast.fix_missing_locations(module),'pwa_api.py','exec'),ns)
        return ns[node.name],calls
    def payload(self):
        return SimpleNamespace(start_date='2026-12-01',requested_amount_huf=250000,installment_months=1,note='')
    def test_closed_and_rejected_do_not_block_new_request(self):
        for statuses in ([],['closed'],['rejected'],['closed','rejected']):
            with self.subTest(statuses=statuses):
                handler,calls=self.handler(statuses)
                result=handler(self.payload(),None)
                self.assertEqual(result['request']['status'],'requested')
                self.assertEqual(sum(call[0]=='POST' for call in calls),1)
    def test_in_progress_statuses_block_even_if_closed_record_precedes_them(self):
        for status in ('requested','approved','paid'):
            with self.subTest(status=status):
                handler,calls=self.handler(['closed',status])
                with self.assertRaises(HTTPError) as error: handler(self.payload(),None)
                self.assertEqual(error.exception.status_code,409)
                self.assertFalse(any(call[0]=='POST' for call in calls))

if __name__=='__main__': unittest.main()
