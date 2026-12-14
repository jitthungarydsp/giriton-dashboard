const {test}=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),vm=require('node:vm');
test('confirmed complaints appear forwarded even when an old delivery failed',()=>{
 const ctx={document:{addEventListener(){}},console};vm.createContext(ctx);vm.runInContext(fs.readFileSync('jitt_hub/reki.js','utf8'),ctx);
 for(const state of ['failed','uncertain','prepared']){
  assert.equal(ctx.rekiState({id:'case',status:'open',delivery:{state}}),'review');
  assert.equal(ctx.rekiState({id:'case',status:'forwarded',delivery:{state}}),'forwarded');
 }
});
