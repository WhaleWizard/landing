import { bookImage } from './bookImage';
import { BookAnchor } from './BookAnchor';
import { useRef, useState, type ReactNode } from 'react';
import { Link } from 'react-router';
import { useMountedOnClient } from '../../hooks/useMountedOnClient';
import { useIsPathHiddenInNav } from '../../utils/pageLocks';
import { useMagnifier } from './useMagnifier';
import { offerCalculatorBrief } from '../../calculator/contactBrief';
import { useSiteSection } from '../../hooks/useServiceContent';
import { defaultCTA } from './editionCopy';
import './chapters.css';


const conciergePath = '/cases/prodvizhenie-premialnogo-konserzh-servisa-klienty-i-trafik-dlya-konserzh-servisa-cherez-targetirovannuyu-reklamu';

function Arrow() {
  return <span className="arrow" aria-hidden="true" />;
}

function Brief({ subject, children }: { subject: string; children: ReactNode }) {
  return (
    <BookAnchor className="button" href="#contact" onClick={() => {
      offerCalculatorBrief(subject);
    }}>
      {children} <Arrow />
    </BookAnchor>
  );
}

const examples = [
  {
    label: 'Меня уже ищут',
    query: 'туры к китам',
    title: 'Поисковая реклама',
    text: 'Покажу рекламу морских экскурсий тем, кто ищет тур к китам. Проверю, какие запросы приводят к бронированию.',
  },
  {
    label: 'Хочу продвигать каталог',
    query: 'подводная камера',
    title: 'Shopping и Performance Max',
    text: 'Покупатель сравнит камеры по фото и цене прямо в Google. Я проверю, какие модели выгодно продвигать.',
  },
  {
    label: 'Хочу показать продукт',
    query: 'съёмка под водой',
    title: 'Видеореклама на YouTube',
    text: 'Покажем кадры, снятые на камеру во время погружения. Сравню ролики по стоимости заказа в магазине.',
  },
];

function SearchContent({ index, onSelect }: { index: number; onSelect?: (index: number) => void }) {
  const { query, title, text } = examples[index];
  const print = !onSelect;
  const more = <>Подробнее о Google Ads <Arrow /></>;
  return (
    <div className="wrap">
      <div className="md-search">
        <div className="md-query">
          <div className="md-sheet">
            <img src="/images/ww-book-1/images/home-paper/google-composition.webp" alt="" width="1440" height="810" loading="lazy" />
            <div className="md-strip">
              <svg fill="none" stroke="currentColor" strokeWidth="1.7" viewBox="0 0 24 24" aria-hidden="true">
                <circle cx="10" cy="10" r="7.5" />
                <path d="M15.5 15.5 22 22" />
              </svg>
              <span key={query}>{query}</span>
            </div>
          </div>
        </div>
        <div className="md-choice">
          <h2 id={print ? undefined : 'md-google-title'}>Google Ads</h2>
          <p className="md-lede">С какой задачи начнём?</p>
          <div className="md-intents" role={print ? undefined : 'group'} aria-label={print ? undefined : 'Задача для Google Ads'}>
            {examples.map(({ label }, i) => onSelect ? (
              <button type="button" key={label} aria-pressed={i === index} aria-controls="md-answer" onClick={() => onSelect(i)}>
                {label}
              </button>
            ) : (
              <span key={label} className={i === index ? 'md-current' : undefined}>{label}</span>
            ))}
          </div>
          <div className="md-response" id={print ? undefined : 'md-answer'} aria-live={print ? undefined : 'polite'} aria-atomic={print ? undefined : true}>
            <h3 key={title}>{title}</h3>
            <p key={text}>{text}</p>
          </div>
          {print ? <span className="link">{more}</span> : <Link className="link" to="/google-ads/">{more}</Link>}
        </div>
      </div>
    </div>
  );
}

function GoogleChapter() {
  const [index, setIndex] = useState(0);
  const root = useRef<HTMLElement>(null);
  const mounted = useMountedOnClient();
  useMagnifier(root);
  return (
    <section ref={root} id="google" className="section light md-google" aria-labelledby="md-google-title">
      <SearchContent index={index} onSelect={setIndex} />
      <div className="md-glass" aria-hidden="true">
        <div className="md-grip" />
        <div className="md-lens">
          {/* The magnified layer has no interactive descendants, IDs or live regions. */}
          <div className="md-print light section">{mounted && <SearchContent index={index} />}</div>
        </div>
      </div>
    </section>
  );
}

const films = [
  { id: 'cinema', label: 'Кино' },
  { id: 'shop', label: 'Продукт' },
  { id: 'type', label: 'Типографика' },
];

function Reels({ contact }: { contact: boolean }) {
  const dialog = useRef<HTMLDialogElement>(null);
  const player = useRef<HTMLVideoElement>(null);
  function play(id: string) {
    const video = player.current;
    if (!dialog.current || !video) return;
    video.poster = '/images/ww-book-1/film/' + id + '.webp';
    video.src = '/images/ww-book-1/film/' + id + '.mp4';
    dialog.current.showModal();
    void video.play().catch(() => { /* Playback can still be started with native controls. */ });
  }
  function stop() {
    const video = player.current;
    if (!video || dialog.current?.open) return;
    video.pause();
    video.removeAttribute('src');
    video.load();
  }
  return (
    <section className="section light reels" id="reels">
      <div className="wrap">
        <div className="film-top">
          <div className="reel-copy">
            <h2>Reels<br /><em>под ключ</em></h2>
            <p>От первой идеи до монтажа. Соберу серию коротких роликов в одном стиле для вашего бренда.</p>
            <Link className="link" to="/reels/">Все примеры <Arrow /></Link>
          </div>
          <div className="frames">
            {films.map(({ id, label }) => (
              <button key={id} type="button" data-film={id} aria-label={'Смотреть ролик «' + label + '»'} onClick={() => play(id)}>
                <img loading="lazy" src={'/images/ww-book-1/film/' + id + '.webp'} alt="" />
                <span aria-hidden="true" />
              </button>
            ))}
          </div>
        </div>
        <div className="film-price">
          <h3>10 Reels <em>за $100</em></h3>
          <p>Сначала согласуем пробный ролик, затем я подготовлю всю серию.</p>
          {contact && <Brief subject="Хочу заказать серию из 10 Reels. ">Обсудить серию</Brief>}
        </div>
      </div>
      <dialog ref={dialog} className="cinema" aria-label="Пример Reels" onClose={stop}
        onClick={event => { if (event.target === event.currentTarget) event.currentTarget.close(); }}>
        <button type="button" aria-label="Закрыть видео" onClick={() => dialog.current?.close()}>×</button>
        <video ref={player} playsInline controls preload="none" loop />
      </dialog>
    </section>
  );
}

export function CombinedChapter({ contact }: { contact: boolean }) {
  const cta = useSiteSection('site:home', 'callToAction', defaultCTA);
  return (
    <section id="complex" className="section night md-complex" aria-labelledby="md-complex-title">
      <div className="wrap">
        <p className="eyebrow">Google + Meta</p>
        <h2 id="md-complex-title">Как два канала приводят<br /> к&nbsp;<em>одной покупке</em></h2>
        <div className="md-plan">
          <img src="/images/ww-book-1/images/home-paper/complex-lamp-reference.webp" loading="lazy" width="482" height="336" alt="Настольная лампа из примера интернет-магазина" />
          <ol>
            <li><h3>Увидел в ленте</h3><p>В Instagram покупатель увидел настольную лампу и&nbsp;запомнил модель.</p></li>
            <li><h3>Нашёл в поиске</h3><p>Ввёл название в&nbsp;Google и&nbsp;заказал лампу в&nbsp;магазине.</p></li>
            <li><h3>Оплатил один раз</h3><p>Сверяю номера заказов в&nbsp;отчётах Google и&nbsp;Meta, чтобы учесть выручку один раз.</p></li>
          </ol>
        </div>
        {contact && (
          <div className="md-end">
            <div><p>{cta.title}</p>{cta.description && <p>{cta.description}</p>}</div>
            <Brief subject="Хочу обсудить Google Ads и Meta Ads. ">{cta.button}</Brief>
          </div>
        )}
      </div>
    </section>
  );
}

export function Chapters({ contact }: { contact: boolean }) {
  const hidden = useIsPathHiddenInNav();
  return (
    <>
      {!hidden('/meta-apps/') && (
        <section id="apps" className="section light md-apps" aria-labelledby="md-app-title">
          <div className="wrap">
            <p className="eyebrow">Meta Apps</p>
            <h2 id="md-app-title">Продвижение <em>приложений</em></h2>
            <div className="md-plan">
              <figure>
                <img loading="lazy" width="1200" height="900" alt="Приложение с иллюстрацией кита на экране телефона" {...bookImage('/images/ww-book-1/images/home-paper/apps-composition.webp', '(max-width: 800px) 95vw, min(58vw, 918px)')} />
              </figure>
              <div className="md-steps">
                <p className="md-lede">Кто вернулся после установки и&nbsp;кто оформил подписку?</p>
                <div className="md-disclosure">
                  <details {...{ name: 'md-app' }} open>
                    <summary>Настройка измерений</summary>
                    <p>Проверяю, что приложение передаёт в&nbsp;аналитику каждую регистрацию и&nbsp;оплату один раз.</p>
                  </details>
                  <details {...{ name: 'md-app' }}>
                    <summary>Путь пользователя</summary>
                    <p>Сравниваю, сколько людей дошли до&nbsp;пробного периода, сколько оплатили и&nbsp;сколько продлили подписку.</p>
                  </details>
                  <details {...{ name: 'md-app' }}>
                    <summary>Оптимизация рекламы</summary>
                    <p>Сопоставляю расходы на&nbsp;каждое объявление с&nbsp;выручкой от тех, кто по нему пришёл.</p>
                  </details>
                </div>
                <Link className="button" to="/meta-apps/">Подробнее о Meta Apps <Arrow /></Link>
              </div>
            </div>
          </div>
        </section>
      )}
      {!hidden('/meta-ads/') && (
        <section id="meta" className="section night md-meta" aria-labelledby="md-meta-title">
          <div className="wrap">
            <div className="md-studio">
              <div>
                <h2 id="md-meta-title">Meta Ads</h2>
                <p className="md-lede">Реклама в&nbsp;Instagram и&nbsp;Facebook</p>
                <p className="md-copy">Тестирую разные сюжеты и&nbsp;предложения. По&nbsp;данным о&nbsp;продажах смотрю, какие объявления приводят покупателей.</p>
                <Link className="link" to="/meta-ads/">Подробнее о Meta Ads <Arrow /></Link>
              </div>
              <img loading="lazy" {...bookImage('/images/ww-book-1/images/home-paper/meta-composition.webp', '(max-width: 800px) 95vw, min(58vw, 918px)')} alt="Три снимка из серии с китом" width="1200" height="900" />
            </div>
            <nav className="md-sectors" aria-label="Реклама по направлениям бизнеса">
              <Link to="/meta-ads/">
                <img src="/images/ww-book-1/art/ecommerce-photo-800.webp" alt="" loading="lazy" />
                <span>Интернет-магазины</span>
                <small>От просмотра товара до&nbsp;покупки</small>
              </Link>
              {!hidden(conciergePath) && (
                <Link to={conciergePath}>
                  <img src="/images/ww-book-1/art/concierge-photo-800.webp" alt="" loading="lazy" />
                  <span>Услуги</span>
                  <small>Кейс консьерж-сервиса</small>
                </Link>
              )}
              {!hidden('/online-schools/') && (
                <Link to="/online-schools/">
                  <img src="/images/ww-book-1/art/infoproduct-photo-800.webp" alt="" loading="lazy" />
                  <span>Онлайн-школы</span>
                  <small>От регистрации до&nbsp;оплаты курса</small>
                </Link>
              )}
            </nav>
          </div>
        </section>
      )}
      {!hidden('/google-ads/') && <GoogleChapter />}
      <CombinedChapter contact={contact} />
      {!hidden('/reels/') && <Reels contact={contact} />}
      {!hidden('/consult/') && (
        <section className="night section consult" id="consult">
          <div className="wrap">
            <img {...bookImage('/images/ww-book-1/art/consult.webp', '(max-width: 800px) 95vw, min(58vw, 918px)')} loading="lazy" alt="Раскрытый блокнот со схемой воронки продаж и карандашным наброском кита" />
            <div className="consult-note">
              <p className="eyebrow">Meta Ads &nbsp; / &nbsp; Google Ads</p>
              <h2>Консультация <br /><em>по рекламе</em></h2>
              <p>Разберём один вопрос на&nbsp;ваших данных. Например, почему заявки есть, а&nbsp;продаж мало. В&nbsp;конце встречи у&nbsp;вас будет план действий по&nbsp;приоритетам.</p>
              <div className="meeting"><strong>$70</strong><span>60–90 минут</span><span>Онлайн</span></div>
              <div className="meeting-actions">
                {contact && <Brief subject="Нужна консультация по рекламе. Мой вопрос — ">Задать вопрос</Brief>}
                <Link className="link" to="/consult/">Как проходит встреча</Link>
              </div>
            </div>
          </div>
        </section>
      )}
    </>
  );
}
