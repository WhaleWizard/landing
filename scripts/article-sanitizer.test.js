import assert from 'node:assert/strict';
import test from 'node:test';
import { JSDOM } from 'jsdom';
import { build } from 'esbuild';
import { createArticleSanitizer } from './article-sanitizer.js';

async function loadBrowserSanitizer() {
  const result = await build({
    entryPoints: ['src/app/utils/sanitizeHtml.ts'],
    bundle: true,
    format: 'esm',
    target: 'es2022',
    platform: 'node',
    write: false,
  });
  const mod = await import(`data:text/javascript;base64,${Buffer.from(result.outputFiles[0].text).toString('base64')}`);
  const { window } = new JSDOM('<!doctype html><html><body></body></html>');
  mod.bindSanitizerWindow(window);
  return mod.sanitizeHtml;
}

const sanitizeBrowserHtml = await loadBrowserSanitizer();

const manifest = {
  'https://i.ibb.co/abc/cover.png': { id: 'abc123abc123', width: 1536, height: 1024, widths: [480, 768, 1200, 1536] },
};

const { sanitize } = createArticleSanitizer({ imageManifest: manifest });

test('the build sanitizer actually removes scripts and event handlers', () => {
  const output = sanitize('<p onclick="x()">Текст</p><script>alert(1)</script><img src="https://cdn.example.com/a.jpg" onerror="e()" alt="">');
  assert.equal(output.includes('<script'), false, 'script tags must be dropped');
  assert.equal(output.includes('onclick'), false, 'inline handlers must be dropped');
  assert.equal(output.includes('onerror'), false, 'image handlers must be dropped');
  assert.ok(output.includes('<p>Текст</p>'), 'safe content survives');
});

test('javascript: and data:text links are stripped, external links get rel', () => {
  const output = sanitize('<a href="javascript:alert(1)">j</a><a href="data:text/html,x">d</a><a href="https://example.com">e</a><a href="/blog">i</a>');
  assert.equal(output.includes('javascript:'), false);
  assert.equal(output.includes('data:text'), false);
  assert.ok(output.includes('<a href="https://example.com" rel="noopener noreferrer">e</a>'));
  assert.ok(output.includes('<a href="/blog/">i</a>'));
  assert.match(sanitize('<a href="#section">Ссылка</a><h2 id="section">Раздел</h2>'), /href="#section".*id="section"/);
});

test('only video embeds from the allow-list keep their iframe', () => {
  const output = sanitize('<iframe src="https://evil.example/x"></iframe><iframe src="https://www.youtube.com/embed/abc"></iframe>');
  assert.equal(output.includes('evil.example'), false);
  assert.ok(output.includes('src="https://www.youtube.com/embed/abc"'));
  assert.ok(output.includes('sandbox="allow-scripts allow-same-origin allow-presentation"'));
  assert.ok(output.includes('referrerpolicy="strict-origin-when-cross-origin"'));
});

test('non-URL attributes survive the URI regexp', () => {
  const output = sanitize('<table><tr><td colspan="2">c</td></tr></table><svg viewBox="0 0 10 10"><path d="M0 0L10 10"/></svg><img src="https://cdn.example.com/a.jpg" width="640" height="480" alt="">');
  assert.ok(output.includes('colspan="2"'));
  assert.ok(output.includes('viewBox="0 0 10 10"'));
  assert.ok(output.includes('d="M0 0L10 10"'));
  assert.ok(output.includes('width="640"'));
  assert.ok(output.includes('height="480"'));
});

test('known images are rewritten to optimized variants and every image is lazy', () => {
  const output = sanitize('<img src="https://i.ibb.co/abc/cover.png" alt="Обложка"><img src="https://cdn.example.com/unknown.jpg" alt="">');
  assert.ok(output.includes('src="/images/articles/abc123abc123-1200.webp"'), 'known image must use the optimized src');
  assert.ok(output.includes('srcset="/images/articles/abc123abc123-480.webp 480w,'), 'known image must carry srcset');
  assert.ok(output.includes('sizes="(max-width: 480px) 180px, (max-width: 799px) calc(100vw - 32px), 760px"'));
  assert.ok(output.includes('width="1536"') && output.includes('height="1024"'), 'known image must reserve its aspect ratio');
  assert.ok(output.includes('src="https://cdn.example.com/unknown.jpg"'), 'unknown image stays untouched');
  assert.equal((output.match(/loading="lazy"/g) || []).length, 2, 'every image in the shell must be lazy');
  assert.equal((output.match(/decoding="async"/g) || []).length, 2);
});

test('an image with authored dimensions keeps them', () => {
  const output = sanitize('<img src="https://i.ibb.co/abc/cover.png" width="300" alt="">');
  assert.ok(output.includes('width="300"'));
  assert.equal(output.includes('height="1024"'), false, 'do not add a mismatched height next to an authored width');
});

test('G-26: build and browser DOMPurify sanitizers neutralize 40+ XSS/mXSS/Clobbering/CSS vectors while keeping safe editor blocks', () => {
  const attacks = [
    '<a href="//evil.example/phish">rel</a>',
    '<a href="/\\evil.example/backslash">bs</a>',
    '<a href="java\tscript:alert(1)">tab</a>',
    '<a href="java&#x0a;script:alert(1)">lf</a>',
    '<a href="vbscript:msgbox(1)">vb</a>',
    '<a href="data:text/html,<script>alert(1)</script>">dt</a>',
    '<a href="data:image/svg+xml;base64,PHN2ZyBvbmxvYWQ9ImFsZXJ0KDEpIi8+">svg-link</a>',
    '<img src="data:image/svg+xml;base64,PHN2ZyBvbmxvYWQ9ImFsZXJ0KDEpIi8+" alt="svg-img">',
    '<img src="data:image/png;charset=utf-8,<script>alert(1)</script>" alt="bad-b64">',
    '<img src="https://cdn.example.com/a.jpg" srcset="https://cdn.example.com/a.jpg 1x, //evil.example/b.jpg 2x" alt="ss1">',
    '<img src="https://cdn.example.com/a.jpg" srcset="/\\evil.example/b.jpg 2x" alt="ss2">',
    '<video poster="//evil.example/p.jpg" src="https://cdn.example.com/v.mp4"></video>',
    '<svg><script>alert(1)</script></svg>',
    '<svg onload="alert(1)"><path d="M0 0" onclick="alert(2)"/></svg>',
    '<svg><foreignObject><body onload="alert(1)"></body></foreignObject></svg>',
    '<svg><use href="https://evil.example/x.svg#y"/></svg>',
    '<svg><animate attributeName="href" values="javascript:alert(1)"/></svg>',
    '<style>@import url(https://evil.example/x.css); body{display:none}</style>',
    '<template><img src="x" onerror="alert(1)"></template>',
    '<noscript><img src="x" onerror="alert(1)"></noscript>',
    '<math><mtext></mtext><img src="x" onerror="alert(1)"></math>',
    '<iframe src="https://www.youtube.com/embed/abc" srcdoc="<script>alert(1)</script>"></iframe>',
    '<form action="https://evil.example"><input name="cookie" formaction="https://evil.example"></form>',
    '<base href="https://evil.example/">',
    '<meta http-equiv="refresh" content="0;url=https://evil.example">',
    '<object data="https://evil.example/x.swf"></object>',
    '<embed src="https://evil.example/x.swf">',
    '<p id="location">clobber1</p>',
    '<p id="cookie">clobber2</p>',
    '<p id="window">clobber3</p>',
    '<p id="document">clobber4</p>',
    '<div id="root">clobber5</div>',
    '<div id="ww-static-shell">clobber6</div>',
    '<div id="ld-organization">clobber7</div>',
    '<div id="constructor">clobber8</div>',
    '<p id="__proto__">clobber9</p>',
    '<div style="position:fixed;inset:0;z-index:99999;background:red">overlay1</div>',
    '<div style="position:sticky;top:0;z-index:50">overlay2</div>',
    '<div style="background:url(https://evil.example/track.png)">css-url</div>',
    '<div style="background:/*comment*/url(https://evil.example/track2.png)">css-comment</div>',
    '<div style="-moz-binding:url(https://evil.example/xbl)">xbl</div>',
    '<div style="width:calc(100%);behavior:url(#default#time2)">beh</div>',
    '<a href="   //evil.example/spaces">sp</a>',
    '<p onclick=alert(1) onfocus=alert(1) onmouseover=alert(1)>evt</p>',
  ];

  for (const [label, fn] of [['build', sanitize], ['browser', sanitizeBrowserHtml]]) {
    for (const payload of attacks) {
      const out = fn(payload);
      assert.equal(out.includes('evil.example'), false, `${label} leaked evil.example for: ${payload}`);
      assert.equal(out.includes('javascript:'), false, `${label} leaked javascript: for: ${payload}`);
      assert.equal(out.includes('vbscript:'), false, `${label} leaked vbscript: for: ${payload}`);
      assert.equal(out.includes('data:image/svg+xml'), false, `${label} leaked svg data uri for: ${payload}`);
      assert.equal(out.includes('onload'), false, `${label} leaked onload for: ${payload}`);
      assert.equal(out.includes('onerror'), false, `${label} leaked onerror for: ${payload}`);
      assert.equal(out.includes('<script'), false, `${label} leaked <script> for: ${payload}`);
      assert.equal(out.includes('<style'), false, `${label} leaked <style> for: ${payload}`);
      assert.equal(out.includes('position:fixed'), false, `${label} leaked fixed pos for: ${payload}`);
      assert.equal(out.includes('position:sticky'), false, `${label} leaked sticky pos for: ${payload}`);
      assert.equal(out.includes('z-index'), false, `${label} leaked z-index for: ${payload}`);
      assert.equal(out.includes('url('), false, `${label} leaked url() for: ${payload}`);
      assert.equal(/id="(?:location|cookie|window|document|root|ww-static-shell|ld-organization|constructor|__proto__)"/i.test(out), false, `${label} clobbered id for: ${payload}`);
    }

    const editorMarkup = '<div data-ww-block="downloadButton" style="text-align:center;margin:1.5em 0;"><a href="https://t.me/white_rsh" target="_blank" style="display:inline-flex;position:relative;"><span style="position:absolute;inset:0;background:linear-gradient(to right,transparent,rgba(255,255,255,0.2),transparent);"></span><span style="position:relative;">Скачать</span></a></div><h2 id="razdel-1">Раздел</h2>';
    const clean = fn(editorMarkup);
    assert.ok(clean.includes('data-ww-block="downloadButton"'), `${label}: editor block`);
    assert.ok(clean.includes('position:relative'), `${label}: relative position`);
    assert.ok(clean.includes('position:absolute'), `${label}: absolute position`);
    assert.ok(clean.includes('rel="noopener noreferrer"'), `${label}: rel`);
    assert.ok(clean.includes('id="razdel-1"'), `${label}: safe heading anchor`);
  }
});
