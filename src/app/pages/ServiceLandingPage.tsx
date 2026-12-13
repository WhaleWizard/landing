import { lazy, Suspense, useEffect, useRef, useState, startTransition, type CSSProperties, type ReactNode } from 'react';
import { Link, useLocation, useNavigationType } from 'react-router';
import { BarChart3, Briefcase, CheckCircle2, Search, ShoppingCart, Sparkles, Target, TrendingUp, Users, Zap } from 'lucide-react';
import Navbar from '../components/Navbar';
import type { HeroContent } from '../components/Hero';
import SEO from '../components/SEO';
import type { ServicesContent } from '../components/Services';
import type { CasesContent } from '../components/Cases';
import type { CallToActionContent } from '../components/CallToAction';
import type { TestimonialsContent } from '../components/Testimonials';
import useServiceContent from '../hooks/useServiceContent';
import { applyLandingLayout, normalizeLandingSections, type LandingLayout } from '../data/landingLayout';
import { LandingVisibility } from '../hooks/useLandingVisibility';
import { useAmbientVisibility } from '../components/hooks/useAmbientVisibility';
import { onUserScrollIntent } from '../utils/scrollRestoration';
import { preloadable } from '../utils/preloadable';
import { memoizedImport } from '../utils/memoizedImport';
import { useWarmSections } from '../utils/sectionWarmup';
import { hasGeneratedFirstScreen } from '../utils/firstScreen';
import { isBotUserAgent } from '../utils/isBotUserAgent';
import { serviceSearchContent } from '../data/serviceSearchContent';
import SectionErrorBoundary from '../components/SectionErrorBoundary';
import { loadHero, loadConsultStudioHero, loadMetaAdsEditorialHero } from '../utils/heroPreload';
import {
  managedBodyClasses,
  managedBodyStyle,
  managedTitleClasses,
  managedTitleStyle,
  useManagedTitleFit,
  type ContentTypography,
  withMobileTitleLines,
} from '../utils/contentTypography';
import AccentTitle from '../components/AccentTitle';
import '../../styles/service-practice.css';

const loadServices = memoizedImport(() => import('../components/Services'));
const Services = lazy(loadServices);
const loadCases = memoizedImport(() => import('../components/Cases'));
const Cases = lazy(loadCases);
const loadCallToAction = memoizedImport(() => import('../components/CallToAction'));
const CallToAction = lazy(loadCallToAction);
const loadTestimonials = memoizedImport(() => import('../components/Testimonials'));
const Testimonials = lazy(loadTestimonials);
const loadLandingForm = memoizedImport(() => import('../components/LandingForm'));
const LandingForm = lazy(loadLandingForm);
const loadFooter = memoizedImport(() => import('../components/Footer'));
const Footer = lazy(loadFooter);

const SERVICE_SECTION_LOADERS = [
  loadServices,
  loadCases,
  loadCallToAction,
  loadTestimonials,
  loadLandingForm,
  loadFooter,
];
const Hero = preloadable(loadHero);
const ConsultStudioHero = preloadable(loadConsultStudioHero);
// Отдельным чанком, как и остальные хиро услуг: статический импорт клал его в
// общий модуль лендингов, и Google Ads, консультация и Meta Apps скачивали код
// чужого первого экрана. Для Meta Ads он подгружается параллельно страницей.
const MetaAdsEditorialHero = preloadable(loadMetaAdsEditorialHero);

export type ServiceType = 'meta-ads' | 'google-ads' | 'consult' | 'meta-apps' | 'online-schools';

type LandingTheme = {
  primary: string;
  accent: string;
  secondary: string;
  orbFrom: string;
  orbTo: string;
  badgeClassName: string;
  sparkleClassName: string;
  labelClassName: string;
  titleGradientClassName: string;
  checkGradientClassName: string;
  shadowClassName: string;
};

type ServiceLandingPageProps = {
  service: ServiceType;
  seo: {
    title: string;
    description: string;
    url: string;
  };
  hero: HeroContent;
  services: ServicesContent;
  cases: CasesContent;
  cta: CallToActionContent;
  contact: {
    badge: string;
    titlePrefix: string;
    titleAccent: string;
    description: string;
    bullets: string[];
    typography?: ContentTypography;
  };
  theme: LandingTheme;
};

const themes: Record<ServiceType, LandingTheme> = {
  'meta-ads': {
    // Mirrored 1:1 from meta-apps by request.
    primary: '#4F7DFF',
    accent: '#B04DFF',
    secondary: '#FF7AB6',
    orbFrom: 'rgba(79, 125, 255, 0.22)',
    orbTo: 'rgba(255, 122, 182, 0.18)',
    badgeClassName: 'bg-[#4F7DFF]/10 border-[#4F7DFF]/20',
    sparkleClassName: 'text-[#4F7DFF]',
    // Подпись на синей плашке светлее самого синего (DA-21): #4F7DFF давал 3,7:1.
    labelClassName: 'text-[#7F9CFF]',
    titleGradientClassName: 'from-[#4F7DFF] via-[#B04DFF] to-[#FF7AB6]',
    checkGradientClassName: 'from-[#4F7DFF] to-[#B04DFF]',
    shadowClassName: 'shadow-[#4F7DFF]/20',
  },
  'google-ads': {
    primary: '#4285F4',
    accent: '#34A853',
    secondary: '#FBBC04',
    orbFrom: 'rgba(66, 133, 244, 0.22)',
    orbTo: 'rgba(52, 168, 83, 0.2)',
    badgeClassName: 'bg-[#4285F4]/10 border-[#4285F4]/20',
    sparkleClassName: 'text-[#4285F4]',
    labelClassName: 'text-[#6FA1F7]',
    titleGradientClassName: 'from-[#4285F4] via-[#34A853] to-[#FBBC04]',
    checkGradientClassName: 'from-[#4285F4] to-[#34A853]',
    shadowClassName: 'shadow-[#4285F4]/20',
  },
  'meta-apps': {
    primary: '#4F7DFF',
    accent: '#B04DFF',
    secondary: '#FF7AB6',
    orbFrom: 'rgba(79, 125, 255, 0.22)',
    orbTo: 'rgba(255, 122, 182, 0.18)',
    badgeClassName: 'bg-[#4F7DFF]/10 border-[#4F7DFF]/20',
    sparkleClassName: 'text-[#4F7DFF]',
    // Подпись на синей плашке светлее самого синего (DA-21): #4F7DFF давал 3,7:1.
    labelClassName: 'text-[#7F9CFF]',
    titleGradientClassName: 'from-[#4F7DFF] via-[#B04DFF] to-[#FF7AB6]',
    checkGradientClassName: 'from-[#4F7DFF] to-[#B04DFF]',
    shadowClassName: 'shadow-[#4F7DFF]/20',
  },
  'online-schools': {
    primary: '#6366F1',
    accent: '#A855F7',
    secondary: '#EC4899',
    orbFrom: 'rgba(99, 102, 241, 0.22)',
    orbTo: 'rgba(236, 72, 153, 0.18)',
    badgeClassName: 'bg-[#6366F1]/10 border-[#6366F1]/20',
    sparkleClassName: 'text-[#818CF8]',
    labelClassName: 'text-[#9CA8FF]',
    titleGradientClassName: 'from-[#6366F1] via-[#A855F7] to-[#EC4899]',
    checkGradientClassName: 'from-[#6366F1] to-[#A855F7]',
    shadowClassName: 'shadow-[#6366F1]/20',
  },
  consult: {
    primary: '#8B5CF6',
    accent: '#6366F1',
    secondary: '#3B82F6',
    orbFrom: 'rgba(139, 92, 246, 0.22)',
    orbTo: 'rgba(59, 130, 246, 0.2)',
    badgeClassName: 'bg-primary/10 border-primary/20',
    sparkleClassName: 'text-primary',
    labelClassName: 'text-primary-text',
    titleGradientClassName: 'from-primary via-accent to-secondary',
    checkGradientClassName: 'from-primary to-accent',
    shadowClassName: 'shadow-primary/20',
  },
};

const CASE_IMAGES = {
  concierge: '/images/case-concierge.jpg',
  ecommerce: '/images/case-ecommerce.jpg',
  info: '/images/case-infobusiness.jpg',
  b2c: '/images/case-b2c.jpg',
};

const META_ADS_CASE_IMAGES = {
  concierge: '/images/meta-ads-case-concierge-v2.webp',
  ecommerce: '/images/meta-ads-case-ecommerce-v2.webp',
  education: '/images/meta-ads-case-education-v2.webp',
  b2c: '/images/meta-ads-case-b2c-services-v2.webp',
};

export const META_APPS_TESTIMONIAL_CONTENT: TestimonialsContent = {
  badge: 'Отзывы о работе',
  titlePrefix: 'Клиенты ценят',
  titleAccent: 'понятные решения по цифрам',
  description: 'В отзывах чаще всего повторяются три вещи: погружаюсь в продукт, быстро реагирую на изменения и объясняю, что происходит с рекламой и бюджетом.',
};

export const pageConfigs: Record<ServiceType, Omit<ServiceLandingPageProps, 'service' | 'theme'>> = {
  'meta-ads': {
    seo: {
      title: 'Таргетированная реклама Instagram и Facebook',
      description: 'Таргетолог Meta Ads: настройка и ведение рекламы в Instagram и Facebook под заявки и продажи. Оффер, креативы, Pixel, Conversions API и CRM. Удалённо по всему миру.',
      url: '/meta-ads/',
    },
    hero: {
      badge: 'Таргетолог Meta Ads · Instagram и Facebook',
      titlePrefix: 'Реклама в Instagram и Facebook:',
      titleAccent: 'клиенты, а не лиды',
      titleLines: [
        { text: 'Реклама в Instagram и Facebook:' },
        { text: 'клиенты, а не лиды', tone: 'accent' },
        { text: 'таргет с оптимизацией на заявки и продажи, а не на клики', tone: 'supporting' },
      ],
      paragraphs: [
        'Настраиваю и веду таргет в Instagram и Facebook: оффер, креативы, аудитории, ретаргетинг. Первые заявки — уже в период теста.',
        'Подключаю Pixel, CAPI и продажи из CRM, чтобы Meta училась на покупателях, а бюджет уходил в кампании, которые приводят клиентов.',
      ],
      primaryButton: 'Разобрать рекламу',
      secondaryButton: 'Перейти к кейсам',
      stats: [
        { value: 'Pixel', label: 'что делают люди на сайте' },
        { value: 'CAPI', label: 'продажи уходят в Meta' },
        { value: 'CRM', label: 'видно, кто купил' },
      ],
    },
    services: {
      badge: 'Что входит в работу',
      titlePrefix: 'От оффера и креативов',
      titleAccent: 'до данных о продажах',
      description: 'Собираю рекламу как одну систему: оффер, креатив, посадочную, события и обратную связь из CRM. Каждая часть должна помогать получить не просто лид, а клиента.',
      cards: [
        {
          icon: Target,
          title: 'Оффер и план тестов',
          description: 'Проверяю, понятно ли человеку, что вы предлагаете и почему стоит оставить заявку. На этой основе собираю гипотезы по сегментам, офферу и посадочной.',
          features: ['Оффер', 'Сегменты', 'Посадочная', 'План тестов'],
          gradient: 'from-primary to-accent',
        },
        {
          icon: Zap,
          title: 'Креативы и подача',
          description: 'Готовлю сценарии для Reels, Stories и ленты. У каждого материала одна задача: показать пользу, снять конкретное возражение или привести к следующему шагу.',
          features: ['Сценарии', 'Видео и статика', 'Reels / Stories', 'Разбор тестов'],
          gradient: 'from-accent to-secondary',
        },
        {
          icon: BarChart3,
          title: 'Pixel, CAPI и CRM',
          description: 'Проверяю, что браузерные и серверные события не дублируются. При наличии CRM возвращаю статусы заявок, чтобы видеть, какие кампании приводят клиентов.',
          features: ['Meta Pixel', 'Conversions API', 'Дедупликация', 'Статусы лидов'],
          platform: 'meta',
          gradient: 'from-secondary to-primary',
        },
        {
          icon: TrendingUp,
          title: 'Запуск и управление',
          description: 'Сравниваю кампании не только по CPL. Бюджет получает то, что приводит квалифицированные заявки, клиентов или покупки.',
          features: ['Advantage+', 'Бюджет', 'Качество лидов', 'Отчёт и решения'],
          gradient: 'from-primary via-accent to-secondary',
        },
      ],
      detailed: {
        title: 'Как строится работа',
        button: 'Обсудить проект',
        sections: [
          {
            title: '1. ЦЕЛЬ И ДИАГНОСТИКА',
            icon: Target,
            text: 'Сначала фиксируем бизнес-результат: квалифицированная заявка, запись или продажа. Проверяю кабинет, посадочную, события и данные CRM.\n\n• Где теряется конверсия\n• Как считается допустимая стоимость результата\n• Какие ограничения есть по географии и продукту\n• Какие гипотезы проверяем первыми\n\nПосле разбора остаются целевые метрики и понятный план первого теста.',
          },
          {
            title: '2. СОБЫТИЯ И ОБРАТНАЯ СВЯЗЬ',
            icon: BarChart3,
            text: 'Проверяю, что Meta получает нужные события и не считает одно действие дважды.\n\n• Meta Pixel и Conversions API\n• Общий event_id и дедупликация\n• UTM и источник в CRM\n• Статусы квалификации и продажи — если система и согласия это позволяют\n\nФиксирую карту событий и список исправлений для аналитики.',
          },
          {
            title: '3. КРЕАТИВЫ И ЗАПУСК',
            icon: Zap,
            text: 'Собираю несколько разных рекламных подач, а не десятки случайных объявлений.\n\n• Польза продукта и ключевое возражение\n• Вертикальные версии для Reels и Stories\n• Лента, формы или сообщения — по задаче\n• Отдельная гипотеза и метрика для каждого теста\n\nТак у каждого креатива есть понятная роль и критерий решения.',
          },
          {
            title: '4. РЕШЕНИЯ ПО ДАННЫМ',
            icon: TrendingUp,
            text: 'Не меняю кампании ради активности. Жду достаточный объём данных и принимаю решение по стоимости и качеству результата.\n\n• Что остановить\n• Что оставить и доработать\n• Какой новый тест запустить\n• Когда бюджет можно увеличивать\n\nВ отчёте показываю выводы, принятое решение и следующий шаг.',
          },
        ],
      },
    },
    cases: {
      badge: 'Опубликованные кейсы',
      titlePrefix: 'Кейсы с лучшими',
      titleAccent: 'результатами',
      description: 'В карточках собраны краткие итоги проектов из разных ниш. Подробные разборы доступны в разделе кейсов.',
      items: [
        {
          title: 'Премиум-консьерж: лиды по качеству, а не по CPL',
          category: 'Премиум-сервисы · Meta Ads',
          description: 'За четыре года связали рекламу со статусами из CRM и оптимизировали кампании на платёжеспособные обращения, а не на минимальную цену формы.',
          image: META_ADS_CASE_IMAGES.concierge,
          stats: [
            { label: 'Срок', value: '4 года' },
            { label: 'Лиды', value: '65 000+' },
            { label: 'Бюджет', value: '$1 млн+' },
          ],
        },
        {
          title: 'E-commerce: продажи по маржинальной экономике',
          category: 'Интернет-магазин · Google + Meta',
          description: 'Search и Shopping собирали горячий спрос, Meta возвращала аудиторию; решения принимались по покупкам и ROI с учётом маржи.',
          image: META_ADS_CASE_IMAGES.ecommerce,
          stats: [
            { label: 'В корзину', value: '120 000+' },
            { label: 'Покупки', value: '30 000+' },
            { label: 'ROI', value: '210%' },
          ],
        },
        {
          title: 'Онлайн-образование: воронка до оплаты',
          category: 'Инфопродукты · Google + Meta',
          description: 'Вели русскоязычные кампании в нескольких регионах и считали результат по фактическим оплатам, а не по количеству дешёвых регистраций.',
          image: META_ADS_CASE_IMAGES.education,
          stats: [
            { label: 'Бюджет', value: '$600k+' },
            { label: 'CPL', value: 'до $5' },
            { label: 'ROI', value: '180%' },
          ],
        },
        {
          title: 'B2C-услуги: повторяемая система локального спроса',
          category: 'Сводный кейс · B2C',
          description: 'Сводный опыт по салонам, клиникам, фитнесу и обучению: локальный спрос, ясный оффер и быстрая обработка заявок.',
          image: META_ADS_CASE_IMAGES.b2c,
          stats: [
            { label: 'Проектов', value: '50+' },
            { label: 'CPL', value: 'до $25' },
            { label: 'ROI', value: 'до 300%' },
          ],
        },
      ],
    },
    cta: {
      badge: 'Разбор Meta Ads',
      title: 'Где ваша реклама теряет деньги?',
      description: 'Разберу кампании, события и путь заявки до продажи. Скажу, что исправить сразу, что проверить тестом, а что пока не трогать.',
      button: 'Запросить разбор',
    },
    contact: {
      badge: 'Первичный разбор',
      titlePrefix: 'Разберём вашу рекламу',
      titleAccent: 'по цифрам',
      description: 'Оставьте ссылку на сайт, контакты и диапазон бюджета. Посмотрю кабинет и кампании, если реклама уже идёт, и отвечу, что бы я исправил в первую очередь.',
      bullets: [
        'Какая цена заявки сходится с экономикой',
        'Что происходит с заявкой после формы',
        'Какие данные о продажах получает Meta',
        'Какой тест запустить первым',
      ],
    },
  },
  'google-ads': {
    seo: {
      title: 'Настройка контекстной рекламы Google Ads',
      description: 'Специалист по Google Ads: настройка контекстной рекламы под ключ для B2B, услуг и e-commerce — Search, Shopping и Performance Max. Аналитика GA4, Enhanced Conversions и CRM. Удалённо по всему миру.',
      url: '/google-ads/',
    },
    hero: {
      badge: 'Специалист по\u00A0Google Ads ·\u00A0настройка и\u00A0ведение',
      titlePrefix: 'Реклама\u00A0в\u00A0Google:',
      titleAccent: 'клиенты, которые уже\u00A0ищут\u00A0вас',
      paragraphs: [
        'Настраиваю Search, Shopping и\u00A0Performance Max под\u00A0запросы, по\u00A0которым покупают,\u00A0— без\u00A0мусорных кликов и\u00A0бюджета, потраченного\u00A0впустую.',
        'Перед\u00A0стартом считаю спрос и\u00A0допустимую цену заявки: если\u00A0для\u00A0нормального теста их не\u00A0хватает, скажу\u00A0заранее. Конверсии настраиваю так,\u00A0чтобы Google видел продажи, а\u00A0не\u00A0просто\u00A0клики.',
      ],
      primaryButton: 'Оценить спрос',
      secondaryButton: 'Примеры проектов',
      stats: [
        { value: 'Search', label: 'клиенты из\u00A0поиска' },
        { value: 'PMax', label: 'товары и\u00A0охват' },
        { value: 'CRM', label: 'продажи видны\u00A0Google' },
      ],
    },
    services: {
      badge: 'Что входит в работу',
      titlePrefix: 'Что именно\u00A0я',
      titleAccent: 'настраиваю\u00A0и\u00A0веду',
      description: 'Формат кампаний выбираю после проверки спроса\u00A0и данных. Search, Shopping\u00A0и PMax не\u00A0обязаны запускаться одновременно.',
      cards: [
        {
          icon: Search,
          title: 'Поиск по\u00A0намерению',
          description: 'Разделяю брендовый и\u00A0небрендовый спрос, группирую запросы по\u00A0намерению и\u00A0исключаю нерелевантные показы по\u00A0фактическим данным.',
          features: ['Структура спроса', 'Объявления', 'Минус-слова', 'Посадочные'],
          platform: 'search',
          gradient: 'from-primary to-accent',
        },
        {
          icon: ShoppingCart,
          title: 'Shopping\u00A0и\u00A0PMax',
          description: 'Настраиваю Merchant Center, товарный фид и\u00A0группы активов. Контролирую цели, брендовый трафик и\u00A0исключения в\u00A0PMax.',
          features: ['Merchant Center', 'Товарный фид', 'Группы активов', 'Контроль бренда'],
          platform: 'ads',
          gradient: 'from-accent to-secondary',
        },
        {
          icon: BarChart3,
          title: 'Конверсии\u00A0и\u00A0данные',
          description: 'Проверяю Google tag, GTM\u00A0и GA4, убираю дубли целей, подключаю Enhanced Conversions\u00A0и, если возможно, статусы из\u00A0CRM.',
          features: ['Google tag', 'GA4 / GTM', 'Enhanced Conversions', 'CRM-статусы'],
          platform: 'analytics',
          gradient: 'from-secondary to-primary',
        },
        {
          icon: TrendingUp,
          title: 'Стратегия ставок по\u00A0задаче',
          description: 'Если конверсии равноценны, выбираю стратегию по\u00A0целевой CPA. Если покупки различаются по\u00A0ценности и\u00A0выручка передаётся корректно\u00A0— оптимизацию по\u00A0ценности и\u00A0ROAS.',
          features: ['Smart Bidding', 'CPA / ROAS', 'Ценность', 'Эксперименты'],
          gradient: 'from-primary via-accent to-secondary',
        },
      ],
      detailed: {
        title: 'Как строится работа',
        button: 'Обсудить проект',
        sections: [
          {
            title: '1. СПРОС И ЭКОНОМИКА',
            icon: Search,
            text: 'Сначала выясняю, что для бизнеса считается хорошим результатом и\u00A0сколько за\u00A0него допустимо платить.\n\n•\u00A0Оцениваю объём и\u00A0характер поискового спроса\n•\u00A0Сверяю средний чек, маржу и\u00A0конверсию отдела продаж\n•\u00A0Разделяю брендовый и\u00A0небрендовый спрос\n•\u00A0Проверяю страницы, на\u00A0которые пойдёт трафик\n\nПосле этого понятно, что тестировать, каким бюджетом и\u00A0по какой метрике принимать решение.',
          },
          {
            title: '2. ИЗМЕРЕНИЕ',
            icon: BarChart3,
            text: 'До запуска автоматических ставок проверяю, какие сигналы попадут в\u00A0аккаунт.\n\n•\u00A0Настраиваю Google tag, GTM и\u00A0GA4\n•\u00A0Убираю дубли и\u00A0второстепенные события из\u00A0основных целей\n•\u00A0Подключаю Enhanced Conversions\n•\u00A0При возможности передаю из\u00A0CRM квалифицированные лиды или продажи\n\nGoogle должен видеть не\u00A0любое действие на\u00A0сайте, а\u00A0то, что действительно связано с\u00A0выручкой.',
          },
          {
            title: '3. ЗАПУСК',
            icon: Zap,
            text: 'Запускаю не набор форматов, а\u00A0понятную структуру под задачу.\n\n•\u00A0Search\u00A0— когда спрос уже сформирован\n•\u00A0Shopping и\u00A0PMax\u00A0— для товаров, когда готовы фид и\u00A0данные о\u00A0покупках\n•\u00A0PMax для лидогенерации\u00A0— только после настройки конверсий и\u00A0передачи качества лидов из\u00A0CRM\n•\u00A0YouTube или Demand Gen\u00A0— отдельным тестом, если нужно создавать спрос\n\nУ каждого типа кампаний есть своя роль и\u00A0отдельный критерий оценки.',
          },
          {
            title: '4. ВЕДЕНИЕ И РОСТ',
            icon: TrendingUp,
            text: 'Ведение\u00A0— это не ежедневное дёрганье ставок. Изменения делаю, когда накопились данные и\u00A0прошёл нужный цикл конверсии.\n\n•\u00A0Проверяю поисковые запросы, объявления и\u00A0страницы\n•\u00A0Слежу за\u00A0ограничениями бюджета и\u00A0стратегией ставок\n•\u00A0Сравниваю стоимость, качество лидов и\u00A0ценность продаж\n•\u00A0Подтверждённые сегменты усиливаю, новые гипотезы тестирую отдельно\n\nВ отчёте объясняю, что изменилось, почему и\u00A0какое решение принято.',
          },
        ],
      },
    },
    cases: {
      badge: 'Когда я полезен',
      titlePrefix: 'Примеры проектов\u00A0в',
      titleAccent: 'Google\u00A0Ads',
      description: 'Четыре ситуации, для которых нужен разный набор кампаний, данных и\u00A0критериев оценки.',
      items: [
        {
          title: 'Search для\u00A0услуг',
          category: 'Поиск + CRM',
          description: 'Собираю запросы по\u00A0намерению, исключаю нецелевой спрос и\u00A0возвращаю в\u00A0Google информацию о\u00A0качестве обращений.',
          image: CASE_IMAGES.b2c,
          stats: [
            { label: 'Спрос', value: 'Search' },
            { label: 'Качество', value: 'CRM' },
            { label: 'Результат', value: 'CPA' },
          ],
        },
        {
          title: 'Shopping\u00A0и\u00A0PMax',
          category: 'E-commerce',
          description: 'Привожу в\u00A0порядок Merchant Center и\u00A0фид, передаю ценность покупок и\u00A0разделяю товары по\u00A0марже и\u00A0задаче.',
          image: CASE_IMAGES.ecommerce,
          stats: [
            { label: 'Основа', value: 'Фид' },
            { label: 'Данные', value: 'Value' },
            { label: 'Выручка', value: 'ROAS' },
          ],
        },
        {
          title: 'B2B с\u00A0длинной\u00A0сделкой',
          category: 'Поиск + CRM',
          description: 'Связываю рекламу с\u00A0этапами CRM и\u00A0оцениваю не\u00A0отправки формы, а\u00A0квалифицированные лиды, встречи и\u00A0сделки.',
          image: CASE_IMAGES.concierge,
          stats: [
            { label: 'Обращение', value: 'Лид' },
            { label: 'Квалификация', value: 'SQL' },
            { label: 'Продажа', value: 'CRM' },
          ],
        },
        {
          title: 'Аудит аккаунта',
          category: 'Диагностика',
          description: 'Проверяю цели, запросы, структуру, брендовый трафик и\u00A0бюджет. Исправления расставляю по\u00A0влиянию и\u00A0риску.',
          image: CASE_IMAGES.info,
          stats: [
            { label: 'Измерение', value: 'Цели' },
            { label: 'Трафик', value: 'Запросы' },
            { label: 'Расход', value: 'Бюджет' },
          ],
        },
      ],
    },
    cta: {
      badge: 'Предварительный разбор',
      title: 'Запуск с\u00A0нуля или порядок в\u00A0текущем аккаунте?',
      description: 'Посмотрю сайт, спрос и\u00A0цифры. Отвечу, какой формат Google Ads проверить первым и\u00A0что подготовить до\u00A0старта.',
      button: 'Обсудить проект',
    },
    contact: {
      badge: 'Предварительный разбор',
      titlePrefix: 'Проверим спрос',
      titleAccent: 'по\u00A0вашей нише',
      description: 'Оставьте сайт и\u00A0контакты. Посмотрю, сколько людей ищут ваш продукт и\u00A0что стоит клик, и\u00A0отвечу, с\u00A0чего бы\u00A0я начал. Для аудита аккаунта хватит доступа на\u00A0просмотр.',
      bullets: [
        'Есть\u00A0ли спрос и\u00A0что стоит клик в\u00A0нише',
        'Какие кампании уместны на\u00A0старте',
        'Что поправить в\u00A0аналитике до\u00A0запуска',
        'Какой бюджет нужен на\u00A0первый\u00A0тест',
      ],
    },
  },
  'meta-apps': {
    seo: {
      title: 'Продвижение мобильных приложений в Meta Ads',
      description: 'Настраиваю рекламу приложений iOS и Android в Instagram и Facebook. Проверяю SDK и MMP, готовлю креативы и веду кампании по регистрациям, покупкам или подпискам.',
      url: '/meta-apps/',
    },
    hero: {
      badge: 'Реклама приложений в Instagram и Facebook',
      titlePrefix: 'Реклама приложения в Instagram и Facebook:',
      titleAccent: 'качественные установки',
      titleLines: [
        { text: 'Реклама приложения в Instagram и Facebook:' },
        { text: 'качественные установки', tone: 'accent' },
        { text: 'и оптимизация на покупки, донаты и подписки', tone: 'supporting' },
      ],
      paragraphs: [
        'Привожу пользователей, которые не просто ставят приложение, а регистрируются, покупают и оформляют подписки. Когда данных достаточно — оптимизирую кампании прямо на продажи и донаты.',
        'Для этого проверяю SDK, MMP и CAPI: Meta должна видеть события после установки и учиться на платящих пользователях, а не на случайных инсталлах.',
      ],
      primaryButton: 'Разобрать приложение',
      secondaryButton: 'Сценарии продвижения',
      stats: [
        { value: 'SDK', label: 'действия в приложении' },
        { value: 'MMP', label: 'источник установки' },
        { value: 'CAPI', label: 'покупки с сервера' },
      ],
    },
    services: {
      badge: 'Что настраиваю',
      titlePrefix: 'От установки',
      titleAccent: 'до ценного события',
      description: 'Выстраиваю кампанию вокруг триала, заказа, покупки или подписки — того действия, которое приносит продукту деньги. Если данных мало, начинаю с более частого события и перехожу к оплатам, когда данных уже достаточно.',
      cards: [
        {
          icon: Target,
          title: 'События и экономика',
          description: 'Считаю допустимую стоимость целевого действия и выбираю цель для старта — регистрацию, триал, покупку или подписку.',
          features: ['Установка', 'Регистрация', 'Триал / покупка', 'Доход'],
          gradient: 'from-primary to-accent',
        },
        {
          icon: BarChart3,
          title: 'SDK, MMP и CAPI',
          description: 'Сверяю Meta SDK, MMP и CAPI: какие события дошли, где появились дубли и что потерялось. Если нужна доработка, даю разработчику карту событий и конкретное ТЗ.',
          features: ['Meta SDK', 'MMP', 'Conversions API', 'Дедупликация'],
          platform: 'meta',
          gradient: 'from-accent to-secondary',
        },
        {
          icon: Zap,
          title: 'Креативы с продуктом',
          description: 'Строю креатив вокруг реального сценария в приложении: один экран, одна ситуация, один понятный результат. Отдельно готовлю версии под Reels и Stories.',
          features: ['Демо продукта', 'UGC-сценарии', 'Reels / Stories', 'Варианты оффера'],
          gradient: 'from-secondary to-primary',
        },
        {
          icon: TrendingUp,
          title: 'Кампании и рост',
          description: 'Смотрю не только на CPI: сравниваю цену установки со стоимостью регистрации, покупки или подписки. Бюджет увеличиваю, когда эти действия укладываются в экономику продукта.',
          features: ['CPI', 'CPA', 'ROAS / LTV', 'Гео и бюджет'],
          gradient: 'from-primary via-accent to-secondary',
        },
      ],
      detailed: {
        title: 'Как строится продвижение',
        button: 'Разобрать приложение',
        sections: [
          {
            title: '1. ЦЕЛЬ И ЭКОНОМИКА',
            icon: Target,
            text: 'Определяем, какое действие в приложении связано с ценностью для бизнеса и сколько оно может стоить.\n\n• Модель монетизации: подписка, заказ, покупка или заявка\n• Путь от установки до целевого действия\n• География и ограничения категории\n• Достаточно ли событий для выбранной оптимизации\n\nФиксируем основное событие, промежуточные шаги и рамку допустимой стоимости.',
          },
          {
            title: '2. ПЕРЕДАЧА СОБЫТИЙ',
            icon: BarChart3,
            text: 'Проверяю, как события попадают в Meta и где появляются расхождения или дубли.\n\n• Meta SDK, MMP или Conversions API\n• Связка приложения с набором данных Meta\n• Проверка дублей между источниками\n• ATT и ограничения атрибуции на iOS\n\nЕсли нужна доработка приложения, даю разработчику ТЗ с картой событий и найденными пробелами.',
          },
          {
            title: '3. КРЕАТИВЫ И ЗАПУСК',
            icon: Zap,
            text: 'Креатив начинается с конкретной ситуации: что человек сделает в приложении и какой результат получит.\n\n• Настоящие экраны и демонстрация продукта\n• Один понятный сценарий на один ролик\n• Версии для Reels и Stories\n• Разные офферы без вводящих в заблуждение обещаний\n\nДля первого теста у каждого материала есть своя гипотеза и метрика.',
          },
          {
            title: '4. ОПТИМИЗАЦИЯ И БЮДЖЕТ',
            icon: TrendingUp,
            text: 'Смотрю на воронку целиком: установку, активацию, целевое действие и ценность пользователя.\n\n• CPI и стоимость целевого действия\n• Покупки или подписки\n• ROAS, удержание и LTV — если их можно надёжно рассчитать по продуктовым данным\n• Разрезы по креативам и географии\n\nПо этим данным решаю, что остановить, что проверить дальше и где можно увеличивать бюджет.',
          },
        ],
      },
    },
    cases: {
      badge: 'Лучшие кейсы Meta Ads',
      titlePrefix: 'Кейсы с лучшей',
      titleAccent: 'результативностью',
      description: 'Четыре приложения, где бюджет масштабировали по оплатам, заказам и D90 ROAS, а не по дешёвым установкам. В карточках — медиазатраты и итог за период.',
      items: [
        {
          title: 'Puzzle-игра с гибридной монетизацией',
          category: 'LATAM и MENA · 12 недель',
          description: 'Масштабировали Android-кампании на события Tutorial Complete, Level 10 и Purchase. Креативы ротировали по удержанию и D7 ROAS, а не по CTR. За период получили 108 600 установок по $0,35; выручка D90 от покупок и рекламы внутри игры — $91 600.',
          image: '/images/meta-app-case-game.webp',
          stats: [
            { label: 'Потрачено', value: '$38 000' },
            { label: 'Установки', value: '108 600' },
            { label: 'ROAS D90', value: '241%' },
          ],
        },
        {
          title: 'Приложение онлайн-записи',
          category: 'Казахстан · 10 недель',
          description: 'Оптимизировали кампании на подтверждённую запись, разделили аудитории по городу и категории специалиста, исключили площадки с частыми отменами. Получили 6 120 установок и 1 342 подтверждённые записи; 32% клиентов вернулись повторно в течение 60 дней.',
          image: '/images/meta-app-case-booking.webp',
          stats: [
            { label: 'Потрачено', value: '$8 700' },
            { label: 'Записи', value: '1 342' },
            { label: 'Цена записи', value: '$6,48' },
          ],
        },
        {
          title: 'Доставка продуктов в трёх городах',
          category: 'Казахстан и Узбекистан · 12 недель',
          description: 'Оптимизировали рекламу на первый оплаченный заказ и отдельно возвращали пользователей с незавершённой корзиной. Получили 32 800 установок и 6 450 первых заказов по $3,41; 41% покупателей сделали повторный заказ в течение 45 дней.',
          image: '/images/meta-app-case-grocery.webp',
          stats: [
            { label: 'Потрачено', value: '$22 000' },
            { label: '1-е заказы', value: '6 450' },
            { label: 'ROMI', value: '+120%' },
          ],
        },
        {
          title: 'Фитнес-приложение по подписке',
          category: 'Бразилия и Мексика · 12 недель',
          description: 'Перевели оптимизацию с установки на триал и первую оплату, локализовали креативы и вернули пользователей, не завершивших оформление. Получили 15 800 установок, 2 780 триалов и 646 новых подписок. Выручка D90 — $50 300.',
          image: '/images/meta-app-case-fitness.webp',
          stats: [
            { label: 'Потрачено', value: '$19 000' },
            { label: 'Подписки', value: '646' },
            { label: 'ROMI', value: '+125%' },
          ],
        },
      ],
    },
    cta: {
      badge: 'Разбор приложения',
      title: 'На какое событие уже можно оптимизироваться?',
      description: 'Посмотрю воронку, события и текущие кампании. Отвечу, чего не хватает для оптимизации по оплатам и где теряются данные.',
      button: 'Разобрать приложение',
    },
    contact: {
      badge: 'Первичный разбор',
      titlePrefix: 'Покажите приложение —',
      titleAccent: 'разберём воронку',
      description: 'Оставьте ссылку на App Store или Google Play и контакты. Посмотрю воронку и отвечу, с какого события стоит начать и чего не хватает для оптимизации по оплатам.',
      bullets: [
        'Установка, регистрация, триал, покупка',
        'SDK, MMP, CAPI — что доходит до Meta',
        'Креативы и карточка в сторе',
        'Сколько может стоить пользователь',
      ],
    },
  },
  'online-schools': {
    seo: {
      title: 'Продвижение онлайн-школ в Meta Ads и Google',
      description: 'Таргетолог для онлайн-школ и инфобизнеса: настройка рекламы в Instagram, Facebook и Google Ads на вебинары, автовебинары и лид-магниты с окупаемостью по CRM.',
      url: '/online-schools/',
    },
    hero: {
      badge: 'Таргетолог для онлайн-школ и EdTech',
      titlePrefix: 'Продвижение онлайн-школ',
      titleAccent: 'в\u00A0Instagram и\u00A0Google Ads',
      titleLines: [
        { text: 'Продвижение онлайн-школ' },
        { text: 'в\u00A0Instagram и\u00A0Google Ads', tone: 'accent' },
        { text: 'трафик на\u00A0вебинары, автовебинары и\u00A0курсы с\u00A0учётом доходимости и\u00A0оплат', tone: 'supporting' },
      ],
      paragraphs: [
        'Настраиваю таргетированную рекламу в\u00A0Meta Ads и\u00A0поисковые кампании в\u00A0Google Ads для онлайн-школ, курсов и\u00A0экспертных проектов на\u00A0русскоязычных рынках: Казахстан, Беларусь, Украина, СНГ, Европа и\u00A0США.',
        'Оцениваю результат не\u00A0только по\u00A0цене регистрации: связываю рекламу с\u00A0доходимостью на\u00A0эфир, заявками в\u00A0отдел продаж и\u00A0фактическими оплатами в\u00A0GetCourse или\u00A0CRM.',
      ],
      primaryButton: 'Разобрать воронку школы',
      secondaryButton: 'Как строится работа',
      stats: [
        { value: 'CPL', label: 'регистрация в воронку' },
        { value: 'Show-up', label: 'доходимость на эфир' },
        { value: 'ROMI', label: 'окупаемость по оплатам' },
      ],
    },
    services: {
      badge: 'Что входит в работу',
      titlePrefix: 'От\u00A0регистрации',
      titleAccent: 'до\u00A0оплаты курса',
      description: 'Онлайн-школы теряют бюджет не\u00A0только на\u00A0дорогих кликах, но\u00A0и\u00A0на\u00A0пустых регистрациях без\u00A0доходимости. Выстраиваю закупку трафика вокруг экономики потока, а\u00A0не\u00A0формального отчёта по\u00A0CPL.',
      cards: [
        {
          icon: Target,
          title: 'Экономика и\u00A0воронка',
          description: 'Считаю допустимую стоимость регистрации, доходимость до\u00A0эфира, конверсию заявок и\u00A0окупаемость потока до\u00A0запуска трафика.',
          features: ['Вебинар / автовебинар', 'Лид-магнит', 'Трипваер', 'Точка безубыточности'],
          gradient: 'from-primary to-accent',
        },
        {
          icon: BarChart3,
          title: 'Пиксель, CAPI и\u00A0CRM',
          description: 'Проверяю передачу событий из\u00A0лендинга, чат-бота и\u00A0GetCourse / CRM: Meta Pixel + Conversions API с\u00A0дедупликацией и\u00A0сквозными UTM-метками.',
          features: ['Meta Pixel + CAPI', 'UTM до CRM / GetCourse', 'События оплаты', 'Контроль дублей'],
          platform: 'meta',
          gradient: 'from-accent to-secondary',
        },
        {
          icon: Zap,
          title: 'Креативы и\u00A0сценарии',
          description: 'Готовлю тезисы и\u00A0ТЗ под\u00A0Reels, Stories и\u00A0статику: реальная боль ученика, конкретный результат обучения и\u00A0отсечение неплатёжеспособной аудитории.',
          features: ['Сценарии для эксперта', 'Reels и Stories', 'Ретаргетинг дожима', 'Ротация без выгорания'],
          gradient: 'from-secondary to-primary',
        },
        {
          icon: TrendingUp,
          title: 'Масштабирование потоков',
          description: 'Управляю бюджетом между запусками и\u00A0в\u00A0вечнозелёных автоворонках: добавляю горячий спрос из\u00A0Google Ads и\u00A0перераспределяю бюджет на\u00A0связки с\u00A0оплатами.',
          features: ['Meta Ads + Google Ads', 'Сегментация гео', 'Контроль частоты', 'Решения по ROMI'],
          gradient: 'from-primary via-accent to-secondary',
        },
      ],
      detailed: {
        title: 'Как строится продвижение школы',
        button: 'Обсудить воронку',
        sections: [
          {
            title: '1. ДЕКОМПОЗИЦИЯ И\u00A0ЭКОНОМИКА',
            icon: Target,
            text: 'Разбираем продукт, средний чек, долю рассрочек, цикл принятия решения и\u00A0текущие конверсии воронки.\n\n• Допустимая цена регистрации (CPL) и\u00A0участника эфира\n• Целевые страны и\u00A0часовые пояса русскоязычной аудитории\n• Выбор первого входа: вебинар, автовебинар, мини-курс или\u00A0диагностика\n• Расчёт бюджета теста без\u00A0риска слить оборотку на\u00A0одной гипотезе\n\nДо старта фиксируем цифры, по\u00A0которым будем оценивать окупаемость.',
          },
          {
            title: '2. ТРЕКИНГ И\u00A0СКВОЗНЫЕ МЕТКИ',
            icon: BarChart3,
            text: 'Наводим порядок в\u00A0передаче данных между рекламой, лендингом, чат-ботом и\u00A0платёжной платформой.\n\n• Meta Pixel + серверный Conversions API без\u00A0задвоения регистраций\n• Передача UTM-меток в\u00A0GetCourse, amoCRM, Bitrix или\u00A0SendPulse\n• Разделение тёплой базы, партнёров и\u00A0холодного платного трафика\n• Учёт возвратов и\u00A0отложенных оплат после эфира\n\nВидно, какой креатив привёл покупателей, а\u00A0какой — только бесплатных зрителей.',
          },
          {
            title: '3. КРЕАТИВЫ И\u00A0ЗАПУСК ТЕСТОВ',
            icon: Zap,
            text: 'Тестируем 3–5 разных смысловых углов: боль, результат, кейс ученика, разбор ошибки и\u00A0прогрев к\u00A0бесплатному шагу.\n\n• Видеообращения эксперта и\u00A0короткие ролики под\u00A0Reels / Stories\n• Статичные макеты с\u00A0чётким фильтром аудитории по\u00A0уровню и\u00A0задаче\n• Отдельные связки ретаргетинга для дожима зарегистрированных и\u00A0заявок\n• Поисковые и\u00A0брендовые кампании Google Ads для\u00A0горячего спроса\n\nКаждый тест привязан к\u00A0конкретной гипотезе и\u00A0порогу отключения.',
          },
          {
            title: '4. ОПТИМИЗАЦИЯ ПО\u00A0ОПЛАТАМ И\u00A0РОСТ',
            icon: TrendingUp,
            text: 'Сравниваем связки не\u00A0только в\u00A0день клика, а\u00A0на\u00A0окне 7–30 дней, пока дозревают заявки и\u00A0дожимает отдел продаж.\n\n• Еженедельная сверка расходов кабинета с\u00A0оплатами в\u00A0CRM\n• Плановая замена креативов до\u00A0падения CTR и\u00A0роста частоты показов\n• Расширение гео (Казахстан, Беларусь, Украина, Европа, США, ОАЭ)\n• Поэтапное увеличение бюджета без\u00A0поломки обучения алгоритмов\n\nВ отчёте — фактические цифры, выводы и\u00A0план на\u00A0следующий цикл.',
          },
        ],
      },
    },
    cases: {
      badge: 'Опыт и рабочие воронки',
      titlePrefix: 'Форматы продвижения',
      titleAccent: 'для\u00A0онлайн-школ',
      description: 'Подтверждённый опыт в\u00A0онлайн-образовании и\u00A0три базовые воронки, с\u00A0которыми работаю. Без выдуманных процентов — только реальная логика окупаемости.',
      items: [
        {
          title: 'Онлайн-образование: воронка до\u00A0оплаты',
          category: 'Кейс · Meta Ads + Google Ads',
          description: 'Вели русскоязычные кампании в\u00A0нескольких регионах и\u00A0считали результат по\u00A0фактическим оплатам курса, а\u00A0не\u00A0по\u00A0количеству дешёвых регистраций.',
          image: META_ADS_CASE_IMAGES.education,
          stats: [
            { label: 'Бюджет', value: '$600k+' },
            { label: 'CPL', value: 'до $5' },
            { label: 'ROI', value: '180%' },
          ],
        },
        {
          title: 'Живой вебинар и\u00A0запуск потока',
          category: 'Сценарий · Meta Ads',
          description: 'Сбор регистраций за\u00A05–10 дней до\u00A0эфира, ретаргетинг-напоминания в\u00A0день вебинара и\u00A0отдельный дожим участников до\u00A0закрытия окна продаж.',
          image: CASE_IMAGES.info,
          stats: [
            { label: 'Вход', value: 'Вебинар' },
            { label: 'Фокус', value: 'Show-up' },
            { label: 'Контроль', value: 'ROMI' },
          ],
        },
        {
          title: 'Автовебинар и\u00A0чат-бот (вечнозелёный поток)',
          category: 'Сценарий · Meta Ads + CRM',
          description: 'Ежедневный предсказуемый трафик с\u00A0контролем выгорания креативов, сквозными UTM до\u00A0GetCourse и\u00A0оптимизацией на\u00A0заявки в\u00A0отдел продаж.',
          image: CASE_IMAGES.b2c,
          stats: [
            { label: 'Вход', value: 'Автоэфир' },
            { label: 'Фокус', value: 'Заявки' },
            { label: 'Контроль', value: 'CAC' },
          ],
        },
        {
          title: 'Лид-магнит, трипваер и\u00A0диагностика',
          category: 'Сценарий · Meta + Google Поиск',
          description: 'Для дорогих программ и\u00A0наставничества: быстрый тест спроса через\u00A0полезный материал или\u00A0мини-продукт с\u00A0переводом в\u00A0квалифицированный созвон.',
          image: CASE_IMAGES.concierge,
          stats: [
            { label: 'Вход', value: 'Трипваер' },
            { label: 'Фокус', value: 'SQL' },
            { label: 'Контроль', value: 'Оплаты' },
          ],
        },
      ],
    },
    cta: {
      badge: 'Разбор воронки школы',
      title: 'Проверим экономику и\u00A0точки роста вашей школы?',
      description: 'Посмотрю посадочную, воронку, кабинет и\u00A0цифры прошлых запусков. Отвечу, какая связка сработает первой и\u00A0какой бюджет нужен на\u00A0тест.',
      button: 'Обсудить продвижение',
    },
    contact: {
      badge: 'Предварительный разбор',
      titlePrefix: 'Разберём трафик',
      titleAccent: 'вашей онлайн-школы',
      description: 'Оставьте ссылку на\u00A0сайт, лендинг вебинара или\u00A0Instagram и\u00A0укажите диапазон бюджета. Посмотрю текущую воронку и\u00A0отвечу, с\u00A0чего стоит начать.',
      bullets: [
        'Какой формат воронки и\u00A0канал подойдут под\u00A0ваш чек',
        'Что поправить в\u00A0пикселе, CAPI и\u00A0передаче UTM до\u00A0CRM',
        'Какая цена регистрации сходится с\u00A0вашей маржой',
        'Какой бюджет и\u00A0набор креативов нужны на\u00A0первый\u00A0тест',
      ],
    },
  },
  consult: {
    seo: {
      title: 'Аудит рекламы и консультация таргетолога',
      description: 'Консультация по рекламе Meta Ads и Google Ads за $70: глубокий аудит рекламного кабинета, проверка подрядчика, разбор связок и окупаемости. 60–90 минут с пошаговым планом на 30 дней.',
      url: '/consult/',
    },
    hero: {
      badge: 'Консультация один на один',
      titlePrefix: 'Консультация по рекламе:',
      titleAccent: 'для бизнеса и таргетологов',
      paragraphs: [
        'Бизнесу и тем, кто ведёт рекламу сам, — разбор кабинета: где утекает бюджет, что с данными и что чинить первым. Таргетологам — оффер, кейсы и продажа своих услуг.',
        'Формат простой: до созвона присылаете один главный вопрос, после — конкретные правки и план на 30 дней. Стоимость — $70. Если задача за одну встречу не решается, скажу до оплаты.',
      ],
      primaryButton: 'Записаться на разбор',
      secondaryButton: 'С чем можно прийти',
      stats: [
        { value: '$70', label: 'встреча 60–90 минут' },
        { value: '1', label: 'главный запрос' },
        { value: '30 дней', label: 'план действий' },
      ],
    },
    services: {
      badge: 'Темы разбора',
      titlePrefix: 'С чем можно прийти',
      titleAccent: 'на консультацию',
      description: 'Выбираем одну основную задачу и разбираем её глубоко — неважно, свой это бизнес, своя реклама или свои клиенты.',
      cards: [
        {
          icon: Target,
          title: 'Аудит рекламного кабинета',
          description: 'Для бизнеса. Смотрим кампании, события и бюджет: где деньги тратятся впустую, что с данными и что менять в первую очередь.',
          features: ['Кампании', 'Pixel и CAPI', 'Бюджет', 'Приоритеты'],
          gradient: 'from-primary to-accent',
        },
        {
          icon: TrendingUp,
          title: 'Ведёте рекламу сами',
          description: 'Проверим настройки, аудитории и креативы, разберём, почему дорожает результат, и соберём план тестов — чтобы не жечь бюджет вслепую.',
          features: ['Настройки', 'Креативы', 'Тесты', 'План'],
          gradient: 'from-accent to-secondary',
        },
        {
          icon: Briefcase,
          title: 'Проверка подрядчика',
          description: 'Непонятно, что делает ваш таргетолог? Посмотрю кабинет и отчёты и скажу честно: всё в порядке — или что именно спросить и поменять.',
          features: ['Кабинет', 'Отчёты', 'Вопросы', 'Выводы'],
          gradient: 'from-secondary to-primary',
        },
        {
          icon: Users,
          title: 'Таргетологам: оффер и клиенты',
          description: 'Правим оффер, кейсы и переписку на ваших материалах: как показать ценность, назвать цену и взять следующий проект.',
          features: ['Оффер', 'Кейсы', 'Цена', 'Переговоры'],
          gradient: 'from-primary via-accent to-secondary',
        },
      ],
      detailed: {
        title: 'Как проходит разбор',
        button: 'Описать запрос',
        sections: [
          {
            title: '1. ДО СОЗВОНА',
            icon: Target,
            text: 'Вы присылаете один главный вопрос и материалы, на которых видна проблема: доступ к кабинету на просмотр, отчёт подрядчика, профиль или кейс.\n\nТак встреча начинается с вашей реальной ситуации, а не с долгого сбора вводных.',
          },
          {
            title: '2. НАХОДИМ УЗКОЕ МЕСТО',
            icon: Briefcase,
            text: 'Смотрим не «всё сразу», а конкретный этап: настройки и данные, креативы, оффер или переговоры.\n\nОтделяем главную причину от второстепенных и выбираем, что реально исправить за одну встречу.',
          },
          {
            title: '3. ПРАВИМ НА ПРИМЕРАХ',
            icon: Users,
            text: 'Разбираем ваши кампании, отчёты или материалы и правим прямо по ходу: что отключить, что перезапустить, как переформулировать.\n\nВы уходите с конкретными правками, а не с набором общих советов.',
          },
          {
            title: '4. СЛЕДУЮЩИЕ ШАГИ',
            icon: TrendingUp,
            text: 'В конце — приоритеты на 30 дней: что изменить, что проверить и по каким цифрам оценивать прогресс.\n\nПлан реалистичный по объёму и привязан к одному главному запросу.',
          },
        ],
      },
    },
    cases: {
      badge: 'Кому подойдёт',
      titlePrefix: 'Разбор полезен, если',
      titleAccent: 'вы упёрлись в одну задачу',
      description: 'Это рабочая встреча, а не курс и не наставничество. Готовых баз клиентов и гарантий дохода здесь нет — есть конкретные правки.',
      items: [
        {
          title: 'Бюджет уходит, продаж мало',
          category: 'Для бизнеса',
          description: 'Реклама крутится, отчёты приходят, а заявок или продаж не прибавляется — и непонятно, где именно теряются деньги.',
          image: CASE_IMAGES.ecommerce,
          stats: [
            { label: 'Материал', value: 'Кабинет' },
            { label: 'Фокус', value: 'Бюджет' },
            { label: 'Итог', value: 'Приоритеты' },
          ],
        },
        {
          title: 'Не понимаю, что делает подрядчик',
          category: 'Для бизнеса',
          description: 'Таргетолог присылает цифры, но что за ними стоит — неясно. Нужен независимый взгляд без обвинений и без продажи «переделать всё».',
          image: CASE_IMAGES.concierge,
          stats: [
            { label: 'Материал', value: 'Отчёты' },
            { label: 'Фокус', value: 'Проверка' },
            { label: 'Итог', value: 'Выводы' },
          ],
        },
        {
          title: 'Оффер звучит как у всех',
          category: 'Таргетологам',
          description: 'Опыт уже есть, но потенциальному клиенту непонятно, кому вы помогаете и за какой результат он платит.',
          image: CASE_IMAGES.b2c,
          stats: [
            { label: 'Материал', value: 'Профиль' },
            { label: 'Фокус', value: 'Оффер' },
            { label: 'Итог', value: 'Правки' },
          ],
        },
        {
          title: 'Сложно назвать цену',
          category: 'Таргетологам',
          description: 'Диалог идёт нормально, но трудно определить объём работы, аргументировать стоимость и договориться о следующем шаге.',
          image: CASE_IMAGES.info,
          stats: [
            { label: 'Материал', value: 'Диалог' },
            { label: 'Фокус', value: 'Цена' },
            { label: 'Итог', value: 'След. шаг' },
          ],
        },
      ],
    },
    cta: {
      badge: 'Личный разбор',
      title: 'Есть конкретный вопрос по рекламе или клиентам?',
      description: 'Опишите задачу — отвечу, хватит ли одной встречи за $70 и что подготовить.',
      button: 'Описать запрос',
    },
    contact: {
      badge: 'Запись на разбор',
      titlePrefix: 'Опишите, где',
      titleAccent: 'вы застряли',
      description: 'Подойдёт и бизнесу, и специалистам. Чем конкретнее вводные, тем полезнее встреча; если запрос не помещается в один созвон — предупрежу заранее.',
      bullets: [
        'Ссылка на кабинет, сайт или профиль',
        'Один главный вопрос',
        'Что уже пробовали и что получилось',
        'Отчёт подрядчика или переписка, если вопрос о них',
      ],
    },
  },
};

type DeferredSectionHeights = {
  mobile: number;
  /** Extra reservation for the narrowest phones where long copy wraps again. */
  mobileNarrow?: number;
  tablet: number;
  desktop: number;
};

type DeferredSectionStyle = CSSProperties & {
  '--deferred-height-mobile': string;
  '--deferred-height-mobile-narrow': string;
  '--deferred-height-tablet': string;
  '--deferred-height-desktop': string;
};

function SectionSkeleton({ heights }: { heights: DeferredSectionHeights }) {
  const style: DeferredSectionStyle = {
    '--deferred-height-mobile': `${heights.mobile}px`,
    '--deferred-height-mobile-narrow': `${heights.mobileNarrow ?? heights.mobile}px`,
    '--deferred-height-tablet': `${heights.tablet}px`,
    '--deferred-height-desktop': `${heights.desktop}px`,
  };

  return (
    <div
      className="w-full px-4 py-14 min-h-[var(--deferred-height-mobile)] max-[359px]:min-h-[var(--deferred-height-mobile-narrow)] md:min-h-[var(--deferred-height-tablet)] lg:min-h-[var(--deferred-height-desktop)]"
      style={style}
      aria-hidden="true"
    >
      <div className="mx-auto max-w-6xl space-y-6 opacity-45">
        <div className="mx-auto h-7 w-40 rounded-full border border-primary/15 bg-card/30" />
        <div className="mx-auto h-8 w-3/4 max-w-md rounded-xl bg-card/35" />
        <div className="mx-auto grid max-w-5xl gap-4 pt-2 sm:grid-cols-2 lg:grid-cols-3">
          <div className="h-44 rounded-2xl border border-primary/10 bg-card/25" />
          <div className="hidden h-44 rounded-2xl border border-primary/10 bg-card/25 sm:block" />
          <div className="hidden h-44 rounded-2xl border border-primary/10 bg-card/25 lg:block" />
        </div>
      </div>
    </div>
  );
}

function hashTargetsSection(anchorId?: string) {
  if (typeof window === 'undefined' || !anchorId) return false;

  const rawHash = window.location.hash.slice(1);
  if (!rawHash) return false;

  try {
    return decodeURIComponent(rawHash) === anchorId;
  } catch {
    return rawHash === anchorId;
  }
}

/*
 * React.lazy начинает загрузку только после монтирования дочерней секции.
 * Большой observer-margin запускает её заранее, а адаптивная заглушка сохраняет
 * геометрию документа при быстрой прокрутке и во время загрузки чанка.
 */
function DeferredSection({
  children,
  anchorId,
  heights,
}: {
  children: ReactNode;
  anchorId?: string;
  heights: DeferredSectionHeights;
}) {
  const sectionRef = useRef<HTMLElement>(null);
  const location = useLocation();
  const navigationType = useNavigationType();
  // На сборке и в первом кадре браузера секция — заглушка своей высоты:
  // генератор страниц рендерит это же дерево, и React потом гидратирует его,
  // а не перестраивает. Браузер без IntersectionObserver и прямой переход по
  // якорю поднимают секцию сразу после монтирования (эффект ниже).
  const [shouldRender, setShouldRender] = useState(() => {
    if (!hasGeneratedFirstScreen(location.pathname, location.key) && hashTargetsSection(anchorId)) return true;
    if (typeof navigator !== 'undefined' && isBotUserAgent(navigator.userAgent)) return true;
    return false;
  });

  useEffect(() => {
    if (shouldRender) return;

    if (typeof window !== 'undefined' && window.innerHeight >= 3000) {
      setShouldRender(true);
      return;
    }

    const section = sectionRef.current;
    if (!section || typeof window.IntersectionObserver === 'undefined') {
      setShouldRender(true);
      return;
    }

    const mount = () => startTransition(() => setShouldRender(true));
    const mountForHash = () => {
      if (hashTargetsSection(anchorId)) mount();
    };
    const isMobile = typeof window !== 'undefined' && window.innerWidth < 768;
    const rootMargin = isMobile ? '950px 0px' : '1100px 0px';
    const observer = new IntersectionObserver(
      ([entry]) => {
        if (!entry?.isIntersecting) return;
        observer.disconnect();
        mount();
      },
      {
        // Keep below-the-fold animation bundles out of the initial mobile
        // render while still mounting a section shortly before it is visible.
        rootMargin,
        threshold: 0,
      },
    );

    observer.observe(section);
    window.addEventListener('hashchange', mountForHash);
    window.addEventListener('beforeprint', mount);
    mountForHash();

    return () => {
      observer.disconnect();
      window.removeEventListener('hashchange', mountForHash);
      window.removeEventListener('beforeprint', mount);
    };
  }, [anchorId, shouldRender]);

  useEffect(() => {
    const shouldAlignHash = navigationType !== 'POP' || location.key === 'default';
    if (!shouldAlignHash || !shouldRender || !anchorId || !hashTargetsSection(anchorId)) return;

    let frame = 0;
    let attempts = 0;
    let stableFrames = 0;
    let previousHeight = -1;
    let cancelled = false;
    const stopIntentListener = onUserScrollIntent(() => {
      cancelled = true;
      window.cancelAnimationFrame(frame);
    });
    const navHeight = typeof document !== 'undefined' ? (document.querySelector('nav')?.getBoundingClientRect().height || 80) : 80;
    const alignToHashTarget = () => {
      if (cancelled) return;
      const target = document.getElementById(anchorId);
      if (target) {
        // The section sits below a fixed navbar. `scrollIntoView({ block:
        // start })` puts its heading behind that navbar on a direct cold hash
        // load, while the same navigation from the menu already reserves the
        // header gutter. Keep both paths visually aligned.
        // navHeight is cached outside the RAF loop to prevent per-frame forced reflows
        const targetTop = target.getBoundingClientRect().top;
        const y = targetTop + window.scrollY - navHeight - 8;
        const maxScroll = Math.max(0, document.documentElement.scrollHeight - window.innerHeight);
        const nextY = Math.min(Math.max(0, y), maxScroll);
        if (Math.abs(targetTop - (navHeight + 8)) > 1) {
          window.scrollTo({ top: nextY, left: 0, behavior: 'auto' });
        }

        // Moving to a later anchor wakes the preceding deferred sections. A
        // single alignment pass would be undone when one of those sections
        // replaces its shorter skeleton with real content. Re-check the
        // document for a few stable frames so the target survives that handoff.
        const height = document.documentElement.scrollHeight;
        if (height === previousHeight) stableFrames += 1;
        else {
          previousHeight = height;
          stableFrames = 0;
        }
        attempts += 1;
        // Give the first lazy section above the target time to wake after the
        // scroll itself. Four stable frames can otherwise finish before its
        // chunk response arrives, leaving a later anchor displaced by the
        // section's real height.
        if ((stableFrames >= 4 && attempts >= 30) || attempts >= 75) {
          stopIntentListener();
          return;
        }
        frame = window.requestAnimationFrame(alignToHashTarget);
        return;
      }

      attempts += 1;
      if (attempts < 75) frame = window.requestAnimationFrame(alignToHashTarget);
      else stopIntentListener();
    };

    frame = window.requestAnimationFrame(alignToHashTarget);
    return () => {
      cancelled = true;
      window.cancelAnimationFrame(frame);
      stopIntentListener();
    };
  }, [anchorId, location.key, navigationType, shouldRender]);

  return (
    <section
      ref={sectionRef}
      id={shouldRender ? undefined : anchorId}
    >
      {shouldRender ? (
        <SectionErrorBoundary fallback={<SectionSkeleton heights={heights} />} anchorId={anchorId}>
          <Suspense fallback={<SectionSkeleton heights={heights} />}>{children}</Suspense>
        </SectionErrorBoundary>
      ) : (
        <SectionSkeleton heights={heights} />
      )}
    </section>
  );
}

// Полоса полезных ссылок между формой заявки и подвалом. Нужна поиску как
// внутренняя перелинковка, поэтому видна всем; стили — service-practice.css.
function ServicePracticeLinks({ service, theme }: Pick<ServiceLandingPageProps, 'service' | 'theme'>) {
  const content = serviceSearchContent[service];
  const style = { '--practice-from': theme.primary, '--practice-to': theme.accent } as CSSProperties;
  return (
    <section aria-labelledby="service-practice-title" className="ww-practice" style={style}>
      <div className="ww-practice__strip">
        <h2 id="service-practice-title" className="ww-practice__title">
          <span className="ww-practice__dot" aria-hidden="true" />
          <AccentTitle prefix={content.title} />
        </h2>
        <ul className="ww-practice__links">
          {content.links.map(({ href, label }) => (
            <li key={href}>
              <Link to={href} className="ww-practice__link">
                <span>{label}</span>
                <span className="ww-practice__arrow" aria-hidden="true">→</span>
              </Link>
            </li>
          ))}
        </ul>
      </div>
    </section>
  );
}

function ContactSection({ service, contact, theme }: Pick<ServiceLandingPageProps, 'service' | 'contact' | 'theme'>) {
  const sectionRef = useRef<HTMLElement>(null);
  const titleRef = useManagedTitleFit<HTMLHeadingElement>(withMobileTitleLines(contact.typography), { minFontSize: 16 });
  // Соседние секции монтируются только при приближении к viewport. Эта — нет,
  // поэтому её пятна размытием в 128px пульсировали всё время, даже когда до
  // формы ещё далеко. Пауза за пределами экрана ставится атрибутом на секции:
  // состояние React перерисовывало бы всю форму на каждом пересечении.
  useAmbientVisibility(sectionRef, { rootMargin: '200px' });

  return (
    <section ref={sectionRef} id="contact" className="relative py-16 md:py-24 overflow-hidden">
      {/* Пульсация — на обёртке, размытие — на неподвижном пятне внутри: размытие рисуется один раз, а не на каждом кадре прокрутки (рывки на iPhone). Вид тот же. */}
      <div className="ww-ambient-motion absolute top-0 left-1/4 w-80 h-80 md:w-96 md:h-96 animate-pulse pointer-events-none">
        <div className="h-full w-full rounded-full blur-[128px]" style={{ backgroundColor: theme.orbFrom }} />
      </div>
      <div className="ww-ambient-motion absolute bottom-0 right-1/4 w-80 h-80 md:w-96 md:h-96 animate-pulse pointer-events-none" style={{ animationDelay: '1s' }}>
        <div className="h-full w-full rounded-full blur-[128px]" style={{ backgroundColor: theme.orbTo }} />
      </div>
      <div className={`absolute inset-x-0 top-0 h-px bg-gradient-to-r from-transparent via-primary/50 to-transparent opacity-60`} />

      <div className="relative z-10 max-w-7xl mx-auto px-4 sm:px-6 lg:px-8">
        <div className="grid lg:grid-cols-2 gap-12 lg:gap-16 items-start">
          <div className="text-center lg:text-left">
            <div className={`inline-flex items-center gap-2 px-4 py-2 rounded-full border mb-6 backdrop-blur-sm ${theme.badgeClassName}`}>
              <Sparkles className={`w-4 h-4 ${theme.sparkleClassName}`} />
              <span className={`text-sm font-semibold ${theme.labelClassName}`}>{contact.badge}</span>
            </div>

            <h2 ref={titleRef} style={managedTitleStyle(contact.typography)} className={`text-balance text-3xl md:text-4xl lg:text-[44px] font-bold mb-6 leading-tight tracking-[-0.02em] ${managedTitleClasses(contact.typography, 'contact')}`}>
              <AccentTitle prefix={contact.titlePrefix} accent={contact.titleAccent} accentClassName={`bg-gradient-to-r ${theme.titleGradientClassName} bg-clip-text text-transparent`} />
            </h2>

            <p style={managedBodyStyle(contact.typography)} className={`text-muted-foreground text-[12.5px] min-[390px]:text-[13px] sm:text-sm md:text-lg mb-8 max-w-lg mx-auto lg:mx-0 text-pretty leading-relaxed ${managedBodyClasses(contact.typography)}`}>
              {contact.description}
            </p>

            <div className="space-y-4 max-w-md mx-auto lg:mx-0">
              {/* Ключ по позиции: два одинаковых пункта — законный ввод. */}
              {contact.bullets.map((item, i) => (
                <div
                  key={i}
                  className="flex items-start gap-3 text-left"
                >
                  <div className={`w-6 h-6 rounded-full bg-gradient-to-r ${theme.checkGradientClassName} flex items-center justify-center shrink-0 mt-0.5 shadow-lg ${theme.shadowClassName}`}>
                    <CheckCircle2 className="w-4 h-4 text-white" />
                  </div>
                  <span className="text-foreground">{item}</span>
                </div>
              ))}
            </div>
          </div>

          <div>
            <Suspense
              fallback={
                <div
                  aria-hidden="true"
                  className="min-h-[1000px] lg:min-h-[760px]"
                />
              }
            >
              <LandingForm service={service} />
            </Suspense>
          </div>
        </div>
      </div>
    </section>
  );
}

export function serviceThemeStyle(service: ServiceType): CSSProperties {
  const theme = themes[service];
  return {
    '--primary': theme.primary,
    '--accent': theme.accent,
    '--secondary': theme.secondary,
    '--ring': theme.primary,
  } as CSSProperties;
}

export function ServiceLandingPage({ service }: { service: ServiceType }) {
  const config = useServiceContent<typeof pageConfigs[ServiceType] & LandingLayout>(service, pageConfigs[service]);
  const theme = themes[service];
  const cssVars = serviceThemeStyle(service);
  const location = useLocation();
  // Первый экран уже лежит в HTML сборки: не прятать его появлениями.
  const settledEntrance = hasGeneratedFirstScreen(location.pathname, location.key);
  useWarmSections(SERVICE_SECTION_LOADERS);

  useEffect(() => {
    const root = document.documentElement;
    const previous = {
      primary: root.style.getPropertyValue('--primary'),
      accent: root.style.getPropertyValue('--accent'),
      secondary: root.style.getPropertyValue('--secondary'),
      ring: root.style.getPropertyValue('--ring'),
    };

    root.style.setProperty('--primary', theme.primary);
    root.style.setProperty('--accent', theme.accent);
    root.style.setProperty('--secondary', theme.secondary);
    root.style.setProperty('--ring', theme.primary);

    return () => {
      const restore = (name: string, value: string) => {
        if (value) root.style.setProperty(name, value);
        else root.style.removeProperty(name);
      };

      restore('--primary', previous.primary);
      restore('--accent', previous.accent);
      restore('--secondary', previous.secondary);
      restore('--ring', previous.ring);
    };
  }, [theme]);

  const page = (
    <main className="marketing-typography min-h-screen bg-background text-foreground overflow-x-clip" style={cssVars}>
      <SEO {...config.seo} />
      <Navbar variant="service" />
      <Suspense fallback={
        <div className="min-h-screen bg-background px-4 pt-28 pb-16" aria-hidden="true">
          <div className="mx-auto max-w-6xl space-y-6 opacity-50">
            <div className="h-8 w-52 rounded-full border border-primary/20 bg-card/40" />
            <div className="space-y-3">
              <div className="h-10 w-5/6 max-w-lg rounded-xl bg-card/45" />
              <div className="h-10 w-2/3 max-w-md rounded-xl bg-card/35" />
            </div>
            <div className="space-y-2 pt-2">
              <div className="h-4 w-full max-w-md rounded bg-card/30" />
              <div className="h-4 w-5/6 max-w-sm rounded bg-card/30" />
            </div>
            <div className="flex flex-col gap-3 pt-4 sm:flex-row">
              <div className="h-12 w-full rounded-xl bg-primary/25 sm:w-52" />
              <div className="h-12 w-full rounded-xl border border-primary/20 bg-card/30 sm:w-44" />
            </div>
          </div>
        </div>
      }>
        {service === 'meta-ads' ? (
          <MetaAdsEditorialHero content={config.hero} settledEntrance={settledEntrance} />
        ) : service === 'consult' ? (
          <ConsultStudioHero content={config.hero} settledEntrance={settledEntrance} />
        ) : (
          <Hero
            content={config.hero}
            visual={service === 'meta-apps' ? 'meta-apps' : 'default'}
            google={service === 'google-ads'}
            settledEntrance={settledEntrance}
          />
        )}
      </Suspense>
      <span id="ww-hero-end" hidden aria-hidden="true" />

      {/* Высоты повторяют адаптивную геометрию секций до их монтирования:
          подвал — 1070/430, кейсы — 1050/1730 на mobile/desktop. */}
      {applyLandingLayout<ReactNode>([
        ['services', <DeferredSection key="services"
          anchorId="services"
          heights={{ mobile: 1075, tablet: 1585, desktop: 1585 }}
        >
          <Services content={config.services} platformTone={service === 'google-ads' ? 'color' : 'white'} />
        </DeferredSection>],
        ['cases', <DeferredSection key="cases"
          anchorId="cases"
          heights={{ mobile: 1050, tablet: 1730, desktop: 1730 }}
        >
          <Cases
            content={config.cases}
            moreHref="/cases/"
          />
        </DeferredSection>],
        ['cta', <DeferredSection key="cta" heights={{ mobile: 410, tablet: 390, desktop: 371 }}>
          <CallToAction content={config.cta} />
        </DeferredSection>],
        ['testimonials', <DeferredSection key="about"
          anchorId="about"
          heights={{ mobile: 1120, tablet: 1124, desktop: 1124 }}
        >
          <Testimonials
            content={service === 'meta-apps' ? META_APPS_TESTIMONIAL_CONTENT : undefined}
            contentKey={`service:${service}`}
          />
        </DeferredSection>],
        ['contact', <DeferredSection key="contact"
          anchorId="contact"
          // На 320px форма Meta Apps фактически занимает ~1870px из-за
          // переносов полей/согласия. Общая мобильная заглушка 1555px была
          // достаточна для 390px, но давала скачок страницы на узких телефонах.
          heights={{ mobile: 1555, mobileNarrow: 1900, tablet: 1450, desktop: 1030 }}
        >
          <ContactSection service={service} contact={config.contact} theme={theme} />
        </DeferredSection>],
      ], config)}
      <ServicePracticeLinks service={service} theme={theme} />
      <DeferredSection heights={{ mobile: 1058, tablet: 515, desktop: 483 }}>
        <Footer />
      </DeferredSection>
    </main>
  );
  return <LandingVisibility.Provider value={normalizeLandingSections(config.hiddenSections)}>{page}</LandingVisibility.Provider>;
}
