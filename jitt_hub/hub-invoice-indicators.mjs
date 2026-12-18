// A company's uploaded expense and equipment invoices are stored in this bucket.
export async function listCompanyInvoiceCouriers(env, month, fetcher = fetch) {
  if (!/^20\d{2}-(0[1-9]|1[0-2])$/.test(month)) throw new Error('Invalid month');
  const url = String(env.SUPABASE_URL || '').trim().replace(/\/$/, '');
  const key = String(env.SUPABASE_SERVICE_ROLE_KEY || '').trim();
  if (!url || !key) throw new Error('Storage unavailable');
  const prefix = `hub-expense-invoices/${month}`;
  const validFile = /^[0-9a-f-]{36}--[A-Za-z0-9_.-]{1,110}\.pdf$/;
  async function list(path, offset = 0) {
    const response = await fetcher(`${url}/storage/v1/object/list/hub-invoice-archive`, {
      method: 'POST', headers: {apikey:key, authorization:`Bearer ${key}`, 'content-type':'application/json'},
      body: JSON.stringify({prefix:path, limit:1000, offset, sortBy:{column:'name',order:'asc'}}),
    });
    if (!response.ok) throw new Error('Storage listing failed');
    const result = await response.json();
    if (!Array.isArray(result)) throw new Error('Invalid storage listing');
    return result;
  }
  const folders = [];
  for (let offset = 0;; offset += 1000) {
    const page = await list(prefix, offset);
    folders.push(...page.filter(item => /^\d{1,12}$/.test(item.name || '') && !item.id));
    if (page.length < 1000) break;
  }
  const rows = [];
  // Limit concurrent requests; only directories that actually exist are inspected.
  for (let i = 0; i < folders.length; i += 5) {
    const found = await Promise.all(folders.slice(i, i + 5).map(async folder => {
      for (let offset = 0;; offset += 1000) {
        const page = await list(`${prefix}/${folder.name}`, offset);
        if (page.some(item => validFile.test(item.name || ''))) return {courier_id:folder.name};
        if (page.length < 1000) return null;
      }
    }));
    rows.push(...found.filter(Boolean));
  }
  return rows;
}
