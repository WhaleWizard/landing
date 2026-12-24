import { memo, useCallback, useEffect, useImperativeHandle, useRef, useState, type MouseEvent, type ReactNode, type Ref } from 'react';
import { Plus, Trash2, ArrowUp, ArrowDown, GripVertical, Copy, Undo2, Redo2, Upload, List, ListOrdered, Columns2, Monitor, Tablet, Smartphone, PanelLeft, Eye, SlidersHorizontal, X, Code2 } from 'lucide-react';
import { DndProvider, useDrag, useDrop } from 'react-dnd';
import { HTML5Backend } from 'react-dnd-html5-backend';
import { sanitizeHtml } from '../utils/sanitizeHtml';
import { withPlural } from '../utils/plural';

type BlockType = 'heading' | 'paragraph' | 'accent' | 'list' | 'card' | 'quote' | 'code' | 'image' | 'separator' | 'spacer' | 'rawHtml' | 'video' | 'gallery' | 'downloadButton';
type HeadingLevel = 2 | 3;
type HeadingTone = 'default' | 'accent';
type ListStyle = 'bulleted' | 'numbered';
// Тон карточки. Сайт всегда тёмный, поэтому «белый» вариант обязан прописывать
// тёмный цвет текста инлайном прямо на <p> — иначе текст унаследует почти белый
// --blog-text из blog-readable.css и станет невидимым на белом фоне.
type CardTone = 'dark' | 'light' | 'accent';

interface MediaItem {
  url: string;
  alt: string;
}

interface ContentBlock {
  id: string;
  type: BlockType;
  text?: string;
  level?: HeadingLevel;
  headingTone?: HeadingTone;
  anchorId?: string;
  listStyle?: ListStyle;
  tone?: CardTone;
  imageUrl?: string;
  imageAlt?: string;
  items?: MediaItem[];
  videoUrl?: string;
  videoTitle?: string;
  html?: string;
  space?: number;
  downloadUrl?: string;
  downloadLabel?: string;
}

export interface ArticleEditorHandle {
  getContent: () => string;
}

interface ArticleEditorProps {
  content: string;
  onChange: (html: string) => void;
  onUpload?: (file: File) => Promise<string | null>;
  readOnly?: boolean;
  editorRef?: Ref<ArticleEditorHandle>;
  titleField?: ReactNode;
  previewHeader?: ReactNode;
  settings?: ReactNode;
  settingsLabel?: string;
}

const DRAG_TYPE = 'WW_BLOCK';
const MAX_HISTORY = 80;
const OUTPUT_SYNC_DELAY_MS = 220;

const BLOCK_LABELS: Record<Exclude<BlockType, 'list' | 'separator'>, string> = {
  heading: 'Заголовок',
  paragraph: 'Абзац',
  accent: 'Акцентный абзац',
  card: 'Полупрозрачная карточка',
  quote: 'Цитата',
  code: 'Код',
  image: 'Изображение',
  video: 'Видео',
  gallery: 'Галерея изображений',
  downloadButton: 'Кнопка скачивания',
  spacer: 'Отступ',
  rawHtml: 'HTML-фрагмент',
};

const BLOCK_TYPES: BlockType[] = ['heading', 'paragraph', 'accent', 'list', 'card', 'quote', 'code', 'image', 'video', 'gallery', 'downloadButton', 'separator', 'spacer', 'rawHtml'];
const BLOCK_SHORT_LABELS: Partial<Record<BlockType, string>> = {
  accent: 'Акцент', card: 'Карточка', gallery: 'Галерея',
  downloadButton: 'Кнопка файла', rawHtml: 'HTML',
};

function getBlockLabel(type: BlockType): string {
  if (type === 'list') return 'Список';
  if (type === 'separator') return 'Разделитель';
  return BLOCK_LABELS[type];
}

function uid(): string {
  return `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
}

/**
 * Ссылка на видео → адрес для встраивания. Раньше распознавался только
 * `watch?v=`: короткие `youtu.be/…`, Shorts и ссылки из «Поделиться» давали в
 * статье пустую рамку. Незнакомый адрес отдаётся как есть.
 */
/**
 * Метка времени YouTube → секунды (CL-29): «90», «90s», «1m30s», «1h2m3s».
 * Раньше бралась только первая группа цифр, и «1m30s» начиналось с 1-й секунды.
 */
export function youtubeStartSeconds(value: string | null): number {
  const raw = String(value || '').trim().toLowerCase();
  if (/^\d+s?$/.test(raw)) return Number.parseInt(raw, 10);
  const match = raw.match(/^(?:(\d+)h)?(?:(\d+)m)?(?:(\d+)s)?$/);
  if (!match || !raw) return 0;
  return Number(match[1] || 0) * 3600 + Number(match[2] || 0) * 60 + Number(match[3] || 0);
}

export function toVideoEmbedUrl(raw: string): string {
  try {
    const parsed = new URL(raw);
    const host = parsed.hostname.replace(/^www\.|^m\./, '');
    let id = '';
    if (host === 'youtu.be') {
      id = parsed.pathname.split('/').filter(Boolean)[0] || '';
    } else if (host === 'youtube.com' || host === 'youtube-nocookie.com') {
      const parts = parsed.pathname.split('/').filter(Boolean);
      if (parts[0] === 'watch') id = parsed.searchParams.get('v') || '';
      else if (parts[0] === 'shorts' || parts[0] === 'embed' || parts[0] === 'live' || parts[0] === 'v') id = parts[1] || '';
    } else if (host === 'vimeo.com' || host === 'player.vimeo.com') {
      // Скрытое видео: vimeo.com/123456789/abcdef1234 — номер не последний
      // сегмент, а хеш доступа уходит в плеер параметром h (CL-29).
      const parts = parsed.pathname.split('/').filter(Boolean);
      const index = parts.findIndex((part) => /^\d+$/.test(part));
      if (index === -1) return raw;
      const hash = parts[index + 1] && /^[0-9a-f]+$/i.test(parts[index + 1]) ? parts[index + 1] : parsed.searchParams.get('h') || '';
      return `https://player.vimeo.com/video/${parts[index]}${hash ? `?h=${encodeURIComponent(hash)}` : ''}`;
    }
    if (/^[\w-]{6,}$/.test(id)) {
      const seconds = youtubeStartSeconds(parsed.searchParams.get('t') || parsed.searchParams.get('start'));
      return `https://www.youtube.com/embed/${id}${seconds > 0 ? `?start=${seconds}` : ''}`;
    }
  } catch {
    // Не адрес — оставляем строку как есть.
  }
  return raw.replace('watch?v=', 'embed/').split('&')[0];
}

function escapeHtml(value = ''): string {
  return String(value)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function textToHtml(value = ''): string {
  return escapeHtml(value).replace(/\r?\n/g, '<br />');
}

function textFromHtml(element: Element): string {
  const copy = element.cloneNode(true) as HTMLElement;
  copy.querySelectorAll('br').forEach((lineBreak) => lineBreak.replaceWith('\n'));
  return copy.textContent?.trim() || '';
}

/**
 * Есть ли внутри узла разметка, которую текстовый блок не удержит: ссылки,
 * выделения, вложенные теги. Переносы `<br>` не считаются — их текстовый блок
 * хранит переводом строки. Раньше такой узел сводился к `textContent`, и любая
 * правка статьи молча вырезала из текста ссылки, жирный и курсив.
 */
function hasInlineMarkup(element: Element): boolean {
  return element.querySelector(':not(br)') != null;
}

/** Акцент и карточка: текст лежит прямо внутри или в единственном <p> без разметки. */
function isPlainTextContainer(node: HTMLElement): boolean {
  const inner = Array.from(node.children).filter((child) => child.tagName !== 'BR');
  if (inner.length === 0) return true;
  return inner.length === 1 && inner[0].tagName === 'P' && !hasInlineMarkup(inner[0]);
}

function listItems(value = ''): string[] {
  return value.split(/\r?\n/).map((item) => item.replace(/^\s*(?:[-–—•*]|\d+[.)])\s*/, '').trim()).filter(Boolean);
}

function blockToHtml(block: ContentBlock): string {
  switch (block.type) {
    case 'heading': {
      const level = block.level === 3 ? 3 : 2;
      const tag = level === 3 ? 'h3' : 'h2';
      const accentStyle = block.headingTone === 'accent' ? 'color:#b58cff;text-shadow:0 0 24px rgba(139,92,246,.28);' : '';
      const anchor = block.anchorId ? ` id="${escapeHtml(block.anchorId)}"` : '';
      return `<${tag}${anchor} data-ww-block="heading" data-ww-tone="${block.headingTone === 'accent' ? 'accent' : 'default'}" style="margin:1.2em 0 0.55em;font-weight:700;line-height:1.24;font-size:${level === 3 ? '1.28rem' : '1.6rem'};letter-spacing:-0.018em;${accentStyle}">${escapeHtml(block.text || '')}</${tag}>`;
    }
    case 'paragraph':
      return `<p data-ww-block="paragraph" style="margin:0 0 1.1em;line-height:1.85;font-size:1.04rem;">${textToHtml(block.text || '')}</p>`;
    case 'accent':
      return `<div data-ww-block="accent" style="margin:1.1em 0;padding:0.9em 1.1em;border-left:3px solid rgba(139,92,246,.9);background:rgba(139,92,246,.08);border-radius:0.7rem;"><p style="margin:0;line-height:1.8;">${textToHtml(block.text || '')}</p></div>`;
    case 'list': {
      const tag = block.listStyle === 'numbered' ? 'ol' : 'ul';
      return `<${tag} data-ww-block="list" data-ww-tone="${block.listStyle || 'bulleted'}" style="margin:1.1em 0;padding-left:1.35em;line-height:1.85;">${listItems(block.text).map((item) => `<li style="margin:.38em 0;">${escapeHtml(item)}</li>`).join('')}</${tag}>`;
    }
    case 'card': {
      const tone: CardTone = block.tone === 'light' || block.tone === 'accent' ? block.tone : 'dark';
      if (tone === 'light') {
        return `<div data-ww-block="card" data-ww-tone="light" style="margin:1.1em 0;padding:1em 1.15em;background:#f7f8fb;border:1px solid rgba(10,12,20,.1);border-radius:0.95rem;"><p style="margin:0;line-height:1.8;color:#141824;">${textToHtml(block.text || '')}</p></div>`;
      }
      if (tone === 'accent') {
        return `<div data-ww-block="card" data-ww-tone="accent" style="margin:1.1em 0;padding:1em 1.15em;background:rgba(139,92,246,.12);border:1px solid rgba(139,92,246,.28);border-radius:0.95rem;"><p style="margin:0;line-height:1.8;">${textToHtml(block.text || '')}</p></div>`;
      }
      return `<div data-ww-block="card" style="margin:1.1em 0;padding:1em 1.15em;background:rgba(255,255,255,.06);border:1px solid rgba(255,255,255,.14);backdrop-filter:blur(6px);border-radius:0.95rem;"><p style="margin:0;line-height:1.8;">${textToHtml(block.text || '')}</p></div>`;
    }
    case 'quote':
      return `<blockquote data-ww-block="quote" style="margin:1.2em 0;padding:0.8em 1em;border-left:3px solid rgba(255,255,255,.35);font-style:italic;opacity:.95;">${textToHtml(block.text || '')}</blockquote>`;
    case 'code': {
      // Код экранируется целиком: <, > и & превращаются в текст, поэтому
      // санитайзер ничего не вырежет (например, пример пикселя со <script>).
      const codeText = String(block.text || '').replace(/\r\n/g, '\n');
      if (!codeText.trim()) return '';
      return `<pre data-ww-block="code" style="margin:1.2em 0;padding:1em 1.15em;background:#0f1014;border:1px solid rgba(255,255,255,.14);border-radius:0.9rem;overflow-x:auto;"><code style="display:block;font-family:ui-monospace,SFMono-Regular,Menlo,Consolas,'Courier New',monospace;font-size:0.88rem;line-height:1.7;color:#e7e9f2;white-space:pre;background:transparent;border:none;">${escapeHtml(codeText)}</code></pre>`;
    }
    case 'image': {
      const src = String(block.imageUrl || '').trim();
      if (!src) return '';
      const alt = escapeHtml(block.imageAlt || '');
      return `<figure data-ww-block="image" style="margin:1.25em 0;"><img src="${escapeHtml(src)}" alt="${alt}" loading="lazy" style="width:100%;height:auto;border-radius:1rem;border:1px solid rgba(255,255,255,.14);" />${alt ? `<figcaption style="margin-top:.55rem;opacity:.75;font-size:.9rem;line-height:1.5;">${alt}</figcaption>` : ''}</figure>`;
    }
    case 'video': {
      const url = String(block.videoUrl || '').trim();
      if (!url) return '';
      const embedUrl = toVideoEmbedUrl(url);
      return `<div data-ww-block="video" style="margin:1.25em 0;position:relative;padding-bottom:56.25%;height:0;overflow:hidden;border-radius:1rem;border:1px solid rgba(255,255,255,.14);"><iframe src="${escapeHtml(embedUrl)}" style="position:absolute;top:0;left:0;width:100%;height:100%;" frameborder="0" allowfullscreen></iframe></div>`;
    }
    case 'gallery': {
      const items = block.items || [];
      if (items.length === 0) return '';
      return `<div data-ww-block="gallery" style="display:grid;grid-template-columns:repeat(auto-fit,minmax(200px,1fr));gap:1rem;margin:1.25em 0;">${items.map((item) => `<figure style="margin:0;"><img src="${escapeHtml(item.url)}" alt="${escapeHtml(item.alt)}" loading="lazy" style="width:100%;height:auto;border-radius:1rem;border:1px solid rgba(255,255,255,.14);" /></figure>`).join('')}</div>`;
    }
    case 'downloadButton': {
  const label = block.downloadLabel || 'Скачать';
  const url = block.downloadUrl || '#';
  return `<div data-ww-block="downloadButton" style="text-align:center;margin:1.5em 0;"><a href="${escapeHtml(url)}" target="_blank" rel="noopener noreferrer" class="blog-touch-target group relative inline-flex items-center justify-center gap-3 px-10 md:px-14 py-2.5 md:py-3 rounded-2xl font-semibold text-white bg-gradient-to-r from-primary to-accent shadow-xl shadow-primary/30 overflow-hidden transition-all hover:scale-105 active:scale-95 cursor-pointer" style="display:inline-flex;text-decoration:none;color:white;min-width:260px;"><div style="position:absolute;inset:0;background:linear-gradient(to right,transparent,rgba(255,255,255,0.2),transparent);transform:translateX(-120%);transition:transform 1s;" class="group-hover:translate-x-[120%]"></div><span style="position:relative;">${escapeHtml(label)}</span></a></div>`;
}
    case 'spacer': {
      const value = Math.min(120, Math.max(8, Number(block.space || 24)));
      return `<div data-ww-block="spacer" style="height:${value}px;"></div>`;
    }
    case 'separator':
      return '<hr data-ww-block="separator" style="border:0;height:1px;margin:2.1em 0;background:linear-gradient(90deg,transparent,rgba(139,92,246,.72),rgba(236,72,153,.65),transparent);" />';
    case 'rawHtml':
      return block.html || '';
    default:
      return '';
  }
}

function serializeBlocks(blocks: ContentBlock[]): string {
  return sanitizeHtml(blocks.map(blockToHtml).join('\n'));
}

function parseNodeToBlock(node: ChildNode): ContentBlock | null {
  if (node.nodeType === Node.TEXT_NODE) {
    const text = node.textContent?.trim() || '';
    if (!text) return null;
    return { id: uid(), type: 'paragraph', text };
  }
  if (!(node instanceof HTMLElement)) return null;
  const tag = node.tagName.toLowerCase();
  const wwType = node.getAttribute('data-ww-block');
  // Узел с разметкой внутри сохраняется байт в байт как блок «HTML (fallback)»:
  // там его можно править, и serializeBlocks всё равно прогонит его через sanitizeHtml.
  const rawBlock = (): ContentBlock => ({ id: uid(), type: 'rawHtml', html: node.outerHTML });
  if (node.id && tag !== 'h2' && tag !== 'h3') return rawBlock();

  if (wwType === 'code' || tag === 'pre') {
    // Текст кода берём как есть (без trim по строкам), убираем только крайние переводы строк
    const codeEl = node.querySelector('code');
    const codeText = (codeEl ?? node).textContent ?? '';
    return { id: uid(), type: 'code', text: codeText.replace(/^\n+|\n+$/g, '') };
  }
  if (wwType === 'accent') {
    if (!isPlainTextContainer(node)) return rawBlock();
    return { id: uid(), type: 'accent', text: textFromHtml(node) };
  }
  if (wwType === 'list' || tag === 'ul' || tag === 'ol') {
    const items = Array.from(node.querySelectorAll(':scope > li'));
    // Пункт с любым тегом внутри («<strong>Шаг 1:</strong> …», ссылка) текстовое поле списка не удержит.
    if (items.some((item) => item.firstElementChild != null)) return rawBlock();
    return { id: uid(), type: 'list', listStyle: tag === 'ol' || node.getAttribute('data-ww-tone') === 'numbered' ? 'numbered' : 'bulleted', text: items.map((item) => item.textContent?.trim() || '').join('\n') };
  }
  if (wwType === 'card') {
    if (!isPlainTextContainer(node)) return rawBlock();
    const rawTone = node.getAttribute('data-ww-tone');
    const tone: CardTone = rawTone === 'light' || rawTone === 'accent' ? rawTone : 'dark';
    return { id: uid(), type: 'card', tone, text: textFromHtml(node) };
  }
  if (wwType === 'downloadButton') {
    const link = node.querySelector('a');
    return { id: uid(), type: 'downloadButton', downloadUrl: link?.getAttribute('href') || '', downloadLabel: link?.textContent?.trim() || 'Скачать' };
  }
  if (wwType === 'video') {
    const iframe = node.querySelector('iframe');
    const src = iframe?.getAttribute('src') || '';
    return { id: uid(), type: 'video', videoUrl: src };
  }
  if (wwType === 'gallery') {
    const images = Array.from(node.querySelectorAll('img')).map(img => ({ url: img.getAttribute('src') || '', alt: img.getAttribute('alt') || '' }));
    return { id: uid(), type: 'gallery', items: images };
  }
  if (wwType === 'spacer') {
    const height = Number.parseInt(node.style.height || '24', 10);
    return { id: uid(), type: 'spacer', space: Number.isFinite(height) ? height : 24 };
  }
  if (wwType === 'separator' || tag === 'hr') return { id: uid(), type: 'separator' };
  if (wwType === 'image' || tag === 'img' || (tag === 'figure' && node.querySelector('img'))) {
    const img = tag === 'img' ? node : node.querySelector('img');
    const caption = tag === 'figure' ? node.querySelector('figcaption') : null;
    return { id: uid(), type: 'image', imageUrl: img?.getAttribute('src') || '', imageAlt: img?.getAttribute('alt') ?? caption?.textContent?.trim() ?? '' };
  }
  if (tag === 'h2' || tag === 'h3') {
    // Поле заголовка однострочное: даже <br> внутри ему не удержать.
    if (node.firstElementChild != null) return rawBlock();
    return { id: uid(), type: 'heading', level: tag === 'h3' ? 3 : 2, headingTone: node.getAttribute('data-ww-tone') === 'accent' ? 'accent' : 'default', anchorId: node.id || undefined, text: node.textContent?.trim() || '' };
  }
  if (tag === 'p') return hasInlineMarkup(node) ? rawBlock() : { id: uid(), type: 'paragraph', text: textFromHtml(node) };
  if (tag === 'blockquote') return hasInlineMarkup(node) ? rawBlock() : { id: uid(), type: 'quote', text: textFromHtml(node) };
  if (tag === 'div' && node.style.height && !node.textContent?.trim()) {
    const height = Number.parseInt(node.style.height, 10);
    if (Number.isFinite(height)) return { id: uid(), type: 'spacer', space: height };
  }
  return rawBlock();
}

// Для чтения сложного блока выводим только текст. Вставлять сюда исходный
// HTML нельзя. Нажатие на сводку открывает неизменённый исходник в textarea.
const HtmlBlockExcerpt = memo(function HtmlBlockExcerpt({ html }: { html: string }) {
  const template = document.createElement('template');
  template.innerHTML = html;
  template.content.querySelectorAll('script, style, noscript').forEach((node) => node.remove());
  template.content.querySelectorAll('br, p, div, li, tr').forEach((node) => node.after('\n'));
  const text = template.content.textContent?.replace(/\n{3,}/g, '\n\n').trim();
  return (
    <summary>
      {text && <span>{text}</span>}
      <span><Code2 aria-hidden="true" /> Редактировать HTML</span>
    </summary>
  );
});

function parseHtmlToBlocks(html: string): ContentBlock[] {
  const source = String(html || '').trim();
  if (!source) return [{ id: uid(), type: 'paragraph', text: '' }];
  // Разбор только в инертном <template>: в обычном div живого документа
  // `<img src=x onerror=…>` из текста статьи срабатывал сразу при открытии
  // редактора — до любого санитайзера и с действующей сессией админки.
  // Содержимое шаблона не грузит картинки и не запускает обработчики
  // (так же сделано в SeoAssistant.tsx).
  const container = document.createElement('template');
  container.innerHTML = source;
  const blocks = Array.from(container.content.childNodes)
    .map(parseNodeToBlock)
    .filter((block): block is ContentBlock => block != null);
  return blocks.length > 0 ? blocks : [{ id: uid(), type: 'rawHtml', html: source }];
}

function createBlock(type: BlockType): ContentBlock {
  switch (type) {
    case 'heading': return { id: uid(), type, level: 2, headingTone: 'default', text: '' };
    case 'list': return { id: uid(), type, listStyle: 'bulleted', text: '' };
    case 'image': return { id: uid(), type, imageUrl: '', imageAlt: '' };
    case 'video': return { id: uid(), type, videoUrl: '' };
    case 'gallery': return { id: uid(), type, items: [] };
    case 'downloadButton': return { id: uid(), type, downloadUrl: '', downloadLabel: 'Скачать файл' };
    case 'spacer': return { id: uid(), type, space: 24 };
    case 'rawHtml': return { id: uid(), type, html: '<p>Новый HTML блок</p>' };
    default: return { id: uid(), type, text: '' };
  }
}

function duplicateBlock(block: ContentBlock): ContentBlock {
  return { ...block, id: uid(), anchorId: undefined };
}

function moveArrayItem<T>(array: T[], fromIndex: number, toIndex: number): T[] {
  if (fromIndex === toIndex) return array;
  const copy = [...array];
  const [item] = copy.splice(fromIndex, 1);
  copy.splice(toIndex, 0, item);
  return copy;
}

/**
 * Один блок в markdown.
 *
 * Markdown умеет выразить заголовок, цитату, код, отступ и обычный текст.
 * Всё остальное — картинки, видео, галерея, кнопка скачивания, списки,
 * карточки, свой HTML — он выразить не может, и раньше такие блоки
 * превращались в пустую строку: переключение в markdown и обратно **стирало
 * из статьи все картинки**. Проверено на всех четырнадцати типах блоков.
 *
 * Теперь невыразимый блок уезжает в markdown своим HTML одной строкой, а
 * `markdownToBlocks` узнаёт его по ведущему `<` и собирает обратно тем же
 * разбором, что читает содержимое статьи. Переход стал обратимым.
 */
function blockToMarkdown(block: ContentBlock): string {
  if (block.type === 'heading' && !block.anchorId && block.headingTone !== 'accent') return `${'#'.repeat(block.level || 2)} ${block.text || ''}`;
  if (block.type === 'quote' && !block.text?.includes('\n')) return `> ${block.text || ''}`;
  if (block.type === 'code') return '```\n' + (block.text || '') + '\n```';
  if (block.type === 'spacer' && (block.space ?? 24) === 24) return '---';
  if (block.type === 'paragraph') return block.text || '';
  // Переносы внутри схлопываются: HTML к ним безразличен, а markdown должен
  // получить ровно одну строку, чтобы разбор узнал её целиком.
  return blockToHtml(block).replace(/\s*\n\s*/g, ' ').trim();
}

function markdownToBlocks(md: string): ContentBlock[] {
  const blocks: ContentBlock[] = [];
  const lines = md.split('\n');
  let buffer = '';
  let codeLines: string[] | null = null; // не null — внутри ```-блока
  for (const line of lines) {
    if (/^```/.test(line.trim())) {
      if (codeLines === null) {
        if (buffer.trim()) { blocks.push({ id: uid(), type: 'paragraph', text: buffer.trim() }); buffer = ''; }
        codeLines = [];
      } else {
        blocks.push({ id: uid(), type: 'code', text: codeLines.join('\n') });
        codeLines = null;
      }
      continue;
    }
    if (codeLines !== null) { codeLines.push(line); continue; }
    if (/^###\s/.test(line)) {
      if (buffer.trim()) { blocks.push({ id: uid(), type: 'paragraph', text: buffer.trim() }); buffer = ''; }
      blocks.push({ id: uid(), type: 'heading', level: 3, text: line.replace(/^###\s/, '') });
    } else if (/^##\s/.test(line)) {
      if (buffer.trim()) { blocks.push({ id: uid(), type: 'paragraph', text: buffer.trim() }); buffer = ''; }
      blocks.push({ id: uid(), type: 'heading', level: 2, text: line.replace(/^##\s/, '') });
    } else if (/^>\s/.test(line)) {
      if (buffer.trim()) { blocks.push({ id: uid(), type: 'paragraph', text: buffer.trim() }); buffer = ''; }
      blocks.push({ id: uid(), type: 'quote', text: line.replace(/^>\s/, '') });
    } else if (line.trim() === '---') {
      if (buffer.trim()) { blocks.push({ id: uid(), type: 'paragraph', text: buffer.trim() }); buffer = ''; }
      blocks.push({ id: uid(), type: 'spacer', space: 24 });
    } else if (/^\s*<[a-zA-Z]/.test(line) && /\/?>\s*$/.test(line)) {
      // Строка целиком HTML — это блок, который markdown выразить не умеет
      // (картинка, видео, галерея, кнопка, список, карточка). Восстанавливаем
      // его тем же разбором, что читает содержимое статьи.
      if (buffer.trim()) { blocks.push({ id: uid(), type: 'paragraph', text: buffer.trim() }); buffer = ''; }
      for (const restored of parseHtmlToBlocks(line.trim())) {
        if (restored.type === 'paragraph' && !restored.text) continue;
        blocks.push(restored);
      }
    } else {
      buffer += line + '\n';
    }
  }
  if (codeLines !== null && codeLines.length > 0) blocks.push({ id: uid(), type: 'code', text: codeLines.join('\n') });
  if (buffer.trim()) blocks.push({ id: uid(), type: 'paragraph', text: buffer.trim() });
  return blocks.length > 0 ? blocks : [{ id: uid(), type: 'paragraph', text: '' }];
}

interface DraggableBlockItemProps {
  block: ContentBlock;
  index: number;
  selected: boolean;
  onSelect: (id: string) => void;
  onMove: (fromIndex: number, toIndex: number) => void;
  onDuplicate: (id: string) => void;
  onDelete: (id: string) => void;
  onMoveArrow: (index: number, direction: -1 | 1) => void;
  onInsertAfter: (id: string, type?: BlockType, initial?: Partial<ContentBlock>) => void;
  onUpdate: (id: string, patch: Partial<ContentBlock>) => void;
  onUpdateGalleryAppend: (id: string, newItems: MediaItem[]) => void;
  onUpload?: (file: File) => Promise<string | null>;
}

const DraggableBlockItem = memo(function DraggableBlockItem({
  block, index, selected, onSelect, onMove, onDuplicate, onDelete, onMoveArrow, onInsertAfter, onUpdate, onUpdateGalleryAppend, onUpload,
}: DraggableBlockItemProps) {
  const ref = useRef<HTMLDivElement>(null);
  const imageSelection = useRef(0);
  const [{ isDragging }, drag] = useDrag(() => ({
    type: DRAG_TYPE, item: { index },
    collect: (monitor) => ({ isDragging: monitor.isDragging() }),
  }), [index]);

  const [{ isOver, canDrop }, drop] = useDrop(() => ({
    accept: DRAG_TYPE,
    hover: (dragged: { index: number }, monitor) => {
      if (!ref.current || dragged.index === index) return;
      const rect = ref.current.getBoundingClientRect();
      const middleY = (rect.bottom - rect.top) / 2;
      const offset = monitor.getClientOffset();
      if (!offset) return;
      const hoverY = offset.y - rect.top;
      if (dragged.index < index && hoverY < middleY) return;
      if (dragged.index > index && hoverY > middleY) return;
      onMove(dragged.index, index);
      dragged.index = index;
    },
    collect: (monitor) => ({ isOver: monitor.isOver({ shallow: true }), canDrop: monitor.canDrop() }),
  }), [index, onMove]);

  drag(drop(ref));

  // Обычную вставку делает сам браузер: текст встаёт на место курсора и
  // заменяет выделение, Ctrl+Z её отменяет. Раньше обработчик перехватывал
  // всё подряд и дописывал текст в конец абзаца, а абзац с картинкой из буфера
  // не вставлялся вовсе. Перехватывается один случай — в буфере одна картинка
  // и ни слова текста. В заполненном блоке картинка идёт после текста.
  const handlePaste = useCallback((e: React.ClipboardEvent) => {
    if (e.clipboardData.getData('text/plain').trim()) return;
    const file = e.clipboardData.files?.[0];
    if (onUpload && file?.type.startsWith('image/')) {
      e.preventDefault();
      void onUpload(file).then((url) => {
        if (url) onInsertAfter(block.id, 'image', { imageUrl: url });
      });
      return;
    }
    const html = e.clipboardData.getData('text/html');
    if (!html) return;
    // DOMParser даёт неактивный документ: <img> из буфера не начнёт грузиться,
    // а его обработчики не сработают (в отличие от innerHTML на живом div).
    const doc = new DOMParser().parseFromString(html, 'text/html');
    const images = doc.querySelectorAll('img');
    if (images.length !== 1 || doc.body.textContent?.trim()) return;
    const imageUrl = images[0].getAttribute('src')?.trim();
    if (!imageUrl) return;
    const image = { imageUrl, imageAlt: images[0].getAttribute('alt') || '' };
    e.preventDefault();
    if (block.text?.trim()) onInsertAfter(block.id, 'image', image);
    else onUpdate(block.id, { type: 'image', ...image });
  }, [block.id, block.text, onInsertAfter, onUpdate, onUpload]);

  return (
    <div
      ref={ref}
      onClick={() => onSelect(block.id)}
      className={`admin-editor-block rounded-xl border bg-[var(--adm-card)] p-3 sm:p-4 space-y-3 transition ${selected ? 'border-[var(--adm-primary)]/70 ring-1 ring-[var(--adm-primary)]/40' : 'border-[var(--adm-border)]'} ${isOver && canDrop ? 'border-[var(--adm-primary)]/80' : ''}`}
      style={{ opacity: isDragging ? 0.45 : 1 }}
    >
      <div className="admin-block-head flex flex-wrap items-center justify-between gap-2">
        <div className="admin-block-head__type inline-flex min-w-0 flex-1 items-center gap-2">
          <button type="button" className="rounded-md p-1.5 text-[var(--adm-fg)]/60 hover:bg-[var(--adm-primary)]/10 cursor-grab active:cursor-grabbing" title="Перетащить" aria-label="Перетащить блок">
            <GripVertical className="h-4 w-4" />
          </button>
          <span className="text-xs uppercase tracking-wide text-[var(--adm-fg)]/60">Блок #{index + 1}</span>
          <select
            name="blockType"
            value={block.type}
            onChange={(e) => {
              imageSelection.current += 1;
              onUpdate(block.id, { type: e.target.value as BlockType, ...(e.target.value === 'heading' ? { level: 2 } : {}) });
            }}
            className="min-w-0 flex-1 rounded-md border border-[var(--adm-border)] bg-[var(--adm-input-bg)] px-2 py-1 text-sm"
            aria-label={`Тип блока ${index + 1}`}
          >
            {BLOCK_TYPES.map((type) => (
              <option key={type} value={type}>{getBlockLabel(type)}</option>
            ))}
          </select>
        </div>
        <div className="admin-block-head__actions inline-flex items-center gap-1">
          <button type="button" onClick={() => onInsertAfter(block.id)} className="rounded-md p-1.5 text-[var(--adm-primary)] hover:bg-[var(--adm-primary)]/10" title="Добавить абзац сразу после этого блока" aria-label="Добавить абзац после блока"><Plus className="h-4 w-4" /></button>
          <button type="button" onClick={() => onMoveArrow(index, -1)} className="rounded-md p-1.5 hover:bg-[var(--adm-primary)]/10" title="Вверх" aria-label="Переместить блок вверх"><ArrowUp className="h-4 w-4" /></button>
          <button type="button" onClick={() => onMoveArrow(index, 1)} className="rounded-md p-1.5 hover:bg-[var(--adm-primary)]/10" title="Вниз" aria-label="Переместить блок вниз"><ArrowDown className="h-4 w-4" /></button>
          <button type="button" onClick={() => onDuplicate(block.id)} className="rounded-md p-1.5 hover:bg-[var(--adm-primary)]/10" title="Дублировать" aria-label="Дублировать блок"><Copy className="h-4 w-4" /></button>
          <button type="button" onClick={() => onDelete(block.id)} className="rounded-md p-1.5 text-[var(--adm-danger)] hover:bg-[var(--adm-danger)]/10" title="Удалить" aria-label="Удалить блок"><Trash2 className="h-4 w-4" /></button>
        </div>
      </div>

      {block.type === 'heading' && (
        <div className="grid gap-2 sm:grid-cols-[120px_1fr]">
          <select name="headingLevel" aria-label="Уровень заголовка" value={block.level || 2} onChange={(e) => onUpdate(block.id, { level: Number(e.target.value) as HeadingLevel })} className="rounded-lg border border-[var(--adm-border)] bg-[var(--adm-input-bg)] px-3 py-2 text-sm">
            <option value={2}>H2</option>
            <option value={3}>H3</option>
          </select>
          <input name="headingText" aria-label="Текст заголовка" type="text" value={block.text || ''} onChange={(e) => onUpdate(block.id, { text: e.target.value })} placeholder="Текст заголовка" className="w-full rounded-lg border border-[var(--adm-border)] bg-[var(--adm-input-bg)] px-3 py-2 text-sm" />
          <select name="headingTone" aria-label="Цвет заголовка" value={block.headingTone || 'default'} onChange={(e) => onUpdate(block.id, { headingTone: e.target.value as HeadingTone })} className="rounded-lg border border-[var(--adm-border)] bg-[var(--adm-input-bg)] px-3 py-2 text-sm">
            <option value="default">Основной цвет</option>
            <option value="accent">Фиолетовый акцент</option>
          </select>
        </div>
      )}

      {block.type === 'card' && (
        <div className="flex items-center gap-2">
          <span className="text-xs text-[var(--adm-fg)]/60">Фон карточки</span>
          <select
            name="cardTone"
            aria-label="Фон карточки"
            value={block.tone || 'dark'}
            onChange={(e) => onUpdate(block.id, { tone: e.target.value as CardTone })}
            className="rounded-lg border border-[var(--adm-border)] bg-[var(--adm-input-bg)] px-3 py-1.5 text-sm text-[var(--adm-fg)]"
          >
            <option value="dark">Тёмный (стекло)</option>
            <option value="light">Белый</option>
            <option value="accent">Фиолетовый акцент</option>
          </select>
        </div>
      )}

      {(block.type === 'paragraph' || block.type === 'accent' || block.type === 'card' || block.type === 'quote' || block.type === 'list') && (
        <>
        {block.type === 'list' && (
          <div className="flex items-center gap-2 text-xs text-[var(--adm-fg)]/65">
            <span>Вид списка</span>
            <button type="button" onClick={() => onUpdate(block.id, { listStyle: 'bulleted' })} className={`inline-flex items-center gap-1 rounded-md border px-2 py-1 ${block.listStyle !== 'numbered' ? 'border-[var(--adm-primary)] bg-[var(--adm-primary)]/10' : 'border-[var(--adm-border)]'}`}><List className="h-3.5 w-3.5" />Маркер</button>
            <button type="button" onClick={() => onUpdate(block.id, { listStyle: 'numbered' })} className={`inline-flex items-center gap-1 rounded-md border px-2 py-1 ${block.listStyle === 'numbered' ? 'border-[var(--adm-primary)] bg-[var(--adm-primary)]/10' : 'border-[var(--adm-border)]'}`}><ListOrdered className="h-3.5 w-3.5" />Номер</button>
          </div>
        )}
        <textarea
          name="blockText"
          data-block-input={block.id}
          aria-label={`Содержимое блока ${getBlockLabel(block.type)}`}
          value={block.text || ''}
          onChange={(e) => onUpdate(block.id, { text: e.target.value })}
          onPaste={handlePaste}
          rows={block.type === 'quote' ? 3 : 5}
          placeholder={block.type === 'list' ? 'Каждый пункт — с новой строки' : 'Введите текст. Enter создаёт новую строку.'}
          className="w-full rounded-lg border border-[var(--adm-border)] bg-[var(--adm-input-bg)] px-3 py-2 text-sm text-[var(--adm-fg)] resize-y"
        />
        </>
      )}

      {block.type === 'code' && (
        <textarea
          name="blockCode"
          aria-label="Код"
          value={block.text || ''}
          onChange={(e) => onUpdate(block.id, { text: e.target.value })}
          rows={8}
          spellCheck={false}
          placeholder={'Вставьте код: пример пикселя, событие CAPI, фрагмент настройки…'}
          className="w-full rounded-lg border border-[var(--adm-border)] bg-[var(--adm-input-bg)] px-3 py-2 text-xs font-mono text-[var(--adm-fg)] resize-y whitespace-pre"
        />
      )}

      {block.type === 'image' && (
        <div className="space-y-2">
          <input name="blockImageUrl" aria-label="URL изображения" type="text" value={block.imageUrl || ''} onChange={(e) => {
            imageSelection.current += 1;
            onUpdate(block.id, { imageUrl: e.target.value });
          }} placeholder="https://i.ibb.co/.../image.jpg или /uploads/..." className="w-full rounded-lg border border-[var(--adm-border)] bg-[var(--adm-input-bg)] px-3 py-2 text-sm" />
          <input name="blockImageAlt" aria-label="Альтернативный текст изображения" type="text" value={block.imageAlt || ''} onChange={(e) => onUpdate(block.id, { imageAlt: e.target.value })} placeholder="Alt текст изображения" className="w-full rounded-lg border border-[var(--adm-border)] bg-[var(--adm-input-bg)] px-3 py-2 text-sm" />
          {onUpload && (
            <div className="admin-mobile-stack flex gap-2 items-end">
              <label className="cursor-pointer px-3 py-2 rounded-lg border border-[var(--adm-border)] bg-[var(--adm-input-bg)] hover:bg-[var(--adm-primary)]/10 transition flex items-center gap-1">
                <Upload className="w-4 h-4" />
                <input name="blockImageFile" type="file" accept="image/*" className="sr-only" aria-label="Загрузить изображение" onChange={async (e) => {
                  const file = e.target.files?.[0];
                  e.target.value = '';
                  if (!file) return;
                  const selection = ++imageSelection.current;
                  const url = await onUpload(file);
                  if (url && imageSelection.current === selection) onUpdate(block.id, { imageUrl: url });
                }} />
              </label>
            </div>
          )}
        </div>
      )}

      {block.type === 'video' && (
        <div className="space-y-2">
          <input name="blockVideoUrl" aria-label="URL видео" type="url" value={block.videoUrl || ''} onChange={(e) => onUpdate(block.id, { videoUrl: e.target.value })} placeholder="https://www.youtube.com/watch?v=..." className="w-full rounded-lg border border-[var(--adm-border)] bg-[var(--adm-input-bg)] px-3 py-2 text-sm" />
          <input name="blockVideoTitle" aria-label="Название видео" type="text" value={block.videoTitle || ''} onChange={(e) => onUpdate(block.id, { videoTitle: e.target.value })} placeholder="Название видео (необязательно)" className="w-full rounded-lg border border-[var(--adm-border)] bg-[var(--adm-input-bg)] px-3 py-2 text-sm" />
        </div>
      )}

      {block.type === 'gallery' && (
        <div className="space-y-2">
          <p className="text-xs text-[var(--adm-fg)]/60">Каждый URL с новой строки</p>
          <textarea
            name="blockGalleryUrls"
            aria-label="URL изображений галереи"
            value={(block.items || []).map((item) => item.url).join('\n')}
            onChange={(e) => {
              const urls = e.target.value.split('\n').map((s) => s.trim()).filter(Boolean);
              const alts = new Map<string, string[]>();
              for (const item of block.items || []) {
                const list = alts.get(item.url) || [];
                list.push(item.alt); alts.set(item.url, list);
              }
              const items = urls.map((url) => ({ url, alt: alts.get(url)?.shift() ?? '' }));
              onUpdate(block.id, { items });
            }}
            rows={5}
            placeholder={"https://i.ibb.co/.../image1.jpg\nhttps://i.ibb.co/.../image2.jpg"}
            className="w-full rounded-lg border border-[var(--adm-border)] bg-[var(--adm-input-bg)] px-3 py-2 text-sm resize-y"
          />
          {(block.items || []).map((item, pos) => (
            <label key={pos} className="admin-field">
              <span className="admin-label">Описание изображения {pos + 1}</span>
              <input name={'galleryAlt' + pos} value={item.alt} maxLength={300} className="admin-input"
                placeholder="Для декоративного изображения оставьте пустым"
                onChange={(event) => onUpdate(block.id, { items: (block.items || []).map((entry, n) => n === pos ? { ...entry, alt: event.target.value } : entry) })} />
            </label>
          ))}
          {onUpload && (
            <div className="admin-mobile-stack flex gap-2 items-end">
              <label className="cursor-pointer px-3 py-2 rounded-lg border border-[var(--adm-border)] bg-[var(--adm-input-bg)] hover:bg-[var(--adm-primary)]/10 transition flex items-center gap-1">
                <Upload className="w-4 h-4" />
                <input name="blockGalleryFiles" type="file" accept="image/*" multiple className="sr-only" aria-label="Загрузить изображения галереи" onChange={async (e) => {
                  const files = e.target.files ? Array.from(e.target.files) : [];
                  e.target.value = '';
                  if (!files.length) return;
                  const uploaded: MediaItem[] = [];
                  for (const file of files) {
                    const url = await onUpload(file);
                    if (url) uploaded.push({ url, alt: '' });
                  }
                  if (uploaded.length > 0) {
                    onUpdateGalleryAppend(block.id, uploaded);
                  }
                }} />
              </label>
            </div>
          )}
        </div>
      )}

      {block.type === 'downloadButton' && (
        <div className="space-y-2">
          <input name="blockDownloadLabel" aria-label="Текст кнопки скачивания" type="text" value={block.downloadLabel || ''} onChange={(e) => onUpdate(block.id, { downloadLabel: e.target.value })} placeholder="Текст кнопки" className="w-full rounded-lg border border-[var(--adm-border)] bg-[var(--adm-input-bg)] px-3 py-2 text-sm" />
          <div className="admin-mobile-stack flex gap-2">
            <input name="blockDownloadUrl" aria-label="Ссылка на файл" type="text" value={block.downloadUrl || ''} onChange={(e) => onUpdate(block.id, { downloadUrl: e.target.value })} placeholder="Ссылка на файл (https://... или /uploads/...)" className="flex-1 rounded-lg border border-[var(--adm-border)] bg-[var(--adm-input-bg)] px-3 py-2 text-sm" />
            {onUpload && (
              <label className="cursor-pointer px-3 py-2 rounded-lg border border-[var(--adm-border)] bg-[var(--adm-input-bg)] hover:bg-[var(--adm-primary)]/10 transition flex items-center gap-1">
                <Upload className="w-4 h-4" />
                <input name="blockDownloadFile" type="file" className="sr-only" aria-label="Загрузить файл" onChange={async (e) => {
                  const file = e.target.files?.[0];
                  e.target.value = '';
                  if (!file) return;
                  const url = await onUpload(file);
                  if (url) onUpdate(block.id, { downloadUrl: url });
                }} />
              </label>
            )}
          </div>
        </div>
      )}

      {block.type === 'spacer' && (
        <div className="flex items-center gap-3">
          <input name="blockSpacerRange" aria-label="Размер отступа" type="range" min={8} max={120} value={block.space || 24} onChange={(e) => onUpdate(block.id, { space: Number(e.target.value) })} className="w-full" />
          <input name="blockSpacerNumber" aria-label="Размер отступа в пикселях" type="number" min={8} max={120} value={block.space || 24} onChange={(e) => onUpdate(block.id, { space: Number(e.target.value) })} className="w-20 rounded-lg border border-[var(--adm-border)] bg-[var(--adm-input-bg)] px-2 py-1 text-sm" />
          <span className="text-xs text-[var(--adm-fg)]/60">px</span>
        </div>
      )}

      {block.type === 'rawHtml' && (
        <details className="publication-html-block">
          <HtmlBlockExcerpt html={block.html || ''} />
          <textarea
            name="blockRawHtml"
            aria-label="HTML блока"
            value={block.html || ''}
            onChange={(e) => onUpdate(block.id, { html: e.target.value })}
            rows={7}
            placeholder="<div>Ваш HTML...</div>"
            className="w-full rounded-lg border border-[var(--adm-border)] bg-[var(--adm-input-bg)] px-3 py-2 text-xs font-mono resize-y"
          />
        </details>
      )}
    </div>
  );
});

function ArticleEditorBody({
  content, onChange, onUpload, readOnly = false, editorRef, titleField, previewHeader,
  settings, settingsLabel = 'Параметры и SEO',
}: ArticleEditorProps) {
  const [showSettings, setShowSettings] = useState(false);
  const settingsButton = useRef<HTMLButtonElement>(null);
  const [blocks, setBlocks] = useState<ContentBlock[]>(() => parseHtmlToBlocks(content));
  const [htmlOutput, setHtmlOutput] = useState(() => serializeBlocks(blocks));
  const [history, setHistory] = useState<{ past: ContentBlock[][]; future: ContentBlock[][] }>({ past: [], future: [] });
  const [selectedBlockId, setSelectedBlockId] = useState<string | null>(null);
  const [markdownMode, setMarkdownMode] = useState(false);
  const [mdText, setMdText] = useState('');
  const blocksRef = useRef(blocks);
  blocksRef.current = blocks;
  const historyRef = useRef(history);
  historyRef.current = history;

  const [viewMode, setViewMode] = useState<'editor' | 'split' | 'preview'>(() => {
    try {
      const stored = localStorage.getItem('ww_editor_view_mode');
      return stored === 'editor' || stored === 'preview' ? stored : 'split';
    } catch {
      return 'split';
    }
  });

  const [previewViewport, setPreviewViewport] = useState<'desktop' | 'tablet' | 'mobile'>(() => {
    try {
      const stored = localStorage.getItem('ww_editor_preview_viewport');
      return stored === 'tablet' || stored === 'mobile' ? stored : 'desktop';
    } catch {
      return 'desktop';
    }
  });

  const changeViewMode = (mode: 'editor' | 'split' | 'preview') => {
    setShowSettings(false);
    setViewMode(mode);
    try {
      localStorage.setItem('ww_editor_view_mode', mode);
    } catch {}
  };

  const changePreviewViewport = (vp: 'desktop' | 'tablet' | 'mobile') => {
    setPreviewViewport(vp);
    try {
      localStorage.setItem('ww_editor_preview_viewport', vp);
    } catch {}
  };
  const isLocalSyncRef = useRef(false);
  const isExternalSyncRef = useRef(false);
  // Поднимается, когда владелец сам менял блоки (правка, отмена, markdown), и
  // сбрасывается при внешней смене содержимого. Пока флаг опущен, onChange не
  // уходит: сборка блоков в HTML — не то же самое, что исходник статьи (у
  // абзацев появляются встроенные стили, а разметка внутри узлов раньше
  // терялась), и одна только перерисовка родителя переписывала статью.
  const blocksTouchedRef = useRef(false);
  // HTML already handed to the parent by a synchronous editor action.
  const handedHtmlRef = useRef<string | null>(null);
  const lastContentRef = useRef(content);

  useEffect(() => {
    if (lastContentRef.current === content) return;
    lastContentRef.current = content;
    if (isLocalSyncRef.current) { isLocalSyncRef.current = false; return; }
    // Синхронизируем оба представления в одном проходе. Иначе старый
    // htmlOutput ещё 220 мс мог затереть только что восстановленную версию при
    // любом повторном рендере родителя.
    const nextBlocks = parseHtmlToBlocks(content);
    isExternalSyncRef.current = true;
    blocksTouchedRef.current = false;
    handedHtmlRef.current = null;
    blocksRef.current = nextBlocks;
    const emptyHistory = { past: [], future: [] };
    historyRef.current = emptyHistory;
    setBlocks(nextBlocks);
    setHtmlOutput(serializeBlocks(nextBlocks));
    setHistory(emptyHistory);
    // Другая статья или восстановленная версия: режим Markdown закрывается
    // вместе с чужим текстом. Иначе «Визуальный» применял бы к новой статье
    // markdown предыдущей и перезаписывал бы её.
    setMarkdownMode(false);
    setMdText('');
  }, [content]);

  useEffect(() => {
    if (!selectedBlockId) return;
    const frame = window.requestAnimationFrame(() => {
      const input = document.querySelector<HTMLTextAreaElement>(`[data-block-input="${selectedBlockId}"]`);
      input?.focus();
    });
    return () => window.cancelAnimationFrame(frame);
  }, [selectedBlockId]);

  // DOMPurify и сборка полного HTML заметны на длинных статьях. Не запускаем их
  // на каждый символ: поле остаётся отзывчивым, а предпросмотр и черновик
  // синхронизируются с той же задержкой, которая раньше стояла перед onChange.
  useEffect(() => {
    if (readOnly) return;
    const timer = window.setTimeout(() => {
      setHtmlOutput(serializeBlocks(blocks));
    }, OUTPUT_SYNC_DELAY_MS);
    return () => window.clearTimeout(timer);
  }, [blocks, readOnly]);

  useEffect(() => {
    if (readOnly) return;
    if (isExternalSyncRef.current) {
      isExternalSyncRef.current = false;
      return;
    }
    if (!blocksTouchedRef.current || htmlOutput === content || htmlOutput === handedHtmlRef.current) return;
    isLocalSyncRef.current = true;
    onChange(htmlOutput);
  }, [htmlOutput, content, onChange, readOnly]);

  const setBlocksWithHistory = useCallback((updater: ContentBlock[] | ((prev: ContentBlock[]) => ContentBlock[]), keepHistory = true) => {
    const prev = blocksRef.current;
    const next = typeof updater === 'function' ? updater(prev) : updater;
    // Все реальные операции редактора возвращают новый массив, а no-op — prev.
    // Сравнение ссылок не сериализует всю статью на каждое нажатие клавиши.
    if (next === prev) return;
    blocksTouchedRef.current = true;
    blocksRef.current = next;
    setBlocks(next);
    if (keepHistory) {
      const nextHistory = {
        past: [...historyRef.current.past, prev].slice(-MAX_HISTORY),
        future: [],
      };
      historyRef.current = nextHistory;
      setHistory(nextHistory);
    }
  }, []);

  const appendGalleryItems = useCallback((id: string, newItems: MediaItem[]) => {
    setBlocksWithHistory((prev) => prev.map((block) => (
      block.id === id ? { ...block, items: [...(block.items || []), ...newItems] } : block
    )));
  }, [setBlocksWithHistory]);

  // Markdown при входе в режим, уже применённый к блокам markdown и блоки на
  // момент входа. Текст без правок в блоки не превращается: круг «блоки →
  // markdown → блоки» теряет тон заголовков и размер отступов, и одно
  // переключение туда-обратно переписывало бы статью.
  const mdBaselineRef = useRef('');
  const mdAppliedRef = useRef('');
  const mdEntryBlocksRef = useRef<ContentBlock[]>([]);

  // Save and leave actions must see the live editor, even while the
  // debounced preview has not yet published its next HTML to the parent.
  useImperativeHandle(editorRef, () => ({
    getContent() {
      if (readOnly) return content;
      if (markdownMode && mdText !== mdAppliedRef.current) {
        return serializeBlocks(mdText === mdBaselineRef.current ? mdEntryBlocksRef.current : markdownToBlocks(mdText));
      }
      return blocksTouchedRef.current ? serializeBlocks(blocks) : content;
    },
  }), [blocks, content, markdownMode, mdText, readOnly]);

  const applyMarkdown = useCallback((md: string) => {
    if (md === mdAppliedRef.current) return;
    mdAppliedRef.current = md;
    // Текст вернули к исходному — возвращаются и исходные блоки, без потерь.
    const next = md === mdBaselineRef.current ? mdEntryBlocksRef.current : markdownToBlocks(md);
    setBlocksWithHistory(next);
    const html = serializeBlocks(next);
    setHtmlOutput(html);
    // Родитель получает HTML здесь же, внутри события, а не из эффекта ниже.
    // Обновление, запущенное из пассивного эффекта, React понижает до обычного
    // приоритета и выполняет отдельной задачей планировщика, а тап на телефоне
    // отдаёт blur поля, mouseup и click по «Сохранить» в одной задаче: между ними
    // успевают только микрозадачи, и кнопка читала старый content — «Опубликовано»,
    // а на сайте прежний текст; «Отмена» закрывала редактор без вопроса. Из
    // обработчика события обновление родителя идёт с приоритетом самого события
    // и завершается до следующего слушателя.
    if (html !== content) {
      handedHtmlRef.current = html;
      isLocalSyncRef.current = true;
      onChange(html);
    }
  }, [content, onChange, setBlocksWithHistory]);

  // Пока режим Markdown открыт, источник правды — текст в поле: он с той же
  // задержкой превращается в блоки и HTML и уходит родителю — дальше обычная
  // цепочка: метка «есть изменения», резервная копия, предупреждение при
  // закрытии и сохранение. Раньше набранное в Markdown попадало в статью только
  // по кнопке «Применить разметку», и «Сохранить» уносил старый текст, а
  // набранное пропадало вместе с закрытым редактором.
  useEffect(() => {
    if (!markdownMode || mdText === mdAppliedRef.current) return;
    const timer = window.setTimeout(() => applyMarkdown(mdText), OUTPUT_SYNC_DELAY_MS);
    return () => window.clearTimeout(timer);
  }, [markdownMode, mdText, applyMarkdown]);

  const toggleMarkdown = useCallback(() => {
    if (markdownMode) {
      applyMarkdown(mdText);
      setMarkdownMode(false);
    } else {
      const md = blocks.map(blockToMarkdown).join('\n\n');
      mdBaselineRef.current = md;
      mdAppliedRef.current = md;
      mdEntryBlocksRef.current = blocks;
      setMdText(md);
      setMarkdownMode(true);
    }
  }, [markdownMode, mdText, blocks, applyMarkdown]);

  const addBlock = useCallback((type: BlockType) => {
    const newBlock = createBlock(type);
    setBlocksWithHistory((prev) => [...prev, newBlock]);
    setSelectedBlockId(newBlock.id);
  }, [setBlocksWithHistory]);

  const insertBlockAfter = useCallback((id: string, type: BlockType = 'paragraph', initial?: Partial<ContentBlock>) => {
    const newBlock = { ...createBlock(type), ...initial };
    setBlocksWithHistory((prev) => {
      const index = prev.findIndex((block) => block.id === id);
      if (index < 0) return prev;
      const next = [...prev];
      next.splice(index + 1, 0, newBlock);
      return next;
    });
    setSelectedBlockId(newBlock.id);
  }, [setBlocksWithHistory]);

  const updateBlock = useCallback((id: string, patch: Partial<ContentBlock>) => {
    setBlocksWithHistory((prev) => {
      const current = prev.find((block) => block.id === id);
      if (!current) return prev;
      const changed = (Object.keys(patch) as Array<keyof ContentBlock>)
        .some((key) => current[key] !== patch[key]);
      if (!changed) return prev;
      return prev.map((block) => (block.id === id ? { ...block, ...patch } : block));
    });
  }, [setBlocksWithHistory]);

  const removeBlock = useCallback((id: string) => {
    setBlocksWithHistory((prev) => {
      const next = prev.filter((block) => block.id !== id);
      return next.length > 0 ? next : [{ id: uid(), type: 'paragraph', text: '' }];
    });
    setSelectedBlockId((prev) => (prev === id ? null : prev));
  }, [setBlocksWithHistory]);

  const moveBlock = useCallback((fromIndex: number, toIndex: number) => {
    setBlocksWithHistory((prev) => {
      if (fromIndex < 0 || toIndex < 0 || fromIndex >= prev.length || toIndex >= prev.length) return prev;
      return moveArrayItem(prev, fromIndex, toIndex);
    });
  }, [setBlocksWithHistory]);

  const moveBlockByArrow = useCallback((index: number, direction: -1 | 1) => {
    const nextIndex = index + direction;
    if (nextIndex < 0 || nextIndex >= blocks.length) return;
    setBlocksWithHistory((prev) => moveArrayItem(prev, index, nextIndex));
  }, [blocks.length, setBlocksWithHistory]);

  const duplicateById = useCallback((id: string) => {
    const prev = blocksRef.current;
    const index = prev.findIndex((item) => item.id === id);
    if (index < 0) return;
    const copy = duplicateBlock(prev[index]);
    const next = [...prev];
    next.splice(index + 1, 0, copy);
    setBlocksWithHistory(next);
    setSelectedBlockId(copy.id);
  }, [setBlocksWithHistory]);

  const undo = useCallback(() => {
    const current = historyRef.current;
    if (current.past.length === 0) return;
    const previous = current.past[current.past.length - 1];
    const nextHistory = {
      past: current.past.slice(0, -1),
      future: [blocksRef.current, ...current.future].slice(0, MAX_HISTORY),
    };
    blocksTouchedRef.current = true;
    blocksRef.current = previous;
    historyRef.current = nextHistory;
    setHistory(nextHistory);
    setBlocks(previous);
  }, []);

  const redo = useCallback(() => {
    const current = historyRef.current;
    if (current.future.length === 0) return;
    const next = current.future[0];
    const nextHistory = {
      past: [...current.past, blocksRef.current].slice(-MAX_HISTORY),
      future: current.future.slice(1),
    };
    blocksTouchedRef.current = true;
    blocksRef.current = next;
    historyRef.current = nextHistory;
    setHistory(nextHistory);
    setBlocks(next);
  }, []);

  // Горячие клавиши из подсказки под палитрой. Клавиши сверяются по
  // `event.code`, а не по `event.key`: на русской раскладке Ctrl+Z даёт «я» (то
  // же правило, что у Ctrl+K палитры команд). Отмена и возврат не перехватываются,
  // пока курсор стоит в поле ввода, — там работает привычная отмена набора; после
  // удаления блока фокус уходит на body, и Ctrl+Z возвращает блок, как обещано.
  // В режиме Markdown блоков нет, и сочетания молчат.
  useEffect(() => {
    const handler = (event: KeyboardEvent) => {
      if (markdownMode) return;
      const target = event.target as HTMLElement | null;
      const inEditor = Boolean(target?.closest('.admin-article-editor')) || target === document.body;
      if (!inEditor) return;
      const inTextField = Boolean(target && (target.matches('input, textarea, select') || target.isContentEditable));
      const withControl = event.ctrlKey || event.metaKey;

      if (event.altKey && event.shiftKey && !withControl && (event.code === 'ArrowUp' || event.code === 'ArrowDown')) {
        const index = blocks.findIndex((block) => block.id === selectedBlockId);
        if (index < 0) return;
        event.preventDefault();
        moveBlockByArrow(index, event.code === 'ArrowUp' ? -1 : 1);
        return;
      }

      if (withControl && !event.altKey && !inTextField && (event.code === 'KeyZ' || event.code === 'KeyY')) {
        event.preventDefault();
        if (event.code === 'KeyY' || event.shiftKey) redo(); else undo();
        return;
      }

      if (!withControl || event.altKey || (event.code !== 'Enter' && event.code !== 'NumpadEnter') || !target?.closest('.admin-article-editor')) return;
      const current = blocks.find((block) => block.id === selectedBlockId);
      if (!current) return;
      event.preventDefault();
      insertBlockAfter(current.id, current.type);
    };
    window.addEventListener('keydown', handler);
    return () => window.removeEventListener('keydown', handler);
  }, [blocks, insertBlockAfter, markdownMode, moveBlockByArrow, redo, selectedBlockId, undo]);

  // Настройки остаются смонтированными: при переключении вида не теряем
  // незавершённые правки полей кейса и выбранную обложку.
  const inspector = settings && (
    <aside id="article-settings" className="publication-inspector scrollbar-brand" aria-label={settingsLabel} hidden={!showSettings}>
      <div className="publication-inspector__head">
        <strong>{settingsLabel}</strong>
        <button type="button" className="admin-button admin-button--quiet" aria-label="Закрыть параметры"
          onClick={() => { setShowSettings(false); settingsButton.current?.focus(); }}>
          <X className="h-4 w-4" />
        </button>
      </div>
      {settings}
    </aside>
  );
  const toggleSettings = settings && (
    <button type="button" ref={settingsButton}
      className="admin-button admin-button--quiet publication-settings-toggle"
      aria-controls="article-settings" aria-expanded={showSettings}
      onClick={() => setShowSettings((shown) => !shown)}>
      <SlidersHorizontal className="h-4 w-4" /> {settingsLabel}
    </button>
  );

  if (readOnly) {
    return (
      <div className="admin-article-editor">
        <div className="admin-editor-toolbar flex items-center justify-between gap-2">
          <span>Просмотр публикации</span>{toggleSettings}
        </div>
        <div className="publication-panes" data-settings={showSettings}>
          <div data-blog-ui="true" className="publication-preview__page rounded-xl p-4 sm:p-6 bg-[#090b10]">
            {previewHeader}
            <div className="blog-article-content max-w-none" dangerouslySetInnerHTML={{ __html: sanitizeHtml(content) }} />
          </div>
          {inspector}
        </div>
      </div>
    );
  }

  const renderEditorPane = () => (
    <div className="admin-editor-pane space-y-4">
      {titleField}
      <details className="admin-panel admin-block-picker p-3 sm:p-4">
        <summary className="flex items-center justify-between gap-2">
          <span className="text-sm font-medium text-[var(--adm-fg)]/80">Добавить блок</span>
          <span className="text-xs text-[var(--adm-fg)]/50">{withPlural(blocks.length, ['блок', 'блока', 'блоков'])}</span>
        </summary>
        <div className="admin-block-palette">
          {BLOCK_TYPES.map((type) => (
            <button
              key={type}
              type="button"
              onClick={() => addBlock(type)}
              disabled={markdownMode}
              title={markdownMode ? 'В режиме Markdown блоки добавляются текстом — вернитесь в «Визуальный»' : getBlockLabel(type)}
              aria-label={getBlockLabel(type)}
              className="admin-button admin-button--compact"
            >
              <Plus className="h-3.5 w-3.5" />
              {BLOCK_SHORT_LABELS[type] || getBlockLabel(type)}
            </button>
          ))}
        </div>
        <p className="admin-meta mt-2">
          Горячие клавиши: Alt+Shift+↑/↓ (переместить выбранный блок), Ctrl+Enter (новый блок после него), Ctrl+Z/Y (отменить и вернуть, когда курсор не в поле ввода). Markdown: нажмите кнопку для переключения.
        </p>
      </details>

      {markdownMode ? (
        <div className="admin-panel p-4">
          <textarea
            id="admin-editor-markdown"
            name="articleMarkdown"
            aria-label="Markdown-разметка статьи"
            value={mdText}
            onChange={(e) => setMdText(e.target.value)}
            onBlur={() => applyMarkdown(mdText)}
            className="w-full h-80 rounded-lg border border-[var(--adm-border)] bg-[var(--adm-input-bg)] px-3 py-2 text-sm font-mono resize-y"
            placeholder="# Заголовок..."
          />
          <button
            type="button"
            onPointerDown={(event) => { if (event.button === 0) event.preventDefault(); }}
            onClick={toggleMarkdown}
            className="admin-button admin-button--primary mt-2"
          >
            Применить разметку
          </button>
        </div>
      ) : (
        <div className="space-y-3">
          {blocks.map((block, index) => (
            <DraggableBlockItem
              key={block.id}
              block={block}
              index={index}
              selected={selectedBlockId === block.id}
              onSelect={setSelectedBlockId}
              onMove={moveBlock}
              onDuplicate={duplicateById}
              onDelete={removeBlock}
              onMoveArrow={moveBlockByArrow}
              onInsertAfter={insertBlockAfter}
              onUpdate={updateBlock}
              onUpdateGalleryAppend={appendGalleryItems}
              onUpload={onUpload}
            />
          ))}
        </div>
      )}
    </div>
  );

  const handlePreviewLink = (event: MouseEvent<HTMLDivElement>) => {
    const link = event.target instanceof Element ? event.target.closest('a[href]') : null;
    if (!link) return;
    event.preventDefault();
    const href = link.getAttribute('href');
    if (!href?.startsWith('#') || href.length === 1) return;
    let id: string;
    try {
      id = decodeURIComponent(href.slice(1));
    } catch {
      return;
    }
    Array.from(event.currentTarget.querySelectorAll('[id]')).find((node) => node.id === id)
      ?.scrollIntoView({ block: 'start' });
  };

  const renderPreviewPane = (isSticky = false) => {
    const viewportWidthClass = previewViewport === 'mobile'
      ? 'max-w-[375px] mx-auto'
      : previewViewport === 'tablet'
        ? 'max-w-[768px] mx-auto'
        : 'w-full';

    return (
      <div className="publication-preview admin-panel scrollbar-brand" data-sticky={isSticky}>
        <div className="publication-preview__head">
          <span className="font-semibold text-[var(--adm-fg)]">Предпросмотр</span>
          <span className="text-[var(--adm-fg)]/65">
            {previewViewport === 'desktop' ? 'Десктоп' : previewViewport === 'tablet' ? 'Планшет · до 768 px' : 'Телефон · до 375 px'}
          </span>
        </div>
        <div role="region" aria-label="Предпросмотр содержания" className={`transition-all duration-200 ${viewportWidthClass} ${previewViewport !== 'desktop' ? 'border border-[var(--adm-border)]/80 rounded-2xl shadow-xl overflow-hidden' : ''}`}>
          <div data-blog-ui="true" className="publication-preview__page rounded-xl p-4 sm:p-6 bg-[#090b10]">
            {previewHeader}
            <div className="blog-article-content max-w-none" onClick={handlePreviewLink} dangerouslySetInnerHTML={{ __html: htmlOutput }} />
          </div>
        </div>
      </div>
    );
  };

  return (
    <div className="admin-article-editor">
      <div className="admin-editor-toolbar flex flex-wrap items-center justify-between gap-3 p-3 rounded-xl border border-[var(--adm-border)] bg-[var(--adm-card)]">
        <div className="w-full sm:w-auto">
          {/* Переключатель режимов: Редактор / Сплит / Предпросмотр */}
          <div className="grid grid-cols-3 items-center gap-0.5 p-0.5 rounded-lg border border-[var(--adm-border)] bg-[var(--adm-surface-subtle)] text-xs sm:inline-flex">
            <button
              type="button"
              onClick={() => changeViewMode('editor')}
              aria-label="Редактор"
              aria-pressed={viewMode === 'editor'}
              className={`flex min-w-0 items-center justify-center gap-1.5 px-1.5 py-2 sm:px-3 sm:py-1.5 rounded-md font-medium transition-colors ${viewMode === 'editor' ? 'bg-[var(--adm-primary-solid)] text-white shadow-sm' : 'text-[var(--adm-fg)]/70 hover:text-[var(--adm-fg)]'}`}
              title="Только редактор блоков"
            >
              <PanelLeft className="hidden w-3.5 h-3.5 sm:block" />
              <span>Редактор</span>
            </button>
            <button
              type="button"
              onClick={() => changeViewMode('split')}
              aria-label={previewViewport === 'mobile' ? 'Сплит с телефоном' : 'Сплит (50/50)'}
              aria-pressed={viewMode === 'split' && !showSettings}
              className={`flex min-w-0 items-center justify-center gap-1.5 px-1.5 py-2 sm:px-3 sm:py-1.5 rounded-md font-medium transition-colors ${viewMode === 'split' && !showSettings ? 'bg-[var(--adm-primary-solid)] text-white shadow-sm' : 'text-[var(--adm-fg)]/70 hover:text-[var(--adm-fg)]'}`}
              title="Сплит-скрин: редактор и живой предпросмотр бок о бок"
            >
              <Columns2 className="hidden w-3.5 h-3.5 sm:block" />
              <span>Сплит{previewViewport !== 'mobile' && <span className="hidden sm:inline"> (50/50)</span>}</span>
            </button>
            <button
              type="button"
              onClick={() => changeViewMode('preview')}
              aria-label="Предпросмотр"
              aria-pressed={viewMode === 'preview'}
              className={`flex min-w-0 items-center justify-center gap-1.5 px-1.5 py-2 sm:px-3 sm:py-1.5 rounded-md font-medium transition-colors ${viewMode === 'preview' ? 'bg-[var(--adm-primary-solid)] text-white shadow-sm' : 'text-[var(--adm-fg)]/70 hover:text-[var(--adm-fg)]'}`}
              title="Только предпросмотр статьи"
            >
              <Eye className="hidden w-3.5 h-3.5 sm:block" />
              <span className="sm:hidden">Просмотр</span><span className="hidden sm:inline">Предпросмотр</span>
            </button>
          </div>
        </div>

        <div className="flex items-center gap-2">
          {/* Вьюпорт экрана для предпросмотра */}
          {viewMode !== 'editor' && !(showSettings && viewMode === 'split') && (
            <div className="inline-flex items-center gap-0.5 p-0.5 rounded-lg border border-[var(--adm-border)] bg-[var(--adm-surface-subtle)] text-xs">
              <button
                type="button"
                onClick={() => changePreviewViewport('desktop')}
                aria-pressed={previewViewport === 'desktop'}
                className={`p-1.5 rounded-md transition-colors ${previewViewport === 'desktop' ? 'bg-[var(--adm-primary)]/20 text-[var(--adm-primary)] font-semibold' : 'text-[var(--adm-fg)]/50 hover:text-[var(--adm-fg)]'}`}
                title="Десктоп (100%)"
                aria-label="Десктоп (100%)"
              >
                <Monitor className="w-3.5 h-3.5" />
              </button>
              <button
                type="button"
                onClick={() => changePreviewViewport('tablet')}
                aria-pressed={previewViewport === 'tablet'}
                className={`p-1.5 rounded-md transition-colors ${previewViewport === 'tablet' ? 'bg-[var(--adm-primary)]/20 text-[var(--adm-primary)] font-semibold' : 'text-[var(--adm-fg)]/50 hover:text-[var(--adm-fg)]'}`}
                title="Планшет (768px)"
                aria-label="Планшет (768px)"
              >
                <Tablet className="w-3.5 h-3.5" />
              </button>
              <button
                type="button"
                onClick={() => changePreviewViewport('mobile')}
                aria-pressed={previewViewport === 'mobile'}
                className={`p-1.5 rounded-md transition-colors ${previewViewport === 'mobile' ? 'bg-[var(--adm-primary)]/20 text-[var(--adm-primary)] font-semibold' : 'text-[var(--adm-fg)]/50 hover:text-[var(--adm-fg)]'}`}
                title="Телефон (375px)"
                aria-label="Телефон (375px)"
              >
                <Smartphone className="w-3.5 h-3.5" />
              </button>
            </div>
          )}

          {/* Инструменты истории и Markdown */}
          <div className="inline-flex items-center gap-1">
            <button type="button" onClick={undo} disabled={markdownMode || history.past.length === 0} className="rounded-md p-1.5 hover:bg-[var(--adm-primary)]/10 disabled:opacity-40" title="Undo (Ctrl/Cmd+Z)" aria-label="Отменить изменение"><Undo2 className="h-4 w-4" /></button>
            <button type="button" onClick={redo} disabled={markdownMode || history.future.length === 0} className="rounded-md p-1.5 hover:bg-[var(--adm-primary)]/10 disabled:opacity-40" title="Redo (Ctrl/Cmd+Y)" aria-label="Повторить изменение"><Redo2 className="h-4 w-4" /></button>
            <button type="button" onClick={() => {
              if (viewMode === 'preview') changeViewMode('editor');
              toggleMarkdown();
            }} className="rounded-md p-1.5 text-xs border border-[var(--adm-border)] ml-1 px-2.5 hover:bg-[var(--adm-primary)]/10">
              {markdownMode ? 'Визуальный' : 'Markdown'}
            </button>
          </div>
        </div>
        {toggleSettings}
      </div>

      <div className={`publication-panes ${viewMode === 'split' && !showSettings ? 'admin-editor-split-layout' : ''}`}
        data-settings={showSettings} data-viewport={previewViewport}>
        {viewMode !== 'preview' && renderEditorPane()}
        {(viewMode === 'preview' || (viewMode === 'split' && !showSettings)) && renderPreviewPane(viewMode === 'split')}
        {inspector}
      </div>
    </div>
  );
}

// Разбор и сборка статьи — для тестов (`scripts/audit-editor.test.js`): они
// проверяют, что ссылки и выделения переживают круг «HTML → блоки → HTML».
export { parseHtmlToBlocks, serializeBlocks, markdownToBlocks, blockToMarkdown };

/**
 * Редактор сам держит контекст перетаскивания блоков. Раньше его давал
 * DndProvider в Admin.tsx вокруг всего раздела статей; когда перетаскивание
 * порядка статей заменили закреплением и обёртку убрали, открытие любой
 * статьи роняло админку с «Expected drag drop context». Контекст внутри
 * самого редактора не зависит от того, кто и где его показывает.
 */
export default function ArticleEditor(props: ArticleEditorProps) {
  return (
    <DndProvider backend={HTML5Backend}>
      <ArticleEditorBody {...props} />
    </DndProvider>
  );
}
