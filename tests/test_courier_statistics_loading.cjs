const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const test = require('node:test');

const source = fs.readFileSync(path.join(__dirname, '../pwa/app.js'), 'utf8');
const start = source.indexOf('async function loadStatistics(');
const end = source.indexOf('\nfunction previousMonthValue(', start);

test('only the selected month is requested, including courier preview', async () => {
  const calls = [];
  const nodes = { '#statistics-month': {value: '2026-11'}, '#statistics-message': {innerHTML: ''} };
  const state = {statisticsMonth: '2026-10', statisticsRequestSeq: 0, user: {canPreviewCouriers: true}, workflowPreviewCourierId: '7147'};
  const context = {state, URLSearchParams, $: (key) => nodes[key],
    api: async (url) => { calls.push(url); return {month: '2026-11'}; },
    dailyHistoryByDate: () => ({}), renderStatistics() {}, refreshCourierQualityComplaints() {}};
  vm.runInNewContext(source.slice(start, end), context);
  await context.loadStatistics();
  assert.equal(calls.length, 1);
  const url = new URL(calls[0], 'https://example.test');
  assert.equal(url.searchParams.get('month'), '2026-11');
  assert.equal(url.searchParams.get('courier'), '7147');
  assert.equal(state.statistics.month, '2026-11');
});
