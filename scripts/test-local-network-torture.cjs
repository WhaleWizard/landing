const { chromium } = require('playwright');
const path = require('node:path');
const { startStaticServer } = require('./test-helpers/local-static-server.cjs');

(async () => {
  const server = await startStaticServer(path.resolve(__dirname, '../dist'), 8787);
  console.log('Dist server listening on http://127.0.0.1:8787');

  const browser = await chromium.launch({ headless: true });
  try {
    const context = await browser.newContext();
    const page = await context.newPage();
    const pageErrors = [];
    page.on('pageerror', err => pageErrors.push(err.message));

    // Test Scenario F: Network Disconnect / Recovery on /meta-apps/
    console.log('Testing Scenario F on http://127.0.0.1:8787/meta-apps/ ...');
    await page.goto('http://127.0.0.1:8787/meta-apps/', { waitUntil: 'load' });
    await page.waitForTimeout(500);

    const heroInitial = await page.evaluate(() => document.getElementById('hero') !== null);
    console.log('Initial hero present:', heroInitial);

    const client = await context.newCDPSession(page);

    // 1. Cut network
    console.log('Simulating offline state...');
    await client.send('Network.emulateNetworkConditions', {
      offline: true,
      downloadThroughput: 0,
      uploadThroughput: 0,
      latency: 0
    });

    // 2. Scroll into below-the-fold deferred sections
    console.log('Scrolling while offline...');
    await page.evaluate(() => window.scrollBy(0, 1200));
    await page.waitForTimeout(1000);

    // Verify Hero is STILL intact and NOT crashed by RouteErrorBoundary
    const heroDuringOffline = await page.evaluate(() => document.getElementById('hero') !== null);
    console.log('Hero intact during offline scroll:', heroDuringOffline);

    // 3. Restore network
    console.log('Restoring network connectivity...');
    await client.send('Network.emulateNetworkConditions', {
      offline: false,
      downloadThroughput: 0,
      uploadThroughput: 0,
      latency: 0
    });
    await page.evaluate(() => window.dispatchEvent(new Event('online')));
    await page.waitForTimeout(1500);

    const heroRecovered = await page.evaluate(() => document.getElementById('hero') !== null);
    console.log('Hero intact after network restoration:', heroRecovered);

    console.log('Page crash errors:', pageErrors.length);
    const passed = heroDuringOffline && heroRecovered && pageErrors.length === 0;
    console.log('Scenario F (Network Disconnect / Recovery) PASSED:', passed);

    if (!passed) {
      process.exitCode = 1;
    }
  } finally {
    await browser.close();
    server.close();
  }
})();
