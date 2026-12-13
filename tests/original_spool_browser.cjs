const assert = require('node:assert/strict');
const fs = require('node:fs');
const { chromium } = require('playwright-core');

async function main() {
  const browser = await chromium.launch({ executablePath: process.env.CHROME_EXECUTABLE_PATH });
  try {
    const page = await browser.newPage();
    const html = fs.readFileSync('src/original_spool_page.h','utf8').split('R"FILAMAN(')[1].split(')FILAMAN"')[0];
    const f = { id: 4, name: 'Fixture PLA', material: 'PLA', spool_weight: 200 };
    const scan = { session: '10', state: 'choose', gross: 1050, spool: 0 };
    const writes = [];
    await page.route('http://scale.test/**', async route => {
      const path = new URL(route.request().url()).pathname;
      if (path === '/original-spool') return route.fulfill({ contentType:'text/html', body:html });
      if (path === '/api/url') return route.fulfill({ json:{ spoolman_url:'http://scale.test' } });
      if (path === '/api/v1/filament') return route.fulfill({ json:[f] });
      if (path === '/api/v1/spool') return route.fulfill({ json:[{id:31,filament:f}] });
      assert.equal(path, '/api/original-spool');
      if (route.request().method() === 'POST') {
        assert.equal(route.request().headers()['x-filaman-scan'],'1');
        writes.push(Object.fromEntries(new URLSearchParams(route.request().postData())));
        Object.assign(scan,{state:'done',spool:31});
        return route.fulfill({ status:202,body:'' });
      }
      return route.fulfill({ json:scan });
    });
    await page.goto('http://scale.test/original-spool');
    await page.selectOption('#filament','4');
    assert.match(await page.locator('#net').innerText(),/850/);
    await page.selectOption('#profile','custom');
    await page.fill('#profileName','试验空盘');
    await page.fill('#tare','1100');
    assert.equal(await page.locator('#confirm').isDisabled(),true);
    await page.fill('#tare','210');
    await page.click('#confirm');
    await page.waitForFunction(()=>document.querySelector('#status').textContent.includes('#31'));
    assert.deepEqual(writes[0],{session:'10',action:'create',id:'4',tare:'210'});
    Object.assign(scan,{session:'11',state:'choose',gross:800});
    await page.locator('#form').waitFor();
    await page.selectOption('#profile','saved:试验空盘');
    assert.equal(await page.inputValue('#tare'),'210');
    await page.selectOption('#mode','bind');
    await page.selectOption('#spool','31');
    assert.match(await page.locator('#net').innerText(),/600/);
    await page.click('#confirm');
    await page.waitForFunction(()=>document.querySelector('#status').textContent.includes('#31'));
    assert.equal(writes[1].action,'bind');
    assert.equal(writes[1].id,'31');
    Object.assign(scan,{session:'12',state:'uncertain',gross:800});
    await page.locator('#form').waitFor();
    assert.equal(await page.inputValue('#mode'),'bind');
    await page.waitForFunction(()=>document.querySelector('#mode option[value=create]').disabled && !document.querySelector('#form').hidden);
    assert.equal(writes.length,2);

    // Exercise the existing homepage button and its normal WebSocket message.
    const acePage=await browser.newPage();
    await acePage.route('http://ace.test/**',route=>{
      const path=new URL(route.request().url()).pathname;
      if(path==='/') return route.fulfill({contentType:'text/html',body:fs.readFileSync('html/rfid.html','utf8')});
      if(path==='/rfid.js') return route.fulfill({contentType:'text/javascript',body:fs.readFileSync('html/rfid.js','utf8')});
      return route.fulfill({contentType:path.endsWith('.js')?'text/javascript':'application/json',body:path.endsWith('.js')?'':'{}'});
    });
    await acePage.addInitScript(()=>{
      window.testMessages=[];
      window.WebSocket=class {
        static OPEN=1;
        readyState=1;
        send(body){window.testMessages.push(JSON.parse(body));}
      };
      window.getSpoolData=()=>[{id:31,filament:{name:'Fixture PLA',material:'PLA'}}];
    });
    await acePage.goto('http://ace.test/');
    await acePage.evaluate(()=>{
      document.querySelector('#selected-filament').textContent='31 | Fixture PLA (PLA)';
      const button=document.querySelector('#writeNfcButtonBinary');
      button.classList.remove('hidden');
      button.click();
    });
    assert.ok(await acePage.evaluate(()=>window.testMessages.some(m=>m.type==='writeNfcTagBinary'&&m.spoolId===31)));
    await acePage.route('http://ace.test/api/url', route => route.fulfill({json:{spoolman_url:'http://ace.test'}}));
    await acePage.route('http://ace.test/api/v1/spool/7', route => route.fulfill({json:{
      id:7, filament:{material:'PLA', color_hex:'ffffff', vendor:{name:'Bambu Lab'}}
    }}));
    const presentCompactTag = id => acePage.evaluate(id => updateNfcData({ace_spool_id:id}), id);
    await presentCompactTag(7);
    const card = acePage.locator('.nfc-data');
    await card.getByText(/#7/).waitFor({timeout:3000});
    await card.getByText(/PLA/).waitFor();
    await card.getByText(/#ffffff/i).waitFor();
    await acePage.route('http://ace.test/api/v1/spool/8', route => route.fulfill({status:404}));
    await presentCompactTag(8);
    await card.getByText(/404/).waitFor();
    assert.ok(!(await card.innerText()).includes('PLA'));
    let finishLookup;
    const delayed = new Promise(resolve => {finishLookup=resolve;});
    let lookupStarted;
    const started = new Promise(resolve => {lookupStarted=resolve;});
    await acePage.route('http://ace.test/api/v1/spool/9', async route => {
      lookupStarted();
      await delayed;
      await route.fulfill({json:{id:9,filament:{material:'PETG',color_hex:'abcdef'}}});
    });
    const pending = presentCompactTag(9);
    await started;
    await acePage.evaluate(() => updateNfcData({}));
    finishLookup();
    await pending;
    assert.ok(!(await card.innerText()).includes('PETG'));
    console.log('Registration, tare, binding, recovery, ACE writing and compact ACE lookup passed');
  } finally { await browser.close(); }
}
main().catch(err=>{console.error(err);process.exitCode=1;});
