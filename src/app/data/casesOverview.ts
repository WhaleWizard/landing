export interface CasesOverviewBlock {
  title: string;
  description: string;
  href: string;
  linkLabel: string;
}

export const CASES_OVERVIEW_TITLE = 'По каким направлениям и рынкам я работаю';

export const CASES_OVERVIEW_INTRO = 'Часть клиентских проектов закрыта NDA и не публикуется с названием бренда, но подход к аналитике, закупке и окупаемости един для всех направлений. Работаю удалённо с русскоязычными проектами в Казахстане, Беларуси, Украине, странах СНГ, Европе (Германия, Польша, Испания), США и ОАЭ (Дубай).';

export const CASES_OVERVIEW_BLOCKS: readonly CasesOverviewBlock[] = [
  {
    title: 'Таргетированная реклама в Instagram и Facebook (Meta Ads)',
    description: 'Запуск и ведение рекламы под квалифицированные заявки и продажи для услуг, B2B, премиум-сегмента и интернет-магазинов. Связываю Meta Pixel, Conversions API (CAPI) и статусы сделок из CRM, чтобы алгоритмы оптимизировались на покупателей, а не на дешёвые клики.',
    href: '/meta-ads/',
    linkLabel: 'Подробнее о Meta Ads',
  },
  {
    title: 'Продвижение мобильных приложений iOS и Android',
    description: 'Привлечение пользователей в подписочные приложения, сервисы доставки, онлайн-записи и мобильные игры через Meta Ads. Проверяю передачу событий через SDK, AppsFlyer или Adjust (MMP) и выстраиваю аналитику по установкам, триалам, покупкам и D7/D30/D90 ROAS.',
    href: '/meta-apps/',
    linkLabel: 'Реклама приложений',
  },
  {
    title: 'Онлайн-школы, курсы и инфобизнес',
    description: 'Таргет и поисковый трафик на вебинары, автовебинары, мини-курсы и прямые продажи образовательных продуктов. Считаю окупаемость до фактических оплат с учётом доходимости, рассрочек и возвратов, а не по цене сырой регистрации.',
    href: '/blog/targetolog-dlya-onlayn-shkol-i-infobiza-kak-okupat-trafik-v-meta-ads',
    linkLabel: 'Разбор для онлайн-школ',
  },
  {
    title: 'Контекстная реклама Google Ads и аудит кабинетов',
    description: 'Настройка Поиска, Google Shopping (Merchant Center) и Performance Max для бизнеса с горячим спросом, а также разовые консультации и аудит текущих кампаний за $70 — когда нужно найти утечки бюджета и составить план исправлений на 30 дней.',
    href: '/google-ads/',
    linkLabel: 'Настройка Google Ads',
  },
];
