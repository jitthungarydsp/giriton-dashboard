const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),vm=require('node:vm');
test('November invoice example shows income lines without a grand total or PDF link',()=>{
  const context={Intl};vm.createContext(context);vm.runInContext(fs.readFileSync('pwa/tig-preview.js','utf8'),context);
  const tig={available:true,finalTotalHuf:115000,rows:[{key:'transfer_service',label:'Szállítási díj',netHuf:105000,grossHuf:105000},{key:'tip',label:'Borravaló',netHuf:10000,grossHuf:10000}]};
  const html=context.JittTigPreview.render(tig,{hideTotal:true,hideDownload:true});
  assert.match(html,/Szállítási díj/);assert.match(html,/Borravaló/);
  assert.doesNotMatch(html,/tig-total-card|végösszeg|tig-download-link/);
  assert.match(context.JittTigPreview.render(tig),/tig-total-card/);
});
