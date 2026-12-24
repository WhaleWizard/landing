import { chromium } from 'playwright';
import { startStaticServer } from '../test-helpers/local-static-server.cjs';
import fs from 'node:fs';
import path from 'node:path';

const server = await startStaticServer(path.resolve('dist'), 54321);
try {
  const browser = await chromium.launch();
  for (const [w, h] of [[360, 640], [390, 844], [412, 915]]) {
    const page = await browser.newPage({ viewport: { width: w, height: h } });
    await page.goto('http://localhost:54321/');
    await page.waitForLoadState('networkidle');

    const heroRect = await page.$eval('#hero', el => el.getBoundingClientRect());
    const servicesRect = await page.$eval('#services', el => el.getBoundingClientRect());
    const servicesMounted = await page.$eval('#services', el => !el.querySelector('[data-home-placeholder]'));

    console.log(`Viewport ${w}x${h}:`);
    console.log(`  #hero bottom: ${heroRect.bottom}px (height: ${heroRect.height}px)`);
    console.log(`  #services top: ${servicesRect.top}px`);
    console.log(`  #services mounted on initial load: ${servicesMounted}`);
    await page.close();
  }
  await browser.close();
} finally {
  server.close();
}
