// Actual native disclosure in WeekProgressChart, fully offline.
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {build} from 'esbuild';
import {chromium} from 'playwright';

const css=(await Promise.all(['admin-ui.css','admin-orbit-planner.css'].map(name=>readFile(new URL('../src/styles/'+name,import.meta.url),'utf8')))).join('\n');
const bundle=await build({stdin:{loader:'tsx',resolveDir:process.cwd(),contents:`
 import React from 'react';
 import {createRoot} from 'react-dom/client';
 import {WeekProgressChart} from './src/app/components/admin/AdminPlannerCharts';
 const dates=Array.from({length:7},(_,i)=>new Date(2026,11,21+i));
 const days=dates.map((_,i)=>({total:i+1,done:i,undone:1,progress:i/(i+1)}));
 createRoot(document.getElementById('mount')).render(<WeekProgressChart dates={dates} days={days} activeIndex={2} todayIndex={3} onSelectDay={()=>{}}/>);
`},jsx:'automatic',bundle:true,write:false,format:'iife',platform:'browser',logLevel:'silent'});
const browser=await chromium.launch();
let checks=0;
try{
 const ctx=await browser.newContext({viewport:{width:390,height:900},deviceScaleFactor:1,reducedMotion:'reduce',serviceWorkers:'block'});
 await ctx.route('**/*',r=>r.abort());
 const page=await ctx.newPage();
 await page.setContent('<!doctype html><meta charset="utf-8"><style>body{margin:0;font:14px Arial} .admin-root{padding:24px;--adm-primary:#845ef7;--adm-text-secondary:#555;--adm-border-subtle:#999;--adm-text-primary:#222}'+css+'</style><div class="admin-root" data-theme="dark"><div class="planner"><section class="planner-summary" id="mount"></section></div></div>');
 await page.addScriptTag({content:bundle.outputFiles[0].text});
 const summary=page.locator('.planner-table-view > summary'),details=page.locator('.planner-table-view');
 await summary.waitFor();
 for(const theme of ['dark','light']){
  await page.locator('.admin-root').evaluate((e,t)=>e.dataset.theme=t,theme);
  for(const width of [320,390,1440]){
   await page.setViewportSize({width,height:900});
   const rect=await summary.boundingBox();
   assert.ok(rect.width>=24);
   if(width<=390)assert.ok(rect.height>=44,`${theme}/${width}: ${rect.height}px touch height`);
   else assert.ok(rect.height<44,'desktop row must stay compact');
   await summary.focus();assert.equal(await summary.evaluate(e=>document.activeElement===e),true);
   await summary.press('Enter');assert.equal(await details.evaluate(e=>e.open),true);
   await summary.press('Space');assert.equal(await details.evaluate(e=>e.open),false);
   if(width<=390){
    const b=await summary.boundingBox();
    await summary.click({position:{x:b.width/2,y:b.height-3}});
    assert.equal(await details.evaluate(e=>e.open),true,'padding must be inside the native clickable target');
    await summary.press('Enter');assert.equal(await details.evaluate(e=>e.open),false);
   }
   checks++;
  }
 }
 console.log('Planner disclosure touch-size / keyboard checks:',checks);
}finally{await browser.close()}
