import { chromium } from 'playwright';

const SITE_URL = (process.env.SITE_URL || 'http://127.0.0.1:4173').replace(/\/$/, '');

async function diagnose() {
  const browser = await chromium.launch({ headless: true });
  try {
    const page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
    const targetUrl = `${SITE_URL}/blog/`;
    console.log(`Navigating to ${targetUrl} with waitUntil: load...`);
    const ongoing = new Map();

    page.on('request', (req) => {
      ongoing.set(req, { url: req.url(), time: Date.now() });
    });

    page.on('requestfinished', (req) => {
      ongoing.delete(req);
    });

    page.on('requestfailed', (req) => {
      console.log(`FAILED: ${req.url()} (${req.failure()?.errorText})`);
      ongoing.delete(req);
    });

    await page.goto(targetUrl, { waitUntil: 'load', timeout: 30000 });
    console.log('Page loaded! Waiting 10 seconds to observe any ongoing or repeating requests...');

    await page.waitForTimeout(10000);

    console.log(`\nRemaining active/ongoing requests (${ongoing.size}):`);
    for (const [, info] of ongoing.entries()) {
      console.log(`- ${info.url} [pending for ${Date.now() - info.time}ms]`);
    }
  } finally {
    await browser.close();
  }
}

diagnose().catch(console.error);
