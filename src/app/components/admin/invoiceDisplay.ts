import { monthLabel } from './caseFromClient';

/**
 * За что деньги. Абонентка — то, чем были все счета до миграции 0041, поэтому
 * она же значение по умолчанию: подписать старый счёт иначе значило бы соврать.
 */
export type InvoiceKind = 'retainer' | 'consultation' | 'audit' | 'setup' | 'other';

export const KIND_LABEL: Record<InvoiceKind, string> = {
  retainer: 'Абонентка',
  consultation: 'Консультация',
  audit: 'Аудит',
  setup: 'Настройка',
  other: 'Другое',
};

export function invoiceDescription(invoice: { kind?: string; note?: string | null; period?: string | null }, workTitle?: string) {
  const kind = invoice.kind || 'retainer';
  const label = Object.prototype.hasOwnProperty.call(KIND_LABEL, kind)
    ? KIND_LABEL[kind as InvoiceKind]
    : 'Услуга';
  const title = invoice.note || workTitle || label;
  return invoice.period ? [title, monthLabel(invoice.period)].join(' · ') : title;
}
