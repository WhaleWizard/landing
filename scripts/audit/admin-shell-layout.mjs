import { chromium } from 'playwright';
import { mkdir, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { strict as assert } from 'node:assert';

// Only use a disposable local browser context. This program never contacts the real CMS.
const base = new URL(process.env.ADMIN_AUDIT_URL || 'http://127.0.0.1:4296');
if (!['localhost', '127.0.0.1', '[::1]'].includes(base.hostname)) throw new Error('Use the local fixture server');
const stage = process.env.ADMIN_AUDIT_STAGE || 'local';
if (!/^[a-zA-Z0-9_-]+$/.test(stage)) throw new Error('Invalid audit stage');
const output = join('output', 'admin-quality', 'shell', stage);
await mkdir(output, { recursive: true });
const browser = await chromium.launch({ channel: process.env.ADMIN_AUDIT_BROWSER || 'chrome', headless: true });
const findings = [];
try {
  const context = await browser.newContext({ reducedMotion:'reduce', serviceWorkers:'block' });
  let failRefresh = false;
  await context.addInitScript(()=>localStorage.setItem('ww-admin-theme','dark'));
  await context.route('**/*', async route => {
    const u = new URL(route.request().url());
    if (u.origin !== base.origin) return route.abort();
    if (u.pathname.startsWith('/api/')) {
      if (failRefresh && /articles/.test(u.pathname)) return route.fulfill({status:503, json:{error:'Fixture unavailable'}});
      const p = u.pathname;
      const result = p === '/api/admin/auth' ? {success:true, authenticated:true} : p.includes('article') ? {articles:[],total:0,success:true,source:'test'}
        : {success:true,source:'test',items:[],days:[],rows:[],leads:[],tasks:[],clients:[],cards:[],events:[],countries:[],goals:[],summary:{},totals:{}};
      return route.fulfill({json:result});
    }
    return route.continue();
  });
  const page = await context.newPage();
  page.setDefaultTimeout(9000);
  page.on('pageerror',err=>console.warn(String(err).slice(0,200)));
  await page.goto(new URL('/admin/',base).href,{ waitUntil:'domcontentloaded'});
  await page.locator('.orbit-all').waitFor({timeout:90000});
  await page.evaluate(()=>document.fonts.ready);
  for(const theme of (process.env.ADMIN_AUDIT_QUICK ? ['dark'] : ['dark','light'])) {
    if(await page.locator('.admin-root').getAttribute('data-theme')!==theme) await page.locator('.admin-topbar__actions > button').filter({has:page.locator('svg.lucide-sun,svg.lucide-moon')}).click();
    for(const [w,h] of (process.env.ADMIN_AUDIT_QUICK ? [[1440,900]] : [[1440,900],[1280,720],[1024,768],[834,715],[768,640],[390,844],[320,568],[740,360]])) {
    console.log('Checking '+theme+' '+w+'x'+h);
    await page.setViewportSize({width:w,height:h});
    await page.locator('.orbit-all').click();
    await page.locator('.orbit-directory').waitFor();
    const geometry = await page.evaluate(()=>{
      const r = el => { const b=el.getBoundingClientRect(); return {x:Math.round(b.x),y:Math.round(b.y),r:Math.round(b.right),b:Math.round(b.bottom),w:Math.round(b.width),h:Math.round(b.height)}; };
      const groups = [...document.querySelectorAll('.orbit-directory__groups button')];
      const overlapping = group => {const out=[];for(let i=0;i<group.length;i++)for(let j=i+1;j<group.length;j++){
        const a=r(group[i]),b=r(group[j]);if(Math.min(a.r,b.r)-Math.max(a.x,b.x)>2&&Math.min(a.b,b.b)-Math.max(a.y,b.y)>2)out.push([i,j]);
      }return out;};
      const header = document.querySelector('.admin-topbar__inner');
      const visible = [...header.children].filter(el=>getComputedStyle(el).display!=='none' && r(el).w);
      const overlay=document.querySelector('.orbit-directory');
      return {win:[innerWidth, innerHeight],pageWidth:document.documentElement.scrollWidth,dirW:overlay.clientWidth,dirScrollW:overlay.scrollWidth,directory:r(overlay),entries:groups.length,overlap:overlapping(groups),headerOverlap:overlapping(visible),header:r(header),toolbar: visible.map(el=>[el.className,r(el)])};
    });
    await page.locator('.orbit-directory .orbit-close').click();
    await page.locator('.orbit-directory').waitFor({state:'hidden'});
    const search = page.locator('.admin-topbar__search');
    await search.click();
    await page.locator('.admin-cmdk__search input').fill('zzzz-no-results');
    await page.locator('.admin-cmdk__empty').waitFor();
    await page.keyboard.press('Escape');
    await page.waitForFunction(()=>!document.querySelector('.admin-cmdk__content'));
    await page.waitForTimeout(50);
    const focusBack = await search.evaluate(el=>el===document.activeElement);
    await search.focus();
    await page.keyboard.press('Shift+/');
    await page.locator('.admin-shortcuts-modal__content').waitFor();
    const dlg = page.locator('.admin-shortcuts-modal__content');
    const help = await dlg.evaluate(el=>{
      const body = el.querySelector('.admin-shortcuts-modal__body');
      const close = el.querySelector('.admin-shortcuts-modal__close').getBoundingClientRect();
      const box = el.getBoundingClientRect();
      const scroller = body.scrollHeight>body.clientHeight ? body : el;
      scroller.scrollTop = scroller.scrollHeight;
      const closeAfter = el.querySelector('.admin-shortcuts-modal__close').getBoundingClientRect();
      scroller.scrollTop=0;
      return {closeMoved:Math.abs(closeAfter.top-close.top)>1,w:el.clientWidth,scroll:el.scrollWidth,closeWidth:Math.round(close.width),closeHeight:Math.round(close.height),visibleBottom:box.bottom,visibleTop:box.top,rows:el.querySelectorAll('.admin-shortcuts-row').length};
    });
    if (w===320 || w===1440) await page.screenshot({path:join(output,'help-'+theme+'-'+w+'.png')});
    await dlg.locator('.admin-shortcuts-modal__close').click();
    await dlg.waitFor({state:'hidden'});
    await page.waitForTimeout(50);
    const helpFocusBack = await search.evaluate(el=>el===document.activeElement);
    findings.push({theme,w,h,geometry,help,focusBack,helpFocusBack});
    }
  }
  // Deliberate unavailable local data source: every refresh trigger must give one visible failure, no unhandled rejection.
  await page.setViewportSize({width:1500,height:900});
  await page.evaluate(()=>{window.__shellUnhandled=[];window.addEventListener('unhandledrejection', e=>window.__shellUnhandled.push(String(e.reason)))});
  failRefresh=true;
  const reqs=[];page.on('response', res=>{if(res.status()===503)reqs.push(new URL(res.url()).pathname)});
  const refresh = page.locator('.admin-topbar__actions button').filter({has:page.locator('svg.lucide-refresh-cw')});
  const errorText='Не удалось обновить публикации';
  async function expectRefreshError(action) {
    const before=await page.getByText(errorText,{exact:true}).count();
    await action();
    await page.waitForFunction(({before,errorText})=>[...document.querySelectorAll('[data-sonner-toast]')].filter(el=>el.textContent.includes(errorText)).length>before,{before,errorText});
  }
  await expectRefreshError(()=>refresh.click());
  await page.locator('.orbit-all').click();
  await expectRefreshError(()=>page.locator('.orbit-directory__foot button').filter({has:page.locator('svg.lucide-refresh-cw')}).click());
  await page.locator('.admin-topbar__search').click();
  await page.locator('.admin-cmdk__search input').fill('Обновить публикации');
  await expectRefreshError(()=>page.locator('.admin-cmdk__item').filter({hasText:'Обновить публикации'}).first().click());
  const errors = await page.evaluate(()=>({unhandled:window.__shellUnhandled, toasts:[...document.querySelectorAll('[data-sonner-toast]')].map(x=>x.textContent)}));
  // Shortcuts cannot open another global dialog on top of an active modal or change hidden UI.
  const shellModal = {};
  await page.locator('.orbit-all').click();
  const directory = page.locator('.orbit-directory');
  await directory.locator('.orbit-close').focus();
  await page.keyboard.press('Control+k');
  shellModal.paletteOnDirectory = await page.locator('.admin-cmdk__content').count();
  if (shellModal.paletteOnDirectory) await page.locator('.admin-cmdk__search input').press('Escape');
  await directory.locator('.orbit-close').focus();
  await page.keyboard.press('Shift+/');
  const helpDialog=page.locator('.admin-shortcuts-modal__content');
  shellModal.helpOnDirectory = await helpDialog.count();
  if (shellModal.helpOnDirectory) await helpDialog.locator('button').click();
  await directory.locator('.orbit-close').focus();
  const sidebarBefore=await page.locator('.admin-root').getAttribute('data-sidebar-hidden');
  await page.keyboard.press('Control+[');
  shellModal.sidebarChangedUnderDirectory = sidebarBefore!==await page.locator('.admin-root').getAttribute('data-sidebar-hidden');
  await directory.locator('.orbit-directory__foot button').filter({has:page.locator('svg.lucide-keyboard')}).click();
  await helpDialog.waitFor();
  await helpDialog.getByRole('button').click();
  await helpDialog.waitFor({state:'hidden'});
  await page.waitForTimeout(80);
  shellModal.helpDirectoryTriggerFocused=await page.locator('.orbit-all').evaluate(el=>document.activeElement===el);
    const failures = findings.flatMap(({w,geometry:g,help,focusBack,helpFocusBack})=>[
    [g.entries!==25,w+' directory count '+g.entries],
    [g.overlap.length || g.headerOverlap.length,w+' overlay/header overlaps'],
    [g.dirScrollW>g.dirW+1 || help.scroll>help.w+1,w+' dialog horizontal overflow'],
    [g.pageWidth>w+1,w+' shell horizontal overflow'],
    [!focusBack || !helpFocusBack,w+' did not restore keyboard focus: palette='+focusBack+', help='+helpFocusBack],
    [help.closeMoved,w+' close button scrolls out of view'],
    [w<640 && (help.closeWidth<44 || help.closeHeight<44),w+' help close under 44px'],
  ]).filter(([failed])=>failed).map(([,what])=>what);
  if(shellModal.paletteOnDirectory || shellModal.helpOnDirectory || shellModal.sidebarChangedUnderDirectory || !shellModal.helpDirectoryTriggerFocused) failures.push('Modal isolation/return focus: '+JSON.stringify(shellModal));
  if(reqs.length!==3 || errors.unhandled.length || !errors.toasts.some(x=>x.includes('Не удалось обновить'))) failures.push('Refresh failure handling');
  await writeFile(join(output,'metrics.json'),JSON.stringify({findings,errors,reqs,shellModal,failures},null,2));
  console.log(JSON.stringify({themeViewportCases:findings.length,failures,errors,reqs,output}));
  assert.deepEqual(failures,[]);
} finally { await browser.close(); }
