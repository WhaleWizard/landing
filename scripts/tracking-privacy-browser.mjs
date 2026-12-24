// Actual React app + Chromium. All external and non-GET traffic is intercepted before it leaves the browser.
import assert from 'node:assert/strict';
import { chromium } from 'playwright';
import { createServer } from 'vite';
import { mkdtemp } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
const cacheDir = await mkdtemp(join(tmpdir(), 'ww-privacy-vite-'));
const server = await createServer({ cacheDir, mode: 'test', logLevel: 'error', server: {host:'127.0.0.1', port: 0, strictPort: true, hmr: false} });
let browser;
try {
  await server.listen();
  const base = 'http://127.0.0.1:'+server.httpServer.address().port;
  browser = await chromium.launch({headless:true});
  for (const analytics of [false,true]) for (const marketing of [false,true]) {
    const context = await browser.newContext({serviceWorkers:'block'});
    try {
      await context.addInitScript(({analytics,marketing}) => {
        if (!localStorage.getItem('ww_cookie_consent_v1')) localStorage.setItem('ww_cookie_consent_v1',JSON.stringify({version:1,source:'user',region:'DE',timestamp:Date.now(),expiresAt:Date.now()+300000,categories:{necessary:true,analytics,marketing}}));
      },{analytics,marketing});
      const posts=[];
      await context.route('**/*',async route=>{
        const r=route.request(), u=new URL(r.url());
        if(u.origin!==base) return route.abort();
        if(r.method()!=='GET') {
          posts.push([u.pathname, r.postData()]); return route.fulfill({json:{success:true}});
        }
        return route.continue();
      });
      const page=await context.newPage();
      await page.goto(base+'/meta-ads/?email=ANON_FIXTURE%40example.test&utm_campaign=demo#token=ANON_FIXTURE',{waitUntil:'domcontentloaded'});
      await page.waitForSelector('[data-cookie-settings-trigger]',{state:'attached',timeout:60000});
      const events=await page.evaluate(()=>Array.from(window.dataLayer||[], e=> e?.event||e?.[1]||''));
      const payloads=await page.evaluate(()=>JSON.stringify({ga:window.dataLayer,ym:window.ym?.a,meta:window.fbq?.queue}));
      assert.equal(events.includes('virtual_pageview'),analytics,'analytics events must match exact category');
      assert.ok(!payloads.includes('ANON_FIXTURE') && !JSON.stringify(posts).includes('ANON_FIXTURE'),'raw query/fragment must not enter event queues');
      if (!marketing) assert.ok(!posts.some(([p,b])=>p==='/api/meta-event'||(p==='/api/pageview'&&b&&JSON.parse(b).marketing_consent)));
      if (analytics&&marketing) {
        const other=await context.newPage();
        await other.goto(base+'/faq/',{waitUntil:'domcontentloaded'});
        await other.waitForSelector('[data-cookie-settings-trigger]',{state:'attached',timeout:60000});
        await other.evaluate(()=>{const r=JSON.parse(localStorage.getItem('ww_cookie_consent_v1')); r.categories.analytics=false; r.categories.marketing=false; localStorage.setItem('ww_cookie_consent_v1',JSON.stringify(r));});
        await page.waitForFunction(()=>Array.from(window.dataLayer||[]).some(e=>e?.[0]==='consent'&&e?.[1]==='update'&&e?.[2]?.analytics_storage==='denied'&&e?.[2]?.ad_storage==='denied'));
        const before=await page.evaluate(()=>Array.from(window.dataLayer).filter(e=>e?.event==='virtual_pageview').length);
        await page.evaluate(async()=>{const {getAppRouter}=await import('/src/app/routerInstance.ts');await getAppRouter().navigate('/faq/');});
        await page.waitForFunction(()=>document.title.toLowerCase().includes('faq')||document.querySelector('#ld-faq-page'));
        await page.evaluate(async()=>{const {getAppRouter}=await import('/src/app/routerInstance.ts');await getAppRouter().navigate('/');});
        await page.waitForFunction(()=>new URL(document.querySelector('link[rel=canonical]').href).pathname==='/');
        assert.ok(!await page.locator('#ld-breadcrumbs,#ld-faq-page').count(),'prior FAQ schema must not survive home navigation');
        await page.goBack({waitUntil:'commit'});
        await page.waitForFunction(()=>document.querySelector('#ld-faq-page')&&document.querySelector('#ld-breadcrumbs')?.textContent.includes('/faq/'));
        await page.goForward({waitUntil:'commit'});
        await page.waitForFunction(()=>new URL(document.querySelector('link[rel=canonical]').href).pathname==='/');
        assert.equal(await page.evaluate(()=>Array.from(window.dataLayer).filter(e=>e?.event==='virtual_pageview').length),before);
      }
      if (analytics && !marketing) {
        await page.evaluate(async()=>{ const {getAppRouter}=await import('/src/app/routerInstance.ts'); await getAppRouter().navigate('/calculator/'); });
        await page.waitForFunction(()=>document.getElementById('ld-faq-page')?.textContent.includes('FAQPage'));
        const faq=page.locator('[aria-labelledby=calc-guide-title-budget] details').first();
        await faq.locator('summary').click();
        await page.waitForFunction(()=>Array.from(window.dataLayer||[]).some(e=>e?.event==='faq_open'||e?.[1]==='faq_open'));
        await page.getByRole('button',{name:/Обсудить/}).last().click();
        await page.waitForFunction(()=>document.querySelector('textarea[name=message]')?.value.includes('Медиабюджет'));
        assert.ok(!page.url().includes('1000'), 'calculator data must not go in the address');
      }
      console.log('PASS browser categories', {analytics,marketing});
    } finally {await context.close();}
  }
} finally {await browser?.close(); await server.close();}
