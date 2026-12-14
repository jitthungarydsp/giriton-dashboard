const fs=require('node:fs'),path=require('node:path'),vm=require('node:vm'),assert=require('node:assert/strict');
const c={URL,URLSearchParams,Request,Response,fetch,TextEncoder,TextDecoder,Intl,Date,AbortSignal,atob,console};vm.createContext(c);
vm.runInContext(fs.readFileSync(path.join(__dirname,'../jitt_hub/worker.js'),'utf8').replace('export default','const worker ='),c);
const id='5e1b55ca-31cc-41b4-a13e-f12bd2182972';
const base={id,created_at:'2026-12-06T12:04:00Z',forwarding_reference:'P-261206-110'};
const mail={courier_id:'7958',sender:'Kifli <noreply@appsheet.com>',received_at:'2026-12-09T13:32:42Z',subject:'Panasz elbírálva: P-261206-110 - Elutasítva',body_text:`Panasz azonosító: P-261206-110\nFutár: Teszt (7958)\nJITT reklamáció: ${id}\nDöntés: Elutasítva\nIndoklás: A túra optimalizált volt\nKérjük, hivatkozzon.`};
let cases=[{...base}];c.qualityPartnerDecisions(cases,[mail],'7958');
assert.equal(cases[0].partnerDecision?.status,'rejected');assert.equal(cases[0].partnerDecision?.reason,'A túra optimalizált volt');
for(const bad of [{...mail,sender:'other@example.com'},{...mail,courier_id:'2'},{...mail,body_text:mail.body_text.replace(id,'22222222-2222-4222-8222-222222222222')},{...mail,received_at:'2026-12-01T10:00:00Z'}]){cases=[{...base}];c.qualityPartnerDecisions(cases,[bad],'7958');assert.equal(cases[0].partnerDecision,undefined);}
cases=[{...base}];c.qualityPartnerDecisions(cases,[mail,{...mail,subject:mail.subject.replace('Elutasítva','Elfogadva'),body_text:mail.body_text.replace('Döntés: Elutasítva','Döntés: Elfogadva')}],'7958');assert.ok(cases[0].partnerDecisionWarning);assert.equal(cases[0].partnerDecision,undefined);
(async()=>{
  c.loadCourier360MonthlyRoutes=async()=>({items:[],total:0});
  c.supabaseFetch=async(env,schema,table)=>{
    if(table==='pwa_quality_complaints')return [{...base,topic:'uncleanedTimeWindowLate',status:'forwarded',affected_items:[{date:'2026-12-04',routeId:'1628445'}]}];
    if(table==='complaint_email_responses'){assert.equal(env.SUPABASE_READ_KEY,'service');return [mail];}
    if(table==='pwa_courier_route_quality_report')return [{work_date:'2026-12-04',route_id:'1628445',late_stop_count:1,late_stop_minutes:4}];
    return [];
  };
  const result=await (await c.courier360Statistics({SUPABASE_READ_KEY:'read',SUPABASE_SERVICE_ROLE_KEY:'service'},'7958','2026-12-01',new Date('2026-12-14T12:00:00Z'),true)).json();
  const entry=result.qualitySummary.details.uncleanedTimeWindowLate[0].complaints[0];
  assert.equal(entry.partnerDecision.status,'rejected');assert.equal(entry.partnerDecision.reason,'A túra optimalizált volt');
  console.log('Hub partner decision matching and statistics passed');
})().catch(err=>{console.error(err);process.exitCode=1;});
