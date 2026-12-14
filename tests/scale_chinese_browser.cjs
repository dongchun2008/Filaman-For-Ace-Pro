const assert = require('node:assert/strict');
const { chromium } = require('playwright-core');

async function checkPage(browser, file, width) {
    const page = await browser.newPage({viewport:{width, height:900}});
    const spool = {id:7, filament:{id:41, name:'白色', material:'PLA', color_hex:'ffffff', vendor:{id:1, name:'Bambu Lab'}}, extra:{}};
    await page.addInitScript(() => {
        window.sent = [];
        window.WebSocket = class {
            static OPEN = 1;
            readyState = 1;
            send(message) { window.sent.push(JSON.parse(message)); }
        };
    });
    await page.route('http://scale.test/**', route => {
        const path = new URL(route.request().url()).pathname;
        const json = {'/api/version':{version:'2.1.2'}, '/api/url':{spoolman_url:'http://scale.test'},
            '/api/v1/spool':[spool], '/api/v1/location':['S1C','储物架']};
        if (path in json) return route.fulfill({json:json[path]});
        const name = path === '/' ? file : path.slice(1);
        if (!['rfid.html','rfid_bambu.html','rfid.js','spoolman.js','style.css','logo.png','favicon.ico'].includes(name)) return route.abort();
        return route.fulfill({path:'html/'+name});
    });
    await page.goto('http://scale.test/');
    assert.equal(await page.locator('html').getAttribute('lang'), 'zh-CN');
    await page.getByRole('button',{name:'刷新库存'}).waitFor();
    await page.locator('#locationSelect option[value="储物架"]').waitFor({state:'attached'});
    const locations = page.locator('#locationSelect');
    assert.deepEqual(await locations.locator('option').allTextContents(), ['请选择位置','S1C','P3C','储物架']);
    await locations.selectOption('P3C');
    await page.getByRole('button',{name:'写入位置标签'}).click();
    assert.ok(await page.evaluate(() => sent.some(x => x.tagType === 'location' && x.payload.location === 'P3C')));
    await locations.selectOption('');
    assert.ok(await page.locator('#writeLocationNfcButton').isHidden());
    await page.locator('#vendorSelect').selectOption('1');
    await page.locator('.dropdown-button').click();
    await page.locator('.dropdown-option').first().click();
    await page.getByRole('button',{name:'写入 ACE Pro 标签'}).click();
    assert.ok(await page.evaluate(() => sent.some(x => x.type === 'writeNfcTagBinary' && x.spoolId === 7)));
    assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
    await page.close();
}

(async () => {
    const browser = await chromium.launch({executablePath:process.env.CHROME_EXECUTABLE_PATH});
    try {
        await checkPage(browser,'rfid.html',1440);
        await checkPage(browser,'rfid_bambu.html',390);
        console.log('Chinese navigation, location payloads, ACE writing and mobile layout passed');
    } finally { await browser.close(); }
})().catch(e => { console.error(e); process.exitCode = 1; });
