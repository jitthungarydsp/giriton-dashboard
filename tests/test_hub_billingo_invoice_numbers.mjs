import { strict as assert } from 'node:assert';
import { test } from 'node:test';
import { resolveInvoiceNumbers } from '../jitt_hub/hub-billingo-invoice-numbers.mjs';
test('resolve actual Billingo numbers and reject cancelled or unknown documents', async () => {
  const calls=[];
  const records=[{billingo_document_id:42},{billingo_document_id:42},{billingo_document_id:17}];
  const result=await resolveInvoiceNumbers(records,async path=>{calls.push(path);return {invoice_number:path.endsWith('42')?'JITT-2026-42':'JITT-2026-17'};},'secret');
  assert.deepEqual(result.map(row=>row.invoice_number),['JITT-2026-42','JITT-2026-42','JITT-2026-17']);
  assert.equal(calls.length,2);
  await assert.rejects(()=>resolveInvoiceNumbers(records,async()=>({cancelled:true,invoice_number:'X'}),'secret'));
  await assert.rejects(()=>resolveInvoiceNumbers(records,async()=>({}),'secret'));
});
