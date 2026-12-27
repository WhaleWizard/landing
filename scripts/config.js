import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = dirname(__filename);

export const ROOT_DIR = join(__dirname, '..');
export const DATA_DIR = join(ROOT_DIR, 'data');
export const DIST_DIR = join(ROOT_DIR, 'dist');

export const BUILD_ARTICLES_PATH = join(DATA_DIR, 'articles.build.json');
export const LOCAL_ARTICLES_PATH = join(DATA_DIR, 'articles.local.json');
export const PUBLIC_SEED_PATH = join(ROOT_DIR, 'public', 'articles.seed.json');
export const BUILD_SITE_CONTENT_PATH = join(DATA_DIR, 'site-content.build.json');

export const SITE_URL = (process.env.SITE_URL || 'https://www.whalewzrd.com').replace(/\/$/, '');
export const PUBLIC_SITE_CONTENT_URL = process.env.SITE_CONTENT_PUBLIC_URL || `${SITE_URL}/api/site-content`;
export const SITE_CONTENT_FETCH_TIMEOUT_MS = Number(process.env.SITE_CONTENT_FETCH_TIMEOUT_MS || 8000);
export const STRICT_SITE_CONTENT = process.env.REQUIRE_FRESH_SITE_CONTENT === 'true';
export const PUBLIC_ARTICLES_URL = process.env.ARTICLES_PUBLIC_URL || `${SITE_URL}/api/articles?cache=no-store`;
export const JSONBIN_BIN_ID = process.env.JSONBIN_BIN_ID || '69de47b136566621a8b15081';
export const JSONBIN_URL = process.env.JSONBIN_URL || `https://api.jsonbin.io/v3/b/${JSONBIN_BIN_ID}/latest`;

export const STRICT_FETCH = process.env.STRICT_ARTICLES_FETCH === 'true';
export const RETRIES = Number(process.env.ARTICLES_FETCH_RETRIES || 3);
export const TIMEOUT_MS = Number(process.env.ARTICLES_FETCH_TIMEOUT_MS || 10000);

export const STATIC_ROUTES = [
  '/',
  '/blog',
  '/cases',
  '/about',
  '/faq',
  '/marketing-glossary',
  '/calculator',
  '/roi-calculator',
  '/meta-ads',
  '/meta-apps',
  '/online-schools', '/reels',
  '/google-ads',
  '/consult',
  '/privacy-policy',
  '/offer',
  '/cookie-policy',
];

export function buildJsonBinHeaders() {
  const headers = { 'Content-Type': 'application/json' };

  if (process.env.JSONBIN_MASTER_KEY) {
    headers['X-Master-Key'] = process.env.JSONBIN_MASTER_KEY;
  }

  if (process.env.JSONBIN_ACCESS_KEY) {
    headers['X-Access-Key'] = process.env.JSONBIN_ACCESS_KEY;
  }

  return headers;
}
