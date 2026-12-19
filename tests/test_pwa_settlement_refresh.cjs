const {test}=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),vm=require('node:vm');
const source=fs.readFileSync('pwa/app.js','utf8').replace(/\r\n/g,'\n');
test('route timer refreshes tours without redrawing an active settlement or documents page',async()=>{
 const start=source.indexOf('setInterval(() => {\n  // Interactive settlement');
 const end=source.indexOf('\nstartQueueTimer();',start);
 assert.ok(start>=0&&end>start);
 const timers=[],calls=[],state={user:{},section:'settlement'},document={hidden:false};
 const ctx={state,document,setInterval:(fn,delay)=>timers.push({fn,delay}),ROUTE_LIVE_REFRESH_MS:120000,COORDINATOR_LIVE_REFRESH_MS:120000,VEHICLE_LIVE_REFRESH_MS:120000,
  withSilentLoading:fn=>Promise.resolve(fn()),currentSectionRefresh:()=>calls.push('section'),loadCurrentRoute:()=>calls.push('route'),loadCoordinatorLiveMap:()=>{},loadDepartureHelper:()=>{},loadVehicleAssignments:()=>{}};
 vm.runInNewContext(source.slice(start,end),ctx);
 assert.equal(timers.length,5);
 for(const section of ['settlement','documents','workflow']){state.section=section;timers.forEach(timer=>timer.fn());}
 assert.deepEqual(calls,[]);
 state.section='tours';timers.find(timer=>timer.delay===120000).fn();assert.deepEqual(calls,['route']);
 document.hidden=true;timers.forEach(timer=>timer.fn());assert.deepEqual(calls,['route']);
});
test('settlement workflow is not redrawn by visibility or the old two-minute timer',()=>{
 assert.doesNotMatch(source,/if\s*\(!\["settlement", "documents"\]\.includes\(state\.section\)\)/);
 assert.doesNotMatch(source,/visibilitychange[\s\S]{0,180}loadWorkflow/);
 assert.match(source,/section === "settlement" && \(!state\.workflow \|\| previousSection !== section\)\) loadWorkflow\(\)/);
 assert.match(source,/\$\("#workflow-refresh"\)\.addEventListener\("click", \(\) => \{\s*loadWorkflow\(\)/);
});
