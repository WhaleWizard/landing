const fs = require('node:fs');
const path = require('node:path');
const { startStaticServer } = require('./test-helpers/local-static-server.cjs');
const DIST_DIR = path.resolve(__dirname, '../dist');
const DATA_DIR = path.resolve(__dirname, '../data');

function startAuditServer(port = 4173) {
  return startStaticServer(DIST_DIR, port, { gzip: true, mock(pathname, req, res) {
    const parsedUrl = new URL(req.url, 'http://127.0.0.1');
    // Mock /api/site-content
    if (pathname === '/api/site-content') {
      const key = parsedUrl.searchParams.get('key');
      let siteContent = {};
      try {
        if (fs.existsSync(path.join(DATA_DIR, 'site-content.build.json'))) {
          siteContent = JSON.parse(fs.readFileSync(path.join(DATA_DIR, 'site-content.build.json'), 'utf8'));
        }
      } catch (e) {}

      const content = siteContent.sections?.[key] || null;
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ success: true, version: 1, content }));
      return true;
    }

    // Mock /api/articles
    if (pathname === '/api/articles') {
      let articles = [];
      try {
        if (fs.existsSync(path.join(DATA_DIR, 'articles.build.json'))) {
          const raw = JSON.parse(fs.readFileSync(path.join(DATA_DIR, 'articles.build.json'), 'utf8'));
          articles = Array.isArray(raw) ? raw : (raw.articles || []);
        }
      } catch (e) {}
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ success: true, articles }));
      return true;
    }

    return false;
  } });
}

if (require.main === module) {
  startAuditServer(4173).then(server => console.log('[audit] Listening on http://127.0.0.1:' + server.address().port)).catch(err => { console.error(err); process.exitCode=1; });
}
module.exports = { startAuditServer };
