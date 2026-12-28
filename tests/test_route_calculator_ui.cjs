const {test}=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs');
const {chromium}=require('playwright');
test('loyalty choices and recalculate button produce consistent results',async()=>{
 const browser=await chromium.launch({channel:'chrome',headless:true});try{
  const page=await browser.newPage();const html=fs.readFileSync('jitt_hub/index.html','utf8');
  const form=html.match(/<form id="route-calculator-form"[\s\S]*?<\/form>/)[0];
  await page.setContent(form+'<div id="route-calculator-output"></div>');
  await page.addScriptTag({content:fs.readFileSync('jitt_hub/route-calculator.js','utf8')});
  await page.evaluate(()=>document.dispatchEvent(new Event('DOMContentLoaded')));
  await page.locator('[name=vat]').fill('0');await page.locator('[name=phone]').fill('0');await page.locator('[name=city]').fill('30');await page.locator('[name=addresses]').fill('17');
  const total=page.locator('.rc-summary strong').first();assert.match(await total.innerText(),/519\s*000/);
  await page.locator('[name=loyalty]').selectOption('1000');assert.equal(await page.locator('[name=loyaltyEnabled]').isChecked(),true);assert.match(await total.innerText(),/549\s*000/);
  await page.getByRole('button',{name:'Újraszámolás'}).click();assert.match(await total.innerText(),/549\s*000/);
  await page.locator('[name=loyalty]').selectOption('0');assert.equal(await page.locator('[name=loyaltyEnabled]').isChecked(),false);assert.match(await total.innerText(),/519\s*000/);
  await page.locator('[name=loyaltyEnabled]').check();assert.equal(await page.locator('[name=loyalty]').inputValue(),'1000');assert.match(await total.innerText(),/549\s*000/);
  await page.locator('[name=loyaltyEnabled]').uncheck();assert.equal(await page.locator('[name=loyalty]').inputValue(),'0');assert.match(await total.innerText(),/519\s*000/);
  await page.locator('[name=addresses]').fill('15');await page.locator('[name=vat]').fill('27');await page.locator('[name=phone]').fill('5200');await page.locator('[name=discount]').check();
  await page.locator('[name=loyaltyEnabled]').check();assert.match(await total.innerText(),/537\s*000/);
  await page.locator('[name=loyaltyEnabled]').uncheck();assert.match(await total.innerText(),/507\s*000/);
  assert.match(await page.locator('.rc-summary strong').nth(1).innerText(),/110\s*760/);
  await page.getByRole('button',{name:'Újraszámolás'}).click();assert.match(await total.innerText(),/507\s*000/);
  assert.match(await page.locator('#route-calculator-output').innerText(),/Kedvezmény · 0%/);
  await page.locator('[name=city]').fill('35');assert.match(await page.locator('#route-calculator-output').innerText(),/Kedvezmény · 10%/);
  await page.locator('[name=city]').fill('70');assert.match(await page.locator('#route-calculator-output').innerText(),/Kedvezmény · 20%/);
  await page.locator('[name=city]').fill('30');await page.locator('[name=addresses]').fill('17');await page.locator('[name=vat]').fill('0');
  await page.locator('[name=vehicle]').selectOption('l2_active_small');assert.match(await total.innerText(),/534\s*000/);
  assert.match(await page.locator('#route-calculator-output').innerText(),/Autóhasználat/);
  await page.locator('[name=vehicle]').selectOption('own');assert.equal(await page.locator('[data-own-rates]').isVisible(),true);
  await page.locator('[name=ownCity]').fill('9500');await page.locator('[name=ownRegion]').fill('11000');assert.match(await total.innerText(),/519\s*000/);
 }finally{await browser.close()}
});
