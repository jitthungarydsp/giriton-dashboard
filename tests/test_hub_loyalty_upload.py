import ast
import asyncio
import os
import re
import unittest
from datetime import datetime
from io import BytesIO
from pathlib import Path
from types import SimpleNamespace

tree = ast.parse(Path('hub_invoice_api.py').read_text(encoding='utf-8'))
function = next(node for node in tree.body if isinstance(node, ast.AsyncFunctionDef) and node.name == 'upload_loyalty_bookings')
function.decorator_list = []
function.returns = None
for arg in function.args.args:
    arg.annotation = None
function.args.defaults = []
module = ast.fix_missing_locations(ast.Module(body=[function], type_ignores=[]))


class HTTPException(Exception):
    def __init__(self, status, detail):
        super().__init__(detail)
        self.status_code = status


class FakeDatabase:
    def __init__(self):
        self.saved = []
    def schema(self, name):
        return self
    def table(self, name):
        self.name = name
        return self
    def select(self, fields):
        return self
    def in_(self, field, values):
        return self
    def upsert(self, entries, on_conflict):
        self.saved = entries
        return self
    def execute(self):
        return SimpleNamespace(data=[{'courier_id': 9136}] if self.name == 'courier_master' else self.saved)


class TestUpload(unittest.TestCase):
    def test_saves_only_matched_ids(self):
        db = FakeDatabase()
        records = [
            {'period_start':'2026-11-01','courier_id':'9136','courier_name':'Test','advance_bookings':45,'source_row':5,'review_status':'ok'},
            {'period_start':'2026-11-01','courier_id':'9999','courier_name':'Test','advance_bookings':25,'source_row':6,'review_status':'ok'},
            {'period_start':'2026-11-01','courier_id':None,'courier_name':'Test','advance_bookings':25,'source_row':7,'review_status':'ok'},
        ]
        async def threadpool(fn, *args):
            return (records, [])
        class File:
            filename = 'test.xlsx'
            async def read(self, n): return b'workbook'
        env = {'SUPABASE_URL':'x','SUPABASE_SERVICE_ROLE_KEY':'x'}
        globals_ = {'re':re,'MAX_FILE_BYTES':1000,'HTTPException':HTTPException,'run_in_threadpool':threadpool,
                    'read_booking_workbook':lambda x: None,'BytesIO':BytesIO,'create_client':lambda *x: db,
                    'os':SimpleNamespace(environ=env),'datetime':datetime}
        exec(compile(module, '<upload>', 'exec'), globals_)
        result = asyncio.run(globals_['upload_loyalty_bookings']('2026-11', File(), 'admin'))
        self.assertEqual((result['imported'], result['skipped']), (1, 2))
        self.assertEqual(db.saved[0]['courier_id'], '9136')
        self.assertEqual(db.saved[0]['advance_bookings'], 45)


if __name__ == '__main__': unittest.main()
