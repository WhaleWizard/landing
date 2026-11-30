/*
 * Подгонка кегля заголовка до первого кадра.
 *
 * Страница статьи приходит готовой разметкой и гидратируется. Потолок строк
 * заголовка («не больше трёх на телефоне») выполняет `useManagedTitleFit` —
 * но он живёт в React и срабатывает после первого кадра: заголовок в 70
 * знаков рисовался в пять строк, через две секунды ужимался до трёх, и весь
 * текст под ним прыгал вверх (CLS 0,06 на каждой длинной статье).
 *
 * Этот скрипт встраивается генератором в конец <head> страниц с
 * `[data-ww-title-fit]` — после таблиц стилей, чтобы к его запуску стили уже
 * были применены (встроенный скрипт ждёт их сам), — и делает ту же подгонку в
 * момент, когда разборщик дошёл до заголовка: до первого кадра. Алгоритм и константы повторяют `useManagedTitleFit`
 * (`src/app/utils/contentTypography.ts`): тот же подсчёт строк по
 * перекрытию прямоугольников, тот же двоичный поиск от минимума, то же
 * округление — чтобы после гидратации хук пришёл к тому же числу и ничего
 * не сдвинул. Результат помечается `data-ww-title-prefit`: хук понимает,
 * что это его собственный результат, а не авторский размер, и на повороте
 * экрана заголовок снова растёт до CSS.
 *
 * Только ES5 и только DOM: скрипт исполняется до любого бандла.
 */
(function () {
  var doc = document;
  var win = window;
  var FIT_ATTR = 'data-ww-title-fit';
  var MIN_ATTR = 'data-ww-title-fit-min';
  var DONE_ATTR = 'data-ww-title-prefit';
  var DESKTOP_MIN_WIDTH = 768;

  function countLines(el) {
    if (!el.textContent || !el.textContent.replace(/\s+/g, '')) return 0;
    var range = doc.createRange();
    range.selectNodeContents(el);
    var rects = Array.prototype.slice.call(range.getClientRects()).filter(function (r) {
      return r.width > 0.5 && r.height > 0.5;
    }).sort(function (a, b) { return a.top - b.top || a.left - b.left; });
    var lines = 0;
    var lineTop = 0;
    var lineBottom = 0;
    for (var i = 0; i < rects.length; i += 1) {
      var top = rects[i].top;
      var bottom = rects[i].bottom;
      if (lines === 0) { lines = 1; lineTop = top; lineBottom = bottom; continue; }
      var overlap = Math.min(lineBottom, bottom) - Math.max(lineTop, top);
      var smaller = Math.min(lineBottom - lineTop, bottom - top);
      if (smaller > 0 && overlap > smaller / 2) {
        lineTop = Math.min(lineTop, top);
        lineBottom = Math.max(lineBottom, bottom);
        continue;
      }
      lines += 1;
      lineTop = top;
      lineBottom = bottom;
    }
    return lines;
  }

  function fits(el, maxLines) {
    if (el.clientWidth <= 0) return true;
    if (el.scrollWidth > el.clientWidth + 1) return false;
    var range = doc.createRange();
    range.selectNodeContents(el);
    var rects = range.getClientRects();
    for (var i = 0; i < rects.length; i += 1) {
      if (rects[i].width > el.clientWidth + 0.5) return false;
    }
    var lines = countLines(el);
    return lines === 0 || lines <= maxLines;
  }

  function fitOne(el) {
    var limits = String(el.getAttribute(FIT_ATTR) || '').split('/');
    var mobile = parseInt(limits[0], 10);
    var desktop = parseInt(limits[1], 10);
    var maxLines = window.innerWidth >= DESKTOP_MIN_WIDTH ? desktop : mobile;
    var minFontSize = Math.max(4, parseFloat(el.getAttribute(MIN_ATTR)) || 8);
    if (!(maxLines > 0) || el.clientWidth <= 0) return;
    var authored = parseFloat(window.getComputedStyle(el).fontSize);
    if (!(authored > 0)) return;
    if (fits(el, maxLines)) {
      el.setAttribute(DONE_ATTR, '');
      return;
    }

    var floor = Math.min(authored, minFontSize);
    el.style.setProperty('font-size', floor + 'px', 'important');
    if (!fits(el, maxLines)) {
      // Даже минимальный кегль не укладывает текст в лимит — хук в этом случае
      // оставляет авторский размер. Делаем то же самое.
      el.style.removeProperty('font-size');
      el.setAttribute(DONE_ATTR, '');
      return;
    }
    var low = floor;
    var high = authored;
    var best = floor;
    for (var i = 0; i < 12 && high - low > 0.1; i += 1) {
      var candidate = (low + high) / 2;
      el.style.setProperty('font-size', candidate + 'px', 'important');
      if (fits(el, maxLines)) { best = candidate; low = candidate; } else { high = candidate; }
    }
    el.style.setProperty('font-size', (Math.floor(best * 10) / 10) + 'px', 'important');
    el.setAttribute(DONE_ATTR, '');
  }

  var fittedBody = typeof WeakSet === 'function' ? new WeakSet() : null;

  function fitBodyOne(el) {
    if (fittedBody && fittedBody.has(el)) return;
    if (el.hasAttribute('data-ww-body-fit') || el.clientWidth <= 0) return;
    if (fits(el, 2)) {
      if (fittedBody) fittedBody.add(el);
      return;
    }
    var authored = parseFloat(window.getComputedStyle(el).fontSize);
    if (!(authored > 0)) return;
    var floor = Math.min(authored, 11.5);
    el.style.setProperty('font-size', floor + 'px', 'important');
    if (!fits(el, 2)) {
      el.setAttribute('data-ww-body-fit', 'floor');
      if (fittedBody) fittedBody.add(el);
      return;
    }
    var low = floor;
    var high = authored;
    var best = floor;
    for (var i = 0; i < 12 && high - low > 0.1; i += 1) {
      var candidate = (low + high) / 2;
      el.style.setProperty('font-size', candidate + 'px', 'important');
      if (fits(el, 2)) { best = candidate; low = candidate; } else { high = candidate; }
    }
    el.style.setProperty('font-size', (Math.floor(best * 10) / 10) + 'px', 'important');
    el.setAttribute('data-ww-body-fit', '1');
    if (fittedBody) fittedBody.add(el);
  }

  function stylesReady() {
    // Некритичные таблицы (библиотека шрифтов) грузятся после первого кадра —
    // ждать их значит отдать кадр без подгонки, то есть со сдвигом.
    var links = doc.querySelectorAll('link[rel="stylesheet"]:not([data-ww-noncritical])');
    for (var i = 0; i < links.length; i += 1) {
      if (!links[i].sheet) {
        links[i].addEventListener('load', run);
        return false;
      }
    }
    return true;
  }

  var ACCENT_FIT_ATTR = 'data-ww-accent-fit';
  var accentCtx = null;

  function measureAccentWidth(text, font) {
    if (!accentCtx && typeof doc.createElement === 'function') {
      var canvas = doc.createElement('canvas');
      accentCtx = canvas && typeof canvas.getContext === 'function' ? canvas.getContext('2d') : null;
    }
    if (!accentCtx) return 0;
    accentCtx.font = font;
    return accentCtx.measureText(text).width;
  }

  function fitAccentOne(heading) {
    var headNode = heading.querySelector('[data-ww-title-head]');
    if (!headNode) return;
    var mobile = win.innerWidth < DESKTOP_MIN_WIDTH;
    heading.removeAttribute(ACCENT_FIT_ATTR);
    heading.style.removeProperty('--ww-title-size');
    heading.style.removeProperty('--ww-title-max');
    var style = win.getComputedStyle(heading);
    var designed = parseFloat(style.fontSize) || 26;
    var padding = (parseFloat(style.paddingLeft) || 0) + (parseFloat(style.paddingRight) || 0);
    var box = mobile ? (heading.parentElement || heading) : heading;
    var boxStyle = mobile ? win.getComputedStyle(box) : style;
    var boxPadding = mobile
      ? (parseFloat(boxStyle.paddingLeft) || 0) + (parseFloat(boxStyle.paddingRight) || 0)
      : padding;
    var width = box.clientWidth - boxPadding;
    if (width <= 0) return;

    var font = style.fontStyle + ' ' + style.fontWeight + ' 100px ' + style.fontFamily;
    var spacingEm = style.letterSpacing === 'normal' ? 0 : (parseFloat(style.letterSpacing) || 0) / designed;
    var measure = function (text) {
      return measureAccentWidth(text, font) + spacingEm * 100 * text.length;
    };

    var head = (headNode.textContent || '').trim();
    var groupNode = heading.querySelector('.ww-title-accent-group');
    var group = (groupNode && groupNode.textContent ? groupNode.textContent : '').trim();
    var full = [head, group].filter(Boolean).join(' ');
    var cap = mobile ? Math.min(designed, 26) : designed;
    var oneLineMin = mobile ? 20 : Math.max(20, designed * 0.72);
    var sizeFor = function (widthAt100) {
      return widthAt100 > 0 ? (width * 100 / widthAt100) * 0.97 : cap;
    };

    var oneLine = sizeFor(measure(full));
    var nextMode;
    var size;
    if (oneLine >= oneLineMin) {
      nextMode = 'one';
      size = Math.min(cap, oneLine);
    } else {
      var words = full.split(' ');
      var best = Infinity;
      for (var i = 1; i < words.length; i += 1) {
        best = Math.min(best, Math.max(measure(words.slice(0, i).join(' ')), measure(words.slice(i).join(' '))));
      }
      var boundary = head && group ? Math.max(measure(head), measure(group)) : Infinity;
      var groupWords = group.split(/[\s\u00A0]+/).filter(Boolean).length;
      if (groupWords > 1 && boundary <= best * 1.25) {
        nextMode = 'split';
        size = Math.min(cap, sizeFor(boundary));
      } else {
        nextMode = 'free';
        size = Math.min(cap, sizeFor(best));
      }
    }
    size = Math.min(cap, Math.max(Math.min(16, cap), Math.floor(size * 10) / 10));
    heading.style.setProperty('--ww-title-size', size + 'px');
    heading.style.setProperty('--ww-title-max', mobile ? 'none' : Math.round(width + padding) + 'px');
    heading.setAttribute(ACCENT_FIT_ATTR, nextMode);
  }

  var observer = null;

  function findPendingAccentHeadings() {
    var anchors = doc.querySelectorAll('[data-ww-title-head]');
    var headings = [];
    for (var i = 0; i < anchors.length; i += 1) {
      var heading = typeof anchors[i].closest === 'function' ? anchors[i].closest('h1, h2, h3') : null;
      if (heading && !heading.hasAttribute(ACCENT_FIT_ATTR) && headings.indexOf(heading) === -1) {
        headings.push(heading);
      }
    }
    return headings;
  }

  function run(force) {
    var pending = doc.querySelectorAll('[' + FIT_ATTR + ']:not([' + DONE_ATTR + '])');
    var pendingAccents = findPendingAccentHeadings();
    var bodyHeadings = doc.querySelectorAll('.blog-article-content h2:not([data-ww-body-fit]), .blog-article-content h3:not([data-ww-body-fit]), .case-article-content h2:not([data-ww-body-fit]), .case-article-content h3:not([data-ww-body-fit])');
    if (!pending.length && !pendingAccents.length && !bodyHeadings.length) {
      if (observer && doc.readyState !== 'loading') {
        observer.disconnect();
        observer = null;
      }
      return;
    }
    if (!stylesReady()) return;
    for (var i = 0; i < pending.length; i += 1) {
      if (pending[i].querySelector('[data-ww-title-head]')) {
        pending[i].setAttribute(DONE_ATTR, '');
        continue;
      }
      // Пока у заголовка нет соседа, разборщик ещё внутри него: текст неполный.
      if (force || pending[i].nextSibling) fitOne(pending[i]);
    }
    for (var j = 0; j < pendingAccents.length; j += 1) {
      if (force || pendingAccents[j].nextSibling) fitAccentOne(pendingAccents[j]);
    }
    for (var k = 0; k < bodyHeadings.length; k += 1) {
      if (force || bodyHeadings[k].nextSibling) fitBodyOne(bodyHeadings[k]);
    }
    if (
      doc.readyState !== 'loading'
      && !doc.querySelector('[' + FIT_ATTR + ']:not([' + DONE_ATTR + '])')
      && !findPendingAccentHeadings().length
      && observer
    ) {
      observer.disconnect();
      observer = null;
    }
  }

  try { win.__wwPrefit = run; } catch (_) {}

  if (typeof MutationObserver === 'function') {
    observer = new MutationObserver(function () { run(false); });
    observer.observe(doc.documentElement, { childList: true, subtree: true });
    doc.addEventListener('DOMContentLoaded', function () {
      run(true);
      if (observer) {
        observer.disconnect();
        observer = null;
      }
    });
  }
})();
