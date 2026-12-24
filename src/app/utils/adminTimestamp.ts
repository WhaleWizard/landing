/** Stored SQLite timestamps are UTC; ISO strings may already carry Z or an explicit offset. */
export function formatAdminTimestamp(value: string): string {
  const raw = String(value || '').trim();
  if (!raw) return '—';
  const iso = raw.replace(' ', 'T');
  const date = new Date(/(?:Z|[+-]\\d{2}:?\\d{2})$/i.test(iso) ? iso : iso + 'Z');
  return Number.isNaN(date.getTime()) ? raw : date.toLocaleString('ru-RU', { timeZone: 'Asia/Tashkent' });
}
