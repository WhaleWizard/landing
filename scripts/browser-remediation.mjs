// Offline verification on actual generated HTML, hydrated UI and actual bundled fonts.
import fs from 'node:fs/promises';
import path from 'node:path';
import { chromium, webkit } from 'playwright';
import { startStaticServer } from './test-helpers/local-static-server.cjs';
import { STATIC_ROUTES } from './config.js';

const saveImages = process.argv.includes('--screenshots');
const engines = process.argv.includes('--both') ? { chromium, webkit } : { chromium };
const out = path.resolve('output/qa/browser-remediation');
await fs.mkdir(out, { recursive: true });
const articlesRaw = JSON.parse(await fs.readFile('data/articles.build.json', 'utf8'));
const articles = Array.isArray(articlesRaw) ? articlesRaw : articlesRaw.articles;
const server = await startStaticServer(path.resolve('dist'));
const base = 'http://127.0.0.1:' + server.address().port;
const urls = STATIC_ROUTES.map(r => r === '/' ? r : r + '/');
for (const [prefix, test] of [['blog', a => String(a.category).trim().toLowerCase() !== 'кейсы'], ['cases', a => String(a.category).trim().toLowerCase() === 'кейсы']]) {
  const item = articles.find(test);
  if (item) urls.push('/' + prefix + '/' + item.slug);
}
const records=[];
try {
  for (const [engineName, engine] of Object.entries(engines)) {
    const browser=await engine.launch({headless:true});
    try {
      for (const width of [320, 390, 768, 1440]) {
        const context=await browser.newContext({viewport:{width,height:900}, serviceWorkers:'block'});
        try {
          await context.route('**/*', async route => {
            const url=new URL(route.request().url());
            if (url.origin!==base) {await route.abort('blockedbyclient');return;}
            if(url.pathname.startsWith('/api/')) {
              const payload=url.pathname==='/api/articles' ? { success:true,articles } : url.pathname==='/api/geo' ? { country:'DE',requiresConsent:true } : {success:true,content:null};
              await route.fulfill({json:payload});return;
            }
            await route.continue();
          });
          for(const route of urls) {
            const page=await context.newPage();
            const errors=[];
            page.on('pageerror',err=>errors.push(String(err)));
            const record={engine:engineName,route,width,errors};
            try {
              const response=await page.goto(base+route,{waitUntil:'load',timeout:20000});
              const h1=page.locator('h1').first();
              await h1.waitFor({state:'visible',timeout:10000});
              await page.evaluate(async()=>{await document.fonts.ready;await new Promise(r=>requestAnimationFrame(()=>requestAnimationFrame(r)));});
              Object.assign(record, await page.evaluate(()=>({ h1Count:document.querySelectorAll('h1').length, heading:document.querySelector('h1')?.textContent?.trim(), title:document.title, path:location.pathname, canonical:document.querySelector('link[rel="canonical"]')?.href, overflow:document.documentElement.scrollWidth-document.documentElement.clientWidth })),{status:response?.status()});
              if(saveImages) {
                const file=engineName+'-'+width+'-'+(route.replace(/^\/|\/$/g,'').replace(/\//g,'__')||'home')+'.png';
                await page.screenshot({path:path.join(out,file),animations:'disabled'});record.screenshot=file;
              }
              record.pass=record.status===200 && record.h1Count===1 && Boolean(record.heading) && record.overflow<=1 && errors.length===0;
            } catch(err) { record.pass=false;record.failure=String(err); }
            finally {records.push(record);await page.close();}
          }
        } finally {await context.close();}
      }
    } finally {await browser.close();}
  }
} finally {server.closeAllConnections(); await new Promise(r=>server.close(r)); await fs.writeFile(path.join(out,'results.json'), JSON.stringify(records,null,2));}
const failed=records.filter(r=>!r.pass);
console.log('Browser public template checks:', records.length-failed.length,'passed /',records.length,'; fails:',failed.map(r=>r.engine+':'+r.width+':'+r.route).join(', '));
if (failed.length)process.exitCode=1;
