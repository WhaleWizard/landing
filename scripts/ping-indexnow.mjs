#!/usr/bin/env node
/**
 * Скрипт мгновенной отправки URL сайта в IndexNow (Bing, Yandex, Seznam, Naver).
 * 
 *   node scripts/ping-indexnow.mjs
 */
import { readFileSync, existsSync } from 'node:fs';
import { resolve } from 'node:path';
import { STATIC_ROUTES } from './config.js';

const INDEXNOW_KEY = process.env.INDEXNOW_KEY || '61487b66d6dc49dabfbd628839b66215';
const HOST = 'www.whalewzrd.com';
const SITE_URL = `https://${HOST}`;

const staticPaths = STATIC_ROUTES.map((route) => route === '/' ? '/' : route.replace(/\/+$/, '') + '/');


const DRY_RUN = process.argv.includes('--dry-run');

function loadPublishedArticles() {
  const candidates = [
    resolve('data/articles.build.json'),
    resolve('public/articles.seed.json'),
  ];
  for (const filePath of candidates) {
    if (!existsSync(filePath)) continue;
    try {
      const parsed = JSON.parse(readFileSync(filePath, 'utf8'));
      const list = Array.isArray(parsed) ? parsed : parsed?.articles;
      if (Array.isArray(list) && list.length) return { filePath, list };
    } catch (err) {
      console.warn(`[IndexNow] Не удалось прочитать ${filePath}:`, err.message);
    }
  }
  return { filePath: null, list: [] };
}

const nowMs = Date.now();
const { filePath: articlesSource, list: rawArticles } = loadPublishedArticles();
const articleUrls = [];
for (const a of rawArticles) {
  if (!a || (a.status && !['published', 'scheduled'].includes(a.status))) continue;
  const publishedMs = a.publishedAt ? Date.parse(a.publishedAt) : NaN;
  if ((a.publishedAt && !Number.isFinite(publishedMs)) || (a.status === "scheduled" && !Number.isFinite(publishedMs)) || publishedMs > nowMs) continue;
  if (typeof a.slug !== 'string' || !a.slug || /[\\\\/#?\\s]/u.test(a.slug)) continue;
  const isCase = String(a.category || '').toLowerCase() === 'кейсы';
  const section = isCase ? 'cases' : 'blog';
  articleUrls.push(`/${section}/${a.slug}`);
}

const allUrls = Array.from(new Set([...staticPaths, ...articleUrls])).map((path) => `${SITE_URL}${path}`);

console.log(`[IndexNow] Источник статей: ${articlesSource || 'нет'}`);
console.log(`[IndexNow] Подготовка отправки ${allUrls.length} URL для ${HOST}...`);
console.log(`[IndexNow] Ключ: ${INDEXNOW_KEY}`);
console.log(`[IndexNow] Расположение ключа: ${SITE_URL}/${INDEXNOW_KEY}.txt`);

const payload = {
  host: HOST,
  key: INDEXNOW_KEY,
  keyLocation: `${SITE_URL}/${INDEXNOW_KEY}.txt`,
  urlList: allUrls,
};

async function pingEndpoint(endpointUrl, name) {
  console.log(`\nОтправка в ${name} (${endpointUrl})...`);
  try {
    const res = await fetch(endpointUrl, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json; charset=utf-8',
      },
      body: JSON.stringify(payload),
      signal: AbortSignal.timeout(15000),
    });

    const status = res.status;
    let message = '';
    if (status === 200) message = '200 OK — Все URL успешно приняты и отправлены в очередь индексации';
    else if (status === 202) message = '202 Accepted — URL приняты, ключ в процессе валидации';
    else if (status === 400) message = '400 Bad Request — Неверный формат запроса';
    else if (status === 403) message = '403 Forbidden — Ключ не найден или не совпадает с файлом keyLocation';
    else if (status === 422) message = '422 Unprocessable — URL не принадлежат указанному хосту';
    else message = `HTTP ${status}`;

    console.log(`Ответ ${name}: ${message}`);
    if (!res.ok && status !== 202) {
      process.exitCode = 1;
      const text = await res.text().catch(() => '');
      if (text) console.log(`Детали: ${text}`);
    }
  } catch (err) {
    process.exitCode = 1;
    console.error(`Ошибка при отправке в ${name}:`, err.message);
  }
}

async function run() {
  if (DRY_RUN) {
    console.log('\n[IndexNow] --dry-run режим, URL-список:');
    for (const url of allUrls) console.log(`  ${url}`);
    return;
  }
  await pingEndpoint('https://api.indexnow.org/indexnow', 'IndexNow API Hub');
  await pingEndpoint('https://www.bing.com/indexnow', 'Bing IndexNow Direct');
}

run();
