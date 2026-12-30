/** Итоги по контактам и платежам считаются в разных окнах одного периода. */
export interface PlacementStat {
  source: string;
  medium: string;
  campaign: string;
  content: string;
  leads: number;
  qualified: number | null;
  receipts: Array<{ currency: string; cents: number }> | null;
}

export interface ReceiptCandidate {
  paymentId: number;
  invoiceId: number;
  invoice: string;
  paidOn: string;
  currency: string;
  cents: number;
  leadId: number;
  placementId: string;
  placementRevision: number;
  revision: number;
  confirmed: boolean;
  source: string;
  title: string;
  medium: string;
  content: string;
  campaign: string;
}

export interface ReceiptBreakdown {
  ready: boolean;
  undated: number;
  totals: Array<{ currency: string; cents: number; matched: number }>;
  sources: Array<{ source: string; currency: string; cents: number }>;
  candidates: ReceiptCandidate[];
}

export interface StalledLead {
  id: number;
  name: string;
  stage: string;
  days: number;
  next: string | null;
  overdue: number;
}

export interface ResponseGroup {
  bucket: number;
  total: number;
  won: number;
  closed: number;
}

export interface ArticleEntry {
  slug: string;
  total: number;
  here: number;
  elsewhere: number;
  unknown: number;
}
