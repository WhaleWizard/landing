import { startStaticServer } from '../test-helpers/local-static-server.cjs';
import { chromium } from 'playwright'
import AxeBuilder from '@axe-core/playwright'



async function run() {
  const server = await startStaticServer('dist', 4173)
  console.log('[axe-core] Static server started on http://localhost:4173')
  
  try {
    const browser = await chromium.launch({ headless: true })
    const context = await browser.newContext()
    const page = await context.newPage()
    
    await page.goto('http://localhost:4173/')
    await page.waitForLoadState('networkidle')
    
    const results = await new AxeBuilder({ page }).analyze()
    console.log(`[axe-core] Violations on live hydrated application: ${results.violations.length}`)
    if (results.violations.length > 0) {
      for (const v of results.violations) {
        console.log(`  - [${v.impact}] ${v.id}: ${v.description} (${v.nodes.length} nodes)`)
      }
    } else {
      console.log('✅ 0 accessibility violations found across WCAG 2.1 AA rules.')
    }
    
    await browser.close()
  } finally {
    server.close()
  }
}

run().catch((err) => {
  console.error(err)
  process.exit(1)
})
