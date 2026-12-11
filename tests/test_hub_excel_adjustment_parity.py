"""The Hub Excel adjustment selection must match the real DevTest functions."""
import ast
from datetime import date
import json
from pathlib import Path
import subprocess
from types import SimpleNamespace
import unittest
import re

import pandas as pd

ROOT = Path(__file__).resolve().parents[1]


class HubExcelAdjustmentParityTest(unittest.TestCase):
    def test_validity_and_duplicate_transactions_match_devtest_per_courier(self):
        def row(identifier, courier='1234', **changes):
            result = dict(id=identifier, courier_id=courier, adjustment_type='bonus', amount_huf=1000,
                        effective_date='2026-11-02', valid_from='2026-11-01', valid_to='2026-11-30',
                        created_at='2026-11-02T00:00:00Z', is_active=True, deleted_at=None,
                        note='Tranzakció: ABC-1')
            result.update(changes)
            return result

        entries = [row('old', created_at='2026-11-01T00:00:00Z'),
                   row('new', amount_huf=1200, note='Tranzakció: ABC-1 | Javítás'),
                   row('other-courier', courier='5678'),
                   row('overlap', effective_date='2026-10-01', valid_from='2026-10-01',
                       valid_to='2026-12-31', note='Áthúzódó'),
                   row('expired', valid_to='2026-10-31', note='Régi'),
                   row('future', valid_from='2026-12-01', valid_to=None, note='Későbbi'),
                   row('no-start', effective_date=None, valid_from=None, note='Dátum nélkül'),
                   row('plain-old', adjustment_type='malus', amount_huf=200, note=' Késés  '),
                   row('plain-new', adjustment_type='malus', amount_huf=200, note='késés', created_at='2026-11-03T00:00:00Z'),
                   row('correction', adjustment_type='correction_income', note='Korrekció')]

        class Query:
            def __init__(self): self.rows = entries[:]
            def select(self, fields): return self
            def eq(self, field, value):
                self.rows = [row for row in self.rows if str(row.get(field)) == str(value)]
                return self
            def is_(self, field, value):
                self.rows = [row for row in self.rows if row.get(field) is None]
                return self
            def execute(self): return SimpleNamespace(data=self.rows)

        db = SimpleNamespace(schema=lambda schema: SimpleNamespace(table=lambda table: Query()))
        names = {'load_courier_adjustments', 'extract_transaction_id_from_note', 'deduplicate_adjustments_for_calculation'}
        nodes = [node for node in ast.parse((ROOT / 'devtest.py').read_text(encoding='utf-8')).body
                 if isinstance(node, ast.FunctionDef) and node.name in names]
        for node in nodes:
            node.decorator_list = []
        namespace = {'pd': pd, 'date': date, 're': re, 'get_db': lambda: db}
        exec(compile(ast.Module(body=nodes, type_ignores=[]), 'devtest.py', 'exec'), namespace)
        expected = []
        for courier in ['1234', '5678']:
            selected = namespace['load_courier_adjustments'](courier, date(2026, 11, 1), date(2026, 11, 30))
            expected.extend(namespace['deduplicate_adjustments_for_calculation'](selected)['id'].tolist())
        code = """
const fs=require('node:fs'),vm=require('node:vm');
const source=fs.readFileSync('jitt_hub/worker.js','utf8');
const context={key:value=>String(value??'').trim()};
vm.runInNewContext(source.slice(source.indexOf('function monthlyExcelAdjustments('),source.indexOf('async function monthlyFinancialCouriers(')),context);
const rows=JSON.parse(fs.readFileSync(0,'utf8'));
console.log(JSON.stringify(context.monthlyExcelAdjustments(rows,'2026-11-01','2026-12-01').map(row=>row.id).sort()));
"""
        result = subprocess.run(['node', '-e', code], cwd=ROOT, input=json.dumps(entries),
                                text=True, capture_output=True, check=True)
        self.assertEqual(json.loads(result.stdout), sorted(expected))


if __name__ == '__main__':
    unittest.main()
