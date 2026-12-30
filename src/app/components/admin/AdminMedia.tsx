import AdminOverlay from './AdminOverlay';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  Check, Copy, Crop, File, FileArchive, FileText, FolderPlus, Folder, FolderOpen,
  Image as ImageIcon, Link2Off, RefreshCw, Search, Trash2, Upload, X,
} from 'lucide-react';
import { AdminButton, AdminMeta, AdminPanel, AdminSectionHeading, AdminSelect } from './AdminUI';
import type { Article } from '../hooks/useArticlesApi';
import { confirmAsk, notify } from './AdminFeedback';
import { promptAsk } from './AdminPrompt';
import { AdminBlank, AdminSectionSkeleton } from './AdminFeedback';
import { appendImageUpload, formatBytes, prepareImageUpload, uploadIdFor } from '../../utils/prepareImageUpload';
import { withPlural } from '../../utils/plural';
import { useDialogFocus, useDialogScrollLock } from '../hooks/useDialogFocus';
import MediaCropperModal from './MediaCropperModal';
import { MAX_MEDIA_DELETE_KEYS, MAX_MEDIA_MOVE_KEYS, type MediaMoveResult } from '../../../../shared/admin-media';

interface MediaFile {
  key: string;
  url: string;
  size: number;
  uploaded: string;
  contentType: string;
  name: string;
  folder: string;
  alt?: string;
  /** Заголовки публикаций, где файл используется — считает сервер по полным текстам. */
  usage?: string[];
}

interface MediaActionResponse {
  success?: boolean;
  code?: string;
  error?: string;
  moved?: MediaMoveResult[];
  failed?: { key: string; error: string }[];
  skipped?: string[];
  interrupted?: string;
}

async function sendMediaAction(password: string, body: Record<string, unknown>) {
  const response = await fetch('/api/admin/media', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'X-Admin-Password': password },
    credentials: 'same-origin',
    body: JSON.stringify(body),
  });
  const payload = await response.json().catch(() => null) as MediaActionResponse | null;
  return { response, payload };
}

/**
 * Где используется файл. Источник правды — сервер (`usage`, посчитано по
 * полным текстам статей в D1). Список статей в админке приходит без текстов
 * (под 600 статей), и по нему видно только обложки: картинка из текста
 * статьи считалась неиспользуемой, и медиатека разрешала её удалить. Разбор
 * по списку остаётся запасным вариантом, пока сервер поле не отдаёт.
 */
export function referencesForFile(file: Pick<MediaFile, 'key' | 'url' | 'usage'>, articles: Article[]): string[] {
  if (Array.isArray(file.usage)) return file.usage;
  return articles
    .filter((article) => String(article.image || '').trim() === file.url
      || String(article.content || '').includes(file.url)
      || String(article.content || '').includes(file.key))
    .map((article) => article.title || article.slug);
}

interface MediaFolder {
  name: string;
  count: number;
  size: number;
}

type Collection = 'all' | 'images' | 'documents' | 'used' | 'unused';
type SortKey = 'new' | 'old' | 'name' | 'size';

const COLLECTIONS: Array<{ value: Collection; label: string; hint: string }> = [
  { value: 'all', label: 'Все', hint: 'Все файлы выбранной папки' },
  { value: 'images', label: 'Изображения', hint: 'Только картинки' },
  { value: 'documents', label: 'Документы', hint: 'PDF, архивы и офисные файлы' },
  { value: 'used', label: 'Используются', hint: 'В публикациях, на сайте, в CRM и креативах' },
  { value: 'unused', label: 'Без ссылок', hint: 'Файлы, которые не используются на сайте' },
];

const SORTS: Array<{ value: SortKey; label: string }> = [
  { value: 'new', label: 'Сначала новые' },
  { value: 'old', label: 'Сначала старые' },
  { value: 'name', label: 'По имени' },
  { value: 'size', label: 'Сначала тяжёлые' },
];

const UPLOAD_ACCEPT = 'image/jpeg,image/png,image/webp,image/gif,image/avif,application/pdf,application/zip,'
  + 'application/vnd.openxmlformats-officedocument.wordprocessingml.document,'
  + 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet,'
  + 'application/vnd.openxmlformats-officedocument.presentationml.presentation';

function formatSize(bytes: number): string {
  if (bytes >= 1024 * 1024) return `${(bytes / (1024 * 1024)).toFixed(1)} МБ`;
  if (bytes >= 1024) return `${Math.round(bytes / 1024)} КБ`;
  return `${bytes} Б`;
}

function formatDate(iso: string): string {
  const parsed = new Date(iso);
  return Number.isNaN(parsed.getTime()) ? '' : parsed.toLocaleDateString('ru-RU');
}

export default function AdminMedia({ password, articles, target, onCreative }: { password: string; articles: Article[]; target?: import('../../../../shared/admin-workspace').WorkspaceTarget; onCreative?: (file:MediaFile)=>void }) {
  const [files, setFiles] = useState<MediaFile[]>([]);
  const [folderNames, setFolderNames] = useState<string[]>([]);
  const [nextCursor, setNextCursor] = useState<string | null>(null);
  const listRequest = useRef(0);
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(true);
  const [uploading, setUploading] = useState(false);
  const uploadPending = useRef(false);
  const uploadInputRef = useRef<HTMLInputElement>(null);
  // Ошибка относится к чтению списка, а не к действию над файлами (FX-05).
  const [listFailed, setListFailed] = useState(false);
  // Файлы, которые не загрузились в последней пачке, — для «Повторить» (DA-134).
  const [failedUploads, setFailedUploads] = useState<File[]>([]);
  const [busy, setBusy] = useState(false);
  const [moveNeedsRefresh, setMoveNeedsRefresh] = useState(false);
  const [copiedKey, setCopiedKey] = useState('');
  const copyTimer = useRef<number | undefined>(undefined);
  const [croppingFile, setCroppingFile] = useState<MediaFile | null>(null);
  const [query, setQuery] = useState('');
  const [collection, setCollection] = useState<Collection>('all');
  const [sort, setSort] = useState<SortKey>('new');
  const [gridSize, setGridSize] = useState<'s' | 'm' | 'l'>(() => {
    try {
      const saved = localStorage.getItem('ww_admin_media_grid_size');
      if (saved === 's' || saved === 'm' || saved === 'l') return saved;
    } catch (error) {
      console.warn('[admin-media] localStorage read failed:', error);
    }
    return 'm';
  });
  const [heavyOnly, setHeavyOnly] = useState(false);

  const updateGridSize = (size: 's' | 'm' | 'l') => {
    setGridSize(size);
    try {
      localStorage.setItem('ww_admin_media_grid_size', size);
    } catch (error) {
      console.warn('[admin-media] localStorage write failed:', error);
    }
  };
  // null — «все файлы», '' — файлы вне папок, иначе имя папки.
  const [activeFolder, setActiveFolder] = useState<string | null>(null);
  useEffect(() => {
    if (target?.section !== 'media') return;
    setActiveFolder(target.folder || null);
    setQuery('');
    setCollection(target.mediaFilter === 'unused' ? 'unused' : 'all');
    setHeavyOnly(target.mediaFilter === 'heavy');
  }, [target?.nonce, target?.folder, target?.mediaFilter, target?.section]);
  const [selected, setSelected] = useState<string[]>([]);
  const [preview, setPreview] = useState<MediaFile | null>(null);
  const previewSession = useRef(0);
  const previewDialogRef = useDialogFocus<HTMLDivElement>(Boolean(preview), () => setPreview(null));
  useDialogScrollLock(Boolean(preview));
  const [dropActive, setDropActive] = useState(false);
  const dropDepth = useRef(0);
  const [altMigration, setAltMigration] = useState('');
  const [altDraft, setAltDraft] = useState('');
  const [altSaving, setAltSaving] = useState(false);
  const altSavePending = useRef(false);

  /**
   * Alt — это то, что прочитает поисковик и экранный диктор вместо картинки.
   * Подпись живёт в D1 отдельно от файла: у объектного хранилища метаданные
   * нельзя поменять на месте, пришлось бы перезаливать файл и менять ссылку.
   */
  const saveAlt = useCallback(async (file: MediaFile, alt: string) => {
    if (altSavePending.current || alt.trim() === (file.alt || '')) return;
    altSavePending.current = true;
    const session = previewSession.current;
    setAltSaving(true);
    try {
      const res = await fetch('/api/admin/media', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'X-Admin-Password': password },
        credentials: 'same-origin',
        body: JSON.stringify({ action: 'set_alt', key: file.key, alt }),
      });
      const payload = await res.json().catch(() => null) as { success?: boolean; error?: string; alt?: string; migration?: string } | null;
      if (!res.ok || !payload?.success) {
        if (payload?.migration) setAltMigration(payload.migration);
        throw new Error(payload?.error || `HTTP ${res.status}`);
      }
      const saved = payload.alt || '';
      setFiles((current) => current.map((item) => (item.key === file.key ? { ...item, alt: saved } : item)));
      setPreview((current) => current?.key === file.key ? { ...current, alt: saved } : current);
      if (session === previewSession.current) setAltDraft((current) => current === alt ? saved : current);
      notify.success(saved ? 'Подпись сохранена' : 'Подпись убрана');
    } catch (err) {
      notify.error('Не удалось сохранить подпись', err instanceof Error ? err.message : undefined);
    } finally {
      altSavePending.current = false;
      setAltSaving(false);
    }
  }, [password]);

  const load = useCallback(async (cursor?: string) => {
    const requestId = ++listRequest.current;
    setLoading(true);
    setError('');
    setListFailed(false);
    try {
      const res = await fetch(cursor ? `/api/admin/media?cursor=${encodeURIComponent(cursor)}` : '/api/admin/media', {
        headers: { 'X-Admin-Password': password },
        credentials: 'same-origin',
        cache: 'no-store',
      });
      const payload = await res.json().catch(() => null) as {
        success?: boolean; error?: string; files?: MediaFile[]; folders?: MediaFolder[]; altMigration?: string; nextCursor?: string | null;
      } | null;
      if (!res.ok || !payload?.success) throw new Error(payload?.error || `HTTP ${res.status}`);
      if (requestId !== listRequest.current) return;
      const incoming = payload.files || [];
      setFiles((current) => cursor ? [...new Map([...current, ...incoming].map((file) => [file.key, file])).values()] : incoming);
      const names = (payload.folders || []).map((folder) => folder.name);
      setFolderNames((current) => cursor ? [...new Set([...current, ...names])] : names);
      setNextCursor(payload.nextCursor || null);
      if (!cursor) setMoveNeedsRefresh(false);
      setAltMigration(payload.altMigration || '');
    } catch (err) {
      if (requestId === listRequest.current) {
        setError(err instanceof Error ? err.message : 'Не удалось загрузить список файлов');
        setListFailed(true);
      }
    } finally {
      if (requestId === listRequest.current) setLoading(false);
    }
  }, [password]);

  useEffect(() => { void load(); }, [load]);

  useEffect(() => {
    if (loading || nextCursor || error) return;
    const keys = new Set(files.map((file) => file.key));
    setSelected((current) => current.every((key) => keys.has(key)) ? current : current.filter((key) => keys.has(key)));
  }, [error, files, loading, nextCursor]);

  useEffect(() => () => window.clearTimeout(copyTimer.current), []);

  const mediaUsage = useMemo(() => {
    const usage = new Map<string, string[]>();
    files.forEach((file) => usage.set(file.key, referencesForFile(file, articles)));
    return usage;
  }, [articles, files]);

  const unfiledCount = useMemo(() => files.filter((file) => !file.folder).length, [files]);
  const folders = useMemo(() => {
    const totals = new Map(folderNames.map((name) => [name, { name, count: 0, size: 0 }]));
    for (const file of files) {
      if (!file.folder) continue;
      const folder = totals.get(file.folder) || { name: file.folder, count: 0, size: 0 };
      folder.count += 1;
      folder.size += file.size;
      totals.set(file.folder, folder);
    }
    return [...totals.values()].sort((a, b) => a.name.localeCompare(b.name, 'ru'));
  }, [files, folderNames]);
  const heavyCount = useMemo(() => files.filter((file) => (file.size || 0) >= 500 * 1024).length, [files]);

  const visibleFiles = useMemo(() => {
    const normalizedQuery = query.trim().toLowerCase();
    const filtered = files.filter((file) => {
      if (activeFolder !== null && file.folder !== activeFolder) return false;
      const isImage = file.contentType.startsWith('image/');
      const used = (mediaUsage.get(file.key) || []).length > 0;
      if (collection === 'images' && !isImage) return false;
      if (collection === 'documents' && isImage) return false;
      if (collection === 'used' && !used) return false;
      if (collection === 'unused' && used) return false;
      if (heavyOnly && (file.size || 0) < 500 * 1024) return false;
      return !normalizedQuery || `${file.name} ${file.alt || ''} ${file.contentType} ${file.folder}`.toLowerCase().includes(normalizedQuery);
    });
    return filtered.sort((a, b) => {
      if (sort === 'name') return a.name.localeCompare(b.name, 'ru');
      if (sort === 'size') return b.size - a.size;
      if (sort === 'old') return a.uploaded < b.uploaded ? -1 : 1;
      return a.uploaded < b.uploaded ? 1 : -1;
    });
  }, [activeFolder, collection, files, heavyOnly, mediaUsage, query, sort]);

  const post = useCallback(async (body: Record<string, unknown>): Promise<boolean> => {
    setBusy(true);
    setError('');
    try {
      const { response, payload } = await sendMediaAction(password, body);
      if (!response.ok || !payload?.success) throw new Error(payload?.error || `HTTP ${response.status}`);
      // Действие выполнено, но с оговоркой — например, удалённый файл успели
      // добавить в статью из соседней вкладки (DA-77).
      const warning = (payload as { warning?: unknown }).warning;
      if (typeof warning === 'string' && warning) notify.error('Проверьте публикацию', warning);
      return true;
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Действие не выполнено');
      return false;
    } finally {
      setBusy(false);
    }
  }, [password]);

  const copyUrl = async (file: MediaFile) => {
    try {
      await navigator.clipboard.writeText(file.url);
      setCopiedKey(file.key);
      window.clearTimeout(copyTimer.current);
      copyTimer.current = window.setTimeout(() => setCopiedKey(''), 1500);
    } catch {
      // Буфер обмена недоступен (нет разрешения или небезопасный контекст) —
      // показываем ссылку в своём окне, откуда её можно выделить и скопировать.
      void promptAsk({
        title: 'Скопируйте ссылку вручную',
        description: 'Браузер не дал доступ к буферу обмена. Выделите адрес и скопируйте его.',
        label: 'Ссылка на файл',
        initialValue: file.url,
        confirmLabel: 'Готово',
        cancelLabel: 'Закрыть',
      });
    }
  };

  const deleteFiles = async (targets: MediaFile[]) => {
    if (loading || busy) return;
    if (targets.length > MAX_MEDIA_DELETE_KEYS) {
      setError(`За один раз можно удалить до ${MAX_MEDIA_DELETE_KEYS} файлов. Сократите выборку.`);
      return;
    }
    const blocked = targets.filter((file) => (mediaUsage.get(file.key) || []).length > 0);
    if (blocked.length) {
      setError(`Сначала уберите ссылки на файлы. Сейчас используются ${blocked.slice(0, 3).map((file) => file.name).join(', ')}${blocked.length > 3 ? '…' : ''}`);
      return;
    }
    if (!targets.length) return;
    const label = targets.length === 1 ? `«${targets[0].name}»` : withPlural(targets.length, ['файл', 'файла', 'файлов']);
    // Окно называет файлы и предупреждает о скрытых фильтром (DA-129):
    // раньше поиск оставлял на экране один файл, а удалялись все отмеченные.
    const visibleKeys = new Set(visibleFiles.map((file) => file.key));
    const hidden = targets.filter((file) => !visibleKeys.has(file.key));
    const names = targets.slice(0, 8).map((file) => `«${file.name}»`).join(', ') + (targets.length > 8 ? ` и ещё ${targets.length - 8}` : '');
    const confirmed = await confirmAsk({
      title: `Удалить ${label}?`,
      description: `${targets.length > 1 ? `Будут удалены: ${names}. ` : ''}${hidden.length ? `${withPlural(hidden.length, ['файл', 'файла', 'файлов'])} из выбранных сейчас скрыто поиском или фильтром — ${hidden.length === 1 ? 'он тоже будет удалён' : 'они тоже будут удалены'}. ` : ''}Файлы исчезнут из хранилища без возможности восстановления.`,
      confirmLabel: 'Удалить',
      tone: 'danger',
    });
    if (!confirmed) return;
    if (await post({ action: 'delete', keys: targets.map((file) => file.key) })) {
      setFiles((current) => current.filter((item) => !targets.some((file) => file.key === item.key)));
      setSelected([]);
      notify.success(`Удалено файлов: ${targets.length}`);
    }
  };

  const moveFile = async (file: MediaFile, folder: string) => {
    if ((mediaUsage.get(file.key) || []).length > 0) {
      setError('Файл используется. При переносе ссылка на него перестанет работать.');
      return false;
    }
    if (!(await post({ action: 'move', key: file.key, folder }))) return false;
    notify.success('Файл перенесён', `«${file.name}» → ${folder ? `папка «${folder}»` : 'файлы без папки'}`);
    await load();
    return true;
  };

  const moveSelection = async (targets: MediaFile[], folder: string) => {
    if (loading || busy || moveNeedsRefresh || !targets.length) return;
    if (targets.length > MAX_MEDIA_MOVE_KEYS) {
      setError(`За один раз можно перенести до ${MAX_MEDIA_MOVE_KEYS} файлов. Сократите выборку.`);
      return;
    }
    setBusy(true);
    setError('');
    const unresolved = new Set(targets.map((file) => file.key));
    const updates = new Map<string, MediaMoveResult>();
    let refreshRequired = false;
    let pending = targets.filter((file) => file.folder !== folder && !mediaUsage.get(file.key)?.length).map((file) => file.key);
    for (const file of targets) if (file.folder === folder) unresolved.delete(file.key);
    let detail = targets.some((file) => file.folder !== folder && mediaUsage.get(file.key)?.length)
      ? 'Некоторые файлы ещё используются.' : '';
    try {
      while (pending.length) {
        const { response, payload } = await sendMediaAction(password, { action: 'move', keys: pending, folder });
        if (!response.ok) {
          detail = payload?.error || `Не удалось перенести файлы (HTTP ${response.status}).`;
          if (response.status >= 500 && payload?.code !== 'USAGE_UNAVAILABLE') {
            refreshRequired = true;
            detail += ' Обновите медиатеку перед повтором.';
          }
          break;
        }
        const { moved, failed, skipped, interrupted } = payload || {};
        if (!Array.isArray(moved) || !Array.isArray(failed) || !Array.isArray(skipped)) {
          throw new Error('Не удалось подтвердить результат переноса. Обновите медиатеку перед повтором.');
        }
        const accounted = new Set([...moved.map((item) => item.previousKey), ...failed.map((item) => item.key), ...skipped]);
        if (moved.length + failed.length + skipped.length !== pending.length
          || accounted.size !== pending.length || pending.some((key) => !accounted.has(key))
          || moved.some((item) => !item.url || typeof item.folder !== 'string')) {
          throw new Error('Не удалось подтвердить результат переноса. Обновите медиатеку перед повтором.');
        }
        for (const item of moved) {
          unresolved.delete(item.previousKey);
          if (item.moved) updates.set(item.previousKey, item);
        }
        if (interrupted) {
          refreshRequired = true;
          detail = payload?.error || 'Перенос прерван. Обновите медиатеку перед повтором.';
          break;
        }
        detail ||= failed[0]?.error || '';
        if (skipped.length >= pending.length) throw new Error('Перенос не продвинулся. Обновите медиатеку перед повтором.');
        pending = skipped;
      }
    } catch (error) {
      refreshRequired = true;
      detail = error instanceof Error && error.message.includes('Обновите медиатеку')
        ? error.message : 'Не удалось подтвердить результат переноса. Обновите медиатеку перед повтором.';
    } finally {
      if (updates.size) {
        setFiles((current) => {
          const next = new Map(current.map((file) => [file.key, file]));
          for (const file of current) {
            const item = updates.get(file.key);
            if (!item) continue;
            next.delete(file.key);
            next.set(item.key, { ...file, key: item.key, url: item.url, folder: item.folder });
          }
          return [...next.values()];
        });
      }
      setSelected([...unresolved]);
      if (refreshRequired) {
        setMoveNeedsRefresh(true);
        setError(`Подтверждено переносов: ${updates.size}. Для проверки: ${unresolved.size}. ${detail}`.trim());
      } else if (unresolved.size) setError(`Перенесено: ${updates.size}. Осталось: ${unresolved.size}. ${detail}`.trim());
      else if (updates.size) notify.success(`Перенесено файлов: ${updates.size}`);
      else notify.info('Файлы уже в этой папке');
      setBusy(false);
    }
  };

  const createFolder = async () => {
    const name = await promptAsk({
      title: 'Новая папка',
      description: 'Папка появится внутри uploads. Файлы можно будет переносить в неё после создания.',
      label: 'Название',
      placeholder: 'banners, кейсы, иконки',
      confirmLabel: 'Создать',
      maxLength: 60,
      validate: (value) => (value ? '' : 'Введите название папки'),
    });
    if (name === null) return;
    if (await post({ action: 'create_folder', name })) {
      notify.success('Папка создана');
      await load();
    }
  };

  const removeFolder = async (folder: MediaFolder) => {
    if (folder.count > 0) {
      setError('Сначала перенесите или удалите файлы из папки.');
      return;
    }
    const confirmed = await confirmAsk({
      title: `Удалить папку «${folder.name}»?`,
      description: 'Папка пуста, файлы не пострадают.',
      confirmLabel: 'Удалить',
      tone: 'danger',
    });
    if (!confirmed) return;
    if (await post({ action: 'delete_folder', name: folder.name })) {
      if (activeFolder === folder.name) setActiveFolder(null);
      notify.success('Папка удалена');
      await load();
    }
  };

  const uploadFiles = async (list: FileList | File[] | null, fromCrop = false) => {
    const items = list ? Array.from(list) : [];
    if (!items.length) return;
    if (uploadPending.current) {
      if (fromCrop) throw new Error('Дождитесь окончания текущей загрузки');
      return;
    }
    uploadPending.current = true;
    setUploading(true);
    setError('');
    setFailedUploads([]);
    let uploaded = 0;
    // Исход по каждому файлу (DA-134): после сбоя на одном остальные всё
    // равно отправляются, а в итоге названо, какой не загрузился и почему.
    const failures: Array<{ file: File; reason: string }> = [];
    try {
      let saved = 0;
      for (const original of items) {
        try {
        // Пережимаем в браузере и делаем копии под разные экраны: в хранилище
        // и посетителям уходит лёгкий WebP, а не оригинал с телефона на 8 МБ.
        const prepared = await prepareImageUpload(original);
        saved += prepared.savedBytes;
        const form = new FormData();
        appendImageUpload(form, prepared);
        const uploadId = await uploadIdFor(original);
        if (uploadId) form.append('upload_id', uploadId);
        form.append('password', password);
        if (activeFolder) form.append('folder', activeFolder);
        const res = await fetch('/api/admin/upload', {
          method: 'POST',
          headers: { 'X-Admin-Password': password },
          credentials: 'same-origin',
          body: form,
        });
        const payload = await res.json().catch(() => null) as { success?: boolean; url?: string; error?: string } | null;
        if (!res.ok || payload?.success !== true || typeof payload.url !== 'string' || !payload.url.trim()) {
          throw new Error(payload?.error || (res.ok ? 'Сервер не подтвердил загрузку файла' : `HTTP ${res.status}`));
        }
        uploaded++;
        } catch (fileError) {
          // Из окна кадрирования файл один: его ошибка уходит в окно как раньше.
          if (fromCrop) throw fileError;
          failures.push({ file: original, reason: fileError instanceof Error ? fileError.message : 'Не удалось загрузить файл' });
        }
      }
      if (failures.length) {
        if (uploaded > 0) await load();
        setFailedUploads(failures.map((item) => item.file));
        setError(`Загружено ${uploaded} из ${items.length}. Не загружены: ${failures.map((item) => `«${item.file.name}» — ${item.reason}`).join('; ')}.`);
        return;
      }
      const where = activeFolder ? `Папка «${activeFolder}»` : '';
      const lighter = saved > 0 ? `Сжатие сэкономило ${formatBytes(saved)}` : '';
      if (!fromCrop) notify.success(`Загружено файлов: ${uploaded}`, [where, lighter].filter(Boolean).join(' · ') || undefined);
      await load();
    } catch (err) {
      const message = err instanceof Error ? err.message : 'Не удалось загрузить файл';
      if (fromCrop) throw err;
      if (uploaded > 0) await load();
      setError(`Загружено ${uploaded} из ${items.length}. ${message}`);
    } finally {
      uploadPending.current = false;
      setUploading(false);
    }
  };

  const toggleSelected = (key: string) => {
    setSelected((current) => (current.includes(key) ? current.filter((item) => item !== key) : [...current, key]));
  };

  const selectedFiles = files.filter((file) => selected.includes(file.key));
  const folderOptions = [
    { value: '__none__', label: 'Без папки' },
    ...folders.map((folder) => ({ value: folder.name, label: folder.name })),
  ];

  if (loading && !files.length) return <AdminSectionSkeleton tiles={0} rows={4} />;

  // Экран «медиатека недоступна» — только когда не загрузился сам список
  // (FX-05). Ошибка загрузки файла в пустую медиатеку раньше заменяла весь
  // раздел этим экраном: пропадали кнопка загрузки и повтор.
  if (error && listFailed && !files.length) {
    return (
      <AdminPanel className="p-6 space-y-3" role="alert">
        <p className="text-sm text-[var(--adm-fg)]/75">{error}</p>
        <p className="admin-meta">Медиатека работает на продакшене, где подключено хранилище R2.</p>
        <AdminButton onClick={() => void load()} compact>
          <RefreshCw className="h-3.5 w-3.5" /> Повторить
        </AdminButton>
      </AdminPanel>
    );
  }

  return (
    <div className="admin-stack media-library">
      <AdminSectionHeading
        title="Медиатека"
        description={`${nextCursor ? 'Загружено: ' : ''}${withPlural(files.length, ['файл', 'файла', 'файлов'])} · ${withPlural(folders.length, ['папка', 'папки', 'папок'])}`}
        action={(
          <div className="admin-media-actions flex flex-wrap gap-2">
            {/* Кнопка, а не подпись к скрытому полю (DA-130): подпись нельзя
                выбрать с клавиатуры, и загрузка была доступна только мышью. */}
            <button
              type="button"
              className={`admin-button admin-button--primary cursor-pointer ${uploading ? 'pointer-events-none opacity-50' : ''}`}
              disabled={uploading}
              onClick={() => uploadInputRef.current?.click()}
            >
              <Upload className="h-3.5 w-3.5" /> {uploading ? 'Загрузка…' : 'Загрузить'}
            </button>
            <input
              ref={uploadInputRef}
              id="admin-media-upload-input"
              name="mediaFiles"
              type="file"
              accept={UPLOAD_ACCEPT}
              className="hidden"
              tabIndex={-1}
              aria-label="Выбрать файлы для загрузки"
              onChange={(event) => { void uploadFiles(event.target.files); event.target.value = ''; }}
            />
            <AdminButton onClick={() => void createFolder()} compact disabled={busy}>
              <FolderPlus className="h-3.5 w-3.5" /> Новая папка
            </AdminButton>
            <AdminButton onClick={() => void load()} compact disabled={loading || busy} aria-label="Обновить медиатеку">
              <RefreshCw className={`h-3.5 w-3.5 ${loading ? 'animate-spin' : ''}`} /> Обновить
            </AdminButton>
          </div>
        )}
      />

      {error && !preview ? (
        <div className="admin-notice admin-notice--danger" role="alert">
          {error}
          {failedUploads.length > 0 && (
            <div className="mt-2">
              <AdminButton compact disabled={uploading} onClick={() => void uploadFiles(failedUploads)}>
                <RefreshCw className="h-3.5 w-3.5" /> Повторить незагруженные ({failedUploads.length})
              </AdminButton>
            </div>
          )}
        </div>
      ) : null}
      {nextCursor && (
        <div className="admin-notice flex flex-wrap items-center gap-3">
          <span>Поиск и фильтры применяются к загруженным файлам.</span>
          <AdminButton compact disabled={loading || busy} onClick={() => void load(nextCursor)}>
            {loading ? 'Загрузка…' : 'Загрузить ещё файлы'}
          </AdminButton>
        </div>
      )}

      <div className="media-layout">
        <aside className="media-folders admin-panel" aria-label="Папки медиатеки">
          <p className="media-folders__title">Папки</p>
          <button
            type="button"
            className={activeFolder === null ? 'is-active' : ''}
            disabled={busy}
            onClick={() => { setActiveFolder(null); setSelected([]); }}
          >
            <FolderOpen aria-hidden="true" /> <span>Все файлы</span> <em>{files.length}</em>
          </button>
          <button
            type="button"
            className={activeFolder === '' ? 'is-active' : ''}
            disabled={busy}
            onClick={() => { setActiveFolder(''); setSelected([]); }}
          >
            <Folder aria-hidden="true" /> <span>Без папки</span> <em>{unfiledCount}</em>
          </button>
          {folders.map((folder) => (
            <div className="media-folders__row" key={folder.name}>
              <button
                type="button"
                className={activeFolder === folder.name ? 'is-active' : ''}
                disabled={busy}
                onClick={() => { setActiveFolder(folder.name); setSelected([]); }}
              >
                <Folder aria-hidden="true" /> <span>{folder.name}</span> <em>{folder.count}</em>
              </button>
              {folder.count === 0 && !nextCursor ? (
                <button
                  type="button"
                  className="media-folders__delete"
                  aria-label={`Удалить пустую папку ${folder.name}`}
                  title="Удалить пустую папку"
                  disabled={busy}
                  onClick={() => void removeFolder(folder)}
                >
                  <X aria-hidden="true" />
                </button>
              ) : null}
            </div>
          ))}
          <p className="admin-hint media-folders__hint">
            Новые файлы попадают в открытую папку. Перенести можно только те, что нигде не используются: у остальных изменится ссылка.
          </p>
        </aside>

        <div className="media-main">
          <AdminPanel className="media-toolbar">
            <label className="media-search">
              <Search aria-hidden="true" />
              <input
                id="admin-media-search"
                name="mediaSearch"
                value={query}
                onChange={(event) => setQuery(event.target.value)}
                placeholder="Найти файл"
                aria-label="Поиск в медиатеке"
              />
              {query ? <button type="button" aria-label="Очистить поиск" onClick={() => setQuery('')}><X aria-hidden="true" /></button> : null}
            </label>
            <div className="media-collections" role="group" aria-label="Подборки">
              {COLLECTIONS.map((item) => (
                <button
                  key={item.value}
                  type="button"
                  title={item.hint}
                  aria-pressed={collection === item.value}
                  className={collection === item.value ? 'is-active' : ''}
                  onClick={() => setCollection(item.value)}
                >
                  {item.value === 'images' ? <ImageIcon aria-hidden="true" />
                    : item.value === 'documents' ? <FileArchive aria-hidden="true" />
                    : item.value === 'unused' ? <Link2Off aria-hidden="true" />
                    : <File aria-hidden="true" />}
                  {item.label}
                </button>
              ))}
            </div>
            <div className="media-sort">
              <div className="media-grid-size-toggle" role="group" aria-label="Размер сетки">
                <button
                  type="button"
                  className={`media-grid-size-btn ${gridSize === 's' ? 'is-active' : ''}`}
                  onClick={() => updateGridSize('s')}
                  title="Мелкая сетка (S)"
                  aria-label="Мелкая сетка"
                  aria-pressed={gridSize === 's'}
                >
                  S
                </button>
                <button
                  type="button"
                  className={`media-grid-size-btn ${gridSize === 'm' ? 'is-active' : ''}`}
                  onClick={() => updateGridSize('m')}
                  title="Средняя сетка (M)"
                  aria-label="Средняя сетка"
                  aria-pressed={gridSize === 'm'}
                >
                  M
                </button>
                <button
                  type="button"
                  className={`media-grid-size-btn ${gridSize === 'l' ? 'is-active' : ''}`}
                  onClick={() => updateGridSize('l')}
                  title="Крупная сетка (L)"
                  aria-label="Крупная сетка"
                  aria-pressed={gridSize === 'l'}
                >
                  L
                </button>
              </div>
              <button
                type="button"
                className={`media-heavy-toggle ${heavyOnly ? 'is-active' : ''}`}
                onClick={() => setHeavyOnly((v) => !v)}
                title="Показать файлы тяжелее 500 КБ"
                aria-pressed={heavyOnly}
              >
                &gt; 500 КБ{heavyCount > 0 ? ` (${heavyCount})` : ''}
              </button>
              <AdminSelect
                ariaLabel="Сортировка файлов"
                value={sort}
                compact
                options={SORTS}
                onValueChange={(value) => setSort(value as SortKey)}
              />
            </div>
          </AdminPanel>

          {collection === 'unused' && visibleFiles.length > 0 && selected.length === 0 && (
            <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-blue-500/30 bg-blue-500/10 px-4 py-3 mb-4" role="status">
              <div className="text-sm text-[var(--adm-fg)]/90">
                Нигде не используются: <strong>{visibleFiles.length}</strong> {withPlural(visibleFiles.length, ['файл', 'файла', 'файлов'])} ({formatSize(visibleFiles.reduce((acc, f) => acc + (f.size || 0), 0))})
              </div>
              <div className="flex gap-2">
                <button
                  type="button"
                  className="admin-button admin-button--secondary admin-button--compact"
                  disabled={busy}
                  onClick={() => setSelected(visibleFiles.map((file) => file.key))}
                >
                  Выбрать все ({visibleFiles.length})
                </button>
                <button
                  type="button"
                  className="admin-button admin-button--danger admin-button--compact"
                  disabled={loading || busy}
                  onClick={() => void deleteFiles(visibleFiles)}
                >
                  <Trash2 aria-hidden="true" /> {nextCursor ? 'Удалить найденные' : 'Удалить все'}
                </button>
              </div>
            </div>
          )}

          {selected.length > 0 && (
            <div className="media-bulk" role="status">
              <span>Выбрано: {selected.length}</span>
              {selectedFiles.length < selected.length && <span>Догрузите файлы, чтобы продолжить.</span>}
              <AdminSelect
                ariaLabel="Перенести выбранные в папку"
                value=""
                compact
                disabled={loading || busy || moveNeedsRefresh || selectedFiles.length < selected.length}
                placeholder={busy ? 'Выполняется…' : 'Перенести в…'}
                options={folderOptions}
                onValueChange={(value) => void moveSelection(selectedFiles, value === '__none__' ? '' : value)}
              />
              <button type="button" className="admin-button admin-button--danger" disabled={loading || busy || selectedFiles.length < selected.length} onClick={() => void deleteFiles(selectedFiles)}>
                <Trash2 aria-hidden="true" /> Удалить
              </button>
              <button type="button" className="admin-button admin-button--quiet" disabled={busy} onClick={() => setSelected([])}>Снять</button>
            </div>
          )}

          <div
            className={`media-drop${dropActive ? ' is-active' : ''}`}
            onDragEnter={(event) => { event.preventDefault(); dropDepth.current += 1; setDropActive(true); }}
            onDragOver={(event) => event.preventDefault()}
            onDragLeave={() => { dropDepth.current -= 1; if (dropDepth.current <= 0) { dropDepth.current = 0; setDropActive(false); } }}
            onDrop={(event) => {
              event.preventDefault();
              dropDepth.current = 0;
              setDropActive(false);
              void uploadFiles(event.dataTransfer.files);
            }}
          >
            {files.length === 0 && !nextCursor && (
              <AdminBlank
                title="В медиатеке пока пусто"
                text="Перетащите файлы прямо сюда или нажмите «Загрузить». Картинки до 15 МБ, документы — PDF, DOCX, XLSX, PPTX и ZIP."
              />
            )}

            {files.length > 0 && visibleFiles.length === 0 && (
              <AdminBlank
                inline
                icon={<Search />}
                title="Ничего не нашлось"
                text="Измените запрос, подборку или откройте другую папку."
                actions={<button type="button" className="admin-button" onClick={() => { setQuery(''); setCollection('all'); setActiveFolder(null); setHeavyOnly(false); }}>Показать все файлы</button>}
              />
            )}

            <div className={`media-grid media-grid--${gridSize}`}>
              {visibleFiles.map((file) => {
                const isImage = file.contentType.startsWith('image/');
                const references = mediaUsage.get(file.key) || [];
                const isSelected = selected.includes(file.key);
                return (
                  <AdminPanel key={file.key} className={`admin-panel--interactive media-card${isSelected ? ' is-selected' : ''}`}>
                    <label className="media-card__check" title="Выбрать файл">
                      <input
                        name="selectedMediaFile"
                        checked={isSelected}
                        type="checkbox"
                        disabled={busy}
                        aria-label={`Выбрать ${file.name}`}
                        onChange={() => toggleSelected(file.key)}
                      />
                    </label>
                    <button
                      type="button"
                      className="media-card__preview"
                      onClick={() => {
                        previewSession.current++;
                        setPreview(file);
                        setAltDraft(file.alt || '');
                      }}
                      aria-label={`Открыть ${file.name}`}
                    >
                      {isImage
                        ? <img src={file.url} alt={file.alt || file.name} width={320} height={136} loading="lazy" decoding="async" />
                        : <FileText aria-hidden="true" />}
                      {/* Картинка без подписи невидима для поиска — помечаем прямо в сетке. */}
                      {isImage && !file.alt && !altMigration && (
                        <span className="media-card__noalt" title="Нет подписи для поисковиков — откройте файл и добавьте">без alt</span>
                      )}
                    </button>
                    <div className="media-card__body">
                      <div className="media-card__name" title={file.name}>{file.name}</div>
                      <AdminMeta className="block">
                        {formatSize(file.size)} · {formatDate(file.uploaded)}{file.folder ? ` · ${file.folder}` : ''}
                        {(file.size || 0) >= 500 * 1024 && (
                          <span className="media-card__heavy-pill" title="Файл тяжелее 500 КБ — сожмите или кадрируйте">
                            &gt;500 КБ
                          </span>
                        )}
                      </AdminMeta>
                      {references.length > 0 ? (
                        <div className="media-card__used" title={references.join(', ')}>
                          Связей · {references.length}
                        </div>
                      ) : <div className="media-card__free">Связей не найдено</div>}
                      <div className="media-card__actions">
                        {isImage && (
                          <button
                            type="button"
                            onClick={() => setCroppingFile(file)}
                            className="admin-button admin-button--compact"
                            title="Кадрировать (16:9, 1:1, 4:5)"
                            aria-label={`Кадрировать ${file.name}`}
                          >
                            <Crop className="h-3 w-3" />
                          </button>
                        )}
                        <button
                          type="button"
                          onClick={() => void copyUrl(file)}
                          className="admin-button admin-button--compact flex-1"
                          title="Скопировать ссылку для вставки в статью"
                          aria-label={`Скопировать ссылку на ${file.name}`}
                        >
                          {copiedKey === file.key
                            ? <><Check className="h-3 w-3 text-green-500" /> Готово</>
                            : <><Copy className="h-3 w-3" /> Ссылка</>}
                        </button>
                        <button
                          type="button"
                          onClick={() => void deleteFiles([file])}
                          disabled={references.length > 0 || loading || busy}
                          className="admin-button admin-button--danger w-10 p-0 disabled:cursor-not-allowed disabled:opacity-35"
                          title={references.length > 0 ? 'Сначала уберите ссылки на файл' : 'Удалить файл'}
                          aria-label={`Удалить ${file.name}`}
                        >
                          <Trash2 className="h-3 w-3" />
                        </button>
                      </div>
                    </div>
                  </AdminPanel>
                );
              })}
            </div>
          </div>
        </div>
      </div>

      {preview && (
        <AdminOverlay><div
          className="media-lightbox"
          role="dialog"
          aria-modal="true"
          aria-label={preview.name}
          onClick={() => setPreview(null)}
          onKeyDown={(event) => { if (event.key === 'Escape') setPreview(null); }}
        >
          <div ref={previewDialogRef} tabIndex={-1} className="media-lightbox__inner" onClick={(event) => event.stopPropagation()}>
            <div className="media-lightbox__head">
              <strong>{preview.name}</strong>
              <button type="button" className="admin-icon-button" aria-label="Закрыть просмотр" onClick={() => setPreview(null)}>
                <X aria-hidden="true" />
              </button>
            </div>
            {error ? <div className="admin-notice admin-notice--danger" role="alert">{error}</div> : null}
            {preview.contentType.startsWith('image/')
              ? <img src={preview.url} alt={preview.alt || preview.name} />
              : <p className="admin-muted">Предпросмотр доступен только для изображений.</p>}

            {preview.contentType.startsWith('image/') && (
              <div className="media-alt">
                <label htmlFor="media-alt-input">Подпись для поисковиков (alt)</label>
                {altMigration ? (
                  <p className="admin-notice admin-notice--warning">
                    Примените миграцию <code>{altMigration}</code> — до неё подписи негде хранить.
                  </p>
                ) : (
                  <>
                    <div className="media-alt__row">
                      <input
                        id="media-alt-input"
                        type="text"
                        maxLength={300}
                        value={altDraft}
                        placeholder="Например: график роста заявок из Meta Ads за три месяца"
                        onChange={(event) => setAltDraft(event.target.value)}
                        onKeyDown={(event) => { if (event.key === 'Enter' && !event.nativeEvent.isComposing) void saveAlt(preview, altDraft); }}
                      />
                      <button
                        type="button"
                        className="admin-button admin-button--primary"
                        disabled={altSaving || altDraft.trim() === (preview.alt || '')}
                        onClick={() => void saveAlt(preview, altDraft)}
                      >
                        {altSaving ? 'Сохраняю…' : 'Сохранить'}
                      </button>
                    </div>
                    <p className="admin-hint">
                      {/* Подпись живёт в медиатеке и в статью сама не попадает (DA-96):
                          у картинки в тексте своё описание в блоке редактора. */}
                      Опишите, что на картинке, одной фразой — для поиска по медиатеке. В статье описание картинки задаётся в редакторе статьи, в блоке «Картинка»: скопируйте фразу туда, чтобы её прочитали поисковики и экранные дикторы. {altDraft.length}/300
                    </p>
                  </>
                )}
              </div>
            )}

            <div className="media-lightbox__foot">
              <AdminMeta>{formatSize(preview.size)} · {formatDate(preview.uploaded)}{preview.folder ? ` · папка «${preview.folder}»` : ''}</AdminMeta>
              <div className="media-lightbox__actions">
                {onCreative && /^(image|video)\//.test(preview.contentType) && (
                  <button className="admin-button" type="button" disabled={busy || altSaving || altDraft.trim() !== (preview.alt || '')}
                    onClick={()=>onCreative(preview)}>Создать размещение</button>
                )}
                <AdminSelect
                  ariaLabel="Перенести файл в папку"
                  value={preview.folder || '__none__'}
                  compact
                  disabled={loading || busy || moveNeedsRefresh}
                  options={folderOptions}
                  onValueChange={(value) => {
                    const target = value === '__none__' ? '' : value;
                    if (target === preview.folder) return;
                    const session = previewSession.current;
                    void moveFile(preview, target).then((moved) => {
                      if (moved && session === previewSession.current) setPreview(null);
                    });
                  }}
                />
                {preview.contentType.startsWith('image/') && (
                  <button
                    type="button"
                    className="admin-button"
                    onClick={() => {
                      const target = preview;
                      setPreview(null);
                      setCroppingFile(target);
                    }}
                  >
                    <Crop aria-hidden="true" /> Кадрировать
                  </button>
                )}
                <button type="button" className="admin-button" onClick={() => void copyUrl(preview)}>
                  <Copy aria-hidden="true" /> Ссылка
                </button>
              </div>
            </div>
          </div>
        </div></AdminOverlay>
      )}

      <MediaCropperModal
        file={croppingFile}
        isOpen={Boolean(croppingFile)}
        onClose={() => setCroppingFile(null)}
        onSave={async (croppedFile) => {
          await uploadFiles([croppedFile], true);
        }}
      />
    </div>
  );
}
