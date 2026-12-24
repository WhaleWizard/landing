// Local, disposable API fixtures only: never connect to the real CMS or to Google.
import { chromium, webkit } from 'playwright';
import assert from 'node:assert/strict';
import { mkdir, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
const base=new URL(process.env.ADMIN_AUDIT_URL||'http://127.0.0.1:4296');
if (!['127.0.0.1','localhost'].includes(base.hostname)) throw Error('Loopback fixture required');
const stage=process.env.ADMIN_AUDIT_STAGE==='before'?'before':'after';
const isWebKit=process.env.ADMIN_AUDIT_BROWSER==='webkit';
const out=join('output','admin-quality','seo',isWebKit?stage+'-webkit':stage);await mkdir(out,{recursive:true});
const browser=isWebKit?await webkit.launch({headless:true}):await chromium.launch({channel:'chrome',headless:true});
const records=[];
try{
 const ctx=await browser.newContext({viewport:{width:390,height:844},reducedMotion:'reduce',serviceWorkers:'block'});
 const items=Array.from({length:136},(_,i)=>({url:'https://example.test/blog/test-'+i,path:'/blog/test-'+i,title:'Тестовый материал '+i,kind:'article',publishedAt:'2026-12-01T03:00:00Z',inboundLinksCount:2,contentStamp:'v1',state:null}));
 const stats=Object.fromEntries('articlesCount totalUrls casesCount staticCount publishedTodayCount scheduledFutureCount pendingIndexNowCount sentIndexNowCount googleInspectedCount googleIndexedCount googleNotIndexedCount bingSentCount yandexSentCount'.split(' ').map(k=>[k,['articlesCount','totalUrls'].includes(k)?items.length:0]));
 let inspected=[];
 const daily=Array.from({length:28},(_,i)=>({date:'2026-11-'+String(i+1).padStart(2,'0'),clicks:i+1,impressions:200-i,ctr:4,position:9}));
 await ctx.route('**/*',async r=>{
   const u=new URL(r.request().url()); if(u.origin!==base.origin)return r.abort();
   if(u.pathname==='/api/admin/indexing'){
    if(r.request().method()==='POST'){const body=r.request().postDataJSON();inspected=body.urls||[];return r.fulfill({json:{success:true,inspected:inspected.map(url=>({url,ok:true})),summary:'Тестовая проверка'}});}
    return r.fulfill({json:{success:true,items,stats,config:{gscConfigured:true},settings:{scheduleHour:22,scheduleMinute:30,dailyLimit:20},gscSitemap:{},tashkentNow:{hour:12,minute:20},runs:[],nextBatch:[],siteUrl:'https://example.test',sitemapUrl:'https://example.test/sitemap.xml',rssUrl:'https://example.test/rss.xml'}});
   }
   if(u.pathname==='/api/admin/attribution') return r.fulfill({status:503,json:{success:false,error:'Attribution not loaded in UTM fixture'}});
   if(u.pathname==='/api/admin/search-console')return r.fulfill({json:{success:true,configured:true,days:Number(u.searchParams.get('days')||28),summary:{clicks:12,impressions:48,ctr:25,position:4},daily,queries:[],pages:[],opportunities:[],cannibalization:[]}});
   if(u.pathname.startsWith('/api/')){return r.fulfill({json:u.pathname==='/api/admin/auth'?{success:true,authenticated:true}:u.pathname.includes('articles')?{success:true,articles:[],total:0}:{success:true,items:[],rows:[],articles:[],leads:[],tasks:[],clients:[],cards:[],events:[],countries:[],goals:[],days:[],summary:{},totals:{}}});}
   return r.continue();
 });
 const page=await ctx.newPage(); page.on('pageerror',e=>console.error('PAGE:',e.message));page.setDefaultTimeout(25000);
 await page.goto(new URL('/admin/',base).href,{waitUntil:'domcontentloaded'});
 async function open(name){await page.locator('.orbit-all').click({timeout:90000});await page.locator('.orbit-directory').getByRole('button',{name,exact:false}).first().click();}
 await open(/SEO и Поиск/i);
 const chart=page.locator('.admin-gsc-svg-chart-box');await chart.waitFor();
 for(const w of [390,768,1440,320]){
  await page.setViewportSize({width:w,height:844});await chart.scrollIntoViewIfNeeded();
  await page.evaluate(async()=>{await document.fonts.ready;await new Promise(r=>requestAnimationFrame(()=>requestAnimationFrame(r)));});
  const metrics=await chart.evaluate(el=>{const svg=el.querySelector('svg'),bounds=svg.getBoundingClientRect(),labels=[...svg.querySelectorAll('text')].map(t=>t.getBoundingClientRect()),hits=[...svg.querySelectorAll('rect')].map(t=>t.getBoundingClientRect());return {fontPxAcross:Math.round(svg.getScreenCTM().a*11),box:Math.round(bounds.width),minLabelGap:Math.round(Math.min(...labels.slice(1).map((b,i)=>b.left-labels[i].right))*100)/100,maxHitGap:Math.round(Math.max(...hits.slice(1).map((b,i)=>b.left-hits[i].right))*100)/100,overflow:document.documentElement.scrollWidth-innerWidth};});
  records.push({section:'gsc',w,...metrics});if(w===390)await chart.screenshot({path:join(out,'gsc-390.png')});
 }
 await chart.focus();await page.keyboard.press('End');assert.match(await chart.getByRole('status').textContent(),/2026-11-28/);
 await page.setViewportSize({width:1280,height:800});await open(/Индексация и Sitemap/);
 const inv=page.locator('.admin-idx-table');await inv.waitFor();const rows=inv.locator('tbody input[type=checkbox]');const totalRows=await rows.count();await page.locator('#admin-idx-select-visible').check();
 const dailyLimit=page.locator('input[name=dailyLimit]');await dailyLimit.fill('37');
 const selected=await inv.locator('tbody input:checked').count();const bar=page.locator('.admin-idx-selection-bar');await bar.screenshot({path:join(out,'indexing-selection.png')});
 await bar.getByRole('button',{name:/Проверить в.Google/}).click();await page.waitForFunction(()=>!document.querySelector('.admin-idx-selection-bar button:disabled'));await page.waitForTimeout(300);
 const left=await inv.locator('tbody input:checked').count();
 const draftLimitAfter=await dailyLimit.inputValue();
 if(stage==='after'){
  const tabs=page.getByRole('group',{name:'Разделы индексации'});
  await tabs.getByRole('button',{name:/Подключения/}).click();
  assert.equal(await tabs.getByRole('button',{name:/Подключения/}).getAttribute('aria-pressed'),'true');
  await tabs.getByRole('button',{name:/Страницы и статусы/}).click();
 }
 const next=page.getByRole('button',{name:'Следующая страница'});const paginated=await next.count()>0;
 if(paginated){await next.click();await next.click();assert.match(await inv.innerText(),/Тестовый материал 135/);await page.locator('#admin-idx-search-urls').fill('материал 1');assert.match(await inv.innerText(),/Тестовый материал 1\b/);}
 records.push({section:'indexing',inventory:items.length,totalRows,selected,sent:inspected.length,left,paginated,draftLimitAfter});
 if(stage==='after'){
  await open(/Воронка/);await page.getByRole('tab',{name:'Генератор UTM'}).click();
  const utm=page.locator('.admin-utm-builder');await utm.getByRole('button',{name:'Свой путь…'}).click();
  await utm.getByLabel('Свой путь к странице').fill('/consult?ref=partner&utm_content=obsolete&utm_term=old&utm_source=old&utm_source=duplicate#form');
  await utm.locator('#admin-utm-content').fill('');await utm.locator('#admin-utm-term').fill('');
  await utm.locator('label[for="admin-utm-source"]').click();
  assert.equal(await page.evaluate(()=>document.activeElement.id),'admin-utm-source');
  const link=await utm.locator('.admin-utm-result > div').innerText();
  assert.ok(link.includes('ref=partner'));assert.ok(link.includes('{{campaign.name}}'));assert.ok(link.endsWith('#form'));assert.ok(!link.includes('utm_content'));assert.ok(!link.includes('utm_term'));
  assert.deepEqual(new URL(link).searchParams.getAll('utm_source'), ['fb']);
  for(const bad of ['https://external.example.test/offer','//external.example.test/','mailto:demo@example.test']){
    await utm.getByLabel('Свой путь к странице').fill(bad);
    assert.equal(await utm.getByTitle('Скопировать ссылку').isDisabled(),true,'non-site destinations cannot be used');
  }
  records.push({section:'utm',foreignOriginsRejected:true,duplicatesReplaced:true,emptyOptionalRemoved:true,untouchedQueryAndHashPreserved:true,adsMacroPreserved:true,labelFocus:true});
 }
 console.log(JSON.stringify(records));
 await writeFile(join(out,'metrics.json'),JSON.stringify(records,null,2));
 if(stage==='after'){
  assert.equal(draftLimitAfter,'37');assert.equal(totalRows,50);assert.equal(selected,50);assert.equal(inspected.length,15);assert.equal(left,35);assert.ok(paginated);
  for(const r of records.filter(x=>x.section==='gsc')){assert.ok(r.fontPxAcross>=10);assert.ok(r.minLabelGap>=4);assert.ok(r.maxHitGap<=0.1);assert.ok(r.overflow<=1);}
 }
}finally{await browser.close();}
