// Resolve issued Billingo IDs to visible invoice numbers without exposing API keys.
export async function resolveInvoiceNumbers(records, billingRequest, apiKey) {
  const ids = [...new Set(records.map(row => Number(row.billingo_document_id)).filter(id => Number.isSafeInteger(id) && id > 0))];
  const numbers = new Map();
  for (const id of ids) {
    const document = await billingRequest('/documents/' + id, apiKey);
    const invoiceNumber = String(document?.invoice_number || '').trim();
    if (!invoiceNumber || document.cancelled === true) throw new Error('A Billingo-számla sorszáma nem igazolható.');
    numbers.set(id, invoiceNumber);
  }
  return records.map(row => ({...row, invoice_number: numbers.get(Number(row.billingo_document_id)) || null}));
}
