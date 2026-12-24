// Local-only visual regression harness. All pages including assets/API responses are intercepted.
import {chromium, webkit} from 'playwright';
import fs from 'node:fs/promises';
import path from 'node:path';
const [distArg,outArg,limit='full']=process.argv.slice(2);
if(!distArg||!outArg)throw Error('Usage: node scripts/audit/public-remediation-smoke.mjs <dist> <proof-dir> [short]');
const dist=path.resolve(distArg),out=path.resolve(outArg);await fs.mkdir(out,{recursive:true});
const origin='https://ww-fixture.test';
const types={html:'text/html; charset=utf-8',js:'application/javascript',css:'text/css',json:'application/json',webp:'image/webp',png:'image/png',jpg:'image/jpeg',svg:'image/svg+xml',woff2:'font/woff2',ico:'image/x-icon',txt:'text/plain'};
const results=[];let browser;
try{for(const [name,engine] of [['chromium',chromium],['webkit',webkit]]){
 browser=await engine.launch({headless:true});
 for(const width of (limit==='short'?[320,1440]:[320,390,1023,1440]))for(const route of ['/meta-ads/','/meta-apps/','/consult/','/online-schools/','/faq/','/marketing-glossary/']){
 if((width===390||width===1023)&&!['/meta-ads/','/meta-apps/'].includes(route))continue;
 const context=await browser.newContext({viewport:{width,height:width<400?740:900},reducedMotion:'reduce',serviceWorkers:'block'});
 const page=await context.newPage();page.setDefaultTimeout(6000);
 const warnings=[],files=new Set();page.on('pageerror',e=>warnings.push(String(e).slice(0,150)));
 const html=await fs.readFile(path.join(dist,route.slice(1),'index.html'),'utf8');
 const seedMatch=html.match(/<script[^>]*id="ww-site-content-seed"[^>]*>([^<]*)<\/script>/i);
 const seed=seedMatch?JSON.parse(seedMatch[1]):null;
 let startJs;const gate=new Promise(r=>{startJs=r;});
 await context.route('**/*',async r=>{
 const req=r.request(),u=new URL(req.url());
 if(u.origin!==origin||req.method()!=='GET'){await r.abort().catch(()=>{});return;}
 if(u.pathname.startsWith('/api/')){const json=u.pathname==='/api/site-content'?{success:true,content:seed?.key===u.searchParams.get('key')?seed.content:null}:{success:true,articles:[],locks:[]};await r.fulfill({json}).catch(()=>{});return;}
 const rel=decodeURIComponent(u.pathname).replace(/^\/+/,''),p=path.resolve(dist,rel.endsWith('/')||!rel?rel+'index.html':rel);
 if(!p.startsWith(dist+path.sep)){await r.abort().catch(()=>{});return;}
 if(p.endsWith('.js')) await gate;
 try{const body=await fs.readFile(p);files.add(rel);await r.fulfill({status:200,body,contentType:types[path.extname(p).slice(1)]||'application/octet-stream'});}
 catch{await r.fulfill({status:404,body:''}).catch(()=>{});}
 });
 const measure=async()=>page.evaluate(()=>{
 const h=document.querySelector('#root h1')||document.querySelector('h1');if(!h)return {missing:true};
 const b=h.getBoundingClientRect(),r=document.createRange();r.selectNodeContents(h);const all=[...r.getClientRects()].filter(a=>a.height>1&&a.width>1);const c=document.querySelector('.meta-phone-canvas');
 const fp=c?.closest('.meta-phone-frame');return {title:h.textContent?.trim().slice(0,110),font:parseFloat(getComputedStyle(h).fontSize),width:h.clientWidth,scroll:h.scrollWidth,textSpill:Math.round(10*Math.max(0,...all.map(a=>Math.max(a.right-b.right,b.left-a.left))))/10,phone:c?.getBoundingClientRect().width??null,frame:fp?.getBoundingClientRect().width??null,h1:document.querySelectorAll('h1').length,docSpill:document.documentElement.scrollWidth-innerWidth,actions:[...document.querySelectorAll('#hero a[href^="#"],.consult-studio-hero__actions a')].map(a=>a.getAttribute('href')),supportsTypedDivision:CSS.supports('transform','scale(calc(1px / 1px))')};});
 try{
 const nav=page.goto(origin+route,{waitUntil:'commit'});await nav;
 await page.locator('#root h1').first().waitFor({state:'attached',timeout:5000});
 await page.evaluate(()=>Promise.race([document.fonts.ready,new Promise(r=>setTimeout(r,700))]));
 const before=await measure();startJs();
 await page.waitForLoadState('domcontentloaded',{timeout:8000}).catch(()=>{});
 await page.keyboard.press('Tab');
 await page.waitForFunction(()=>!document.documentElement.hasAttribute('data-ww-prehydrate'),{},{timeout:10000});
 await page.waitForTimeout(650);await page.evaluate(()=>Promise.race([document.fonts.ready,new Promise(r=>setTimeout(r,550))]));
 const after=await measure();const fn=name+'-'+width+'-'+route.replaceAll('/','')+'.png';
 await page.screenshot({path:path.join(out,fn),timeout:5500,animations:'disabled'});
 results.push({name,width,route,before,after,screenshot:fn,resources:files.size,fontLibrary:files.has('fonts/library.css'),errors:warnings});
 }catch(e){results.push({name,width,route,error:String(e).slice(0,200)});}finally{startJs();await context.close();}
 await fs.writeFile(path.join(out,'result.json'),JSON.stringify(results,null,2));
 }
 await browser.close();browser=null;
}}finally{if(browser)await browser.close();}
console.log(JSON.stringify({scenes:results.length,errors:results.filter(r=>r.error).length}));

// The baseline deliberately contains regressions: set WW_ASSERT_REMEDIATION=1 for a release gate.
if(process.env.WW_ASSERT_REMEDIATION==='1'){
 const broken=results.filter(r=>r.error||r.errors.length||!r.before||!r.after||[r.before,r.after].some(s=>s.h1!==1||s.docSpill>1||s.textSpill>1));
 if(!results.length||broken.length){console.error('Geometry/runtime regressions:',broken.map(r=>[r.name,r.width,r.route,r.error||r.errors]));process.exitCode=1;}
}
