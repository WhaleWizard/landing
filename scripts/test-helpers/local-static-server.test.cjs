const test = require('node:test');
const assert = require('node:assert/strict');
const { mkdtempSync, mkdirSync, writeFileSync, rmSync } = require('node:fs');
const { tmpdir } = require('node:os');
const { join } = require('node:path');
const { startStaticServer } = require('./local-static-server.cjs');

test('local browser fixture serves a real nested page, preserves 404, supports HEAD and listens on loopback only', async () => {
  const dir=mkdtempSync(join(tmpdir(),'ww-static-'));
  let server;
  try {
    mkdirSync(join(dir,'about')); writeFileSync(join(dir,'about','index.html'),'<h1>about</h1>');
    writeFileSync(join(dir,'404.html'),'<h1>missing</h1>');
    server=await startStaticServer(dir,0,{gzip:true}); assert.equal(server.address().address,'127.0.0.1');
    const base='http://127.0.0.1:'+server.address().port;
    const about=await fetch(base+'/about/?test=yes'); assert.equal(about.status,200); assert.equal(await about.text(),'<h1>about</h1>');
    const missing=await fetch(base+'/absent');assert.equal(missing.status,404);assert.equal(await missing.text(),'<h1>missing</h1>');
    const head=await fetch(base+'/about',{method:'HEAD'});assert.equal(head.status,200);assert.equal(await head.text(),'');
    assert.equal((await fetch(base+'/',{method:'POST'})).status,405);
  } finally {
    if (server) {server.closeAllConnections();await new Promise(resolve=>server.close(resolve));}
    rmSync(dir,{recursive:true,force:true});
  }
});
