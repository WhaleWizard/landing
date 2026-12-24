// Run alongside quality-local.mjs. All API responses used for edits are synthetic; no live requests.
import assert from 'node:assert/strict';
import { mkdir, writeFile, access } from 'node:fs/promises';
import { join } from 'node:path';
import { chromium } from 'playwright';
const base='http://127.0.0.1:4296', mode=process.argv.includes('--baseline')?'before':'after';
const out=join(process.cwd(),'output','admin-quality-content',mode);
await mkdir(out,{recursive:true});
const bin=process.env.CHROME_PATH||'C:/Program Files/Google/Chrome/Application/chrome.exe';
const browser=await chromium.launch({headless:true,...(await access(bin).then(()=>({executablePath:bin}),()=>({})))});
const notes=[], currentMonth=new Date().toLocaleDateString('sv-SE',{timeZone:'Asia/Tashkent'}).slice(0,7);
const long='case-cover-google-ads-meta-apps-'+ 'monthly-long-filename-'.repeat(5)+'report.webp';
const arts=[{id:'1',slug:'audit-draft',status:'draft',title:'Новый материал'},{id:'2',slug:'audit-planned',status:'published',publishedAt:'2036-12-12T15:00:00.000Z',title:'Публикация с утверждённой датой'},{id:'3',slug:'audit-date',status:'published',publishedAt:currentMonth+'-15T10:00:00.000Z',title:'Готовая публикация'},{id:'4',slug:'audit-date-two',status:'published',publishedAt:currentMonth+'-15T11:00:00.000Z',title:'Вторая публикация в один день'}].map(a=>({...a,section:'blog',category:'Meta Ads',content:'<p>Тестовая статья.</p>',excerpt:'Локальная проверка',date:'',readTime:'2 мин'}));
arts.push({...arts[0],id:'5',slug:'audit-case',status:'published',title:'Кейс качества',category:'Кейсы',section:'cases'});
let corsErrors=[],apiWrites=[],release;
const waitImage=new Promise(r=>{release=r});
const svg='<svg xmlns="http://www.w3.org/2000/svg" width="1200" height="675"><rect width="1200" height="675" fill="#493480"/><circle cx="580" cy="320" r="145" fill="#bba7ff"/></svg>';
try {
 const ctx=await browser.newContext({viewport:{width:1440,height:900},reducedMotion:'reduce',serviceWorkers:'block'});
 const page=await ctx.newPage();page.setDefaultTimeout(18000);
 await page.route('**/*',async r=>{
   const u=new URL(r.request().url()), path=u.pathname;
   if(u.origin!==base&&u.protocol!=='data:'&&u.protocol!=='blob:')return r.abort();
   if(path==='/quality-crop-file.svg'){await waitImage;return r.fulfill({contentType:'image/svg+xml',body:svg})}
   if(path.startsWith('/api/')&&r.request().method()!=='GET'&&path!=='/api/admin/auth'){apiWrites.push(path);return r.fulfill({status:405,json:{success:false}})}
   if(path==='/api/admin/media')return r.fulfill({json:{success:true,files:[{key:'uploads/fixture',url:'/quality-crop-file.svg',size:38443,uploaded:currentMonth+'-15T10:00:00.000Z',contentType:'image/svg+xml',name:long,folder:'',alt:'Проверка'}],folders:[]}});
   if(path==='/api/admin/articles'||path==='/api/articles')return r.fulfill({json:{success:true,articles:arts,article:arts.find(a=>a.slug===u.searchParams.get('slug'))}});
   return r.continue();
 });
 page.on('pageerror',e=>corsErrors.push(e.message));
 await page.goto(base+'/admin/',{waitUntil:'domcontentloaded'});
 const dest=async key=>{await page.getByRole('button',{name:'Все разделы',exact:true}).click();await page.locator('[data-destination="'+key+'"]').click()};
 await dest('articles');
 const sec=page.locator('details').filter({has:page.locator('summary').filter({hasText:'Расписание публикаций'})}).last();
 await sec.locator('summary').first().click();
 const checks=sec.locator('input[name=scheduleArticleSlug]');await checks.first().waitFor();
 const initial=await checks.evaluateAll(es=>es.map(el=>({checked:el.checked,title:el.closest('label').innerText})));
 notes.push({initial});
 await sec.getByRole('button',{name:'Все',exact:true}).click();assert(await checks.nth(1).isChecked());
 await sec.getByRole('button',{name:'Ни одной',exact:true}).click();assert.equal(await checks.first().isChecked(),false);
 await checks.first().check(); await sec.getByRole('button',{name:'Разложить',exact:true}).click();
 assert(await sec.getByRole('button',{name:'Сохранить расписание (1)'}).isVisible());
 await page.setViewportSize({width:390,height:844});await sec.scrollIntoViewIfNeeded();await page.screenshot({path:join(out,'01-schedule-390.png')});
 const cal=page.locator('details').filter({has:page.locator('summary').filter({hasText:'Календарь публикаций'})}).last();
 await cal.locator('summary').first().click();
 const calendarDay=page.locator('.article-calendar__day[data-has]').filter({hasText:'15'}).first();await calendarDay.click();
 const list=await page.locator('.article-calendar__list li').count();
 notes.push({calendarSelected:list,legend:await page.locator('.article-calendar__note').innerText()});
 await page.setViewportSize({width:1440,height:900});
 await page.getByRole('button',{name:'Редактировать: Новый материал',exact:true}).click();
 await page.locator('#admin-article-title').waitFor(); assert.equal(await page.locator('#admin-article-title').inputValue(),'Новый материал');
 const editor=page.locator('.admin-article-editor');
 await editor.getByRole('button',{name:/^Сплит/}).click();
 for(const [width,height] of [[1440,900],[1024,768],[390,844],[320,568]]){
  await page.setViewportSize({width,height});
  await page.evaluate(()=>new Promise(r=>requestAnimationFrame(()=>requestAnimationFrame(r))));
  const g=await page.evaluate(()=>{const p=document.querySelector('.publication-panes'),a=p.querySelector('.admin-editor-pane').getBoundingClientRect(),b=p.querySelector('.publication-preview').getBoundingClientRect();return {width:innerWidth,scroll:document.documentElement.scrollWidth,paneWidth:a.width,previewWidth:b.width,overlap:Math.max(0,Math.min(a.right,b.right)-Math.max(a.left,b.left))*Math.max(0,Math.min(a.bottom,b.bottom)-Math.max(a.top,b.top))}});
  notes.push({editor:g});assert.equal(g.overlap,0,JSON.stringify(g));assert(g.scroll<=width+1,JSON.stringify(g));
  if(width===390){await editor.scrollIntoViewIfNeeded();await page.screenshot({path:join(out,'03-editor-split-390.png')});}
 }
 await editor.getByRole('button',{name:'Предпросмотр',exact:true}).click();await page.getByRole('region',{name:'Предпросмотр содержания'}).waitFor();
 await editor.getByRole('button',{name:'Телефон (375px)',exact:true}).click();assert.equal(await editor.getByRole('button',{name:'Телефон (375px)',exact:true}).getAttribute('aria-pressed'),'true');
 await page.setViewportSize({width:1440,height:900});await page.getByRole('button',{name:'К списку публикаций'}).click();
 await dest('cases');
 await page.getByRole('button',{name:'Редактировать: Кейс качества'}).click();
 await page.locator('.admin-article-editor').getByRole('button',{name:'Редактор',exact:true}).click();assert.equal(await page.locator('#admin-article-title').inputValue(),'Кейс качества');await page.locator('.publication-settings-toggle').click();
 await page.locator('#article-settings').waitFor();notes.push({caseInspector:true});
 await page.getByRole('button',{name:'К списку публикаций'}).click();
 await dest('content');
 const site=page.getByRole('region',{name:'Точный предпросмотр страницы'});await site.waitFor();
 const small=site.getByRole('button',{name:'320',exact:true});await small.click();
 assert.equal(await small.getAttribute('aria-pressed'),'true');await site.getByRole('button',{name:'На весь экран'}).click();
 const full=page.getByRole('dialog',{name:/Предпросмотр/});await full.waitFor();assert(await full.locator('iframe').isVisible());
 await page.keyboard.press('Escape');await full.waitFor({state:'hidden'});notes.push({siteIframe320:true});
 await dest('media');
 const crop=page.getByRole('button',{name:'Кадрировать '+long,exact:true});await crop.click();
 const dlg=page.getByRole('dialog',{name:'Кадрирование изображения'});
 const save=dlg.getByRole('button',{name:'Сохранить в медиатеку'});await save.waitFor();
 notes.push({loadingDisabled:await save.isDisabled(),scrollLock:await page.evaluate(()=>document.body.style.overflow)});
 release(); await dlg.getByText('1200 × 675 px',{exact:true}).first().waitFor();
 for(const [width,height] of [[1440,900],[768,800],[390,844],[320,568],[844,390]]){
   await page.setViewportSize({width,height});
   await page.waitForFunction(([w,h])=>innerWidth===w&&innerHeight===h,[width,height]);await page.evaluate(()=>new Promise(r=>requestAnimationFrame(()=>requestAnimationFrame(r))));
   const g=await dlg.evaluate(el=>{const q=s=>el.querySelector(s),r=s=>q(s).getBoundingClientRect();
      const m=r('.admin-cropper-modal'),x=r('[aria-label="Закрыть кадрирование"]'),f=r('.admin-cropper-footer'),b=q('.admin-cropper-body');
      return {viewport:[innerWidth,innerHeight],closeVisible:x.right<=m.right+1&&x.left>=m.left-1&&x.top>=0,bodyWidth:b.clientWidth,bodyScroll:b.scrollWidth,modalHeight:m.height,bodyHeight:b.clientHeight,footerBottom:f.bottom,modalBottom:m.bottom};});
   notes.push(g);
   if(height<=420){await save.scrollIntoViewIfNeeded();assert(await save.evaluate(el=>{const r=el.getBoundingClientRect(),m=el.closest('.admin-cropper-modal').getBoundingClientRect();return r.bottom<=m.bottom+1&&r.top>=m.top-1}))}
   if(width===320||width===390||width===1440)await page.screenshot({path:join(out,'02-cropper-'+width+'.png')});
 }
 await page.keyboard.press('Escape'); await dlg.waitFor({state:'hidden'});
 notes.push({restoresFocus:await crop.evaluate(el=>document.activeElement===el),errors:corsErrors,apiWrites});
 await writeFile(join(out,'results.json'),JSON.stringify(notes,null,2));console.log(JSON.stringify(notes));
 if(mode==='after'){
 assert.equal(initial.filter(a=>a.checked).length,1);assert(initial[0].checked);assert.equal(list,2);
 assert.equal(notes.find(x=>'loadingDisabled'in x).loadingDisabled,true);assert.equal(notes.find(x=>'scrollLock'in x).scrollLock,'hidden');
 for(const g of notes.filter(x=>x.viewport)){assert(g.closeVisible,JSON.stringify(g));assert(g.bodyScroll<=g.bodyWidth+1,JSON.stringify(g));assert(g.bodyHeight>16,JSON.stringify(g));if(g.viewport[1]>420)assert(g.footerBottom<=g.modalBottom+1&&g.modalBottom<=g.viewport[1]+1,JSON.stringify(g));}
 assert.deepEqual(apiWrites,[]);assert.deepEqual(corsErrors,[]);assert(notes.at(-1).restoresFocus);
 }
}finally{release();await browser.close()}
