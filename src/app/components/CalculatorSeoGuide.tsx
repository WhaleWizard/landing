import { useIsPathHiddenInNav } from '../utils/pageLocks';
import { ArrowRight, ChevronDown } from 'lucide-react';
import { Link } from 'react-router';
import AccentTitle from './AccentTitle';
import { typographText } from '../utils/typography';

export type CalculatorGuideVariant = 'budget' | 'roi';

export interface CalculatorGuideFaqItem {
  id: string;
  question: string;
  answer: string;
}

interface GuideLink {
  to: string;
  label: string;
  note: string;
}

interface GuideSection {
  title: string;
  paragraphs: string[];
  bullets?: string[];
}

interface GuideTable {
  caption: string;
  headers: string[];
  rows: string[][];
}

interface GuideConfig {
  eyebrow: string;
  titlePrefix: string;
  titleAccent: string;
  intro: string;
  sections: GuideSection[];
  table: GuideTable;
  faqs: CalculatorGuideFaqItem[];
  linksTitle: string;
  links: GuideLink[];
}

export const CALCULATOR_GUIDE_FAQS: Record<CalculatorGuideVariant, CalculatorGuideFaqItem[]> = {
  budget: [
    {
      id: 'calc-min-budget',
      question: 'С какого минимального бюджета имеет смысл запускать тест в Meta Ads и Google Ads?',
      answer: 'Тестовый бюджет зависит не от абстрактного порога, а от ожидаемой цены заявки (CPL) или покупки (CPA). Чтобы система и маркетолог получили статистически значимые выводы за 14–30 дней, бюджет должен покрывать минимум 30–50 целевых событий по каждой основной гипотезе. Для локальных услуг в Казахстане, Беларуси или Украине тест обычно стартует от $500–$1 000 в месяц, для рынков Европы, США и ОАЭ — от $1 500–$3 000 из-за более высокого CPM и цены клика.',
    },
    {
      id: 'calc-why-media-separate',
      question: 'Почему медиабюджет и ведение рекламы считаются отдельно?',
      answer: 'Медиабюджет вы оплачиваете напрямую рекламным площадкам (Meta или Google) со своей карты и полностью контролируете списания в собственном кабинете. Стоимость работы специалиста покрывает стратегию, аналитику (Pixel, Conversions API, GA4, передачу статусов CRM), подготовку и ротацию креативов, чистку запросов и ежедневный контроль экономики.',
    },
    {
      id: 'calc-forecast-scenarios',
      question: 'Зачем в калькуляторе три сценария — осторожный, базовый и сильный?',
      answer: 'До запуска рекламы ни один специалист не может гарантировать точную цену заявки. Стресс-сценарии меняют стоимость привлечения на ±20% и конверсию отдела продаж на ±15%, чтобы вы заранее увидели, выдержит ли ваша маржинальность реальные колебания аукциона и не окажется ли проект в минусе при небольшом росте CPL.',
    },
    {
      id: 'calc-google-vs-meta-start',
      question: 'Что выбрать на первый месяц при ограниченном бюджете — Google Ads или Meta Ads?',
      answer: 'Если продукт уже активно ищут в поиске (срочные услуги, B2B-подрядчики, конкретные товары), быстрее окупается поисковый Google Ads. Если спрос нужно формировать или у вас визуальный продукт, онлайн-школа, инфобизнес либо мобильное приложение, логичнее начинать с таргетированной рекламы в Instagram и Facebook (Meta Ads) и подключать второй канал после выхода первой связки в плюс.',
    },
  ],
  roi: [
    {
      id: 'roi-vs-roas',
      question: 'Почему реклама с высоким ROAS (например, 400%) всё равно может работать в убыток?',
      answer: 'ROAS делит грязную выручку только на медиабюджет и не учитывает себестоимость товара, маржу, налоги, комиссии эквайринга, возвраты, стоимость ведения рекламы и производство креативов. Например, при маржинальности 20% точка безубыточности по медиабюджету составляет ROAS 500% (5.0x), поэтому ROAS 400% на практике означает чистый убыток.',
    },
    {
      id: 'roi-vs-romi',
      question: 'В чём разница между ROMI и ROI при оценке рекламы?',
      answer: 'ROMI (Return on Marketing Investment) оценивает окупаемость именно маркетинговых вложений: медиабюджета, работы таргетолога/PPC-специалиста, креативов, сервисов аналитики и трекинга (например, MMP для приложений). ROI охватывает все инвестиции бизнеса целиком, включая аренду, разработку продукта, фонд оплаты труда команды и закупку товара.',
    },
    {
      id: 'roi-breakeven',
      question: 'Как рассчитать точку безубыточности рекламы до масштабирования?',
      answer: 'Сначала определите валовую маржу с одной сделки в деньгах (средний чек × маржинальность минус переменные комиссии и доставка). Максимально допустимая стоимость привлечения клиента (CAC) равна этой марже. Если перевести в коэффициент окупаемости медиабюджета, минимальный безубыточный ROAS = 1 ÷ маржинальность, а с учётом оплаты ведения и креативов порог сдвигается ещё выше.',
    },
    {
      id: 'roi-normal-benchmark',
      question: 'Какой ROMI считается нормальным для услуг, e-commerce, онлайн-школ и приложений?',
      answer: 'Универсальной нормы нет: проект с повторными покупками (подписочные мобильные приложения, доставка, клиники, онлайн-школы с линейкой курсов) может сознательно выходить в ноль на первой продаже и зарабатывать на LTV за 60–180 дней. Для бизнеса с разовой сделкой без повторных продаж положительный ROMI с учётом всех расходов на маркетинг обязателен уже на первом заказе.',
    },
  ],
};

const GUIDE_CONFIGS: Record<CalculatorGuideVariant, GuideConfig> = {
  budget: {
    eyebrow: 'Методика расчёта бюджета',
    titlePrefix: 'Как рассчитать бюджет на рекламу',
    titleAccent: 'в Meta Ads и Google Ads',
    intro: 'Калькулятор выше считает два независимых параметра: ориентир стоимости ведения и прогноз заявок, клиентов и окупаемости по вашим реальным цифрам бизнеса — без выдуманных «средних по рынку» показателей.',
    sections: [
      {
        title: '1. Как связаны целевой план продаж, конверсия и рекламный бюджет',
        paragraphs: [
          'Планирование бюджета всегда идёт от обратного — от экономики одной сделки к нужному числу заявок и кликов. Если сначала выбрать случайную сумму, а потом ждать результата, рекламный тест быстро останавливается до набора статистики.',
          'Базовая формула для лидогенерации (услуги, B2B, онлайн-школы): Необходимый бюджет = (План клиентов ÷ Конверсия из квалифицированного лида в продажу ÷ Доля целевых лидов) × Плановый CPL. Для e-commerce и мобильных приложений вместо CPL используется стоимость покупки, первого заказа или оформленной подписки (CPA).',
        ],
        bullets: [
          'Услуги, B2B и онлайн-школы: обязательно учитывайте долю нецелевых обращений и реальную конверсию отдела продаж — дешёвый лид при слабой квалификации часто даёт самый дорогой CAC.',
          'Интернет-магазины (e-commerce): закладывайте маржинальность, процент выкупа и возвратов, иначе рост выручки при высоком ROAS может съедать прибыль.',
          'Мобильные приложения (iOS / Android): бюджет теста должен быть достаточным, чтобы собрать объём событий после установки (регистрации, триалы, покупки) для оценки окупаемости когорт.',
        ],
      },
      {
        title: '2. Из чего складывается бюджет запуска на рынках СНГ, Европы, США и ОАЭ',
        paragraphs: [
          'Стоимость тысячи показов (CPM) и клика (CPC) кратно отличается по географии. В Казахстане, Беларуси, Украине, Узбекистане и других странах СНГ аукцион заметно дешевле, чем на русскоязычных и локальных рынках Германии, Польши, Испании, США или Дубая (ОАЭ).',
          'Поэтому в одном бюджете на первом месяце лучше запускать 1–2 приоритетных канала (например, Meta Ads на лиды или Google Поиск по горячему спросу), проверить фактические CPL и квалификацию, и только после подтверждения юнит-экономики расширять географию и форматы.',
        ],
      },
    ],
    table: {
      caption: 'Условный пример расчёта бюджета для бизнеса с чеком $150 и маржой 60% (вкладка «Прогноз»)',
      headers: ['Показатель', 'Осторожный сценарий', 'Базовый сценарий', 'Сильный сценарий'],
      rows: [
        ['Медиабюджет (30 дней)', '$1 500', '$1 500', '$1 500'],
        ['Цена заявки (CPL)', '$7,20 (+20%)', '$6,00', '$4,80 (−20%)'],
        ['Получено заявок', '208', '250', '312'],
        ['Квалификация × Продажа', '42,5% × 17%', '50% × 20%', '57,5% × 23%'],
        ['Оплаченные клиенты', '15', '25', '41'],
        ['Выручка (чек $150)', '$2 250', '$3 750', '$6 150'],
      ],
    },
    faqs: CALCULATOR_GUIDE_FAQS.budget,
    linksTitle: 'Что изучить дальше после расчёта бюджета',
    links: [
      { to: '/roi-calculator/', label: 'Калькулятор ROI, ROMI и ROAS', note: 'Проверьте фактическую окупаемость и точку безубыточности' },
      { to: '/meta-ads/', label: 'Таргетированная реклама Meta Ads', note: 'Настройка Instagram и Facebook под заявки и продажи' },
      { to: '/google-ads/', label: 'Контекстная реклама Google Ads', note: 'Поиск, Google Shopping и Performance Max под ключ' },
      { to: '/meta-apps/', label: 'Продвижение мобильных приложений', note: 'Привлечение пользователей iOS и Android с аналитикой SDK/MMP' },
      { to: '/consult/', label: 'Аудит рекламы и консультация ($70)', note: 'Разбор вашей экономики, кабинета и плана теста за 60–90 минут' },
      { to: '/online-schools/', label: 'Продвижение онлайн-школ', note: 'Посмотрите, как связать регистрации на урок и оплаты обучения' },
      { to: '/marketing-glossary/', label: 'Словарь метрик маркетинга', note: 'Формулы и ограничения CPL, CPA, CAC, ROAS, ROMI, LTV' },
    ],
  },
  roi: {
    eyebrow: 'Юнит-экономика и окупаемость',
    titlePrefix: 'Как считать ROI, ROMI и ROAS',
    titleAccent: 'без иллюзий по прибыли',
    intro: 'Главный источник ошибок в отчётах по рекламе — подмена чистой прибыли коэффициентом ROAS из рекламного кабинета. Калькулятор окупаемости выше переводит сухие цифры Meta Ads и Google Ads в реальный финансовый вклад после всех расходов.',
    sections: [
      {
        title: '1. Точные формулы расчёта ROAS, ROMI, CAC и точки безубыточности',
        paragraphs: [
          'В калькуляторе используются классические формулы управленческого маркетинга. Они позволяют одинаково честно оценивать рекламу в Instagram, Facebook, Google Поиске, Shopping, Performance Max и продвижении мобильных приложений.',
        ],
        bullets: [
          'ROAS = Выручка ÷ Медиабюджет. Показывает, сколько долларов выручки вернул каждый доллар, потраченный внутри рекламного кабинета (без учёта маржи и прочих затрат).',
          'Полные расходы на маркетинг = Медиабюджет + Ведение рекламы + Креативы + Сервисы/аналитика + Комиссии платёжных систем.',
          'Маржинальный доход = Чистая выручка (после возвратов и скидок) × Маржинальность.',
          'ROMI = (Маржинальный доход − Полные расходы на маркетинг) ÷ Полные расходы на маркетинг × 100%. Значение 0% — работа в ноль, +100% — каждый вложенный доллар вернулся и принёс ещё доллар прибыли.',
          'ROAS безубыточности = Полные расходы на маркетинг ÷ (Медиабюджет × Маржинальность). Если фактический ROAS ниже этого порога, масштабирование бюджета будет увеличивать убыток.',
        ],
      },
      {
        title: '2. Пример, когда ROAS 400% оказывается убыточным (условный расчёт)',
        paragraphs: [
          'Допустим, интернет-магазин потратил $2 000 на медиабюджет в Meta Ads и Google Shopping и получил выручку $8 000. В рекламном кабинете светится красивый ROAS 4.0x (400%). Но если маржа товаров составляет 30%, валовая прибыль равна $2 400.',
          'После вычета $2 000 медиабюджета остаётся $400 — а расходы на ведение рекламы, дизайн креативов и сервисы составили $700. Итоговый вклад после маркетинга: −$300, полный ROMI: −11,1%. Именно поэтому решения о масштабировании нельзя принимать только по колонке ROAS в кабинете.',
        ],
      },
    ],
    table: {
      caption: 'Сравнение метрик окупаемости рекламы: ROAS vs ROMI vs ROI',
      headers: ['Метрика', 'Что учитывает в числителе', 'Что учитывает в знаменателе', 'Для каких решений подходит'],
      rows: [
        ['ROAS', 'Общая выручка от рекламы', 'Только медиабюджет (Meta / Google)', 'Быстрое сравнение кампаний и креативов внутри одного канала'],
        ['ROMI', 'Маржинальная прибыль − все затраты маркетинга', 'Медиабюджет + ведение + креативы + сервисы', 'Оценка реальной окупаемости таргета, Google Ads и подрядчика'],
        ['ROI', 'Чистая прибыль бизнеса с учётом всех затрат', 'Все инвестиции (продукт, ФОТ, склад, маркетинг)', 'Финансовая оценка направления бизнеса и инвестиционных решений'],
        ['Полный CAC', '— (делитель: число новых клиентов)', 'Все расходы маркетинга (включая ведение)', 'Сравнение стоимости привлечения с маржой первой сделки и LTV'],
      ],
    },
    faqs: CALCULATOR_GUIDE_FAQS.roi,
    linksTitle: 'Полезные разделы для проверки вашей экономики',
    links: [
      { to: '/calculator/', label: 'Калькулятор рекламного бюджета', note: 'Спрогнозируйте заявки, клиентов и бюджет в трёх сценариях' },
      { to: '/consult/', label: 'Аудит рекламного кабинета ($70)', note: 'Найдём, где теряется маржа и почему расходятся цифры с CRM' },
      { to: '/meta-ads/', label: 'Таргетированная реклама Meta Ads', note: 'Оптимизация Instagram и Facebook на продажи и статусы CRM' },
      { to: '/google-ads/', label: 'Контекстная реклама Google Ads', note: 'Настройка Search, Shopping и PMax с передачей ценности покупок' },
      { to: '/cases/', label: 'Кейсы с подтверждёнными цифрами', note: 'Примеры проектов с бюджетами, CPL и ROI' },
      { to: '/online-schools/', label: 'Продвижение онлайн-школ', note: 'Посмотрите, как связать регистрации на урок и оплаты обучения' },
      { to: '/marketing-glossary/', label: 'Словарь маркетинга', note: 'Подробные определения ROAS, ROMI, LTV, CAC, CAPI и MMP' },
    ],
  },
};

// Same visible questions as the build-time FAQ schema; SPA navigation must not lose it.
export function calculatorFaqSchema(variant: CalculatorGuideVariant) {
  const base = 'https://www.whalewzrd.com/' + (variant === 'budget' ? 'calculator/' : 'roi-calculator/');
  return { '@context': 'https://schema.org', '@type': 'FAQPage', mainEntity: CALCULATOR_GUIDE_FAQS[variant].map(faq => ({
    '@type': 'Question', '@id': base + '#faq-' + faq.id, name: faq.question,
    acceptedAnswer: { '@type': 'Answer', text: faq.answer },
  })) };
}

export default function CalculatorSeoGuide({ variant }: { variant: CalculatorGuideVariant }) {
  const config = GUIDE_CONFIGS[variant];
  const hidden = useIsPathHiddenInNav();

  return (
    <section
      aria-labelledby={`calc-guide-title-${variant}`}
      className="px-4 pb-16 pt-4 sm:px-6 md:pb-24 md:pt-6"
    >
      <div className="mx-auto max-w-7xl space-y-8">
        <div className="rounded-3xl border border-border/70 bg-card/60 p-6 backdrop-blur-md sm:p-8 md:p-10">
          <p className="text-xs font-semibold uppercase tracking-[0.09em] text-primary">
            {config.eyebrow}
          </p>
          <h2
            id={`calc-guide-title-${variant}`}
            className="mt-2 text-balance text-2xl font-bold leading-tight sm:text-3xl"
          >
            <AccentTitle prefix={config.titlePrefix} accent={config.titleAccent} />
          </h2>
          <p className="mt-3 max-w-3xl text-pretty text-sm leading-relaxed text-muted-foreground sm:text-base">
            {typographText(config.intro)}
          </p>

          <div className="mt-8 grid gap-6 lg:grid-cols-2">
            {config.sections.map((section) => (
              <article
                key={section.title}
                className="rounded-2xl border border-border/60 bg-background/40 p-5 sm:p-6"
              >
                <h3 className="text-balance text-lg font-semibold leading-snug text-foreground">
                  {typographText(section.title)}
                </h3>
                <div className="mt-3 space-y-3 text-pretty text-sm leading-relaxed text-muted-foreground">
                  {section.paragraphs.map((paragraph) => (
                    <p key={paragraph.slice(0, 40)}>{typographText(paragraph)}</p>
                  ))}
                </div>
                {section.bullets && (
                  <ul className="mt-4 space-y-2.5 text-sm leading-relaxed text-muted-foreground">
                    {section.bullets.map((item) => (
                      <li key={item.slice(0, 40)} className="flex items-start gap-2.5">
                        <span className="mt-2 h-1.5 w-1.5 shrink-0 rounded-full bg-primary" aria-hidden="true" />
                        <span>{typographText(item)}</span>
                      </li>
                    ))}
                  </ul>
                )}
              </article>
            ))}
          </div>

          <div className="mt-8">
            <h3 className="mb-3 text-base font-semibold text-foreground sm:text-lg">
              {typographText(config.table.caption)}
            </h3>
            <div
              tabIndex={0}
              role="region"
              aria-label={config.table.caption}
              className="overflow-x-auto rounded-2xl border border-border/70 bg-background/45"
            >
              <table className="w-full min-w-[540px] border-collapse text-left text-xs sm:text-sm">
                <thead>
                  <tr className="border-b border-border/70 bg-primary/[0.08] text-foreground">
                    {config.table.headers.map((header) => (
                      <th key={header} scope="col" className="px-4 py-3 font-semibold">
                        {header}
                      </th>
                    ))}
                  </tr>
                </thead>
                <tbody className="divide-y divide-border/50 text-muted-foreground">
                  {config.table.rows.map((row) => (
                    <tr key={row[0]} className="hover:bg-primary/[0.03]">
                      {row.map((cell, cellIdx) => (
                        <td
                          key={`${row[0]}-${cellIdx}`}
                          className={`px-4 py-3 ${cellIdx === 0 ? 'font-medium text-foreground' : ''}`}
                        >
                          {typographText(cell)}
                        </td>
                      ))}
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
        </div>

        <div className="rounded-3xl border border-border/70 bg-card/60 p-6 backdrop-blur-md sm:p-8">
          <h2 className="text-balance text-xl font-bold sm:text-2xl">
            <AccentTitle prefix="Частые вопросы" accent="по расчёту" />
          </h2>
          <div className="mt-5 space-y-3">
            {config.faqs.map((faq) => (
              <details
                key={faq.id}
                onToggle={(event) => {
                  if (event.currentTarget.open) void import('../consent/consent').then(({ trackFaqOpen }) => trackFaqOpen(faq.question)).catch(() => {});
                }}
                className="group rounded-2xl border border-border/60 bg-background/45 transition-colors open:border-primary/40"
              >
                <summary className="flex min-h-12 cursor-pointer list-none items-center justify-between gap-4 px-5 py-3.5 text-sm font-semibold text-foreground sm:text-base">
                  <span>{typographText(faq.question)}</span>
                  <ChevronDown
                    className="h-4 w-4 shrink-0 text-primary transition-transform group-open:rotate-180"
                    aria-hidden="true"
                  />
                </summary>
                <div className="border-t border-border/40 px-5 py-4 text-pretty text-sm leading-relaxed text-muted-foreground">
                  {typographText(faq.answer)}
                </div>
              </details>
            ))}
          </div>
        </div>

        <div className="rounded-3xl border border-primary/20 bg-gradient-to-br from-primary/[0.08] via-card/60 to-accent/[0.08] p-6 sm:p-8">
          <h2 className="text-balance text-lg font-bold sm:text-xl">
            {typographText(config.linksTitle)}
          </h2>
          <div className="mt-4 grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
            {config.links.filter((item) => !hidden(item.to)).map((item) => (
              <Link
                key={item.to}
                to={item.to}
                className="group flex min-h-14 flex-col justify-between rounded-2xl border border-border/70 bg-background/50 p-4 transition-colors hover:border-primary/50 hover:bg-background/75"
              >
                <span className="flex items-center justify-between gap-2 text-sm font-semibold text-foreground group-hover:text-primary">
                  <span>{typographText(item.label)}</span>
                  <ArrowRight className="h-4 w-4 shrink-0 transition-transform group-hover:translate-x-1" aria-hidden="true" />
                </span>
                <span className="mt-1.5 text-xs leading-relaxed text-muted-foreground">
                  {typographText(item.note)}
                </span>
              </Link>
            ))}
          </div>
        </div>
      </div>
    </section>
  );
}
