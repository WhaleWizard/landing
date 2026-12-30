export interface Placement {
  id: string;
  scope: 'own' | 'project';
  work_id: number | null;
  asset_url: string;
  title: string;
  version: string;
  source: string;
  medium: string;
  campaign: string;
  content: string;
  landing: string;
  revision: number;
  archived: number;
}
export interface AdDay {
  placement_id: string;
  day: string;
  impressions: number;
  clicks: number;
  spend_cents: number | null;
  currency: string;
  revision: number;
}
export interface Experiment {
  id: string;
  day: string;
  title: string;
  context: string;
  decision: string;
  revision: number;
}
export type ExperimentResult = Experiment & { before: number; after: number | null; overlaps: number };
export interface CreativeData {
  entries: Placement[];
  projects: { id: number; title: string; client: string }[];
  metrics: AdDay[];
  today: string;
}
export interface DirectoryEntry {
  kind: 'client' | 'project' | 'invoice';
  id: number;
  client_id: number | null;
  name: string;
  detail: string;
}
export type Tags = Pick<Placement, 'source'|'medium'|'campaign'|'content'>;
export const tagFields = ['source','medium','campaign','content'] as const;

export function cleanLink(value: string, own = false) {
  if (!value || value.length > 800 || /[\s\\]/.test(value)) return '';
  try {
    const url = new URL(value, 'https://www.whalewzrd.com');
    if ((!value.startsWith('/') && !/^https:\/\//i.test(value)) || value.startsWith('//') ||
        url.protocol !== 'https:' || url.username || url.password || url.port ||
        (own && !['whalewzrd.com','www.whalewzrd.com'].includes(url.hostname))) return '';
    return url.href;
  } catch { return ''; }
}
export function placementLink(p: Tags & Pick<Placement,'landing'|'scope'>) {
  const link = cleanLink(p.landing, p.scope === 'own');
  if (!link || tagFields.some(key=>!p[key].trim())) return '';
  const url = new URL(link);
  for (const key of tagFields) url.searchParams.set('utm_' + key, p[key].trim());
  return url.href;
}
export function sameTags(a: Tags,b: Tags) {
  return tagFields.every(key => a[key] === b[key]);
}
export function adTotals(rows: AdDay[]) {
  if (!rows.length) return null;
  const clicks = rows.reduce((sum,r)=>sum+r.clicks,0);
  const impressions = rows.reduce((sum,r)=>sum+r.impressions,0);
  const complete = rows.every(r=>r.currency===rows[0].currency && r.spend_cents !== null);
  const cents = complete ? rows.reduce((sum,r)=>sum+(r.spend_cents ?? 0),0) : null;
  return { clicks, impressions, cents, currency: rows[0].currency, days: rows.length };
}
