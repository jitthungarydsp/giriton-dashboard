const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const test = require('node:test');
const source = fs.readFileSync(require('node:path').join(__dirname, '../pwa/app.js'), 'utf8');
function setup() {
  const node = {};
  const context = { state: { statistics: { month: '2026-11' }, user: {} }, $: () => node, QUALITY_COMPLAINT_START_MONTH:'2026-11',
    Date: class extends Date { constructor(...args) { super(...(args.length ? args : ['2026-12-06T09:00:00Z'])); } },
    URLSearchParams, encodeURIComponent, shortDateTime: String,
    escapeHtml: value => String(value || '').replaceAll('<', '&lt;').replaceAll('>', '&gt;') };
  vm.runInNewContext(source.slice(source.indexOf('function qualityComplaintStatus('), source.indexOf('async function loadQualityComplaints(')), context);
  vm.runInNewContext(source.slice(source.indexOf('function renderCourierRouteSignals('), source.indexOf('function qualityShiftTimes(')), context);
  vm.runInNewContext(source.slice(source.indexOf('function qualityShiftTimes('), source.indexOf('function renderComplaintShiftDetails(')), context);
  vm.runInNewContext(source.slice(source.indexOf('function qualityComplaintDailyBucket('), source.indexOf('function qualityComplaintDays(')), context);
  return { context, node };
}
test('all statuses, dates and escaped admin response shown inside monthly quality summary', () => {
  const { context } = setup();
  const html = context.renderCourierQualityComplaints({ qualityComplaints: [
    { id: 'a', topic: 'lateShift', status: 'open', created_at: '2026-10-29' },
    { id: 'b', topic: 'noShow', status: 'forwarded', forwarded_at: '2026-10-30' },
    { id: 'c', status: 'closed', closed_at: '2026-10-31', admin_response: '<script>Válasz</script>' },
  ] });
  for (const label of ['Nyitott', 'Továbbított', 'Lezárt', '2026-10-30', '2026-10-31', '&lt;script&gt;Válasz']) assert.ok(html.includes(label));
  assert.ok(!html.includes('data-complaint-action'));
});
test('load errors are distinct from no submitted complaint', () => {
  const { context } = setup();
  assert.match(context.renderCourierQualityComplaints({ qualityComplaintsError: true }), /nem sikerült lekérni/);
  assert.match(context.renderCourierQualityComplaints({ qualityComplaints: [] }), /nincs beküldött/);
});
test('an old month response cannot overwrite current month data', async () => {
  const { context, node } = setup();
  let resolve;
  context.api = () => new Promise(done => { resolve = done; });
  const pending = context.refreshCourierQualityComplaints();
  context.state.statistics = { month: '2026-10' };
  resolve({ items: [{ id: 'old' }] });
  await pending;
  assert.equal(context.state.statistics.qualityComplaints, undefined);
  assert.equal(node.innerHTML, undefined);
});

test('complaints before the opening month are not fetched', async () => {
  const { context } = setup();
  context.state.statistics = {month:'2026-10'};
  context.api = () => assert.fail('Before opening month');
  await context.refreshCourierQualityComplaints();
});

test('December is open for complaints and January has not started yet', async () => {
  const { context } = setup();
  assert.equal(context.qualityComplaintMonthIsOpen('2026-12'),true);
  assert.equal(context.qualityComplaintMonthIsOpen('2027-01'),false);
  context.state.statistics = {month:'2026-12'};
  const topic = 'uncleanedTimeWindowLate';
  const details = {[topic]: [{date:'2026-12-04',routeId:'1629393',label:'Route 1629393'}]};
  assert.match(context.renderQualitySummaryDetails(topic,details,context.state.statistics),/data-quality-reclamation-topic/);
  const urls = [];
  context.api = async url => { urls.push(url); return {items:[]}; };
  await context.refreshCourierQualityComplaints();
  assert.ok(urls.some(url => url.includes('/complaints/mine?month=2026-12')));
});

test('route and shift signals appear with safe text and owned photo links', () => {
  const { context } = setup();
  const html = context.renderCourierQualityComplaints({ qualityComplaints: [], routeSignals: {
    alerts: [{id:12, alert_type:'bag_missing', route_id:'tour', message:'<script>test</script>', created_at:'2026-10-10', photos:['photo-id']},
      {id:13, alert_type:'delay', message:'Késés', status:'auto'}],
    shifts:[{work_date:'2026-10-11',start_time:'07:45',end_time:'15:00',event_type:'coordinator_shift_late',warehouse:'BUD1'}]
  }});
  for (const text of ['Táskahiány','Túra közbeni késés','Műszakkésés','Koordinátor által','&lt;script&gt;', '/api/quality/route-signals/12/photos/photo-id']) assert.ok(html.includes(text),text);
  assert.ok(!html.includes('<script>'));
  assert.ok(html.includes('nem jelent elfogadott reklamációt'));
});

test('route signal errors do not hide existing complaints', async () => {
  const { context } = setup();
  context.api = async url => {
    if (url.includes('route-signals')) throw Error('unavailable');
    return {items:[{id:'complaint',status:'open',message:'Existing complaint'}]};
  };
  await context.refreshCourierQualityComplaints();
  assert.equal(context.state.statistics.qualityComplaints.length,1);
  assert.equal(context.state.statistics.routeSignalsError,true);
});

test('quality details show the status only beside the matching route or shift', () => {
  const { context } = setup();
  const day = '2026-11-12';
  const payload = { month: '2026-11', qualityComplaints: [
    { topic: 'cleanedTimeWindowLate', status: 'forwarded', affected_items: [{ date: day, routeId: '12' }] },
    { topic: 'lateShift', status: 'open', affected_items: [{ date: day, label: '7:45–12:15' }] },
    { topic: 'noShow', status: 'closed', affected_items: [{ date: day, label: 'Műszak' }] },
  ] };
  const render = (topic, row) => context.renderQualitySummaryDetails(topic, { [topic]: [row] }, payload);
  assert.match(render('uncleanedTimeWindowLate', { date: day, routeId: 12 }), /Reklamálva · Továbbított/);
  assert.match(render('uncleanedTimeWindowLate', { date: day, routeId: '13' }), /data-quality-reclamation-topic/);
  assert.match(render('uncleanedTimeWindowLate', { date: day }), /data-quality-reclamation-topic/);
  assert.match(render('lateShift', { date: day, label: '2026-11-12T07:45:00+00:00' }), /Reklamálva · Nyitott/);
  assert.match(render('lateShift', { date: day, label: '07:45-11:00' }), /data-quality-reclamation-topic/);
  assert.match(render('lateShift', { date: day, label: '13:00-17:30' }), /data-quality-reclamation-topic/);
  assert.match(render('noShow', { date: day, label: '07:45' }), /Reklamálva · Lezárt/);
});

test('refresh updates an open quality detail before the separate signal request finishes', async () => {
  const { context, node } = setup();
  const detailsNode = {};
  node.querySelector = () => detailsNode;
  context.state.statisticsQualityTopic = 'uncleanedTimeWindowLate';
  context.state.statistics.qualitySummary = { details: { uncleanedTimeWindowLate: [{ date: '2026-11-12', routeId: '12' }] } };
  context.pastQualityDetails = rows => rows;
  let resolveSignals;
  context.api = async url => url.includes('route-signals') ? new Promise(done => { resolveSignals = done; })
    : { items: [{ topic: 'uncleanedTimeWindowLate', status: 'open', affected_items: [{ routeId: '12' }] }] };
  const pending = context.refreshCourierQualityComplaints();
  await new Promise(done => setImmediate(done));
  assert.match(detailsNode.outerHTML, /Reklamálva · Nyitott/);
  resolveSignals({ alerts: [], shifts: [] });
  await pending;
});

test('admin signals identify courier, type, escaped note and photo preview owner', () => {
  const { context } = setup();
  const html=context.renderAdminRouteSignals({alerts:[{id:'a',courier_id:42,courier_name:'<name>',alert_type:'bag_missing',message:'<script>',photos:['photo']}],shifts:[{courier_id:43,courier_name:'Other',event_type:'coordinator_shift_late',work_date:'2026-10-10'}],hasMore:true});
  for(const value of ['Táskahiány','Műszakkésés','&lt;name&gt;','&lt;script&gt;','?courier=42','Koordinátor által','data-route-signals-next'])assert.ok(html.includes(value),value);
  assert.ok(!html.includes('<script>'));
});
