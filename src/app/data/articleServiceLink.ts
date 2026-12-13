const links = {
  meta: {
    href: '/meta-ads/',
    label: 'Настройка и ведение рекламы в Instagram и Facebook',
    eyebrow: 'Настройка и ведение',
    shortLabel: 'Таргет в Instagram и Facebook',
  },
  metaApps: {
    href: '/meta-apps/',
    label: 'Продвижение мобильных приложений iOS и Android в Meta Ads',
    eyebrow: 'Реклама приложений',
    shortLabel: 'Продвижение приложений в Meta Ads',
  },
  onlineSchools: {
    href: '/online-schools/',
    label: 'Продвижение онлайн-школ и курсов в Instagram и Google Ads',
    eyebrow: 'Трафик для EdTech',
    shortLabel: 'Продвижение онлайн-школ',
  },
  google: {
    href: '/google-ads/',
    label: 'Настройка и ведение контекстной рекламы Google Ads',
    eyebrow: 'Настройка и ведение',
    shortLabel: 'Контекстная реклама Google Ads',
  },
  consult: {
    href: '/consult/',
    label: 'Заказать аудит рекламного кабинета',
    eyebrow: 'Разовый разбор · $70',
    shortLabel: 'Аудит рекламного кабинета',
  },
} as const;

export type ArticleServiceLink = (typeof links)[keyof typeof links];

const relatedBySlug = new Map<string, keyof typeof links>([
  ['kak-meta-ads-i-google-ads-sozdayut-effektivnuyu-voronku-prodazh', 'consult'],
  ['plan-zapuska-reklamy-na-30-dney-meta-ads-google-ads-pod-klyuch', 'consult'],
  ['b2b-lidogeneratsiya-cherez-google-ads-i-meta-ads-kak-poluchat-sql-a-ne-prosto-lidy', 'google'],
  ['analitika-i-atributsiya-v-2026-kak-perestat-sporit-o-lidah-i-schitat-pribyl', 'consult'],
  ['antikrizisnyy-kontrol-reklamy-chto-delat-kogda-cpa-rastet-kazhdyy-den', 'consult'],
  ['lokalnyy-biznes-i-geo-reklama-v-2026-kak-privesti-klientov-v-tochku-prodazh', 'google'],
  ['masshtabirovanie-e-commerce-v-meta-i-google-bez-poteri-rentabelnosti', 'google'],
  ['retargeting-v-2026-kak-rabotat-na-first-party-dannyh-bez-sliva-byudzheta', 'meta'],
  ['polnaya-voronka-prodazh-2026-meta-ads-google-ads-ot-pervogo-kasaniya-do-sdelki', 'consult'],
  ['google-ads-v-2026-kak-svyazka-search-performance-max-daet-stabilnyy-roi', 'google'],
  ['kak-snizit-cpa-v-meta-ads-v-2026-rabochaya-sistema-a-ne-magiya', 'meta'],
  ['prodvizhenie-premialnogo-konserzh-servisa-klienty-i-trafik-dlya-konserzh-servisa-cherez-targetirovannuyu-reklamu', 'meta'],
  ['trafik-dlya-premialnyh-nish-i-lyuks-segmenta-2-goda-raboty-i-260k-reklamnogo-byudzheta', 'meta'],
  ['reklama-mobilnyh-prilozheniy-v-meta-ads-ot-trekinga-do-okupaemyh-podpisok', 'metaApps'],
  ['targetolog-dlya-onlayn-shkol-i-infobiza-kak-okupat-trafik-v-meta-ads', 'onlineSchools'],
  ['lid-magnit-shkoly', 'onlineSchools'],
  ['vebinar-ili-mini-kurs', 'onlineSchools'],
]);

const relatedByCategory = new Map<string, keyof typeof links>([
  ['приложения', 'metaApps'],
  ['mobile apps', 'metaApps'],
  ['meta apps', 'metaApps'],
  ['реклама в instagram и facebook', 'meta'],
  ['meta ads', 'meta'],
  ['ретаргетинг', 'meta'],
  ['google ads', 'google'],
  ['ниши', 'meta'],
  ['инфобизнес', 'onlineSchools'],
  ['онлайн-школы', 'onlineSchools'],
  ['e-commerce', 'google'],
  ['b2b', 'google'],
  ['geo', 'google'],
  ['деньги и окупаемость', 'consult'],
  ['аналитика и трекинг', 'consult'],
  ['аналитика', 'consult'],
  ['crm', 'consult'],
  ['как выбрать подрядчика', 'consult'],
  ['google + meta', 'consult'],
  ['кейсы', 'meta'],
]);

export function getArticleServiceLink(slug: string, category?: string): ArticleServiceLink | undefined {
  const bySlug = relatedBySlug.get(slug);
  if (bySlug) return links[bySlug];
  const normalizedCategory = String(category || '').trim().toLowerCase();
  if (!normalizedCategory) return undefined;
  const byCategory = relatedByCategory.get(normalizedCategory);
  return byCategory ? links[byCategory] : undefined;
}
