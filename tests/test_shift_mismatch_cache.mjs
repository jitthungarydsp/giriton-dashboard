import {test} from 'node:test';
import {strict as assert} from 'node:assert';
import {cachedShiftMismatches} from '../jitt_hub/shift-mismatch-cache.mjs';
test('shares requests, isolates projects and days, and expires successful results',async()=>{
 let calls=0,clock=100000;const real=Date.now;Date.now=()=>clock;
 try {
  const load=async()=>{calls++;return [{n:calls}]};
  const opts={project:'project-a',date:'2026-12-19',load};
  const [a,b]=await Promise.all([cachedShiftMismatches(opts),cachedShiftMismatches(opts)]);
  assert.deepEqual(a,b);assert.equal(calls,1);
  await cachedShiftMismatches({...opts,date:'2026-12-20'});await cachedShiftMismatches({...opts,project:'project-b'});assert.equal(calls,3);
  clock+=60001;await cachedShiftMismatches(opts);assert.equal(calls,4);
 } finally {Date.now=real;}
});
test('failures and truncated results are not cached',async()=>{
 let calls=0;const options={project:'bad-project',date:'2026-12-19',load:async()=>{calls++;throw Error('offline')}};
 await assert.rejects(()=>cachedShiftMismatches(options));await assert.rejects(()=>cachedShiftMismatches(options));assert.equal(calls,2);
 await assert.rejects(()=>cachedShiftMismatches({...options,load:async()=>Array(10000).fill({})}));
 assert.deepEqual(await cachedShiftMismatches({...options,load:async()=>[]}),[]);
});
