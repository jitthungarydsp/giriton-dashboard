const repo = 'jitthungarydsp/giriton-dashboard';
const github = 'https://github.com/' + repo;
const workflowApi = '/actions/workflows/';
const booking = 'Foglalás', schedules = 'MűszakPro', settlement = 'Elszámolás';
const gmail = 'Gmail-szinkronok';
const directory = 'Futártörzs';
const fields = {
  work_date: { label: 'Műszak napja', type: 'date' },
  warehouse: { label: 'Raktár', options: ['BUD1', 'BUD2'] },
  shift_start: { label: 'Kezdés', type: 'time' },
  slot_from: { label: 'Kezdés', type: 'time' },
  courier_id: { label: 'Courier ID', type: 'text', pattern: '\\d{1,12}' },
  shift_template_id: { label: 'Hub műszaksablon ID', type: 'text', pattern: '\\d{1,12}' },
  mailbox: {
    label: 'Postaláda',
    options: ['all', 'balazs.gurzo@jitt.hu', 'system@jitt.hu'],
    optionLabels: { all: 'Mindkét postaláda' },
  },
  dry_run: {
    label: 'Futtatás módja',
    options: ['false', 'true'],
    optionLabels: { false: 'Import mentéssel', true: 'Ellenőrzés mentés nélkül' },
  },
};
const oneShift = ['work_date', 'warehouse', 'shift_start', 'courier_id'];
const hubShift = ['work_date', 'warehouse', 'shift_template_id', 'slot_from', 'courier_id'];
const job = (group, id, workflowName, label, description, options = {}) => ({ group, id, workflowName, label, description, ...options });
const catalog = [
  job(booking, 'hub-job-autobooking', "HUB_JOB_AUTOBOOKING", 'Kifli Hub automatikus foglalás', 'A MűszakPro aktív igényeit a Kifli Hub azonos raktárú és azonos kezdésű műszakjaihoz párosítja, és lefoglalja őket. Az elutasításokból készül a Giriton-tartalékfutás és a táblázatexport bemenete.', { effect: 'Éles műszakfoglalás' }),
  job(booking, 'giriton-overlap-fallback', "GIRITON_OVERLAP_FALLBACK", 'Giriton tartalékfoglalás', 'A legutóbbi sikeres ütemezett Hub-foglalási futás elutasításait és feloldható futárjelöltjeit dolgozza fel. Sikertelen futárkereséskor a Felhasználók lap teljes nevével próbálkozik újra.', { source: true, effect: 'Éles Giriton-foglalás' }),
  job(booking, 'giriton-auto-booking', "Giriton Auto Booking", 'Egyedi Giriton-foglalás', 'A megadott napon, raktárban és kezdési időpontban egy futár műszakját foglalja le a Giritonban.', { singleGiriton: true, fields: oneShift, effect: 'Éles Giriton-foglalás' }),
  job(booking, 'three-day-shift-auto-booking', "Three Day Shift Auto Booking", 'Pontos és alternatív Giriton-foglalás', 'Frissíti a MűszakPro- és Giriton-adatokat, feldolgozza először a pontos, majd az alternatív műszakjavaslatokat, és visszaellenőrzi a foglalásokat.', { effect: 'Éles foglalás, alternatív időponttal is' }),
  job(booking, 'hourly-exact-shift-auto-booking', "Hourly Exact Shift Auto Booking", 'Pontos műszakok továbbítása', 'A még hiányzó, pontos egyezésű műszakokhoz foglalási futásokat indít. A sikertelen kézi igényeknél értesítést is küldhet.', { effect: 'Foglalási jobokat és értesítést indíthat' }),
  job(booking, 'hub-job-autodelete', "HUB_JOB_AUTODELETE", 'Kifli Hub automatikus műszaktörlés', 'A törlési igények alapján eltávolítja a megfelelő Kifli Hub-hozzárendeléseket. Utána a Hub-szinkron is elindulhat.', { effect: 'Éles műszaktörlés' }),
  job(booking, 'giriton-shift-delete', "Giriton Shift Delete", 'Egyedi Giriton-műszaktörlés', 'A megadott futár hozzárendelését törli a kiválasztott Giriton-műszakból.', { fields: oneShift, effect: 'Éles Giriton-műszaktörlés' }),
  job(booking, 'pwa-auto-booking', "PWA_AUTO_BOOKING", 'PWA egyedi Hub-foglalás', 'A megadott Hub műszaksablonhoz és időponthoz hozzárendeli a futárt, majd frissíti a nap Hub-adatait.', { fields: hubShift, effect: 'Éles műszakfoglalás' }),
  job(booking, 'pwa-auto-delete', "PWA_AUTO_DELETE", 'PWA egyedi Hub-törlés', 'Eltávolítja a megadott futárt a Hub-műszakból, majd frissíti a nap Hub-adatait.', { fields: hubShift, effect: 'Éles műszaktörlés' }),
  job(booking, 'pwa-schedule-bulk', "PWA_SCHEDULE_BULK", 'PWA kötegelt műszakművelet', 'A PWA-ból érkező, már létrehozott kérelem foglalásait és törléseit hajtja végre, majd frissíti az érintett napot.', { unavailable: 'A PWA Beosztás nézetéből, egy kötegelt kérelemmel indul.' }),
  job(schedules, 'hub-job-courier-hub-shift-sync', "HUB_JOB Courier Hub Sync", 'Hub-szinkron és RobotShift kapacitás', 'Letölti a BUD1 és BUD2 műszakblokkjait, foglalásait és a futárlistát. Frissíti a PWA kapacitásnaptárát, valamint a RobotShift kapacitás- és foglalási táblákat.'),
  job(schedules, 'hub-job-autobooking-export', "HUB_JOB_AUTOBOOKING_EXPORT", 'Foglalási Excel és Google Sheets export', 'A Hub-foglalás eredményeiből elkészíti az OVERLAP Excelt, és frissíti a RobotShift lapokat, a robotnaplót, a foglalási áttekintőt és a hibalistát.', { source: true }),
  job(schedules, 'daily-attendance-muszakpro', "Daily Attendance MuszakPro Refresh", 'MűszakPro és Giriton összevetése', 'Frissíti a közelgő napok jelenléti és műszak-összehasonlítását. A hiányzó egyezésekről és az új műszakokról értesítéseket is küldhet.', { effect: 'Adatfrissítés és értesítések' }),
  job(schedules, 'giriton-raw-export', "Giriton Raw Export", 'Giriton műszakexport', 'A következő 30 nap Giriton-műszakjait és a futár-hozzárendeléseket menti, majd frissíti a MűszakPro-összehasonlítást.'),
  job(schedules, 'giriton-attendance-refresh', "Giriton Attendance Refresh", 'Giriton jelenléti frissítés', 'Letölti a Giriton be- és kijelentkezéseit, amelyekből a Futár 360° jelenléti állapotai készülnek.'),
  job(schedules, 'pwa-schedule-refresh', "PWA_SCHEDULE_REFRESH", 'PWA beosztásfrissítés', 'Egy PWA-frissítési kérelem időszakára és raktáraira letölti a Hub-blokkokat, foglalásokat és hozzárendeléseket, majd újraszámítja a kapacitást.', { unavailable: 'A PWA Beosztás nézetében a Frissítés gombbal indul.' }),
  job(schedules, 'db-change-watcher', "DB change watcher", 'Beosztási adatváltozások figyelése', 'Megnézi az előző óra adatbázis-változásait, és szükség esetén elindítja a Hub/PWA szinkront.'),
  job(schedules, 'daily-vehicle-box-import', "Daily vehicle box schedule import", 'MűszakPro autóbeosztás importja', 'A BOX_NAPI lap futár- és autóbeosztásait importálja a 360 Car összevetéshez.'),
  job(settlement, 'daily-pwa-settlement-sync', "Daily PWA Settlement Sync", 'PWA elszámolási szinkron', 'Beolvassa a járműbeosztást, a lojalitási foglalási naplót és a Google bónusz/malusz adatokat, majd elindítja az elszámolási DSP-adatfolyamot.'),
  job(settlement, 'ten-minute-google-bonus-malus-sync', "Ten Minute Google Bonus Malus Sync", 'Google bónusz és malusz import', 'A Google-táblázat kézi bónusz- és malusztételeit szinkronizálja az elszámolási adatbázisba.'),
  job(settlement, 'daily-courier-financial-overview', "Daily Courier Financial Overview", 'Kifli futár-pénzügyi adatok', 'A Kifli Hub futáronkénti pénzügyi áttekintőjét importálja a kiválasztott havi időszakra.'),
  job(settlement, 'daily-jitt-invoice-performance', "Daily JITT Invoice Performance", 'Számlázási teljesítményadatok', 'A hiányzó napi Kifli Hub teljesítményadatokat importálja és elkészíti a napi futárszintű összesítőt.'),
  job(settlement, 'daily-dsp-data-refresh', "Daily DSP Data Refresh", 'DSP túra- és futáradatok frissítése', 'Frissíti a napi DSP-túrák és futárok adatait, az autó-hozzárendeléseket, a távolságokat, valamint a jelenléti ellenőrzés adatait.'),
  job(settlement, 'refresh-settlement-process-metrics', "Refresh settlement process metrics", 'Elszámolási folyamatmutatók', 'Újraszámolja és ellenőrzi az aktuális és az előző két hónap elszámolási folyamatmutatóit.'),
  job(settlement, 'morning-invoice-notifications', "Morning invoice notifications", 'Számlaértesítések és reggeli összesítő', 'Feldolgozza a számla-státuszváltozásokból függőben lévő értesítéseket és az esedékes összesítőt.', { effect: 'Értesítéseket küldhet' }),
  job(gmail, 'import-complaint-email-responses', 'Import complaint email responses', 'Gmail-import: panaszok és koordinátori értesítések',
    'A kiválasztott postaládából beolvassa a panaszok elbírálásáról szóló döntéseket és a koordinátori késés- és távolmaradási értesítéseket. Az import a Supabase-be menti a találatokat. Az ellenőrző futás csak beolvassa és feldolgozza a leveleket.',
    { fields: ['mailbox', 'dry_run'], effect: 'Gmail-levelek feldolgozása' }),
  job(directory, 'daily-courier-directory', 'Daily courier directory reconciliation', 'Futártörzs napi ellenőrzése',
    'Összeveti a Kifli Hub nyilvántartását és foglalásait, az aktív PWA-fiókokat és a MűszakPro Felhasználók lapját. Pótolja az egyértelműen igazolt hiányzó e-mail-címeket, és összesíti az eltéréseket és a hiányzó profilképeket.',
    { effect: 'Hiányzó kapcsolattartási e-mail-címek mentése' }),
];
const catalogById = new Map(catalog.map(entry => [entry.id, entry]));
const launchLocks = new Set();
export async function monthlyFinanceRefresh(env, month, requestId) {
  const token=String(env.JITT_HUB_GITHUB_TOKEN||'').trim();
  if(!token)throw new Error('A GitHub Actions-kapcsolat nincs beállítva.');
  const path='/actions/workflows/hub-monthly-finance-refresh.yml';
  const {workflow_runs:runs=[]}=await githubRequest(token,path+'/runs?branch=main&event=workflow_dispatch&per_page=50');
  if(requestId){
    const run=runs.find(run=>run.display_title==='Hub finance '+requestId);
    return {requestId,status:run?.status||'queued',conclusion:run?.conclusion||null,url:run?.html_url};
  }
  const active=runs.find(run=>run.status!=='completed'&&run.display_title?.startsWith('Hub finance '+month+'-'));
  if(active)return {requestId:active.display_title.slice('Hub finance '.length),status:active.status};
  const id=month+'-'+crypto.randomUUID();
  const [year,number]=month.split('-');
  await githubRequest(token,path+'/dispatches',{ref:'main',inputs:{request_id:id,year,month:String(Number(number))}});
  return {requestId:id,status:'queued'};
}
let financeDailyStatusCache;
export async function financeForecastDailySyncStatus(env, now=Date.now()) {
  const token=String(env.JITT_HUB_GITHUB_TOKEN||'').trim();
  if(!token)return {state:'unknown',reason:'A napi job állapota nem érhető el.'};
  if(financeDailyStatusCache&&financeDailyStatusCache.until>now)return financeDailyStatusCache.value;
  try{
    const {workflow_runs:runs=[]}=await githubRequest(token,'/actions/workflows/daily-courier-financial-overview.yml/runs?branch=main&event=schedule&per_page=10');
    const ordered=runs.filter(run=>run.event==='schedule').sort((a,b)=>String(b.created_at||'').localeCompare(String(a.created_at||'')));
    const latest=ordered[0],success=ordered.find(run=>run.status==='completed'&&run.conclusion==='success');
    let state=!latest?'unknown':latest.status!=='completed'?'running':latest.conclusion==='success'?'success':'failed';
    if(state==='success'&&(!latest.updated_at||!Number.isFinite(Date.parse(latest.updated_at))||now-Date.parse(latest.updated_at)>36*3600000))state='stale';
    const value={state,lastSuccessAt:success?.updated_at||null,lastRunAt:latest?.created_at||null,conclusion:latest?.conclusion||null};
    financeDailyStatusCache={until:now+120000,value};return value;
  }catch{return {state:'unknown',reason:'A napi job állapota nem ellenőrizhető.'};}
}
const launchAcknowledged = new Map();
let overviewCache;

async function githubRequest(token, path, body) {
  const response = await fetch('https://api.github.com/repos/' + repo + path, {
    method: body ? 'POST' : 'GET',
    headers: {
      accept: 'application/vnd.github+json',
      ...(token && { authorization: 'Bearer ' + token }),
      'x-github-api-version': '2026-03-10',
      'user-agent': 'JITT-Hub',
      ...(body && { 'content-type': 'application/json' }),
    },
    ...(body && { body: JSON.stringify(body) }),
    signal: AbortSignal.timeout(12000),
    redirect: 'manual',
  });
  if (!response.ok) {
    const limited = response.status === 429 || response.headers.get('x-ratelimit-remaining') === '0' ||
      Boolean(response.headers.get('retry-after'));
    await response.body?.cancel();
    throw Object.assign(new Error('GitHub API'), { status: response.status, limited });
  }
  return response.status === 204 ? {} : response.json();
}

const workflowPath = entry => workflowApi + entry.id + '.yml';
const runUrl = id => github + '/actions/runs/' + id;
const runId = value => /^\d{1,20}$/.test(String(value ?? '')) ? String(value) : '';
const projectRun = run => runId(run?.id) ? {
  id: runId(run.id), url: runUrl(run.id), status: run.status, conclusion: run.conclusion,
  startedAt: run.run_started_at || run.created_at, updatedAt: run.updated_at,
} : null;

const hubBookingIssues = new Map([
  ['hub_assignment_uncertain','A Hub nem igazolta vissza a foglalást. A Giriton nem próbálkozott a dupla foglalás elkerülése érdekében.'],
  ['hub_booking_not_started','A Hub-foglalás nem indult el.'],
  ['missing_exact_hub_block','Ehhez a kezdéshez nincs pontos Hub-műszak.'],
  ['hub_block_not_open','A Hub-műszak zárva van.'],
  ['no_free_slot','A Hub-műszakban nincs szabad hely.'],
  ['hub_rejected','A Hub elutasította a foglalást.'],
]);

const bookingJobs = (token,id) => githubRequest(token,'/actions/runs/'+id+'/jobs?per_page=30&filter=latest');
function projectBookingJobs(jobs, run) {
  return jobs.flatMap(job=>{
    const identity=String(job.name).match(/ · (20\d{2}-\d{2}-\d{2}) · #([1-9]\d{0,11})$/);
    if(!identity)return [];
    const conclusion=job.status==='completed'?job.conclusion:run.status==='completed'?'cancelled':null;
    return [{date:identity[1],courierId:identity[2],state:conclusion==='success'?'done':conclusion?'retry':'running',
      runId:runId(run.id),url:runUrl(run.id),attemptedAt:run.created_at||run.run_started_at}];
  });
}

async function bookingRunIssues(token, id, jobs) {
  const failed=jobs.filter(job=>job.conclusion==='failure'&&runId(job.id));
  const results=await Promise.all(failed.map(async job=>{
    const identity=String(job.name).match(/ · (20\d{2}-\d{2}-\d{2}) · #([1-9]\d{0,11})$/);
    const fallback=job.steps?.find(step=>step.conclusion==='failure')?.name;
    const url=runUrl(id)+'/job/'+job.id;
    const key={date:identity?.[1]||'',courierId:identity?.[2]||'',url};
    const path='/check-runs/'+job.id+'/annotations?per_page=30';
    const annotations=await githubRequest(token,path).catch(()=>githubRequest('',path)).catch(()=>[]);
    for(const annotation of annotations){
      if(annotation.title!=='PWA booking report')continue;
      try{
        const report=JSON.parse(annotation.message);
        if(!/^20\d{2}-\d{2}-\d{2}$/.test(report.date)||!/^[1-9]\d{0,11}$/.test(report.courierId)||!Array.isArray(report.issues))continue;
        const issues=report.issues.slice(0,100).flatMap(issue=>{
          if(!Array.isArray(issue))return [];
          const [warehouse,time,reason,outcome]=issue;
          if(!/^BUD[12]$/.test(warehouse)||!/^(?:[01]\d|2[0-3]):[0-5]\d$/.test(time))return [];
          const hub=hubBookingIssues.get(reason)||'A Hub-foglalás sikertelen.';
          const giriton=outcome==='courier_not_found'?' A Giriton nem találta a futárt.':
            outcome==='failed'?' A Giriton-foglalás is sikertelen.':'';
          return [{...key,date:report.date,courierId:report.courierId,warehouse,time,message:hub+giriton}];
        });
        if(issues.length)return issues;
      }catch{ /* Older runs may only have a failed step. */ }
    }
    return [{...key,message:fallback==='Giriton tartalék és Hub-visszaigazolás ellenőrzése'?
      'A Hub-visszaigazolás vagy a Giriton tartalék ellenőrzése hibát jelzett. A részletek a futásnaplóban vannak.':
      fallback?'A futás itt állt le: '+fallback:'A foglalási futás hibával zárult.'}];
  }));
  return results.flat();
}

function githubError(error, { write = false, dispatchSent = false } = {}) {
  if (error.limited) return 'A GitHub átmenetileg korlátozza a kéréseket. Próbáld újra később (HTTP ' + error.status + ').';
  if (error.status === 401) return 'A GitHub elutasította a Cloudflare-ben beállított tokent (HTTP 401). Ellenőrizd a secret értékét és a token érvényességét.';
  if (error.status === 403 || error.status === 404) {
    const access = write ? 'írási' : 'olvasási';
    return `A GitHub nem adott Actions ${access} hozzáférést (HTTP ${error.status}). Ellenőrizd a giriton-dashboard repót és az Actions jogosultságát a tokenen.`;
  }
  if (error.status === 422 && dispatchSent) return 'A GitHub elutasította az indítás paramétereit (HTTP 422).';
  const reason = error.status ? `HTTP ${error.status}` : 'nincs HTTP-válasz';
  return dispatchSent ? `A GitHub nem igazolta vissza az indítást (${reason}). Ismétlés előtt ellenőrizd a futáslistát.` :
    `A GitHub Actions futásai most nem olvashatók (${reason}).`;
}

const recentHubRefreshes=new Map();
export async function scheduleHubRefreshJob(env,month,start,end,requestId) {
  const token=String(env.JITT_HUB_GITHUB_TOKEN||'').trim();
  if(!token)throw Object.assign(new Error('Missing Actions token'),{publicMessage:'A Hub-szinkron indításához szükséges GitHub Actions-kapcsolat nincs beállítva.'});
  const path=workflowPath(catalogById.get('pwa-schedule-refresh'));
  const title='PWA Hub refresh ';
  const prefix=title+'jitt-hub-'+month+'-';
  const response=(id,run)=>({requestId:id,status:run?.status||'queued',conclusion:run?.conclusion||null});
  let dispatchSent=false;
  try{
    const {workflow_runs:runs=[]}=await githubRequest(token,path+'/runs?branch=main&event=workflow_dispatch&per_page=50');
    if(requestId)return response(requestId,runs.find(run=>run.display_title===title+requestId));
    const active=runs.find(run=>run.status!=='completed'&&run.display_title?.startsWith(prefix));
    if(active)return response(active.display_title.slice(title.length),active);
    const previous=recentHubRefreshes.get(month);
    if(previous&&Date.now()<previous.until&&!runs.some(run=>run.display_title===title+previous.id))return response(previous.id);
    const id=prefix.slice(title.length)+crypto.randomUUID();
    dispatchSent=true;
    await githubRequest(token,path+'/dispatches',{ref:'main',inputs:{
      request_id:id,start_date:start,end_date:end,warehouse_ids:'1,2',
    }});
    for(const [key,refresh] of recentHubRefreshes)if(Date.now()>=refresh.until)recentHubRefreshes.delete(key);
    recentHubRefreshes.set(month,{id,until:Date.now()+45000});
    return response(id);
  }catch(error){
    throw Object.assign(error,{publicMessage:githubError(error,{write:dispatchSent,dispatchSent})});
  }
}

async function workflowSummary(token, entry, runs) {
  const lastSuccess = runs.find(run => run.conclusion === 'success') ||
    (runs.length && (await githubRequest(token, workflowPath(entry) +
      '/runs?branch=main&status=success&per_page=1').catch(() => null))?.workflow_runs?.[0]);
  return { latest: projectRun(runs[0]), lastSuccess: projectRun(lastSuccess), error: false };
}

async function overview(token) {
  if (overviewCache?.token === token && Date.now() - overviewCache.at < overviewCache.ttl) return overviewCache.result;
  const states = {};
  const [first, ...others] = catalog;
  let connectionError = '';
  if (token) {
    try {
      const { workflow_runs: runs = [] } = await githubRequest(token, workflowPath(first) + '/runs?branch=main&per_page=6');
      states[first.id] = await workflowSummary(token, first, runs);
    } catch (error) {
      connectionError = githubError(error);
    }
  }
  const connected = Boolean(token) && !connectionError;
  let readOnly = false;
  if (connected) {
    for (let i = 0; i < others.length; i += 5) {
      await Promise.all(others.slice(i, i + 5).map(async entry => {
        try {
          const { workflow_runs: runs = [] } = await githubRequest(token, workflowPath(entry) + '/runs?branch=main&per_page=6');
          states[entry.id] = await workflowSummary(token, entry, runs);
        } catch {
          states[entry.id] = { error: true };
        }
      }));
    }
  } else {
    try {
      const { workflow_runs: runs = [] } = await githubRequest('', '/actions/runs?branch=main&per_page=100');
      for (const entry of catalog) {
        const matching = runs.filter(run => run.path?.split('@')[0] === '.github/workflows/' + entry.id + '.yml');
        states[entry.id] = { latest: projectRun(matching[0]), lastSuccess: projectRun(matching.find(run => run.conclusion === 'success')) };
      }
      readOnly = true;
    } catch {
      for (const entry of catalog) states[entry.id] = { error: true };
    }
  }
  const result = { states, connected, connectionError, readOnly };
  overviewCache = { token, at: Date.now(), ttl: connected ? 45000 : 90000, result };
  return result;
}

function dispatchInputs(entry, supplied) {
  if (!supplied || typeof supplied !== 'object' || Array.isArray(supplied)) return null;
  const allowed = entry.fields || [];
  if (Object.keys(supplied).some(name => !allowed.includes(name))) return null;
  const inputs = {};
  for (const name of allowed) {
    const value = typeof supplied[name] === 'string' ? supplied[name].trim() : '';
    const field = fields[name];
    if (field.type === 'date' && (!/^\d{4}-\d{2}-\d{2}$/.test(value) || new Date(value).toJSON()?.slice(0, 10) !== value) ||
        field.type === 'time' && !/^(?:[01]\d|2[0-3]):[0-5]\d$/.test(value) ||
        field.options && !field.options.includes(value) ||
        field.pattern && !new RegExp('^' + field.pattern + '$').test(value)) return null;
    inputs[name] = value;
  }
  if (entry.singleGiriton) {
    const { work_date, ...shift } = inputs;
    return { ...shift, start_date: work_date, end_date: work_date, booking_engine: 'uidl', dry_run: 'false' };
  }
  return inputs;
}

function courierDayInputs(supplied) {
  if (!supplied || typeof supplied !== 'object' || Array.isArray(supplied)) return null;
  const {shift_keys: raw, ...fields} = supplied;
  const inputs = dispatchInputs({fields:['work_date','courier_id']}, fields);
  if (!inputs || !/^20\d{2}-/.test(inputs.work_date) || !/^[1-9]\d{0,11}$/.test(inputs.courier_id)) return null;
  if (typeof raw !== 'string' || raw.length > 3000) return null;
  const shifts = raw.split(',');
  if (shifts.length > 100 || shifts.some(shift => !/^BUD[12]@(?:[01]\d|2[0-3]):[0-5]\d@(?:0|[1-9]\d{0,14})$/.test(shift)) ||
      new Set(shifts.map(shift => shift.slice(0,10))).size !== shifts.length) return null;
  return {work_date:inputs.work_date, courier_id:inputs.courier_id, approved_shifts:raw, dry_run:'false'};
}

function courierCartInputs(supplied) {
  if (!supplied || typeof supplied !== 'object' || Object.keys(supplied).length !== 1 ||
      !Array.isArray(supplied.entries) || supplied.entries.length < 1 || supplied.entries.length > 10) return null;
  const entries = supplied.entries.map(courierDayInputs);
  if (entries.some(entry => !entry) ||
      new Set(entries.map(entry => entry.work_date+'|'+entry.courier_id)).size !== entries.length ||
      entries.reduce((sum,entry) => sum + entry.approved_shifts.split(',').length,0) > 100) return null;
  return {booking_cart:JSON.stringify(entries.map(({work_date,courier_id,approved_shifts})=>
    ({work_date,courier_id,approved_shifts}))),dry_run:'false'};
}

export async function jobsRequest(request, url, env, respond, {teamlead=false}={}) {
  const token = String(env.JITT_HUB_GITHUB_TOKEN || '').trim();
  const id = url.searchParams.get('job');
  const entry = catalogById.get(id);
  if (request.method === 'GET') {
    const checkedId = url.searchParams.get('run');
    if(id==='pwa-auto-booking'&&!checkedId&&url.searchParams.get('details')==='booking-history'){
      if(!token)return respond({attempts:[]});
      try{
        const {workflow_runs:runs=[]}=await githubRequest(token,workflowPath(entry)+'/runs?branch=main&event=workflow_dispatch&per_page=8');
        const relevant=runs.filter(run=>['PWA_AUTO_BOOKING · Napi foglalás','PWA_AUTO_BOOKING · Foglalási kosár'].includes(run.display_title)&&runId(run.id));
        const attempts=await Promise.all(relevant.map(async run=>{
          const {jobs=[]}=await bookingJobs(token,run.id).catch(()=>({}));
          return projectBookingJobs(jobs,run);
        }));
        return respond({attempts:attempts.flat()});
      }catch(error){return respond({error:githubError(error)},502);}
    }
    if (id || checkedId) {
      if (!entry || !runId(checkedId)) return respond({ error: 'Érvénytelen job vagy futásazonosító.' }, 400);
      if (!token) return respond({ error: 'A GitHub Actions-kapcsolat nincs beállítva.' }, 503);
      try {
        const run = await githubRequest(token, '/actions/runs/' + checkedId);
        if (run.path?.split('@')[0] !== '.github/workflows/' + entry.id + '.yml' || run.head_branch !== 'main') {
          return respond({ error: 'A futás nem ehhez a jobhoz tartozik.' }, 404);
        }
        const projected=projectRun(run);
        if(entry.id==='pwa-auto-booking'&&url.searchParams.get('details')==='booking'){
          const {jobs=[]}=await bookingJobs(token,checkedId).catch(()=>({}));
          projected.entries=projectBookingJobs(jobs,run);
          if(run.status==='completed'&&run.conclusion==='failure')
            projected.issues=await bookingRunIssues(token,checkedId,jobs).catch(()=>[]);
        }
        return respond({ run: projected });
      } catch (error) {
        return respond({ error: githubError(error) }, 502);
      }
    }
    const { states, ...connection } = await overview(token);
    return respond({ ...connection, jobs: catalog.map(({ source, singleGiriton, ...item }) => ({
      ...item, url: github + '/actions/workflows/' + item.id + '.yml',
      fields: (item.fields || []).map(name => ({ name, ...fields[name] })), ...states[item.id],
    })) });
  }

  if (request.headers.get('origin') !== url.origin) return respond({ error: 'Érvénytelen kérésforrás.' }, 403);
  if (!request.headers.get('content-type')?.includes('application/json')) return respond({ error: 'JSON kérés szükséges.' }, 415);
  const payload = await request.json().catch(() => null);
  const selected = catalogById.get(payload?.job);
  if (!selected || selected.unavailable) return respond({ error: 'Ez a job innen nem indítható.' }, 400);
  if (teamlead && payload.scope !== undefined) return respond({error:'Csak a Jobok felület indításai engedélyezettek.'},403);
  const cart = payload.scope === 'courier-cart';
  const targeted = cart || payload.scope === 'courier-day';
  if ((payload.scope !== undefined && !targeted) || (targeted && selected.id !== 'pwa-auto-booking')) {
    return respond({error:'Érvénytelen foglalási hatókör.'},400);
  }
  const inputs = cart ? courierCartInputs(payload.inputs) :
    targeted ? courierDayInputs(payload.inputs) : dispatchInputs(selected, payload.inputs);
  if (!inputs) return respond({ error: 'Ellenőrizd a job paramétereit.' }, 400);
  if (!token) return respond({ error: 'A GitHub Actions-kapcsolat nincs beállítva.' }, 503);
  if (launchLocks.has(selected.id) || Date.now() < (launchAcknowledged.get(selected.id) || 0)) {
    return respond({ error: 'Ennek a jobnak már folyamatban van az indítása.' }, 409);
  }

  launchLocks.add(selected.id);
  let dispatchSent = false;
  try {
    const path = workflowPath(selected);
    const { workflow_runs: recent = [] } = await githubRequest(token, path + '/runs?branch=main&per_page=6');
    if (recent.some(run => run.status !== 'completed')) {
      return respond({ error: 'Ebből a jobból már van futó vagy várakozó példány.' }, 409);
    }
    if (selected.source) {
      const { workflow_runs: source = [] } = await githubRequest(token, workflowApi +
        'hub-job-autobooking.yml/runs?branch=main&event=schedule&status=success&per_page=1');
      if (!runId(source[0]?.id)) return respond({ error: 'Nincs sikeres ütemezett Hub-foglalási futás, amelyből elindulhat.' }, 409);
      inputs.source_run_id = runId(source[0].id);
      if (selected.id === 'giriton-overlap-fallback') inputs.dry_run = 'false';
    }
    dispatchSent = true;
    const receipt = await githubRequest(token, path + '/dispatches', { ref: 'main', inputs });
    launchAcknowledged.set(selected.id, Date.now() + 30000);
    overviewCache = undefined;
    const id = runId(receipt.workflow_run_id);
    return respond({ accepted: true, run: id ? { id, url: runUrl(id), status: 'queued' } : null }, 202);
  } catch (error) {
    return respond({ error: githubError(error, { write: dispatchSent, dispatchSent }) }, 502);
  } finally {
    launchLocks.delete(selected.id);
  }
}
