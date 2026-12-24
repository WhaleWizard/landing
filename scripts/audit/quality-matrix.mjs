import { chromium, webkit } from 'playwright';
import fs from 'node:fs';
const [engine='chromium', run='qa', options='1440,1280,1024,834,768,430,390,360,320', colors='dark,light', filter='']=process.argv.slice(2);
if (!/^[a-z0-9_-]+$/i.test(run) || !['chromium','webkit'].includes(engine) || options.split(',').some(n=>!/^\d+$/.test(n)||+n<320||+n>2560) || colors.split(',').some(c=>!['dark','light'].includes(c))) throw Error('Invalid matrix arguments');
const dir='output/admin-quality/'+run;
fs.mkdirSync(dir,{recursive:true});
const b=await ({chromium,webkit})[engine].launch();
const widths=options.split(',').map(Number), page=await b.newPage({viewport:{width:widths[0],height:1000},deviceScaleFactor:1, serviceWorkers:'block',reducedMotion:'reduce'});
page.setDefaultTimeout(50000);
const report=[],errs=[];
let tab='entry',theme='';
const log=()=>fs.writeFileSync(dir+'/report.json',JSON.stringify({engine,widths,colors,report,errs},null,1));
page.on('pageerror',e=>errs.push([theme,tab,e.message]));
page.on('response',r=>{if(r.status()>=400&&r.url().includes('/api/'))errs.push([theme,tab,r.status(),r.url().split('/api/')[1]])});
await page.addInitScript(theme=>{localStorage.setItem('ww-admin-theme',theme); localStorage.setItem('ww-admin-sidebar-hidden','true')},colors.split(',')[0]);
await page.route('**/*',r=> new URL(r.request().url()).origin === 'http://127.0.0.1:4296'?r.continue():r.abort());
try{
await page.goto('http://127.0.0.1:4296/admin/');
await page.waitForSelector('.admin-content',{timeout:45000});
const keys=await page.locator('.admin-sidebar [data-page]').evaluateAll(ns=>ns.map(n=>n.dataset.page));
if(new Set(keys).size<25)throw Error(keys.length+' keys');
for (theme of colors.split(',')){
 if(await page.locator('.admin-root').getAttribute('data-theme')!==theme)await page.locator('.admin-topbar button[aria-label*="тему"]').click();
 for(tab of keys.filter(t=>!filter||filter.split(',').includes(t))){
 await page.setViewportSize({width:widths[0],height:1000});
 await page.locator('.orbit-all').click();
 if(tab===keys[0])await page.screenshot({path:dir+'/menu-'+theme+'.png'});
 await page.locator('[data-destination="'+tab+'"]').click();
 await page.waitForSelector('.admin-app[data-section="'+tab+'"]');
 await page.locator('.admin-content__inner > .min-w-0').waitFor({state:'attached',timeout:700}).catch(()=>{});
 await page.waitForTimeout(400);
 if(tab==='leads')await page.locator('.crm-view-switch').first().waitFor();
 await page.evaluate(()=>window.scrollTo(0,0));
 await page.mouse.move(0,0);
 const c=await page.locator('.admin-content').innerText();
 const row={theme,tab,intro:c.slice(0,240).replaceAll('\n',' '),errors:c.match(/.{0,50}(?:не удалось|не отвечает|произошла ошибка|сломал|повторить загрузку|not defined|undefined|\bNaN\b|object Object).{0,80}/gi),issues:[]};
 for(const width of widths){
  if(width!==widths[0])await page.setViewportSize({width,height:width>800?1000:920});
  await page.waitForFunction(w=>innerWidth===w, width);
  await page.evaluate(()=>new Promise(done=>requestAnimationFrame(()=>requestAnimationFrame(()=>done(true)))));
  await page.waitForTimeout(engine==='webkit'?140:55);
  const issue=await page.evaluate(()=>{
   const wide=document.documentElement.scrollWidth-innerWidth, els=[...document.querySelectorAll('.admin-topbar *, .admin-content *')];
   const path=e=>e.tagName.toLowerCase()+'.'+[...e.classList].join('.').slice(0,40);
   const bad=els.filter(el=>{
    if(el instanceof SVGElement||!el.clientWidth)return false;
    const r=el.getBoundingClientRect();if(r.right<=innerWidth+2&&r.left>=-2)return false;
    for(let n=el.parentElement;n&&n!==document.body;n=n.parentElement)if(['auto','scroll','hidden','clip'].includes(getComputedStyle(n).overflowX))return false;
    return true;
   });
   const cut=els.filter(e=>e.matches('button:not(.planner-col, .today-plan__check), a, label, h2, h3, h4, p')&&e.clientWidth>0&&e.scrollWidth>e.clientWidth+4&&getComputedStyle(e).textOverflow!=='ellipsis');
   const top=document.querySelector('.admin-topbar__inner');
   const btns=[...top.children].filter(n=>n.clientWidth).map(n=>n.getBoundingClientRect());
   if(btns.some((n,i)=>btns.slice(0,i).some(a=>Math.min(n.right,a.right)-Math.max(n.left,a.left)>2&&Math.min(n.bottom,a.bottom)-Math.max(n.top,a.top)>2)))bad.push(top);
   for (const n of document.querySelectorAll('.today-plan__check,.planner-checkbox__box,.ws-row input[type=checkbox]')) if(n.clientWidth&&Math.abs(n.offsetHeight-n.offsetWidth)>1)bad.push(n);
   return {wide,bad:[...new Set(bad.map(path))].slice(0,4),cut:[...new Set(cut.map(el=>path(el)+' '+el.innerText?.trim().slice(0,32)))].slice(0,4),head:top.offsetHeight};
  });
  if(issue.wide>0||issue.bad.length||issue.cut.length||issue.head>(width<1024?122:82))row.issues.push({width,...issue});
  await page.waitForTimeout(50);
  if([widths[0],390,320].includes(width))await page.screenshot({path:dir+'/'+tab+'-'+theme+'-'+width+'.png'});
 }
 report.push(row);log();
 console.log(theme,tab,row.issues.length,row.errors?.[0]||row.intro.slice(0,85));
 }
}
} finally {log();console.log(errs.slice(0,12));await b.close()}