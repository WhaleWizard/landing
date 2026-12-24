import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { build } from 'esbuild';
import { inspectArticleLinks } from './article-link-integrity.js';

const raw = JSON.parse(readFileSync('data/articles.build.json', 'utf8'));
const articles = Array.isArray(raw) ? raw : raw.articles;
const snapshotIsComplete = ['d1', 'd1-public-api', 'public-api', 'jsonbin'].includes(raw.source);
const bundle = await build({ entryPoints: ['shared/article-redirects.ts'], bundle: true, format: 'esm', platform: 'node', write: false });
const { RENAMED_ARTICLE_SLUGS } = await import(`data:text/javascript;base64,${Buffer.from(bundle.outputFiles[0].text).toString('base64')}`);
const result = inspectArticleLinks(articles, RENAMED_ARTICLE_SLUGS);
assert.deepEqual(result.brokenLinks, [], 'Broken internal article links in the build');
assert.deepEqual(result.invalidAliases, [], 'Self-redirect or redirect chain');
if (process.argv.includes('--require-complete')) assert.ok(snapshotIsComplete, 'Release verification requires an authoritative article build snapshot');
if (snapshotIsComplete) assert.deepEqual(result.missingAliasTargets, [], 'Unpublished redirect target in authoritative snapshot');
else if (result.missingAliasTargets.length) console.warn('[DA-150] Emergency seed is not a complete publication inventory; unverified redirect targets:', [...new Set(result.missingAliasTargets.map((pair) => pair.split(' → ')[1]))].join(', '));
console.log('[DA-150] Verified article links in', articles.length, 'pages; source:', raw.source ?? 'unversioned');
