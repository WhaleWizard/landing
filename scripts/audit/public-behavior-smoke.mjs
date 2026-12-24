// Offline synthetic tests. No HTTP server, D1, credentials, browser profile, or external resources.
import {build} from 'esbuild';
import {chromium,webkit} from 'playwright';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import path from 'node:path';
const [distArg,outArg]=process.argv.slice(2);
if(!distArg||!outArg)throw Error('node scripts/audit/public-behavior-smoke.mjs <dist> <proof-dir>');
const dist=path.resolve(distArg),out=path.resolve(outArg),origin='https://ww-fixture.test';
await fs.mkdir(out,{recursive:true});
const compile=async args=>(await build({...args,bundle:true,write:false,logLevel:'error'})).outputFiles[0].text;
const lockJs=await compile({entryPoints:['functions/_lib/page-lock-page.ts'],platform:'node',format:'esm'});
const {renderPageLockHtml}=await import('data:text/javascript;base64,'+Buffer.from(lockJs).toString('base64'));
const lockHtml=renderPageLockHtml({path:'/meta-apps/',lock:{path:'/meta-apps/',includeChildren:false,preset:'pause',title:'Проверка интерфейса',message:'',eta:'',hideInNav:true,showSubscribe:true,ctaPaths:[],lockedAt:'',updatedAt:''},formState:'idle',formStamp:'fixture'});
const lazyJs=await compile({stdin:{resolveDir:process.cwd(),loader:'tsx',contents:`
  import React, {Suspense} from 'react';
  import {createRoot} from 'react-dom/client';
  import Boundary from './src/app/components/SectionErrorBoundary';
  import {memoizedImport,lazyWithRetry} from './src/app/utils/memoizedImport';
  let calls=0; const load=memoizedImport(async()=>{ window.fixtureCalls=++calls;if(calls<2)throw Error('fixture transient failure');return {default:()=>React.createElement('p',{id:'recovered'},'section restored')};});
  const Section=lazyWithRetry(load);createRoot(document.getElementById('app')).render(<><header id="persist">Persistent header</header><Boundary fallback={<p>Section placeholder</p>}><Suspense fallback={null}><Section/></Suspense></Boundary></>);
`},platform:'browser',format:'iife',jsx:'automatic',define:{'process.env.NODE_ENV':'"production"'}});
const mimes={html:'text/html;charset=utf-8',js:'application/javascript',css:'text/css',svg:'image/svg+xml',woff2:'font/woff2',webp:'image/webp',png:'image/png',jpg:'image/jpeg',json:'application/json'};
const summary=[];
for(const [browserName,engine] of [['chromium',chromium],['webkit',webkit]]){
 const browser=await engine.launch({headless:true});try{
 for(const state of ['lock','section-retry','missing','service-anchor']){
 const c=await browser.newContext({viewport:{width:320,height:568},hasTouch:true,isMobile:true,reducedMotion:'reduce',serviceWorkers:'block'});
 const p=await c.newPage();p.setDefaultTimeout(6000);const errors=[];p.on('pageerror',e=>errors.push(e.message));let blockedWrites=0;
 await c.route('**/*', async r=>{
 const u=new URL(r.request().url());
 if(u.origin!==origin||r.request().method()!=='GET'){if(r.request().method()!=='GET')blockedWrites++;await r.abort().catch(()=>{});return;}
 if(u.pathname==='/_lock'){await r.fulfill({contentType:mimes.html,body:lockHtml});return;}
 if(u.pathname==='/_lazy'){await r.fulfill({contentType:mimes.html,body:'<!doctype html><div id="app"></div><script src="/_lazy.js"></script>'});return;}
 if(u.pathname==='/_lazy.js'){await r.fulfill({contentType:mimes.js,body:lazyJs});return;}
 if(u.pathname.startsWith('/api/')){await r.fulfill({json:{success:true,content:null,articles:[],locks:[]}});return;}
 const rel=u.pathname==='/missing-fixture/'?'404.html':decodeURIComponent(u.pathname).replace(/^\/+/,''),file=path.resolve(dist,rel.endsWith('/')||!rel?rel+'index.html':rel);
 if(!file.startsWith(dist+path.sep)){await r.abort();return;}
 try{await r.fulfill({body:await fs.readFile(file),contentType:mimes[path.extname(file).slice(1)]||'application/octet-stream'});}catch{await r.fulfill({status:404,body:''}).catch(()=>{});}
 });
 const row={browserName,state};try{
 const url={lock:'/_lock','section-retry':'/_lazy',missing:'/missing-fixture/','service-anchor':'/meta-ads/#contact'}[state];await p.goto(origin+url,{waitUntil:'domcontentloaded'});
 if(state==='lock'){
 Object.assign(row,await p.evaluate(()=>({font:getComputedStyle(document.querySelector('.notify input[type=email]')).fontSize,links:[...document.querySelectorAll('.fineprint-links a')].map(a=>a.getBoundingClientRect().height),orbs:[...document.querySelectorAll('.orb')].map(a=>getComputedStyle(a).animationName)})));
 assert.equal(row.font,'16px');assert.ok(row.links.length&&row.links.every(h=>h>=44));assert.ok(row.orbs.length&&row.orbs.every(a=>a==='none'));
 }else if(state==='section-retry'){
 await p.getByRole('button',{name:'Попробовать снова'}).waitFor();
 await p.locator('#persist').evaluate(e=>e.dataset.instance='original');
 await p.getByRole('button',{name:'Попробовать снова'}).click();await p.locator('#recovered').waitFor();
 Object.assign(row,await p.evaluate(()=>({calls:window.fixtureCalls,persist:document.querySelector('#persist').dataset.instance})));assert.equal(row.calls,2);assert.equal(row.persist,'original');
 }else if(state==='missing'){
 const latest=p.locator('.nf-links a').last();await latest.waitFor({state:'attached'});await latest.scrollIntoViewIfNeeded();
 Object.assign(row,await latest.evaluate(a=>({bottom:a.getBoundingClientRect().bottom,viewport:innerHeight,docW:document.documentElement.scrollWidth,width:innerWidth})));assert.ok(row.bottom<=row.viewport+1&&row.docW<=row.width+1);
 }else{
 await p.waitForFunction(()=>!document.documentElement.hasAttribute('data-ww-prehydrate'),{},{timeout:10000});
 await p.waitForFunction(()=>{const s=document.querySelector('[data-home-anchor=contact]');return s?.querySelector('#contact')&&![...document.querySelectorAll('[data-home-section]')].slice(0,[...document.querySelectorAll('[data-home-section]')].indexOf(s)+1).some(n=>n.querySelector('[data-home-placeholder]'));},{},{timeout:14000});
 await p.evaluate(()=>document.fonts.ready);await p.waitForTimeout(1000);
 Object.assign(row,await p.evaluate(()=>({top:document.querySelector('[data-home-anchor=contact]').getBoundingClientRect().top,expected:document.querySelector('nav').getBoundingClientRect().height+8})));assert.ok(Math.abs(row.top-row.expected)<=2,JSON.stringify(row));
 }
 await p.screenshot({path:path.join(out,browserName+'-'+state+'.png'),animations:'disabled',timeout:5500});
 if(state!=='section-retry')assert.deepEqual(errors,[]);row.pass=true;
 }catch(e){row.error=String(e).slice(0,400);}finally{row.blockedWrites=blockedWrites;summary.push(row);await c.close();}
 } }finally{await browser.close();}}
await fs.writeFile(path.join(out,'behavior.json'),JSON.stringify(summary,null,2));
console.log(JSON.stringify(summary));if(summary.some(r=>!r.pass))process.exitCode=1;
