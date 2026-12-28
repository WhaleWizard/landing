import { CALCULATOR_BRIEF_READY, takeCalculatorBrief } from '../calculator/contactBrief';
import { useTouchDevice } from '../hooks/useTouchDevice';
import { useState, useCallback, memo, useRef, useEffect } from 'react';
import { useNavigate } from 'react-router';
import { m, AnimatePresence } from 'motion/react';
import {
  Send,
  CheckCircle2,
  Loader2,
  DollarSign,
  Sparkles,
  TrendingUp,
  Zap,
} from 'lucide-react';
import { Button } from './ui/button';
import { Input } from './ui/input';
import { Textarea } from './ui/textarea';
import { Select, SelectContent, SelectItem, SelectTrigger } from './ui/select';
import CountryFlag from './CountryFlag';
import {
  createEventId,
  getAnalyticsClientIds,
  getMetaBrowserContext,
  refreshLeadConsentContext,
  rememberMetaLeadIdentifiers,
  trackEngagedView,
  trackFormStart,
  trackLead,
  trackLeadFormView,
} from '../consent/consent';
import LegalDialog, { type LegalDocument } from './legal/LegalDialog';
import FormNotice, { type FormNoticeData } from './FormNotice';
import ContactMethodPicker, { type ContactMethod } from './ContactMethodPicker';
import { PlatformMark } from './brand/PlatformMark';
import LegalConsentCopy from './LegalConsentCopy';
import { API_ROUTES } from '../config';
import {
  buildFullPhone,
  COUNTRY_PHONE_OPTIONS,
  DEFAULT_COUNTRY_PHONE_CODE,
  getCountryPhoneName,
  getCountryPhoneOption,
} from '../utils/phoneCountry';
import { isLeadSaveConfirmed, isRetryableLeadStatus, queueLeadForRetry, readLeadRetryAfter, scheduleLeadRetry } from '../utils/leadRetryQueue';
import { fetchGeoPayload } from '../utils/geoLookup';
import { getLeadEntryPath, saveLeadContext } from '../utils/leadContext';
import { useAmbientVisibility } from './hooks/useAmbientVisibility';
import { useTurnstile } from './hooks/useTurnstile';
import { useSiteSection } from '../hooks/useServiceContent';
import {
  managedBodyClasses,
  managedBodyStyle,
  managedTitleClasses,
  managedTitleStyle,
  useManagedTitleFit,
  type ContentTypography,
  withMobileTitleLines,
} from '../utils/contentTypography';
import AccentTitle from './AccentTitle';
import { typographText } from '../utils/typography';
import './book/binding.css';

const budgetOptions = [
  {
    value: 'до $1000',
    label: 'до $1 000',
    icon: Sparkles,
    color: 'from-primary/20 to-primary/10',
    bgGradient: 'rgba(139, 92, 246, 0.2), rgba(139, 92, 246, 0.1)',
  },
  {
    value: '$1к-10к',
    label: '$1 000–10 000',
    icon: TrendingUp,
    color: 'from-accent/20 to-accent/10',
    bgGradient: 'rgba(99, 102, 241, 0.2), rgba(99, 102, 241, 0.1)',
  },
  {
    value: '$10к-100к',
    label: '$10 000–100 000',
    icon: Zap,
    color: 'from-secondary/20 to-secondary/10',
    bgGradient: 'rgba(59, 130, 246, 0.2), rgba(59, 130, 246, 0.1)',
  },
  {
    value: '$100к+',
    label: '$100 000+',
    icon: DollarSign,
    color: 'from-primary/20 to-accent/10',
    bgGradient: 'rgba(139, 92, 246, 0.2), rgba(99, 102, 241, 0.1)',
  },
];


export type ContactFormContent = {
  badge: string;
  titlePrefix: string;
  titleAccent: string;
  description: string;
  benefits: Array<{ title: string; description: string }>;
  typography?: ContentTypography;
};

export const defaultContactContent: ContactFormContent = {
  badge: 'Обсудить проект',
  titlePrefix: 'Расскажите о проекте —',
  titleAccent: 'скажу, с чего начать',
  description: 'Оставьте контакты и пару слов о проекте. Посмотрю сайт и рекламу, если она уже идёт, и отвечу: что работает, что нет и что бы я сделал первым.',
  benefits: [
    { title: 'Смотрю вводные', description: 'Сайт, реклама, цифры — что есть сейчас' },
    { title: 'Называю приоритет', description: 'Что исправить или проверить первым — и почему' },
    { title: 'Предлагаю формат', description: 'Разбор, запуск или настройка аналитики — по вашему проекту' },
  ],
};


function ContactForm({ content: contentProp = defaultContactContent, contentKey = null, book = false }: {
  content?: ContactFormContent;
  contentKey?: string | null;
  book?: boolean;
}) {
  const content = useSiteSection(contentKey, 'contact', contentProp);
  const titleRef = useManagedTitleFit<HTMLHeadingElement>(withMobileTitleLines(content.typography), { minFontSize: 16 });
  const [formData, setFormData] = useState({
    name: '',
    email: '',
    phone: '',
    budget: '',
    message: '',
  });
  useEffect(() => {
    const applyBrief = () => {
      const brief = takeCalculatorBrief();
      if (!brief) return;
      setFormData((prev) => ({ ...prev, message: prev.message ? prev.message + '\n\n' + brief : brief }));
    };
    applyBrief();
    window.addEventListener(CALCULATOR_BRIEF_READY, applyBrief);
    return () => window.removeEventListener(CALCULATOR_BRIEF_READY, applyBrief);
  }, []);
  const [contactMethod, setContactMethod] = useState<ContactMethod>('telegram');
  const [phoneCountryCode, setPhoneCountryCode] = useState(DEFAULT_COUNTRY_PHONE_CODE);
  const [countrySelectOpen, setCountrySelectOpen] = useState(false);
  const [telegramUsername, setTelegramUsername] = useState('');
  const [hpTrap, setHpTrap] = useState(''); // honeypot
  const [isSubmitting, setIsSubmitting] = useState(false);
  const submittingRef = useRef(false);
  const submitFormRef = useRef<HTMLFormElement | null>(null);
  const restoreSubmitFocus = useRef(false);
  const [isSubmitted, setIsSubmitted] = useState(false);
  const [focusedField, setFocusedField] = useState<string | null>(null);
  const [agreed, setAgreed] = useState(false);
  // Сообщение формы вместо системного окна браузера.
  const [notice, setNotice] = useState<FormNoticeData | null>(null);
  const [legalDoc, setLegalDoc] = useState<LegalDocument | null>(null);
  const [verificationFailed, setVerificationFailed] = useState(false);
  const { containerRef: turnstileRef, getToken: getTurnstileToken } = useTurnstile();
  const selectedPhoneOption = getCountryPhoneOption(phoneCountryCode)
    ?? getCountryPhoneOption(DEFAULT_COUNTRY_PHONE_CODE);
  const phoneCode = selectedPhoneOption?.dial ?? '+1';
  const selectedPhoneName = selectedPhoneOption ? getCountryPhoneName(selectedPhoneOption) : '';
  const formStartTrackedRef = useRef(false);
  /** Отложенные действия после успешной отправки: сброс формы и переход. */
  const resetTimerRef = useRef<number | undefined>(undefined);
  const redirectTimerRef = useRef<number | undefined>(undefined);

  useEffect(() => () => {
    window.clearTimeout(resetTimerRef.current);
    window.clearTimeout(redirectTimerRef.current);
  }, []);
  const formViewTrackedRef = useRef(false);
  /** Человек выбрал страну сам — геолокация больше не вмешивается. */
  const phoneCountryTouchedRef = useRef(false);

  const navigate = useNavigate();
  const sectionRef = useRef<HTMLElement>(null);
  // Просмотр формы отмечается один раз при первом появлении секции, а фоновые
  // пятна ставит на паузу CSS по атрибуту. Прежний useInView возвращал значение
  // в React и перерисовывал всю форму на каждом пересечении границы экрана.
  const trackFormView = useCallback(() => {
    if (formViewTrackedRef.current) return;
    formViewTrackedRef.current = trackLeadFormView('home');
    if (formViewTrackedRef.current) trackEngagedView('form_view');
  }, []);
  useAmbientVisibility(sectionRef, { onFirstVisible: trackFormView });
  const isTouch = useTouchDevice();
  const benefitIcons = [CheckCircle2, TrendingUp, Zap] as const;
  const benefits = content.benefits.map((item, index) => ({
    ...item,
    icon: benefitIcons[index] || CheckCircle2,
    delay: index * 0.1,
  }));

  // Код страны подставляется по адресу посетителя, но только пока он не выбрал
  // его сам. Ответ /api/geo приходит через несколько сотен миллисекунд после
  // открытия страницы, и раньше он молча перебивал уже сделанный выбор: человек
  // ставил «Россия», а к моменту отправки в поле снова стояла страна из геолокации
  // — и в CRM, в Telegram и хешем `ph` в Meta уходил номер с чужим кодом.
  useEffect(() => {
    let active = true;
    void fetchGeoPayload()
      .then((data) => {
        if (!active || phoneCountryTouchedRef.current || !data?.countryCode) return;
        const countryCode = String(data.countryCode).toUpperCase();
        if (getCountryPhoneOption(countryCode)) setPhoneCountryCode(countryCode);
      })
      .catch(() => undefined);
    return () => {
      active = false;
    };
  }, []);

  const handleSetPhoneCountry = useCallback((code: string) => {
    const normalized = String(code || '').trim().toUpperCase();
    // Radix Select с динамическим списком опций может сбросить value в "" при смене
    // единственного <SelectItem> от /api/geo; пустой код игнорируем, чтобы не сбить флаг и код.
    if (submittingRef.current || !getCountryPhoneOption(normalized)) return;
    phoneCountryTouchedRef.current = true;
    setPhoneCountryCode(normalized);
  }, []);

  const trackFirstFormInteraction = useCallback((fieldName: string) => {
    if (formStartTrackedRef.current) return;
    formStartTrackedRef.current = trackFormStart('home', {
      form_id: 'home_contact_form',
      form_field: fieldName,
    });
  }, []);

  const handleChange = useCallback(
    (e: React.ChangeEvent<HTMLInputElement | HTMLTextAreaElement | HTMLSelectElement>) => {
      // Пока заявка отправляется, поля не меняются (DA-55): сервер получает снимок,
      // а правка, набранная поверх, молча исчезала после «Спасибо».
      if (submittingRef.current) return;
      trackFirstFormInteraction(e.target.name);
      setFormData((prev) => ({ ...prev, [e.target.name]: e.target.value }));
    },
    [trackFirstFormInteraction],
  );

  // После ответа сервера фокус, потерянный на выключенной кнопке отправки,
  // возвращается на неё (DA-164).
  useEffect(() => {
    if (isSubmitting || !restoreSubmitFocus.current) return;
    restoreSubmitFocus.current = false;
    submitFormRef.current?.querySelector<HTMLButtonElement>('button[type="submit"]:not([disabled])')?.focus();
  }, [isSubmitting]);

  const handleSubmit = useCallback(
    async (e: React.FormEvent) => {
      e.preventDefault();
      if (submittingRef.current) return;
      submitFormRef.current = (e.currentTarget as HTMLFormElement | null) ?? null;
      // Прошлое сообщение убираем: человек уже что-то исправил и пробует снова.
      setNotice(null);
      if (!agreed) {
        // Не окно, а подсказка у самой галочки: человек сразу видит, куда
        // нажать. Системное окно закрывало собой ту самую форму.
        setNotice({
          tone: 'error',
          title: 'Нужно согласие на обработку данных',
          text: 'Поставьте галочку под формой — без неё заявку отправить нельзя.',
        });
        document.getElementById('consent')?.focus();
        return;
      }
      submittingRef.current = true;
      setIsSubmitting(true);

      let leadPayload: Record<string, unknown> | undefined;
      let submissionStarted = false;
      try {
        const eventId = typeof createEventId === 'function' ? createEventId() : crypto.randomUUID();
        let metaBrowserContext = getMetaBrowserContext(window.location.pathname);
        const analyticsClientIds = await getAnalyticsClientIds();
        const fullPhone = buildFullPhone(phoneCode, formData.phone);
        leadPayload = {
          ...metaBrowserContext,
          ...analyticsClientIds,
          name: formData.name,
          email: formData.email,
          phone: fullPhone,
          budget: formData.budget,
          message: formData.message,
          contactMethod: contactMethod,
          telegramUsername: contactMethod === 'telegram' ? telegramUsername : undefined,
          service: 'WhaleWzrd main landing',
          service_slug: 'home',
          form_id: 'home_contact_form',
          form_variant: 'home_contact_v1',
          lead_source_page: window.location.pathname,
          event_id: eventId,
          hp_trap: hpTrap,
          page_url: metaBrowserContext.page_location,
          referrer: metaBrowserContext.referrer,
          entry_path: getLeadEntryPath(metaBrowserContext.marketing_consent),
        };

        const isOffline = typeof navigator !== 'undefined' && navigator.onLine === false;
        if (isOffline) {
          if (await queueLeadForRetry(API_ROUTES.lead, leadPayload)) {
            if (typeof scheduleLeadRetry === 'function') scheduleLeadRetry();
            setFormData({ name: '', email: '', phone: '', budget: '', message: '' });
            setTelegramUsername('');
            setHpTrap('');
            setContactMethod('telegram');
            setAgreed(false);
            setNotice({
              tone: 'info',
              title: 'Сейчас нет связи — заявка не потеряна',
              text: 'Она сохранена в этом браузере. Как только интернет вернётся, сайт отправит её сам.',
            });
            return;
          }
        }

        // Проверка «человек или бот» запускается здесь, а не при открытии
        // страницы: токен живёт минуты, и полученный заранее успел бы протухнуть.
        const turnstileToken = await getTurnstileToken();
        if (!turnstileToken) {
          if (typeof navigator !== 'undefined' && navigator.onLine === false) {
            if (await queueLeadForRetry(API_ROUTES.lead, leadPayload)) {
              if (typeof scheduleLeadRetry === 'function') scheduleLeadRetry();
              setFormData({ name: '', email: '', phone: '', budget: '', message: '' });
              setTelegramUsername('');
              setHpTrap('');
              setContactMethod('telegram');
              setAgreed(false);
              setNotice({
                tone: 'info',
                title: 'Сейчас нет связи — заявка не потеряна',
                text: 'Она сохранена в этом браузере. Как только интернет вернётся, сайт отправит её сам.',
              });
              return;
            }
          }
          setVerificationFailed(true);
          return;
        }
        setVerificationFailed(false);
        // Выбор cookie мог измениться, пока шла проверка Turnstile (DA-54).
        // Дальше и запрос, и событие «Заявка» для пикселя видят текущий выбор.
        metaBrowserContext = refreshLeadConsentContext(leadPayload, metaBrowserContext, window.location.pathname);
        leadPayload.entry_path = getLeadEntryPath(metaBrowserContext.marketing_consent);
        leadPayload.turnstile_token = turnstileToken;
        submissionStarted = true;

        const res = await fetch(API_ROUTES.lead, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(leadPayload),
        });
        if (!res.ok) {
          const retryAt = readLeadRetryAfter(res.headers.get('Retry-After'));
          const payload = await res.json().catch(() => null) as { error?: string; retryable?: boolean } | null;
          throw Object.assign(new Error(payload?.error || `HTTP ${res.status}`), {
            retryable: payload?.retryable === true || isRetryableLeadStatus(res.status),
            retryAt,
            status: res.status,
          });
        }
        // 200 без подтверждения записи (HTML, `success: false`) — не успех:
        // данные остаются в форме и уходят в очередь досылки (DA-40).
        if (!(await isLeadSaveConfirmed(res))) {
          throw Object.assign(new Error('lead_not_confirmed'), { retryable: true, status: res.status });
        }

        setIsSubmitted(true);
        // The server already accepted the lead. A browser analytics failure
        // must not turn it into a failed submission or another queued lead.
        await rememberMetaLeadIdentifiers({ email: formData.email, phone: fullPhone, name: formData.name })
          .catch(() => console.warn('[Lead] Could not remember browser match keys'));
        setFormData({ name: '', email: '', phone: '', budget: '', message: '' });
        setTelegramUsername('');
        setHpTrap('');
        setContactMethod('telegram');
        setAgreed(false);
        try {
          trackLead(eventId, {
            ...metaBrowserContext,
            contact_method: contactMethod,
            service: 'WhaleWzrd main landing',
            service_slug: 'home',
            form_id: 'home_contact_form',
            form_variant: 'home_contact_v1',
          });
        } catch {
          console.warn('[Lead] Browser conversion tracking failed');
        }

        // Слепок для страницы благодарности: она одна на весь сайт и без него
        // не знает ни имени, ни канала связи. См. utils/leadContext.
        saveLeadContext({
          name: formData.name,
          serviceSlug: 'home',
          serviceLabel: 'Заявка с главной',
          channel: contactMethod,
          hasEmail: Boolean(formData.email.trim()),
        });

        resetTimerRef.current = window.setTimeout(() => {
          setIsSubmitted(false);
          resetTimerRef.current = undefined;
        }, 5000);
        redirectTimerRef.current = window.setTimeout(() => {
          redirectTimerRef.current = undefined;
          navigate('/thank-you/');
        }, 800);
      } catch (error) {
        console.error(error);
        const retryable = error instanceof TypeError
          || (error instanceof Error && (error as Error & { retryable?: boolean }).retryable === true);
        const retryAt = error instanceof Error ? (error as Error & { retryAt?: number }).retryAt : undefined;
        if (submissionStarted && retryable && leadPayload && await queueLeadForRetry(API_ROUTES.lead, leadPayload, retryAt)) {
          scheduleLeadRetry();
          // fetch не смог достучаться до сервера (нет сети/офлайн) — не потеряем заявку,
          // сохраним и отправим автоматически при восстановлении связи.
          setFormData({ name: '', email: '', phone: '', budget: '', message: '' });
          setTelegramUsername('');
          setHpTrap('');
          setContactMethod('telegram');
          setAgreed(false);
          const isNetworkError = error instanceof TypeError || (typeof navigator !== 'undefined' && navigator.onLine === false);
          setNotice({
            tone: 'info',
            title: isNetworkError ? 'Сейчас нет связи — заявка не потеряна' : 'Сервер временно недоступен — заявка сохранена',
            text: isNetworkError
              ? 'Она сохранена в этом браузере. Как только интернет вернётся, сайт отправит её сам.'
              : 'Сервер сейчас не ответил — повторим отправку автоматически в течение нескольких минут; если срочно — напишите в Telegram.',
          });
        } else {
          setNotice({
            tone: 'error',
            title: 'Заявка не отправилась',
            text: retryable
              ? 'Не удалось отправить или сохранить заявку в браузере. Данные остались в форме — попробуйте ещё раз или напишите в Telegram.'
              : error instanceof Error ? error.message : 'Попробуйте ещё раз или напишите в Telegram.',
          });
        }
      } finally {
        submittingRef.current = false;
        // На время отправки кнопка выключена, и фокус уходил на страницу:
        // следующий Tab уводил к другой секции (DA-164). Если фокус потерян,
        // после ответа он возвращается на кнопку отправки.
        if (typeof document !== 'undefined' && (!document.activeElement || document.activeElement === document.body)) {
          restoreSubmitFocus.current = true;
        }
        setIsSubmitting(false);
      }
    },
    [formData, navigate, agreed, contactMethod, telegramUsername, hpTrap, phoneCode, getTurnstileToken],
  );


  const handleSetTelegramUsername = useCallback((e: React.ChangeEvent<HTMLInputElement>) => {
    if (submittingRef.current) return;
    trackFirstFormInteraction('telegramUsername');
    setTelegramUsername(e.target.value);
  }, [trackFirstFormInteraction]);

  const handleSetContactMethod = useCallback((method: ContactMethod) => {
    if (submittingRef.current) return;
    trackFirstFormInteraction('contactMethod');
    setContactMethod(method);
  }, [trackFirstFormInteraction]);

  const handleSetHpTrap = useCallback((e: React.ChangeEvent<HTMLInputElement>) => {
    setHpTrap(e.target.value);
  }, []);

  const radioHover = !book && !isTouch ? { whileHover: { scale: 1.05 } } : {};
  const benefitHover = !book && !isTouch ? { whileHover: { scale: 1.1 } } : {};

  return (
    <section
      id="contact"
      ref={sectionRef}
      aria-labelledby={book ? 'brief-title' : undefined}
      className={book ? 'book-contact' : 'relative py-16 md:py-24 overflow-hidden'}
      style={book ? undefined : { contain: 'layout style paint' }}
    >
      {!book && <>
        {/*
          Пятна всегда в разметке, а вне экрана только стоят на паузе. Раньше они
          монтировались и размонтировались на каждом пересечении границы секции:
          возврат прокруткой вверх заново вставлял два слоя с размытием в 128 px,
          и первая их отрисовка съедала кадр ровно в момент движения страницы.
        */}
        {/* Пульсация — на обёртке, размытие — на неподвижном пятне внутри: размытие рисуется один раз, а не на каждом кадре прокрутки (рывки на iPhone). Вид тот же. */}
        <div
          className="ww-ambient-motion pointer-events-none absolute top-0 left-1/4 w-96 h-96 animate-pulse"
          style={{ willChange: 'opacity' }}
        >
          <div className="h-full w-full rounded-full bg-primary/20 blur-[128px]" />
        </div>
        <div
          className="ww-ambient-motion pointer-events-none absolute bottom-0 right-1/4 w-96 h-96 animate-pulse"
          style={{ animationDelay: '1s', willChange: 'opacity' }}
        >
          <div className="h-full w-full rounded-full bg-accent/20 blur-[128px]" />
        </div>
      </>}

      <div className={book ? 'book-contact-wrap' : 'relative max-w-7xl mx-auto px-4 sm:px-6 lg:px-8'}>
        <div className="grid lg:grid-cols-2 gap-8 md:gap-12 items-start">
          {/* Левая часть */}
          <m.div
            initial={book ? false : { opacity: 0, x: -50 }}
            whileInView={{ opacity: 1, x: 0 }}
            viewport={{ once: true }}
            transition={{ duration: 0.6 }}
            className={book ? 'book-letter' : 'space-y-6'}
          >
            <div className={book ? 'book-letter-badge' : 'inline-flex items-center gap-2 px-4 py-2 rounded-full bg-gradient-to-r from-primary/10 to-accent/10 border border-primary/20 backdrop-blur-sm'}>
              <Sparkles size={18} className={book ? undefined : 'w-4 h-4 text-primary animate-pulse ww-ambient-motion'} />
              <span className={book ? undefined : 'text-sm text-primary font-semibold'}>{content.badge}</span>
            </div>
            {book ? (
              <h2 id="brief-title" style={managedTitleStyle(content.typography)}>
                {typographText(content.titlePrefix)}
                {content.titlePrefix && content.titleAccent && <br />}
                <em>{typographText(content.titleAccent)}</em>
              </h2>
            ) : (
            <h2 ref={titleRef} style={managedTitleStyle(content.typography)} className={`max-w-[20ch] text-balance text-2xl sm:text-3xl md:text-4xl lg:text-5xl font-bold leading-[1.12] ${managedTitleClasses(content.typography, 'contact')}`}>
              <AccentTitle prefix={content.titlePrefix} accent={content.titleAccent} />
            </h2>
            )}
            <p style={managedBodyStyle(content.typography)} className={`max-w-[62ch] text-pretty text-[12.5px] min-[390px]:text-[13px] sm:text-sm md:text-lg text-muted-foreground leading-relaxed ${managedBodyClasses(content.typography)}`}>
              {book ? typographText(content.description) : content.description}
            </p>
            <div className={book ? 'book-benefits' : 'space-y-4 pt-4'}>
              {benefits.map((item, index) => (
                <m.div
                  key={index}
                  className="flex items-start gap-4 group"
                  initial={book ? false : { opacity: 0, x: -20 }}
                  whileInView={{ opacity: 1, x: 0 }}
                  viewport={{ once: true }}
                  transition={{ delay: item.delay, duration: 0.5 }}
                >
                  <m.div
                    className="flex-shrink-0 w-12 h-12 rounded-xl bg-gradient-to-br from-primary/20 to-accent/20 border border-primary/30 flex items-center justify-center transition-transform"
                    {...benefitHover}
                  >
                    <item.icon className="w-6 h-6 text-primary" />
                  </m.div>
                  <div className="min-w-0">
                    {book ? <h3>{item.title}</h3> : <h4 className="font-semibold mb-1">{item.title}</h4>}
                    <p className="text-pretty text-sm text-muted-foreground leading-relaxed">{item.description}</p>
                  </div>
                </m.div>
              ))}
            </div>
            {book && (
              <div className="book-signature">
                <span>Руслан</span>
                <small><b>Руслан · </b>В digital-рекламе с 2020 года<br />Под брендом Whale Wizard с 2022 года</small>
              </div>
            )}
          </m.div>

          {/* Правая часть – форма */}
          <m.div
            initial={book ? false : { opacity: 0, x: 50 }}
            whileInView={{ opacity: 1, x: 0 }}
            viewport={{ once: true }}
            transition={{ duration: 0.6 }}
          >
            <div className={book ? 'book-binding' : 'relative p-4 sm:p-6 md:p-8 rounded-3xl bg-card/50 backdrop-blur-xl border border-border shadow-2xl'}>
              {!book && <>
                <div className="pointer-events-none absolute inset-0 rounded-3xl bg-gradient-to-br from-primary/10 via-accent/10 to-secondary/10 opacity-50" />
                <div className="pointer-events-none absolute inset-0 rounded-3xl bg-gradient-to-tr from-primary/5 to-accent/5 animate-pulse ww-ambient-motion" />
                <div className="pointer-events-none absolute top-0 right-0 w-32 h-32 bg-gradient-to-br from-primary/20 to-transparent rounded-3xl blur-2xl" />
                <div className="pointer-events-none absolute bottom-0 left-0 w-32 h-32 bg-gradient-to-tr from-accent/20 to-transparent rounded-3xl blur-2xl" />
              </>}

              <div className="relative">
                {isSubmitted ? (
                  <m.div
                    className="text-center py-12 space-y-4"
                    initial={{ scale: 0.8, opacity: 0 }}
                    animate={{ scale: 1, opacity: 1 }}
                    transition={{ duration: 0.5 }}
                    style={{ willChange: 'transform, opacity' }}
                  >
                    <div className="relative w-16 h-16 mx-auto">
                      <div className="absolute inset-0 rounded-full bg-gradient-to-br from-primary to-accent flex items-center justify-center animate-pulse">
                        <CheckCircle2 className="w-8 h-8 text-white" />
                      </div>
                      <div className="absolute inset-0 rounded-full bg-gradient-to-br from-primary to-accent opacity-50 animate-ping" />
                    </div>
                    <h3 className="text-xl md:text-2xl font-bold">Заявка отправлена</h3>
                    <p className="text-sm md:text-base text-muted-foreground">Спасибо. Посмотрю вводные и свяжусь по указанному контакту.</p>
                  </m.div>
                ) : (
                  <form onSubmit={handleSubmit} aria-busy={isSubmitting} className={book ? 'book-fields' : 'space-y-5'}>
                    {/* Honeypot – невидимое поле для ботов */}
                    <div style={{ position: 'absolute', left: '-9999px' }} aria-hidden="true">
                      <label htmlFor="hp_trap">Оставьте пустым</label>
                      <input
                        type="text"
                        id="hp_trap"
                        name="hp_trap"
                        value={hpTrap}
                        onChange={handleSetHpTrap}
                        tabIndex={-1}
                        autoComplete="off"
                      />
                    </div>

                    {/* Имя */}
                    <div className="relative">
                      <label htmlFor="contact-name" className="block text-sm mb-2 font-medium">Имя *</label>
                      <div className="relative">
                        <Input
                          id="contact-name"
                          name="name"
                          type="text"
                          required
                          value={formData.name}
                          onChange={handleChange}
                          onFocus={() => {
                            setFocusedField('name');
                            trackFirstFormInteraction('name');
                          }}
                          onBlur={() => setFocusedField(null)}
                          placeholder="Ваше имя"
                          autoComplete="name"
                          className="bg-background/50 border-border/50 focus:border-primary focus:bg-background/70 transition-all backdrop-blur-sm"
                        />
                        {!book && focusedField === 'name' && (
                          <m.div
                            initial={{ scale: 0.8, opacity: 0 }}
                            animate={{ scale: 1, opacity: 1 }}
                            className="absolute inset-0 rounded-lg border-2 border-primary/50 pointer-events-none"
                          />
                        )}
                      </div>
                    </div>

                    {/* Email */}
                    <div className="relative">
                      <label htmlFor="contact-email" className="block text-sm mb-2 font-medium">Email *</label>
                      <div className="relative">
                        <Input
                          id="contact-email"
                          name="email"
                          type="email"
                          required
                          value={formData.email}
                          onChange={handleChange}
                          onFocus={() => {
                            setFocusedField('email');
                            trackFirstFormInteraction('email');
                          }}
                          onBlur={() => setFocusedField(null)}
                          placeholder="your@email.com"
                          autoComplete="email"
                          className="bg-background/50 border-border/50 focus:border-primary focus:bg-background/70 transition-all backdrop-blur-sm"
                        />
                        {!book && focusedField === 'email' && (
                          <m.div
                            initial={{ scale: 0.8, opacity: 0 }}
                            animate={{ scale: 1, opacity: 1 }}
                            className="absolute inset-0 rounded-lg border-2 border-primary/50 pointer-events-none"
                          />
                        )}
                      </div>
                    </div>

                    {/* Телефон */}
                    <div className="relative">
                      <label htmlFor="contact-phone" className="block text-sm mb-2 font-medium">Телефон *</label>
                      <div className={book ? 'book-phone' : 'group relative flex items-stretch gap-2 rounded-xl border border-border/60 bg-gradient-to-br from-background/70 via-background/50 to-background/70 p-1.5 backdrop-blur-md transition-all focus-within:border-primary/50 focus-within:shadow-lg focus-within:shadow-primary/20'}>
                        <div className="w-[116px] shrink-0 sm:w-[220px]">
                        <Select name="phone_country" open={countrySelectOpen} onOpenChange={setCountrySelectOpen} value={phoneCountryCode} onValueChange={handleSetPhoneCountry}>
                          <SelectTrigger
                            aria-label="Код страны"
                            className="h-10 gap-1.5 rounded-lg border-border/40 bg-background/70 px-2 text-xs font-medium backdrop-blur-sm hover:border-primary/40 focus-visible:ring-primary/25 sm:gap-2 sm:px-3 sm:text-sm"
                          >
                            <span className="flex min-w-0 flex-1 items-center gap-1.5">
                              <CountryFlag countryCode={selectedPhoneOption?.code ?? DEFAULT_COUNTRY_PHONE_CODE} alt="" eager className="block h-[13px] w-[18px] min-w-[18px] shrink-0 rounded-[2px] object-cover shadow-sm" />
                              <span className="shrink-0 sm:hidden">{phoneCode}</span>
                              <span className="hidden min-w-0 flex-1 truncate sm:block">{selectedPhoneName}</span>
                              <span className="hidden shrink-0 sm:block">({phoneCode})</span>
                            </span>
                          </SelectTrigger>
                          <SelectContent className="max-h-80 rounded-2xl border-border/70 bg-background/95 shadow-2xl backdrop-blur-xl">
                            {(countrySelectOpen
                              ? COUNTRY_PHONE_OPTIONS
                              : COUNTRY_PHONE_OPTIONS.filter((option) => option.code === phoneCountryCode)
                            ).map((option) => (
                              <SelectItem key={option.code} value={option.code} className="rounded-lg py-2 text-sm">
                                <span className="flex min-w-0 items-center gap-2">
                                  <CountryFlag countryCode={option.code} className="inline-block h-[13px] w-[18px] shrink-0 rounded-[2px] object-cover shadow-sm" />
                                  <span className="min-w-0 flex-1 truncate">{getCountryPhoneName(option)}</span>
                                  <span className="shrink-0">({option.dial})</span>
                                </span>
                              </SelectItem>
                            ))}
                          </SelectContent>
                        </Select>
                        </div>
                        <Input
                          id="contact-phone"
                          name="phone"
                          type="tel"
                          required
                          value={formData.phone}
                          onChange={handleChange}
                          onFocus={() => {
                            setFocusedField('phone');
                            trackFirstFormInteraction('phone');
                          }}
                          onBlur={() => setFocusedField(null)}
                          placeholder="555 123 4567"
                          autoComplete="tel-national"
                          className="h-10 min-w-0 flex-1 border-border/40 bg-background/70 focus:border-primary/50 focus:bg-background/80 transition-all backdrop-blur-sm"
                        />
                      </div>
                    </div>

                    {/* Бюджет */}
                    <div>
                      <p className="block text-sm mb-3 font-medium">Бюджет на рекламу в месяц</p>
                      <div className={book ? 'book-budget' : 'grid grid-cols-2 gap-2 sm:gap-3'}>
                        {budgetOptions.map((option) => (
                          <m.div
                            key={option.value}
                            {...radioHover}
                            whileTap={book ? undefined : { scale: 0.95 }}
                            // Анимации нажатия motion делает обёртку фокусируемой —
                            // лишняя остановка Tab, на которой Space и Enter ничего не
                            // выбирали (DA-163). Фокус принимает сама радиокнопка.
                            tabIndex={-1}
                            className="relative"
                          >
                            <input
                              type="radio"
                              id={`budget-${option.value.replace(/[^a-zA-Z0-9_-]/g, "-")}`}
                              name="budget"
                              value={option.value}
                              checked={formData.budget === option.value}
                              onChange={handleChange}
                              className="peer sr-only"
                            />
                            <label
                              htmlFor={`budget-${option.value.replace(/[^a-zA-Z0-9_-]/g, "-")}`}
                              className={`flex min-w-0 items-center justify-center min-[440px]:justify-start gap-1.5 px-2.5 py-2.5 sm:gap-3 sm:p-4 rounded-xl cursor-pointer transition-all duration-300 bg-background/50 border border-border/50 backdrop-blur-sm hover:border-primary/50 hover:bg-background/70 peer-checked:border-primary peer-checked:shadow-lg peer-checked:shadow-primary/20 peer-focus-visible:ring-2 peer-focus-visible:ring-primary/70 peer-focus-visible:ring-offset-2 peer-focus-visible:ring-offset-background`}
                              style={
                                !book && formData.budget === option.value
                                  ? { backgroundImage: `linear-gradient(to bottom right, ${option.bgGradient})` }
                                  : {}
                              }
                            >
                              <div
                                className={`hidden min-[440px]:flex flex-shrink-0 w-8 h-8 rounded-lg bg-gradient-to-br ${option.color} border border-primary/30 items-center justify-center`}
                              >
                                <option.icon className="w-4 h-4 text-primary" />
                              </div>
                              <div className="flex-1 min-w-0">
                                <div className="whitespace-nowrap text-center min-[440px]:text-left text-[11px] min-[375px]:text-xs sm:text-sm font-semibold leading-tight">{option.label}</div>
                              </div>
                              {!book && formData.budget === option.value && (
                                <m.div initial={{ scale: 0 }} animate={{ scale: 1 }} className="flex-shrink-0">
                                  <CheckCircle2 className="w-3.5 h-3.5 sm:w-5 sm:h-5 text-primary" />
                                </m.div>
                              )}
                            </label>
                          </m.div>
                        ))}
                      </div>
                    </div>

                    {/* О проекте */}
                    <div className="relative">
                      <label htmlFor="contact-message" className="block text-sm mb-2 font-medium">Расскажите о вашем проекте</label>
                      <div className="relative">
                        <Textarea
                          id="contact-message"
                          name="message"
                          value={formData.message}
                          onChange={handleChange}
                          onFocus={() => {
                            setFocusedField('message');
                            trackFirstFormInteraction('message');
                          }}
                          onBlur={() => setFocusedField(null)}
                          placeholder="Коротко: продукт, география, текущая реклама и что нужно"
                          autoComplete="off"
                          rows={book ? 2 : 4}
                          className="bg-background/50 border-border/50 focus:border-primary focus:bg-background/70 transition-all resize-none backdrop-blur-sm"
                        />
                        {!book && focusedField === 'message' && (
                          <m.div
                            initial={{ scale: 0.8, opacity: 0 }}
                            animate={{ scale: 1, opacity: 1 }}
                            className="absolute inset-0 rounded-lg border-2 border-primary/50 pointer-events-none"
                          />
                        )}
                      </div>
                    </div>

                    <ContactMethodPicker value={contactMethod} onChange={handleSetContactMethod} />

                    {/* Условный блок */}
                    <div className={book ? 'book-reply' : 'min-h-[70px] md:min-h-[60px] transition-all duration-300'}>
                      <AnimatePresence mode="wait">
                        {contactMethod === 'telegram' && (
                          <m.div
                            key="telegram"
                            initial={{ opacity: 0, y: -5 }}
                            animate={{ opacity: 1, y: 0 }}
                            exit={{ opacity: 0, y: -5 }}
                            transition={{ duration: 0.15 }}
                            className="mt-2"
                          >
                            <label htmlFor="telegram-username" className="block text-sm mb-2 font-medium">
                              Telegram, если удобнее
                            </label>
                            <Input
                              id="telegram-username"
                              name="telegram_username"
                              type="text"
                              value={telegramUsername}
                              onChange={handleSetTelegramUsername}
                              placeholder="@username"
                              autoComplete="off"
                              className="bg-background/50 border-border/50 focus:border-primary focus:bg-background/70 transition-all backdrop-blur-sm"
                            />
                          </m.div>
                        )}
                        {contactMethod === 'whatsapp' && (
                          <m.div
                            key="whatsapp"
                            initial={{ opacity: 0, y: -5 }}
                            animate={{ opacity: 1, y: 0 }}
                            exit={{ opacity: 0, y: -5 }}
                            transition={{ duration: 0.15 }}
                            className="mt-2"
                          >
                            <div className="p-3 rounded-xl bg-primary/5 border border-primary/20 text-xs text-muted-foreground">
                              Сообщение придёт на WhatsApp, привязанный к указанному выше номеру.
                            </div>
                          </m.div>
                        )}
                      </AnimatePresence>
                    </div>

                    {/* Чекбокс согласия */}
                    <div className={book ? 'book-agreement' : 'grid grid-cols-[1.25rem_minmax(0,1fr)] items-start gap-2.5 sm:gap-3 rounded-xl border border-border/30 bg-background/20 px-3 py-2.5 sm:border-0 sm:bg-transparent sm:p-0'}>
                      <label htmlFor="consent" className="relative flex h-11 w-11 -m-3 -mt-[11px] shrink-0 cursor-pointer items-center justify-center">
                        <input
                          type="checkbox"
                          id="consent"
                          name="consent"
                          checked={agreed}
                          onChange={(e) => { if (submittingRef.current) return; setAgreed(e.target.checked); if (e.target.checked) setNotice(null); }}
                          // Краткое имя галочки (DA-157): метка вокруг неё пустая, и
                          // экранный диктор называл её просто «флажок». Полная
                          // юридическая фраза остаётся описанием, ссылки в ней работают.
                          aria-label="Согласие на обработку персональных данных"
                          aria-describedby="contact-form-consent-copy"
                          className="consent-checkbox h-5 w-5"
                        />
                      </label>
                      <LegalConsentCopy
                        id="contact-form-consent-copy"
                        className="max-w-[64ch]"
                        onPrivacyClick={() => setLegalDoc('privacy')}
                        onOfferClick={() => setLegalDoc('offer')}
                      />
                    </div>

                    {/*
                      Место для проверки Turnstile. У обычного посетителя
                      контейнер пустой и нулевой высоты — форма не «прыгает» и
                      ничего не резервирует. Виджет появляется здесь, только
                      если Cloudflare решил проверить человека.
                    */}
                    <div ref={turnstileRef} className="empty:hidden" />

                    {/* Сообщение формы вместо системного окна браузера. */}
                    <FormNotice notice={notice} />

                    {verificationFailed && (
                      <div role="alert" className="rounded-xl border border-destructive/40 bg-destructive/10 p-4 text-sm">
                        <p className="mb-2">
                          Не удалось подтвердить, что вы не робот. Обновите страницу и попробуйте ещё раз.
                        </p>
                        <p>
                          Если не помогает — напишите напрямую:{' '}
                          <a
                            href="https://t.me/white_rsh"
                            target="_blank"
                            rel="noopener noreferrer"
                            className="underline underline-offset-4 font-medium"
                          >
                            <PlatformMark platform="telegram" tone="color" size={15} />{' '}Telegram @white_rsh
                          </a>
                        </p>
                      </div>
                    )}

                    {/* Кнопка отправки */}
                    <Button
                      type="submit"
                      disabled={isSubmitting}
                      aria-busy={isSubmitting}
                      className="w-full bg-gradient-to-r from-primary to-accent hover:opacity-90 transition-all group relative overflow-hidden shadow-lg shadow-primary/30"
                      size="lg"
                    >
                      <span aria-hidden="true" className="pointer-events-none block absolute inset-0 bg-gradient-to-r from-transparent via-white/20 to-transparent translate-x-[-100%] group-hover:translate-x-[100%] transition-transform duration-1000" />
                      {isSubmitting ? (
                        <>
                          <Loader2 aria-hidden="true" className="mr-2 w-5 h-5 animate-spin relative" />
                          <span className="relative">Отправка…</span>
                        </>
                      ) : (
                        <>
                          <span className="relative">Отправить вводные</span>
                          <Send className="ml-2 w-5 h-5 group-hover:translate-x-1 transition-transform relative" />
                        </>
                      )}
                    </Button>

                    <p className="text-xs text-muted-foreground text-center">
                      Нажимая кнопку, вы подтверждаете своё согласие с условиями выше.
                    </p>
                  </form>
                )}
              </div>
            </div>
          </m.div>
        </div>
      </div>

      {legalDoc && <LegalDialog initial={legalDoc} onClose={() => setLegalDoc(null)} />}
    </section>
  );
}

export default memo(ContactForm);
