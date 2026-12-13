import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import test from 'node:test';
import { build } from 'esbuild';

async function bundleTypeScript(path) {
  const result = await build({
    entryPoints: [path],
    bundle: true,
    format: 'esm',
    target: 'es2022',
    platform: 'node',
    write: false,
  });
  const code = `${result.outputFiles[0].text}\n//${randomUUID()}`;
  return import(`data:text/javascript;base64,${Buffer.from(code).toString('base64')}`);
}

const { sanitizeArticleHtml } = await bundleTypeScript('functions/_lib/sanitize.ts');

test('the server sanitizer really removes scripts, handlers and unknown elements', () => {
  const output = sanitizeArticleHtml('<p onclick="x()">Текст</p><script>alert(1)</script><style>p{}</style><template><img src=x onerror=e()></template><!-- c --><math><mi>x</mi></math>');
  assert.equal(output, '<p>Текст</p>');
});

test('dangerous urls are dropped while allowed ones survive with rel', () => {
  const output = sanitizeArticleHtml('<a href="javascript:alert(1)">j</a><a href="java\tscript:alert(1)">t</a><a href="data:text/html,x">d</a><a href="https://example.com" target="_blank">e</a><a href="/blog">i</a>');
  assert.equal(output.includes('javascript'), false);
  assert.equal(output.includes('data:text'), false);
  const external = output.match(/<a [^>]*>e<\/a>/)?.[0] || '';
  assert.ok(external.includes('href="https://example.com"'));
  assert.ok(external.includes('target="_blank"'));
  assert.ok(external.includes('rel="noopener noreferrer"'));
  assert.ok(output.includes('<a href="/blog/">i</a>'));
  assert.match(sanitizeArticleHtml('<a href="#section">Ссылка</a><h2 id="section">Раздел</h2>'), /href="#section".*id="section"/);
});

test('images keep safe sources, sizes and srcset candidates are validated', () => {
  const output = sanitizeArticleHtml('<img src="https://cdn.example.com/a.jpg" onerror="e()" width="640" height="480" alt="a" srcset="https://cdn.example.com/a-480.jpg 480w, https://cdn.example.com/a-960.jpg 960w" sizes="100vw"><img src="data:image/png;base64,AAAA" alt="b"><img srcset="javascript:x 1x" src="/local.webp" alt="c">');
  assert.ok(output.includes('src="https://cdn.example.com/a.jpg"'));
  assert.equal(output.includes('onerror'), false);
  assert.ok(output.includes('width="640"') && output.includes('height="480"'));
  assert.ok(output.includes('srcset="https://cdn.example.com/a-480.jpg 480w, https://cdn.example.com/a-960.jpg 960w"'));
  assert.ok(output.includes('src="data:image/png;base64,AAAA"'));
  assert.ok(output.includes('src="/local.webp"'), 'a local image survives');
  assert.equal(output.includes('javascript:x'), false, 'an unsafe srcset candidate drops the whole attribute');
});

test('only video embeds from the allow-list keep their iframe', () => {
  const output = sanitizeArticleHtml('<iframe src="https://evil.example/x"></iframe><iframe src="https://www.youtube.com/embed/abc" allowfullscreen></iframe>');
  assert.equal(output.includes('evil.example'), false);
  assert.ok(output.includes('src="https://www.youtube.com/embed/abc"'));
  assert.ok(output.includes('sandbox="allow-scripts allow-same-origin allow-presentation"'));
  assert.ok(output.includes('referrerpolicy="strict-origin-when-cross-origin"'));
});

test('non-URL attributes and editor blocks survive', () => {
  const output = sanitizeArticleHtml('<h3 data-ww-block="heading" style="margin:0">H</h3><table><tr><td colspan="2">c</td></tr></table><svg viewBox="0 0 10 10"><path d="M0 0L10 10" stroke="#fff"/></svg><details open><summary>s</summary><p>d</p></details>');
  assert.ok(output.includes('data-ww-block="heading"'));
  assert.ok(output.includes('style="margin:0"'));
  assert.ok(output.includes('colspan="2"'));
  assert.ok(output.includes('viewBox="0 0 10 10"'));
  assert.ok(output.includes('d="M0 0L10 10"'));
  // `open` не входит в общий список атрибутов — как и в браузере, аккордеон
  // приезжает свёрнутым. Сам элемент и его содержимое остаются.
  assert.ok(output.includes('<details><summary>s</summary><p>d</p></details>'));
});

test('text and attribute values are escaped on output', () => {
  const output = sanitizeArticleHtml('<p>a &lt;script&gt;alert(1)&lt;/script&gt; b</p><img src="/x.webp" alt="&quot;&gt;&lt;script&gt;">');
  // Текст остаётся текстом: закрывающие скобки в нём экранированы.
  assert.ok(output.includes('<p>a &lt;script&gt;alert(1)&lt;/script&gt; b</p>'));
  // Кавычка внутри значения атрибута экранирована, поэтому значение не может
  // закрыть атрибут и открыть новый тег; сам `<script` внутри кавычек —
  // обычный текст по правилам сериализации HTML.
  assert.ok(output.includes('alt="&quot;><script>"'));
  assert.equal(/<script[\s>]/.test(output.replace(/alt="[^"]*"/g, '')), false, 'no real script element outside attribute values');
  assert.equal(sanitizeArticleHtml(''), '');
  assert.equal(sanitizeArticleHtml('   '), '');
});

test('G-26: 40+ XSS, mXSS, SVG data URI, protocol-relative URL, DOM Clobbering and CSS injection vectors are neutralized while safe blocks survive', () => {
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

  for (const payload of attacks) {
    const out = sanitizeArticleHtml(payload);
    assert.equal(out.includes('evil.example'), false, `leaked evil.example for: ${payload} -> ${out}`);
    assert.equal(out.includes('javascript:'), false, `leaked javascript: for: ${payload}`);
    assert.equal(out.includes('vbscript:'), false, `leaked vbscript: for: ${payload}`);
    assert.equal(out.includes('data:image/svg+xml'), false, `leaked svg data uri for: ${payload}`);
    assert.equal(out.includes('onload'), false, `leaked onload for: ${payload}`);
    assert.equal(out.includes('onerror'), false, `leaked onerror for: ${payload}`);
    assert.equal(out.includes('onclick'), false, `leaked onclick for: ${payload}`);
    assert.equal(out.includes('<script'), false, `leaked <script> for: ${payload}`);
    assert.equal(out.includes('<style'), false, `leaked <style> for: ${payload}`);
    assert.equal(out.includes('<foreignObject'), false, `leaked <foreignObject> for: ${payload}`);
    assert.equal(out.includes('position:fixed'), false, `leaked fixed pos for: ${payload}`);
    assert.equal(out.includes('position:sticky'), false, `leaked sticky pos for: ${payload}`);
    assert.equal(out.includes('z-index'), false, `leaked z-index for: ${payload}`);
    assert.equal(out.includes('url('), false, `leaked url() for: ${payload}`);
    assert.equal(/id="(?:location|cookie|window|document|root|ww-static-shell|ld-organization|constructor|__proto__)"/i.test(out), false, `clobbered id for: ${payload} -> ${out}`);
  }

  // Безопасная разметка редактора (`ArticleEditor.tsx`) и кириллические/ASCII якоря обязаны выживать.
  const editorMarkup = '<div data-ww-block="downloadButton" style="text-align:center;margin:1.5em 0;"><a href="https://t.me/white_rsh" target="_blank" style="display:inline-flex;position:relative;"><span style="position:absolute;inset:0;background:linear-gradient(to right,transparent,rgba(255,255,255,0.2),transparent);"></span><span style="position:relative;">Скачать</span></a></div><h2 id="razdel-1">Раздел</h2>';
  const cleanEditor = sanitizeArticleHtml(editorMarkup);
  assert.ok(cleanEditor.includes('data-ww-block="downloadButton"'));
  assert.ok(cleanEditor.includes('position:relative'));
  assert.ok(cleanEditor.includes('position:absolute'));
  assert.ok(cleanEditor.includes('rel="noopener noreferrer"'));
  assert.ok(cleanEditor.includes('id="razdel-1"'));
});
