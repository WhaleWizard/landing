// Local-only, read-only journey; use alongside quality-local.mjs. Never uses production sessions.
import assert from 'node:assert/strict';
import {mkdir,writeFile} from 'node:fs/promises';
import {chromium} from 'playwright';
const origin='http://127.0.0.1:4296',out='output/admin-quality/regressions';
await mkdir(out,{recursive:true});
const b=await chromium.launch(), results=[], errors=[];
try {
  const page=await b.newPage({viewport:{width:390,height:844},reducedMotion:'reduce',serviceWorkers:'block'});
  page.on('pageerror',e=>errors.push(e.message));
  const long='Проверить сумму и связанный проект в карточке клиента '.repeat(5).slice(0,266);
  await page.route('**/*',async r=>{
    const u=new URL(r.request().url());
    if(u.origin!==origin)return r.abort();
    if(!['GET','HEAD'].includes(r.request().method()) && u.pathname!=='/api/admin/auth')return r.fulfill({status:403,json:{error:'Synthetic read-only test'}});
    if (u.pathname==='/api/admin/today'||u.pathname==='/api/admin/stats'||u.pathname==='/api/admin/workspace'){
      const response=await r.fetch(); const data=await response.json();
      if(u.pathname.endsWith('/today')){
        data.planner.tasks=[{id:'t-first',done:false,text:long},{id:'t-next',done:false,text:'Следующая задача'}];
        data.planner.total=2;data.planner.done=0;
        data.sources=[{source:'meta',leads:4,spend:1.28,costPerLead:0.32,currency:'USD'}];
      }else if(u.pathname.endsWith('/stats')) data.schemaGaps=[{migration:'fixture',tables:['meta_outbox','meta_capi_diagnostics']}];
      else data.truncated=['activity'];
      return r.fulfill({json:data});
    }
    return r.continue();
  });
  await page.goto(origin+'/admin/'); await page.locator('.today-plan__text').first().waitFor({timeout:20000}).catch(async e=>{console.error((await page.locator('body').innerText()).slice(0,750),errors); throw e;});
  for(const width of [320,390,768,1440,1920]){
    await page.setViewportSize({width,height:width>=768?900:844});
    await page.evaluate(()=>new Promise(ok=>requestAnimationFrame(()=>requestAnimationFrame(ok))));
    const m=await page.locator('.today-plan__list').evaluate(el=>{
      const first=el.querySelector('li'),next=first.nextElementSibling;
      return {gap:next.getBoundingClientRect().top-first.getBoundingClientRect().bottom,
        textToNext:next.getBoundingClientRect().top-first.querySelector('.today-plan__text').getBoundingClientRect().bottom,
        docOver:Math.max(0,document.documentElement.scrollWidth-innerWidth)};
    });
    assert.ok(m.textToNext>=0,JSON.stringify({width,...m})); assert.ok(m.docOver<=1); results.push({width,...m});
    if(width===390)await page.locator('.today-plan__list').screenshot({path:out+'/today-long-task-390.png'});
  }
  assert.match(await page.locator('.admin-content').innerText(),/0,32 USD за заявку/);
  assert.match(await page.locator('.admin-content').innerText(),/Проверьте источник статистики/);
  async function open(id) {await page.locator('.orbit-all').click();await page.locator('[data-destination="'+id+'"]').click();await page.locator('.admin-app[data-section="'+id+'"]').waitFor();}
  await open('projects'); await page.getByText(/Показана только часть истории/).first().waitFor();
  await page.setViewportSize({width:390,height:844}); await open('goals');
  const number=page.getByRole('textbox',{name:/Выручка,/});
  await number.waitFor(); const old=await number.inputValue(); await number.fill('15abc');
  assert.equal(await number.inputValue(),old);await page.getByText(/Ввод не применён/).waitFor();
  await open('seo');
  for (const width of [320,390,768]){
    await page.setViewportSize({width,height:844});await page.locator('.admin-gsc-actions').waitFor();
    const bounds=await page.locator('.admin-gsc-actions button').evaluateAll(ns=>ns.map(n=>{const r=n.getBoundingClientRect();return {left:r.left,right:r.right,w:r.width};}));
    assert.ok(bounds.length>=3&&bounds.every(r=>r.w>0&&r.left>=0&&r.right<=width),JSON.stringify({width,bounds}));results.push({width,gscToolbar:bounds});
    if(width===320)await page.locator('.admin-gsc-actions').screenshot({path:out+'/gsc-actions-320.png'});
  }
  assert.deepEqual(errors,[]);console.log(JSON.stringify(results));
} finally {await writeFile(out+'/metrics.json',JSON.stringify({results,errors},null,2));await b.close();}
