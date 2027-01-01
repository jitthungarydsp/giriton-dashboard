const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs');
test('courier statistics uses one profile with booking and performance summaries',()=>{
 const html=fs.readFileSync('jitt_hub/index.html','utf8'),js=fs.readFileSync('jitt_hub/courier-performance.js','utf8'),theme=fs.readFileSync('jitt_hub/hub-light-theme.css','utf8');
 assert.match(html,/id="cp-profile-summary"/);assert.match(html,/data-cp-tab="overview"/);assert.match(js,/function renderProfile\(\)/);assert.match(js,/loadDetail\('overview'\)/);assert.match(js,/data-cp-row/);assert.match(theme,/#app \.sidebar/);assert.match(theme,/--c360-surface:#fff/);
});
