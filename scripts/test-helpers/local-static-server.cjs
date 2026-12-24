// Private, read-only HTTP fixture for Playwright and local diagnostic tools.
const { createServer } = require('node:http');
const fs = require('node:fs');
const path = require('node:path');
const { createGzip } = require('node:zlib');
const { pipeline } = require('node:stream');

const MIME = { '.html':'text/html; charset=utf-8', '.js':'text/javascript; charset=utf-8', '.css':'text/css; charset=utf-8', '.json':'application/json; charset=utf-8', '.xml':'application/xml', '.txt':'text/plain; charset=utf-8', '.svg':'image/svg+xml', '.webp':'image/webp', '.png':'image/png', '.ico':'image/x-icon', '.jpg':'image/jpeg', '.jpeg':'image/jpeg', '.avif':'image/avif', '.woff2':'font/woff2', '.woff':'font/woff', '.ttf':'font/ttf', '.wasm':'application/wasm', '.mp4':'video/mp4' };
function inside(root, file) {
  const rel = path.relative(root, file);
  return !path.isAbsolute(rel) && rel !== '..' && !rel.startsWith('..' + path.sep);
}
function findFile(root, pathname) {
  const relative = pathname.replace(/^\/+|\/+$/g, '');
  const candidates = relative ? [relative, path.join(relative, 'index.html'), relative+'.html'] : ['index.html'];
  for (const candidate of candidates) {
    const file = path.resolve(root, candidate);
    if (!inside(root, file)) return null;
    try {
      const real = fs.realpathSync(file);
      if (!inside(root, real)) return null;
      if (fs.statSync(real).isFile()) return real;
    } catch { /* not a build artifact */ }
  }
  return null;
}
async function startStaticServer(directory, port=0, {mock, gzip=false, cacheControl='no-store'}={}) {
  const root = fs.realpathSync(directory);
  const server = createServer((req,res) => {
    if (req.method!=='GET' && req.method!=='HEAD') {res.writeHead(405, {Allow:'GET, HEAD'});res.end();return;}
    let pathname;
    try { pathname=decodeURIComponent((req.url||'/').split(/[?#]/,1)[0]); } catch { res.writeHead(400).end();return; }
    if (!pathname.startsWith('/') || /[\\:\x00-\x1f]/.test(pathname) || pathname.split('/').some(part=>part==='.' || part==='..')) {res.writeHead(400).end();return;}
    try {
      if (mock && mock(pathname, req, res)) return;
      const result = findFile(root, pathname);
      const file = result || findFile(root, '/404.html');
      const status = result ? 200 : 404;
      if (!file) {res.writeHead(404, {'Content-Type':'text/plain'}).end(req.method==='HEAD'?undefined:'Not found');return;}
      const type = MIME[path.extname(file).toLowerCase()] || 'application/octet-stream';
      const headers = {'Content-Type':type,'Cache-Control':cacheControl,'X-Content-Type-Options':'nosniff'};
      const compressed = gzip && /\bgzip\b/.test(req.headers['accept-encoding'] || '') && /^(text\/|application\/(?:json|xml)|image\/svg)/.test(type);
      if (gzip) headers.Vary='Accept-Encoding';
      if (compressed) headers['Content-Encoding']='gzip'; else headers['Content-Length']=fs.statSync(file).size;
      res.writeHead(status,headers);
      if (req.method==='HEAD') {res.end();return;}
      const stages=[fs.createReadStream(file)]; if(compressed)stages.push(createGzip());
      pipeline(...stages, res, () => {});
    } catch {if (!res.headersSent)res.writeHead(500);res.end();}
  });
  await new Promise((resolve,reject) => {server.once('error',reject);server.listen(port,'127.0.0.1',resolve);});
  return server;
}
module.exports = { startStaticServer };
