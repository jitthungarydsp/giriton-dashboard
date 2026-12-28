import {test} from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
const now=Date.parse('2026-12-28T10:00:00Z');
async function freshStatus(runs){const mod=await import('../jitt_hub/functions/jobs-api.mjs?test='+Math.random());const old=globalThis.fetch;globalThis.fetch=async()=>new Response(JSON.stringify({workflow_runs:runs}),{status:200});try{return await mod.financeForecastDailySyncStatus({JITT_HUB_GITHUB_TOKEN:'token'},now)}finally{globalThis.fetch=old}}
const run=(status,conclusion,updated='2026-12-28T05:10:00Z')=>({event:'schedule',status,conclusion,updated_at:updated,created_at:'2026-12-28T04:45:00Z'});
test('daily job status reports actual failure, execution, success and old success honestly',async()=>{
 assert.equal((await freshStatus([run('completed','success')])).state,'success');
 assert.equal((await freshStatus([run('completed','failure')])).state,'failed');
 assert.equal((await freshStatus([run('in_progress',null)])).state,'running');
 assert.equal((await freshStatus([run('completed','success','2026-12-25T05:10:00Z')])).state,'stale');
 assert.equal((await freshStatus([run('completed','success','bad-date')])).state,'stale');
 assert.equal((await freshStatus([])).state,'unknown');
});
test('daily scheduled source sync precedes vehicle and route-statistics stages without modifying manual dry runs',()=>{
 const workflow=fs.readFileSync('.github/workflows/daily-courier-financial-overview.yml','utf8');
 assert.match(workflow,/cron:\s*"45 4 \* \* \*"/);
 assert.ok(workflow.indexOf('Sync Courier Hub financial overview raw')<workflow.indexOf('Refresh vehicle data for financial forecast'));
 assert.ok(workflow.indexOf('Refresh vehicle data for financial forecast')<workflow.indexOf('Refresh route statistics for financial forecast'));
 assert.match(workflow,/if: github\.event_name == 'schedule'\s+run: python scripts\/sync_courier_hub_vehicles/);
 assert.match(workflow,/if: github\.event_name == 'schedule'\s+run: python scripts\/build_courier_hub_statistics/);
});
test('daily sync accepts the established username/password authentication without requiring a static authorization header',()=>{
 const workflow=fs.readFileSync('.github/workflows/daily-courier-financial-overview.yml','utf8');assert.match(workflow,/browser-actions\/setup-chrome@v1/);assert.match(workflow,/\[ -z "\$COURIER_HUB_COOKIE" \] && \[ -z "\$COURIER_HUB_AUTHORIZATION" \]/);assert.match(workflow,/COURIER_HUB_AUTH_CACHE_FILE: \/tmp\/daily-finance-hub-auth\.json/);assert.doesNotMatch(workflow,/test -n "\$COURIER_HUB_AUTHORIZATION" \|\|/);
});
