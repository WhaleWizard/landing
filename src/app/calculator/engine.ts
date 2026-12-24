export type CalculatorMode = 'forecast' | 'actual' | 'quote';
export type BusinessModel = 'leadgen' | 'ecommerce';
export type ScenarioId = 'conservative' | 'base' | 'strong';
export type ServiceGoal = 'traffic' | 'leads' | 'sales';

export type MarketingCosts = {
  mediaSpend: number;
  management: number;
  creative: number;
  tools: number;
  feesAndTax: number;
  other: number;
};

export type FinancialInput = MarketingCosts & {
  revenue: number;
  contributionMarginPct: number;
  units?: number;
  averageOrderValue?: number;
};

export type FinancialResult = {
  mediaSpend: number | null;
  marketingInvestment: number | null;
  revenue: number | null;
  contributionBeforeMarketing: number | null;
  netContributionAfterMarketing: number | null;
  roas: number | null;
  romi: number | null;
  breakEvenRevenue: number | null;
  breakEvenUnits: number | null;
  breakEvenTotalCac: number | null;
  breakEvenMediaRoas: number | null;
};

export type ForecastInput = MarketingCosts & {
  businessModel: BusinessModel;
  acquisitionCost: number;
  qualifiedLeadRatePct: number;
  closeRatePct: number;
  averageOrderValue: number;
  contributionMarginPct: number;
};

export type ForecastResult = FinancialResult & {
  id: ScenarioId;
  acquisitionCost: number;
  leads: number | null;
  customers: number | null;
};

export type QuoteInput = {
  platformCount: number;
  monthlyAdBudget: number;
  goal: ServiceGoal;
  marketCount: 1 | 2 | 3;
  tracking: 'basic' | 'advanced';
  creativeUnits: number;
  firstMonth: boolean;
};

export type QuoteLine = {
  label: string;
  value: number;
};

export type QuoteResult = {
  monthlyFee: number;
  lineItems: QuoteLine[];
  policy: 'house-v2-preview';
};

/**
 * Что за поле: денежное (и счётное) или процентное. От этого зависит, как
 * читать одиночную запятую — см. `parseNumberInput`.
 */
export type NumberInputKind = 'amount' | 'percent';

/** Сводит строку к «целая.дробная», выбросив все разделители, кроме десятичного. */
const joinDigits = (text: string, decimalSeparator: ',' | '.' | null): string => {
  if (decimalSeparator === null) return text.replace(/[.,]/g, '');
  const index = text.lastIndexOf(decimalSeparator);
  const integer = text.slice(0, index).replace(/[.,]/g, '');
  const fraction = text.slice(index + 1).replace(/[.,]/g, '');
  return `${integer || '0'}.${fraction}`;
};

/**
 * Число из того, что человек набрал или вставил в поле калькулятора.
 *
 * Суммы копируют из рекламных кабинетов как есть: «1 234,56 $» из Ads Manager,
 * «10,000.50» из англоязычного Google Ads, «$1200». Раньше всё, кроме цифр,
 * пробелов и одной запятой, превращало значение в NaN, и поле молча
 * очищалось, а «10,000» читалось как десять.
 *
 * Правила:
 * - пробелы (в том числе неразрывные), валюта и буквы отбрасываются;
 * - есть и запятая, и точка — десятичный разделитель тот, что стоит
 *   последним, остальные считаются разделителями тысяч;
 * - один и тот же разделитель несколько раз («1,000,000») — тысячи;
 * - одиночная запятая: в денежном поле ровно три цифры после неё при
 *   ненулевой целой части — тысячи («10,000» → 10000), иначе десятичная
 *   («1234,56», «0,125»); в процентном поле — всегда десятичная («2,5»);
 * - одиночная точка — десятичная, как раньше;
 * - строка без единой цифры — пусто: число выдумывать нельзя.
 */
export function parseNumberInput(value: string, kind: NumberInputKind = 'amount'): number | null {
  const raw = String(value ?? '');
  const compact = raw.replace(/[\s\u00A0$€₽]/g, '');
  const sciMatch = /^([-+\u2212\u2013]?\d+(?:[.,]\d+)?)[eE]([+-]?\d+)$/.exec(compact);
  if (sciMatch) {
    const normalizedSci = `${sciMatch[1].replace(/[\u2212\u2013]/g, '-').replace(',', '.')}e${sciMatch[2]}`;
    const parsedSci = Number(normalizedSci);
    return Number.isFinite(parsedSci) ? parsedSci : null;
  }

  const cleaned = raw.replace(/[^\d.,-]/g, '');
  if (!/\d/.test(cleaned)) return null;
  // Знак числа определяется до того, как разбор выбросит лишние символы
  // (DA-28): «−1 200 USD» с типографским минусом и бухгалтерское
  // «(1,200.00 USD)» раньше становились положительными 1 200, а ASCII «-1200» —
  // отрицательным. Теперь все три — отрицательные, и поле приводит их к нулю
  // одинаково.
  const negative = /^[\s$€₽]*[-\u2212\u2013]/.test(raw) || /^\s*\(.*\d.*\)\s*$/.test(raw.replace(/[A-Za-zА-Яа-яЁё$€₽]/g, '').trim());
  const text = cleaned.replace(/-/g, '');
  const commas = (text.match(/,/g) ?? []).length;
  const dots = (text.match(/\./g) ?? []).length;

  let decimalSeparator: ',' | '.' | null;
  if (commas > 0 && dots > 0) {
    decimalSeparator = text.lastIndexOf(',') > text.lastIndexOf('.') ? ',' : '.';
  } else if (commas > 1 || dots > 1) {
    decimalSeparator = null;
  } else if (commas === 1) {
    const [integer, fraction] = text.split(',');
    const looksLikeThousands = kind === 'amount'
      && fraction.length === 3
      && integer.length > 0
      && Number(integer) !== 0;
    decimalSeparator = looksLikeThousands ? null : ',';
  } else if (dots === 1) {
    decimalSeparator = '.';
  } else {
    decimalSeparator = null;
  }

  const parsed = Number(joinDigits(text, decimalSeparator));
  if (!Number.isFinite(parsed)) return null;
  return negative ? -parsed : parsed;
}

const safeDivide = (numerator: number, denominator: number) => (
  Number.isFinite(numerator) && Number.isFinite(denominator) && denominator > 0
    ? finiteOrNull(numerator / denominator)
    : null
);

const nonNegative = (value: number) => (
  Number.isFinite(value) && value > 0 ? value : 0
);

const nonNegativeOrOverflow = (value: number): number | null => {
  if (value === Infinity) return null;
  return Number.isFinite(value) && value > 0 ? value : 0;
};

const finiteOrNull = (value: number): number | null => (
  Number.isFinite(value) ? value : null
);

const clampRate = (value: number) => Math.min(100, Math.max(0, nonNegative(value)));

export function calculateFinancials(input: FinancialInput): FinancialResult {
  const mediaSpend = nonNegativeOrOverflow(input.mediaSpend);
  const costParts = [
    mediaSpend,
    nonNegativeOrOverflow(input.management),
    nonNegativeOrOverflow(input.creative),
    nonNegativeOrOverflow(input.tools),
    nonNegativeOrOverflow(input.feesAndTax),
    nonNegativeOrOverflow(input.other),
  ];
  const rawInvestment = costParts.some((part) => part === null)
    ? Infinity
    : costParts.reduce<number>((sum, value) => sum + (value as number), 0);
  const marketingInvestment = finiteOrNull(rawInvestment);
  const revenue = nonNegativeOrOverflow(input.revenue);
  const marginRate = clampRate(input.contributionMarginPct) / 100;
  const contributionBeforeMarketing = revenue !== null ? finiteOrNull(revenue * marginRate) : null;
  const netContributionAfterMarketing = contributionBeforeMarketing !== null && marketingInvestment !== null
    ? finiteOrNull(contributionBeforeMarketing - marketingInvestment)
    : null;
  const roas = revenue !== null && mediaSpend !== null ? safeDivide(revenue, mediaSpend) : null;
  const romi = netContributionAfterMarketing !== null && marketingInvestment !== null
    ? safeDivide(netContributionAfterMarketing, marketingInvestment)
    : null;
  const breakEvenRevenue = marketingInvestment !== null && marginRate > 0
    ? finiteOrNull(marketingInvestment / marginRate)
    : null;
  const averageOrderValue = nonNegative(input.averageOrderValue ?? 0);
  const breakEvenUnits = breakEvenRevenue !== null && averageOrderValue > 0
    ? finiteOrNull(breakEvenRevenue / averageOrderValue)
    : null;
  const breakEvenTotalCac = averageOrderValue > 0 && marginRate > 0
    ? finiteOrNull(averageOrderValue * marginRate)
    : null;
  const breakEvenMediaRoas = mediaSpend !== null && mediaSpend > 0 && marketingInvestment !== null && marginRate > 0
    ? safeDivide(marketingInvestment, mediaSpend * marginRate)
    : null;

  return {
    mediaSpend,
    marketingInvestment,
    revenue,
    contributionBeforeMarketing,
    netContributionAfterMarketing,
    roas,
    romi,
    breakEvenRevenue,
    breakEvenUnits,
    breakEvenTotalCac,
    breakEvenMediaRoas,
  };
}

const scenarioRules: Array<{
  id: ScenarioId;
  costFactor: number;
  rateFactor: number;
}> = [
  { id: 'conservative', costFactor: 1.2, rateFactor: 0.85 },
  { id: 'base', costFactor: 1, rateFactor: 1 },
  { id: 'strong', costFactor: 0.8, rateFactor: 1.15 },
];

export function calculateForecast(input: ForecastInput): ForecastResult[] {
  const acquisitionCost = nonNegative(input.acquisitionCost);
  const mediaSpend = nonNegativeOrOverflow(input.mediaSpend);
  const averageOrderValue = nonNegativeOrOverflow(input.averageOrderValue);

  return scenarioRules.map(({ id, costFactor, rateFactor }) => {
    const scenarioAcquisitionCost = finiteOrNull(acquisitionCost * costFactor) ?? 0;
    const rawAcquired = scenarioAcquisitionCost > 0
      ? (mediaSpend !== null ? mediaSpend / scenarioAcquisitionCost : Infinity)
      : 0;
    const acquired = finiteOrNull(rawAcquired);
    const qualifiedRate = clampRate(input.qualifiedLeadRatePct * rateFactor) / 100;
    const closeRate = clampRate(input.closeRatePct * rateFactor) / 100;
    const leads = input.businessModel === 'leadgen' ? acquired : null;
    const rawCustomers = input.businessModel === 'leadgen'
      ? (acquired !== null ? acquired * qualifiedRate * closeRate : Infinity)
      : (acquired ?? Infinity);
    const customers = finiteOrNull(rawCustomers);
    const rawRevenue = customers !== null && averageOrderValue !== null
      ? customers * averageOrderValue
      : Infinity;
    const financials = calculateFinancials({
      ...input,
      revenue: Number.isFinite(rawRevenue) ? rawRevenue : Infinity,
      units: customers ?? undefined,
      averageOrderValue: averageOrderValue ?? undefined,
    });

    return {
      ...financials,
      id,
      acquisitionCost: scenarioAcquisitionCost,
      leads,
      customers,
    };
  });
}

const roundToTen = (value: number) => Math.round(value / 10) * 10;
const MAX_QUOTE_CREATIVE_UNITS = 200;
const MAX_QUOTE_BUDGET = 1_000_000_000;

export function calculateQuote(input: QuoteInput): QuoteResult {
  const lineItems: QuoteLine[] = [];
  const rawPlatform = Number.isFinite(input.platformCount) ? Math.round(input.platformCount) : 1;
  const platformCount = Math.max(1, Math.min(2, rawPlatform));
  const basePlatformFee = 600 + (platformCount - 1) * 300;
  lineItems.push({
    label: platformCount === 1 ? 'Одна рекламная система' : 'Две рекламные системы',
    value: basePlatformFee,
  });

  if (input.goal !== 'traffic') {
    lineItems.push({ label: 'Оптимизация по заявкам или продажам', value: 200 });
  }

  const budget = Math.min(MAX_QUOTE_BUDGET, nonNegative(input.monthlyAdBudget));
  const middleBand = Math.max(0, Math.min(budget, 10_000) - 5_000);
  const upperBand = Math.max(0, budget - 10_000);
  const spendSurcharge = roundToTen(middleBand * 0.04 + upperBand * 0.03);
  if (spendSurcharge > 0) {
    lineItems.push({ label: 'Нагрузка по рекламному бюджету', value: spendSurcharge });
  }

  const marketSurcharge = input.marketCount === 1 ? 0 : input.marketCount === 2 ? 150 : 300;
  if (marketSurcharge > 0) {
    lineItems.push({
      label: input.marketCount === 2 ? 'Два рынка или языка' : 'Три и более рынков или языков',
      value: marketSurcharge,
    });
  }

  if (input.tracking === 'advanced') {
    lineItems.push({ label: 'CRM, offline events, CAPI или MMP', value: 250 });
  }

  const includedCreativeUnits = 4;
  const rawCreatives = Number.isFinite(input.creativeUnits) ? Math.round(input.creativeUnits) : includedCreativeUnits;
  const boundedCreatives = Math.min(MAX_QUOTE_CREATIVE_UNITS, Math.max(0, rawCreatives));
  const additionalCreativeUnits = Math.max(0, boundedCreatives - includedCreativeUnits);
  const creativeSurcharge = roundToTen(additionalCreativeUnits * 25);
  if (creativeSurcharge > 0) {
    lineItems.push({
      label: `Дополнительные креативные единицы: ${additionalCreativeUnits}`,
      value: creativeSurcharge,
    });
  }

  if (input.firstMonth) {
    lineItems.push({ label: 'Первичная сборка и запуск', value: 200 });
  }

  return {
    monthlyFee: lineItems.reduce((sum, item) => sum + item.value, 0),
    lineItems,
    policy: 'house-v2-preview',
  };
}
