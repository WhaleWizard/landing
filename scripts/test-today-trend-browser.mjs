// Offline browser regression of the actual TodayTrend component and its CSS.
// Run: node scripts/test-today-trend-browser.mjs [--webkit]
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { build } from 'esbuild';
import { chromium, webkit } from 'playwright';
import sharp from 'sharp';

const css = await readFile(new URL('../src/styles/admin-orbit-today.css', import.meta.url),'utf8');
const { outputFiles } = await build({
  stdin: { loader: 'tsx', resolveDir: process.cwd(), contents: `
    import React from 'react';
    import {createRoot} from 'react-dom/client';
    import TodayTrend from './src/app/components/admin/TodayTrend';
    const values=[1,2,1,0,1,3,1,0,2,9,19,8,2,0];
    const points=values.map((value,index)=>({
      day:'2026-12-'+String(11+index).padStart(2,'0'),
      leadDay:'2026-12-'+String(11+index).padStart(2,'0'),
      views:value,visitors:value,leads:value,qualified:null
    }));
    createRoot(document.getElementById('mount')).render(<TodayTrend points={points} gaps={new Set()} />);
  `}, bundle:true, write:false, platform:'browser', format:'iife', jsx:'automatic', logLevel:'silent',
});
const browser=await (process.argv.includes('--webkit')?webkit:chromium).launch();
let checks=0;
try {
 for (const motion of ['no-preference','reduce']) {
  const ctx=await browser.newContext({viewport:{width:1440,height:780},reducedMotion:motion,deviceScaleFactor:1,serviceWorkers:'block'});
  try {
   await ctx.route('**/*',r=>r.abort());
   const page=await ctx.newPage();
   await page.setContent('<!doctype html><meta charset="utf-8"><style>*{box-sizing:border-box} body{margin:0;font:14px Arial} .admin-root{padding:20px;--adm-text-primary:#fff;--adm-text-secondary:#bbb;--adm-border-subtle:#424b5d;--adm-text-tertiary:#aaa;background:#141a38;color:white} .admin-root[data-theme="light"]{--adm-text-primary:#162342;--adm-text-secondary:#4b5672;--adm-border-subtle:#c9d0da;--adm-text-tertiary:#333;background:#fff;color:#162342} .today-trend{width:100%;background:transparent}' + css + '</style><div class="admin-root" data-theme="dark"><div class="today" id="mount"></div></div>');
   await page.addScriptTag({content:outputFiles[0].text});
   for (const theme of ['dark','light']) {
    await page.locator('.admin-root').evaluate((e,t)=>e.dataset.theme=t,theme);
    for (const width of [1440,1180,390,320]) {
     await page.setViewportSize({width,height:780});
     const chart=page.locator('.today-trend'),line=page.locator('.today-trend__line'),plot=page.locator('.today-trend__plot');
     for(const days of [7,14]) {
      await chart.getByRole('button',{name:days+' дней',exact:true}).click();
      // The current stroke is continuous from the moment it mounts, not
      // only once a visual animation settles. The previous week remains dashed.
      assert.equal(await line.evaluate(e=>getComputedStyle(e).strokeDasharray),'none');
      await line.evaluate(async e=>{await Promise.all(e.getAnimations().map(anim=>anim.finished.catch(()=>{})))});
      const measured=await line.evaluate(e=>{
       const c=e.closest('.today-trend').getBoundingClientRect(),m=e.getScreenCTM(),length=e.getTotalLength();
       const points=Array.from({length:45},(_,i)=>{const p=e.getPointAtLength(length*(.02+.96*i/44)),q=p.matrixTransform(m);return{x:q.x-c.x,y:q.y-c.y,t:p.x/700}});
       return{points,d:e.getAttribute('d'),area:e.previousElementSibling.getAttribute('d'),stroke:getComputedStyle(e).strokeDasharray};
      });
      assert.equal(measured.stroke,'none');
      assert.equal(measured.area,measured.d+' V170 H0 Z');
      // Witness actual rendered pixels, not just attributes: each point
      // along the measured curve must have a nearby gradient stroke color.
      const {data,info}=await sharp(await chart.screenshot()).raw().toBuffer({resolveWithObject:true});
      const colors=theme==='dark'?[[184,151,255],[72,235,247]]:[[118,81,223],[0,135,167]];
      const absent=measured.points.filter(({x,y,t})=>{
       const expect=colors[0].map((v,k)=>v*(1-t)+colors[1][k]*t);
       let best=Infinity;
       for(let dy=-3;dy<=3;dy++)for(let dx=-3;dx<=3;dx++){
        const xx=Math.round(x)+dx,yy=Math.round(y)+dy;if(xx<0||yy<0||xx>=info.width||yy>=info.height)continue;
        const idx=(yy*info.width+xx)*info.channels;best=Math.min(best,Math.hypot(data[idx]-expect[0],data[idx+1]-expect[1],data[idx+2]-expect[2]));
       }
       return best>65;
      });
      assert.equal(absent.length,0,`${theme}/${width}/${days}/${motion}: rendered curve has missing stroke samples`);
      // Hover at the end; the visual marker and SVG endpoint must align.
      const b=await plot.boundingBox();await page.mouse.move(b.x+b.width-1,b.y+b.height/2);
      const endpoint=await line.evaluate(e=>{
       const p=e.getPointAtLength(e.getTotalLength()).matrixTransform(e.getScreenCTM());
       const dot=e.closest('.today-trend__plot').querySelector('.today-trend__pointer span').getBoundingClientRect();
       return Math.hypot(p.x-(dot.x+dot.width/2),p.y-(dot.y+dot.height/2));
      });
      assert.ok(endpoint<=2,`${theme}/${width}/${days}/${motion}: end marker offset ${endpoint}px`);
      await page.mouse.move(1,1);checks++;
     }
    }
   }
  }finally{await ctx.close()}
 }
 console.log('TodayTrend rendered-pixel and hover-end checks:',checks);
}finally{await browser.close()}
