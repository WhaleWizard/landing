import { chromium } from 'playwright';

const SITE_URL = (process.env.SITE_URL || 'http://127.0.0.1:4173').replace(/\/$/, '');

async function check(url) {
  const browser = await chromium.launch({ headless: true });
  try {
    const page = await browser.newPage();
    const requests = [];
    const byReq = new Map();

    page.on('request', (req) => {
      const entry = { url: req.url(), method: req.method(), time: Date.now() };
      requests.push(entry);
      byReq.set(req, entry);
    });

    page.on('response', (res) => {
      const item = byReq.get(res.request());
      if (item) {
        item.status = res.status();
        item.duration = Date.now() - item.time;
      }
    });

    console.log(`Checking ${url}...`);
    await page.goto(url, { waitUntil: 'domcontentloaded', timeout: 30000 });
    await page.waitForTimeout(6000);

    const pending = requests.filter((r) => !r.status);
    console.log(`Total requests: ${requests.length}. Pending: ${pending.length}`);
    for (const p of pending) {
      console.log(`  PENDING: [${p.method}] ${p.url}`);
    }
    const slow = requests.filter((r) => r.status && r.duration > 2000);
    console.log(`Slow (>2s): ${slow.length}`);
    for (const s of slow) {
      console.log(`  SLOW (${s.duration}ms): [${s.status}] ${s.url}`);
    }
  } finally {
    await browser.close();
  }
}

async function run() {
  await check(`${SITE_URL}/cases/`);
  await check(`${SITE_URL}/faq/`);
}

run();
