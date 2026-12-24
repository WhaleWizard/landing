import test from 'node:test';
import assert from 'node:assert/strict';
import { insertBeforeHeadClose, insertBeforeHtmlAnchor } from './literal-html-insert.js';

test('HTML and inline JSON preserve every String.replace dollar token byte-for-byte', () => {
  const tag = '<script type="application/json">' + JSON.stringify({ title: "$& $$ $' $\x60" }) + '</script>';
  assert.equal(insertBeforeHeadClose('<head></head><body>old</body>', tag), '<head>  '+tag+'\n</head><body>old</body>');
  assert.equal(insertBeforeHtmlAnchor('x<style>html, body{}', '<style>html, body', tag), 'x' + tag + '<style>html, body{}');
});
