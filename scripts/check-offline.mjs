import { spawnSync } from 'node:child_process';

const npmCli = process.env.npm_execpath;
if (!npmCli) throw new Error('Run npm run check:offline (or pnpm run check:offline)');
const guard = new URL('./test-helpers/local-fetch-only.cjs', import.meta.url).href;
const env = { ...process.env, NODE_OPTIONS: ((process.env.NODE_OPTIONS || '')+' --import='+guard).trim(), npm_config_offline: 'true',
  WW_OFFLINE_QA: '1', USE_D1_ARTICLES:'true', REQUIRE_FRESH_ARTICLES:'false', STRICT_ARTICLES_FETCH:'false', ALLOW_FALLBACK_BUILD:'true', REQUIRE_FRESH_SITE_CONTENT:'false',
  ARTICLES_PUBLIC_URL:'http://127.0.0.1:1/api/articles', JSONBIN_URL:'http://127.0.0.1:1/', SITE_CONTENT_PUBLIC_URL:'http://127.0.0.1:1/api/site-content',
  ARTICLES_FETCH_RETRIES:'1', ARTICLES_FETCH_TIMEOUT_MS:'500', SITE_CONTENT_FETCH_TIMEOUT_MS:'500' };
const selected = process.argv[2] || 'check';
if (!['check', 'test:audit-regressions', 'build', 'test:remediation'].includes(selected)) throw new Error('Unknown offline check');
const result=spawnSync(process.execPath,[npmCli, 'run',selected], {env, stdio:'inherit'});
if(result.error)throw result.error;
process.exitCode=result.status ?? 1;
