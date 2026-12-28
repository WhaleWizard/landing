import {
  Suspense,
  useEffect,
  useRef,
  useState,
  startTransition,
  type CSSProperties,
  type ReactNode,
} from 'react';
import { useLocation, useNavigate, useNavigationType } from 'react-router';
import '../components/book/fonts.css';
import '../components/book/style.css';
import '../components/book/lower.css';
import { BookHero } from '../components/book/BookHero';
import { BookServices } from '../components/book/BookServices';
import { Chapters } from '../components/book/Chapters';
import SEO from '../components/SEO';
import { useSiteContent } from '../hooks/useServiceContent';
import { applyLandingLayout, normalizeLandingSections, type LandingLayout } from '../data/landingLayout';
import { LandingVisibility } from '../hooks/useLandingVisibility';
import { useIsPathHiddenInNav } from '../utils/pageLocks';
import { alignDeferredAnchor, precedesDeferredHashTarget } from '../utils/deferredAnchor';
import { lazyWithRetry, memoizedImport } from '../utils/memoizedImport';
import { useWarmSections } from '../utils/sectionWarmup';
import { hasGeneratedFirstScreen } from '../utils/firstScreen';
import { isBotUserAgent } from '../utils/isBotUserAgent';
import SectionErrorBoundary from '../components/SectionErrorBoundary';
const defaultHomeSeo = {
  title: 'Таргетолог Meta Ads и Google Ads — реклама',
  description: 'Настраиваю и веду рекламу в Instagram, Facebook и Google для бизнеса и мобильных приложений: заявки, продажи, установки. Pixel, Conversions API, GA4 и данные CRM. Удалённо, по всему миру.',
};
const defaultHomeSettings: LandingLayout & { seo: typeof defaultHomeSeo } = { seo: defaultHomeSeo };

const loadCases = memoizedImport(() => import('../components/book/BookCases'));
const Cases = lazyWithRetry(loadCases);
const loadTestimonials = memoizedImport(() => import('../components/book/BookReviews'));
const Testimonials = lazyWithRetry(loadTestimonials);
const loadBlog = memoizedImport(() => import('../components/book/BookBlog'));
const Blog = lazyWithRetry(loadBlog);
const loadSocialBar = memoizedImport(() => import('../components/book/BookSocial'));
const SocialBar = lazyWithRetry(loadSocialBar);
const loadContactForm = memoizedImport(() => import('../components/ContactForm'));
const ContactForm = lazyWithRetry(loadContactForm);
const loadFooter = memoizedImport(() => import('../components/Footer'));
const Footer = lazyWithRetry(loadFooter);
const loadCalculatorButtons = memoizedImport(() => import('../components/CalculatorButtons'));
const CalculatorButtons = lazyWithRetry(loadCalculatorButtons);

const HOME_SECTION_LOADERS = [
  loadCases,
  loadTestimonials,
  loadBlog,
  loadSocialBar,
  loadCalculatorButtons,
  loadContactForm,
  loadFooter,
];

type DeferredSectionHeights = {
  mobile: number;
  tablet: number;
  desktop: number;
};

type DeferredSectionStyle = CSSProperties & {
  '--home-deferred-mobile': string;
  '--home-deferred-tablet': string;
  '--home-deferred-desktop': string;
};

function SectionSkeleton({ heights }: { heights: DeferredSectionHeights }) {
  const style: DeferredSectionStyle = {
    '--home-deferred-mobile': `${heights.mobile}px`,
    '--home-deferred-tablet': `${heights.tablet}px`,
    '--home-deferred-desktop': `${heights.desktop}px`,
  };

  return (
    <div
      className="min-h-[var(--home-deferred-mobile)] w-full px-4 py-14 md:min-h-[var(--home-deferred-tablet)] lg:min-h-[var(--home-deferred-desktop)]"
      style={style}
      data-home-placeholder=""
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
      // Deep links need the real heights above their target. Keep ordinary
      // (hashless) loads lazy and leave sections after the target deferred.
      if (precedesDeferredHashTarget(section)) mount();
    };
    const isMobile = typeof window !== 'undefined' && window.innerWidth < 768;
    const rootMargin = isMobile ? '950px 0px' : '1100px 0px';
    const observer = new IntersectionObserver(
      ([entry]) => {
        if (!entry?.isIntersecting) return;
        observer.disconnect();
        mount();
      },
      // One screen of lead time lets the next chunk settle before a gesture
      // reaches it, without mounting all below-the-fold sections at LCP.
      { rootMargin, threshold: 0 },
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
  }, [anchorId, location.hash, location.key, shouldRender]);

  useEffect(() => {
    const shouldAlignHash = navigationType !== 'POP' || location.key === 'default';
    if (!shouldAlignHash || !shouldRender || !anchorId || !hashTargetsSection(anchorId)) return;

    const section = sectionRef.current;
    if (section) return alignDeferredAnchor(anchorId, section);
  }, [anchorId, location.hash, location.key, navigationType, shouldRender]);

  return (
    <section ref={sectionRef} data-home-section="" data-home-anchor={anchorId} id={shouldRender ? undefined : anchorId}>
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

export default function Home() {
  const location = useLocation();
  const navigate = useNavigate();
  const layout = useSiteContent('site:home', defaultHomeSettings);
  const { seo } = layout;
  const contactHidden = layout.hiddenSections?.includes('contact');
  useEffect(() => {
    if (location.hash !== '#contact' || !contactHidden) return;
    // Calculator and other pages can still link to the original contact anchor.
    const { pathname, search, state } = location;
    void navigate({ pathname, search, hash: '#social' }, { replace: true, state });
  }, [contactHidden, location, navigate]);
  // Закрытый раздел не должен зазывать себя с главной: блок с карточками
  // вёл бы на заглушку.
  const isHiddenInNav = useIsPathHiddenInNav();
  // Порядок совпадает с порядком секций на странице: первой греется ближайшая.
  useWarmSections(HOME_SECTION_LOADERS);
  const cases = !isHiddenInNav('/cases') && !layout.hiddenSections?.includes("cases");
  const page = (
    <main className="ww-book min-h-screen overflow-x-clip">
      <SEO
        title={seo.title}
        description={seo.description}
        url="/"
      />
      <div className="edition">
        <BookHero contact={!contactHidden} cases={cases} services={!layout.hiddenSections?.includes('services')} />
      </div>
      <span id="ww-hero-end" hidden aria-hidden="true" />
      {applyLandingLayout<ReactNode>([
        ['services', <div key="services" className="edition">
          <BookServices chapters={!layout.hiddenSections?.includes('cta')} />
        </div>],
        ['cases', cases && <DeferredSection key="cases" anchorId="cases" heights={{ mobile: 810, tablet: 720, desktop: 860 }}>
          <div className="edition"><Cases /></div>
        </DeferredSection>],
        ['cta', <div key="cta" className="edition"><Chapters contact={!contactHidden} /></div>],
        ['testimonials', <DeferredSection key="about" anchorId="about" heights={{ mobile: 655, tablet: 505, desktop: 555 }}>
          <div className="edition"><Testimonials /></div>
        </DeferredSection>],
        [null, !isHiddenInNav('/blog') && <DeferredSection key="blog" anchorId="blog" heights={{ mobile: 740, tablet: 560, desktop: 650 }}>
          <div className="edition"><Blog /></div>
        </DeferredSection>],
        [null, <DeferredSection key="calculator" anchorId="calculator-section" heights={{ mobile: 490, tablet: 390, desktop: 450 }}>
          <CalculatorButtons book />
        </DeferredSection>],
        [null, <DeferredSection key="social" anchorId="social" heights={{ mobile: 680, tablet: 440, desktop: 600 }}>
          <div className="edition"><SocialBar /></div>
        </DeferredSection>],
        ['contact', <DeferredSection key="contact" anchorId="contact" heights={{ mobile: 1500, tablet: 1350, desktop: 1000 }}>
          <ContactForm contentKey="site:home" book />
        </DeferredSection>],
      ], layout)}
      <DeferredSection heights={{ mobile: 840, tablet: 490, desktop: 450 }}>
        <Footer book />
      </DeferredSection>
    </main>
  );
  return <LandingVisibility.Provider value={normalizeLandingSections(layout.hiddenSections)}>{page}</LandingVisibility.Provider>;
}
