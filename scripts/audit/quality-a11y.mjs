// Read-only check on the loopback fixture. Usage: node scripts/audit/quality-a11y.mjs [phase] [semantics|contrast|all] [width] [dark|light] [section,...].
import fs from 'node:fs';
import { chromium } from 'playwright';
import AxeBuilder from '@axe-core/playwright';
const origin='http://127.0.0.1:4296';
const [phase='initial', mode='contrast', widthArg='390', theme='dark', select='']=process.argv.slice(2);
if(!/^[a-zA-Z0-9_-]+$/.test(phase)||!['all','contrast','semantics'].includes(mode)||!['dark','light'].includes(theme))throw Error('Invalid arguments');
const width=Number(widthArg);if(!Number.isInteger(width)||width<320||width>2560)throw Error('Invalid viewport');
const dir='output/admin-quality/'+phase;fs.mkdirSync(dir,{recursive:true});
const browser=await chromium.launch();
const context=await browser.newContext({viewport:{width,height:900},serviceWorkers:'block',reducedMotion:'reduce'});
await context.addInitScript(t=>{localStorage.setItem('ww-admin-theme',t);localStorage.setItem('ww-admin-sidebar-hidden','true')},theme);
await context.route('**/*',r=>new URL(r.request().url()).origin===origin?r.continue():r.abort());
const page=await context.newPage();
const out=[];const log=()=>fs.writeFileSync(dir+'/a11y-'+theme+'-'+width+'-'+mode+'.json',JSON.stringify(out,null,2));
try{
 await page.goto(origin+'/admin/');await page.locator('.admin-content').waitFor();
 const keys=await page.locator('.admin-sidebar [data-page]').evaluateAll(ns=>ns.map(n=>n.dataset.page));
 for(const key of keys.filter(t=>!select||select.split(',').includes(t))){
  await page.locator('.orbit-all').click();await page.locator('[data-destination="'+key+'"]').click();await page.locator('.admin-app[data-section="'+key+'"]').waitFor();
  await page.evaluate(()=>document.fonts.ready);await page.waitForTimeout(350);
  let test=new AxeBuilder({page}).include('.admin-app');
  if(mode==='contrast')test=test.withRules(['color-contrast']);
  else if(mode==='semantics')test=test.withRules(['button-name','label','select-name','link-name','nested-interactive','aria-required-attr','aria-allowed-attr','aria-valid-attr-value','aria-hidden-focus','scrollable-region-focusable']);
  const {violations}=await test.analyze();
  const findings=violations.map(v=>({id:v.id,impact:v.impact,affected:v.nodes.length,examples:v.nodes.slice(0,12).map(n=>({target:n.target,summary:n.failureSummary,html:n.html.slice(0,260)}))}));
  out.push({key,findings});log();console.log(key,findings.map(f=>f.id+':'+f.affected).join(';'));
 }
}finally{log();await browser.close()}