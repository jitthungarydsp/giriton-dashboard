const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const origin = 'https://hub.example.test';
const respond = (payload, status = 200) => Response.json(payload, { status });
const get = (jobsRequest, query, token = '') => {
  const url = new URL('/api/jobs' + query, origin);
  return jobsRequest(new Request(url), url, { JITT_HUB_GITHUB_TOKEN: token }, respond);
};
const post = (jobsRequest, job, inputs = {}, requestOrigin = origin, scope) => {
  const url = new URL('/api/jobs', origin);
  const request = new Request(url, {
    method: 'POST', headers: { origin: requestOrigin, 'content-type': 'application/json' },
    body: JSON.stringify({ job, inputs, scope }),
  });
  return jobsRequest(request, url, { JITT_HUB_GITHUB_TOKEN: 'test-token' }, respond);
};

test('monthly Hub refresh starts the scoped login job and follows only its run', async t => {
  const { scheduleHubRefreshJob } = await import('../jitt_hub/functions/jobs-api.mjs');
  const env = { JITT_HUB_GITHUB_TOKEN: 'test-token' };
  const dispatches = [];
  let runs = [];
  t.mock.method(globalThis, 'fetch', async (value, options) => {
    const url = new URL(value);
    assert.match(url.pathname, /\/pwa-schedule-refresh\.yml\/(runs|dispatches)$/);
    if (options.method === 'POST') {
      dispatches.push(JSON.parse(options.body));
      return new Response(null, { status: 204 });
    }
    return Response.json({ workflow_runs: runs });
  });
  const refresh = requestId => scheduleHubRefreshJob(env, '2026-02', '2026-02-01', '2026-02-28', requestId);
  const first = await refresh();
  assert.match(first.requestId, /^jitt-hub-2026-02-/);
  assert.equal(first.status, 'queued');
  assert.deepEqual(dispatches, [{ ref: 'main', inputs: {
    request_id: first.requestId, start_date: '2026-02-01', end_date: '2026-02-28', warehouse_ids: '1,2',
  } }]);
  assert.deepEqual(await refresh(), first);
  runs = [{ display_title: 'PWA Hub refresh ' + first.requestId, status: 'in_progress' }];
  assert.equal((await refresh()).status, 'in_progress');
  assert.equal(dispatches.length, 1);
  runs[0].status = 'completed';
  runs[0].conclusion = 'success';
  assert.equal((await refresh(first.requestId)).conclusion, 'success');
  assert.equal((await refresh('different')).status, 'queued');
  assert.equal(dispatches.length, 1);
});

test('job catalog, validated dispatch, exact run receipt and status', async t => {
  const { jobsRequest } = await import('../jitt_hub/functions/jobs-api.mjs');
  const calls = [];
  t.mock.method(globalThis, 'fetch', async (value, options) => {
    const url = new URL(value);
    calls.push({ path: url.pathname, params: url.searchParams, body: options.body && JSON.parse(options.body) });
    assert.equal(url.host, 'api.github.com');
    assert.equal(options.redirect, 'manual');
    assert.equal(options.headers.authorization, url.searchParams.get('per_page') === '100' ? undefined : 'Bearer test-token');
    assert.equal(options.headers['x-github-api-version'], '2026-03-10');
    if (url.pathname.endsWith('/dispatches')) return Response.json({ workflow_run_id: 123 });
    if (url.pathname.endsWith('/actions/runs/123')) return Response.json({
      id: 123, path: '.github/workflows/hub-job-autobooking-export.yml@main', head_branch: 'main',
      status: 'completed', conclusion: 'success',
    });
    if (url.pathname.endsWith('/actions/runs/234')) return Response.json({
      id: 234, path: '.github/workflows/pwa-auto-booking.yml@main', head_branch: 'main',
      status: 'completed', conclusion: 'success',
    });
    if (url.searchParams.get('event') === 'schedule') return Response.json({ workflow_runs: [{ id: 456 }] });
    return Response.json({ workflow_runs: [] });
  });

  const catalog = await (await get(jobsRequest, '')).json();
  assert.equal(catalog.connected, false);
  assert.deepEqual([...new Set(catalog.jobs.map(job => job.group))], ['Foglalás', 'MűszakPro', 'Elszámolás', 'Gmail-szinkronok', 'Futártörzs']);
  assert.equal(new Set(catalog.jobs.map(job => job.id)).size, catalog.jobs.length);
  assert.ok(catalog.jobs.every(job => job.description.length > 30));
  for (const job of catalog.jobs) {
    const yaml = fs.readFileSync(path.join(__dirname, '../.github/workflows', job.id + '.yml'), 'utf8');
    const workflowName = yaml.match(/^name:\s*(.+)$/m)[1].trim().replace(/^['"]|['"]$/g, '');
    assert.equal(job.workflowName, workflowName, job.id);
  }
  assert.equal(catalog.readOnly, true);
  assert.equal(calls.length, 1);

  assert.equal((await post(jobsRequest, '../../../arbitrary')).status, 400);
  assert.equal((await post(jobsRequest, 'pwa-schedule-bulk')).status, 400);
  assert.equal((await post(jobsRequest, 'hub-job-autobooking-export', { source_run_id: '891' })).status, 400);
  assert.equal((await post(jobsRequest, 'hub-job-autobooking-export', {}, 'https://other.example.test')).status, 403);
  assert.equal((await post(jobsRequest, 'giriton-auto-booking', {
    work_date: '2026-02-31', shift_start: '14:30', warehouse: 'BUD1', courier_id: '1234',
  })).status, 400);
  const gmailJob = catalog.jobs.find(job => job.id === 'import-complaint-email-responses');
  assert.deepEqual(gmailJob.fields.map(field => field.options), [
    ['all', 'balazs.gurzo@jitt.hu', 'system@jitt.hu'], ['false', 'true'],
  ]);
  assert.equal((await post(jobsRequest, gmailJob.id, { mailbox: 'other@jitt.hu', dry_run: 'true' })).status, 400);
  assert.equal(calls.length, 1);

  const receipt = await post(jobsRequest, 'hub-job-autobooking-export');
  assert.equal(receipt.status, 202);
  assert.deepEqual(calls.at(-1).body, { ref: 'main', inputs: { source_run_id: '456' } });
  assert.equal((await receipt.json()).run.id, '123');
  assert.equal((await post(jobsRequest, 'hub-job-autobooking-export')).status, 409);

  const single = await post(jobsRequest, 'giriton-auto-booking', {
    work_date: '2026-12-03', shift_start: '14:30', warehouse: 'BUD1', courier_id: '1234',
  });
  assert.equal(single.status, 202);
  assert.deepEqual(calls.at(-1).body.inputs, {
    start_date: '2026-12-03', end_date: '2026-12-03', warehouse: 'BUD1',
    shift_start: '14:30', courier_id: '1234', booking_engine: 'uidl', dry_run: 'false',
  });
  assert.equal((await get(jobsRequest, '?job=hub-job-autobooking&run=123', 'test-token')).status, 404);
  const status = await (await get(jobsRequest, '?job=hub-job-autobooking-export&run=123', 'test-token')).json();
  assert.equal(status.run.conclusion, 'success');
  assert.match(status.run.url, /github\.com\/jitthungarydsp\/giriton-dashboard\/actions\/runs\/123$/);

  const gmailInputs = { mailbox: 'system@jitt.hu', dry_run: 'true' };
  assert.equal((await post(jobsRequest, gmailJob.id, gmailInputs)).status, 202);
  assert.match(calls.at(-1).path, /\/import-complaint-email-responses\.yml\/dispatches$/);
  assert.deepEqual(calls.at(-1).body, { ref: 'main', inputs: gmailInputs });

  const targeted = {work_date:'2026-12-17', courier_id:'1234', shift_keys:'BUD1@07:30@123,BUD2@12:45@0'};
  const dispatchCount = calls.length;
  for (const inputs of [
    {...targeted, courier_id:'1234,5678'}, {...targeted, days:'30'}, {...targeted, work_date:'2026-02-31'},
    {...targeted, shift_keys:''}, {...targeted, shift_keys:'BUD1@27:30@123'},
    {...targeted, shift_keys:'BUD1@07:30@123,BUD1@07:30@0'},
  ]) {
    assert.equal((await post(jobsRequest, 'pwa-auto-booking', inputs, origin, 'courier-day')).status,400);
  }
  assert.equal((await post(jobsRequest, 'giriton-auto-booking', targeted, origin, 'courier-day')).status,400);
  assert.equal((await post(jobsRequest, 'hub-job-autobooking', targeted, origin, 'courier-day')).status,400);
  assert.equal(calls.length, dispatchCount);
  assert.equal((await post(jobsRequest, 'pwa-auto-booking', targeted, origin, 'courier-day')).status,202);
  assert.match(calls.at(-1).path,/\/pwa-auto-booking\.yml\/dispatches$/);
  assert.deepEqual(calls.at(-1).body, {ref:'main', inputs:{
    work_date:'2026-12-17', courier_id:'1234', approved_shifts:targeted.shift_keys, dry_run:'false',
  }});
  assert.equal((await get(jobsRequest, '?job=pwa-auto-booking&run=234', 'test-token')).status,200);
});

test('booking cart dispatches multiple approved courier days exactly once', async t => {
  const {jobsRequest}=await import('../jitt_hub/functions/jobs-api.mjs?cart');
  const writes=[];
  t.mock.method(globalThis,'fetch',async (value,options)=>{
    const url=new URL(value);
    if(url.pathname.endsWith('/dispatches')) {
      writes.push({path:url.pathname,body:JSON.parse(options.body)});
      return Response.json({workflow_run_id:456});
    }
    return Response.json({workflow_runs:[]});
  });
  const entries=[
    {work_date:'2026-12-17',courier_id:'1234',shift_keys:'BUD1@07:30@123'},
    {work_date:'2026-12-18',courier_id:'5678',shift_keys:'BUD2@12:45@0'},
  ];
  assert.equal((await post(jobsRequest,'pwa-auto-booking',{entries:[entries[0],entries[0]]},origin,'courier-cart')).status,400);
  assert.equal((await post(jobsRequest,'hub-job-autobooking',{entries},origin,'courier-cart')).status,400);
  assert.equal(writes.length,0);
  assert.equal((await post(jobsRequest,'pwa-auto-booking',{entries},origin,'courier-cart')).status,202);
  assert.equal(writes.length,1);
  assert.match(writes[0].path,/pwa-auto-booking\.yml\/dispatches$/);
  assert.deepEqual(JSON.parse(writes[0].body.inputs.booking_cart),entries.map(({shift_keys,...entry})=>({...entry,approved_shifts:shift_keys})));
});

test('booking run reports shift-level errors without returning raw GitHub diagnostics', async t => {
  const {jobsRequest}=await import('../jitt_hub/functions/jobs-api.mjs');
  t.mock.method(globalThis,'fetch',async value=>{
    const url=new URL(value);
    if(url.pathname.endsWith('/pwa-auto-booking.yml/runs'))return Response.json({workflow_runs:[
      {id:99,display_title:'PWA_AUTO_BOOKING · Foglalási kosár',status:'completed',conclusion:'failure'},
    ]});
    if(url.pathname.endsWith('/actions/runs/99'))return Response.json({
      id:99,path:'.github/workflows/pwa-auto-booking.yml',head_branch:'main',status:'completed',conclusion:'failure',
    });
    if(url.pathname.endsWith('/actions/runs/99/jobs'))return Response.json({jobs:[
      {id:101,name:'PWA_AUTO_BOOKING · 2026-12-17 · #10033',status:'completed',conclusion:'failure'},
      {id:102,name:'PWA_AUTO_BOOKING · 2026-12-18 · #10033',status:'completed',conclusion:'success'},
    ]});
    assert.match(url.pathname,/check-runs\/101\/annotations$/);
    return Response.json([
      {title:'Runner warning',message:'Unrelated diagnostics'},
      {title:'PWA booking report',message:JSON.stringify({date:'2026-12-17',courierId:'10033',
        issues:[['BUD1','08:30','hub_assignment_uncertain','not_run'],['BUD2','09:00','no_free_slot','courier_not_found']]} )},
    ]);
  });
  const {run}=await (await get(jobsRequest,'?job=pwa-auto-booking&run=99&details=booking','test-token')).json();
  assert.equal(run.issues.length,2);
  assert.deepEqual(run.entries.map(entry=>[entry.date,entry.state]),[['2026-12-17','retry'],['2026-12-18','done']]);
  assert.equal(run.issues[0].time,'08:30');
  assert.equal(run.issues[0].courierId,'10033');
  assert.match(run.issues[0].message,/nem igazolta vissza/);
  assert.match(run.issues[1].message,/Giriton nem találta a futárt/);
  assert.match(run.issues[0].url,/actions\/runs\/99\/job\/101$/);
  const {attempts}=await (await get(jobsRequest,'?job=pwa-auto-booking&details=booking-history','test-token')).json();
  assert.deepEqual(attempts.map(entry=>entry.state),['retry','done']);
});

test('invalid configured token keeps public statuses visible and reports GitHub HTTP 401', async t => {
  const { jobsRequest } = await import('../jitt_hub/functions/jobs-api.mjs');
  const calls = [];
  t.mock.method(globalThis, 'fetch', async (value, options) => {
    calls.push({ value, options });
    if (options.headers.authorization) return Response.json({ message: 'Bad credentials' }, { status: 401 });
    return Response.json({ workflow_runs: [{
      id: 875, path: '.github/workflows/hub-job-courier-hub-shift-sync.yml', status: 'completed', conclusion: 'success',
    }] });
  });
  const response = await (await get(jobsRequest, '', 'invalid-token')).json();
  assert.equal(response.connected, false);
  assert.equal(response.readOnly, true);
  assert.match(response.connectionError, /HTTP 401/);
  assert.equal(response.jobs.find(job => job.id === 'hub-job-courier-hub-shift-sync').latest.id, '875');
  assert.equal(calls.length, 2);
  assert.equal(calls[1].options.headers.authorization, undefined);
  const rejected = await post(jobsRequest, 'hub-job-courier-hub-shift-sync');
  assert.equal(rejected.status, 502);
  assert.match((await rejected.json()).error, /HTTP 401/);
  assert.ok(calls.every(call => call.options.method === 'GET'));
});
