import { useId, useRef, useState } from 'react';
import { Link } from 'react-router';
import { useHorizontalSwipe } from '../../hooks/useHorizontalSwipe';
import { bookImage } from './bookImage';
import './mobileApps.css';

export const appSteps = [
  {
    title: 'Настройка измерений',
    text: 'Проверяю, что приложение передаёт в\u00a0аналитику каждую регистрацию и\u00a0оплату один раз.',
  },
  {
    title: 'Путь пользователя',
    text: 'Сравниваю, сколько людей дошли до\u00a0пробного периода, сколько оплатили и\u00a0сколько продлили подписку.',
  },
  {
    title: 'Оптимизация рекламы',
    text: 'Сопоставляю расходы на\u00a0каждое объявление с\u00a0выручкой от тех, кто по нему пришёл.',
  },
] as const;

const icons = [
  <path key="measure" d="M4 19V9m5 10V5m5 14v-7m5 7V8M2 22h20" />,
  <g key="journey"><circle cx="5" cy="5" r="2.6" /><circle cx="19" cy="19" r="2.6" /><path d="M8 5h8.5a3.5 3.5 0 0 1 0 7h-9a3.5 3.5 0 0 0 0 7H16" /></g>,
  <g key="target"><circle cx="11" cy="13" r="9" /><circle cx="11" cy="13" r="5" /><path d="m11 13 7-7v-3l3-2v2h2l-2 3h-3" /></g>,
];

export default function MobileApps() {
  const [current, setCurrent] = useState(0);
  const swipe = useRef<HTMLElement>(null);
  const target = useId();
  useHorizontalSwipe(swipe, delta => setCurrent(i => (i + appSteps.length + delta) % appSteps.length));

  return (
    <section ref={swipe} id="apps" className="section ma-apps" aria-labelledby="md-app-title">
      <div className="ma-night">
        <div className="ma-width">
          <h2 id="md-app-title">Продвижение <em>приложений</em></h2>
          <p className="ma-question">Кто вернулся после установки и&nbsp;кто оформил подписку?</p>
          <div className="ma-divider">
            <img className="ma-art" loading="lazy" alt="Приложение с иллюстрацией кита на экране телефона" width="1200" height="900"
              {...bookImage('/images/ww-book-1/images/home-paper/apps-composition.webp', '(max-width: 540px) 72vw, 389px')} />
            <div className="ma-selector" role="group" aria-label="Этапы продвижения">
              {appSteps.map(({ title }, i) => (
                <button type="button" key={title} aria-pressed={i === current} aria-controls={target} onClick={() => setCurrent(i)}>
                  <svg viewBox="0 0 24 24" width="22" height="22" fill="none" stroke="currentColor" strokeWidth="1.55" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                    {icons[i]}
                  </svg>
                  <span>{title}</span>
                </button>
              ))}
            </div>
          </div>
        </div>
      </div>
      <div className="ma-width">
        <div className="ma-platforms">
          <span>Meta Apps</span><i aria-hidden="true" />
          <span>iOS</span><span>Android</span>
        </div>
        <div className="ma-notes" id={target} aria-live="polite" aria-atomic="true">
          {appSteps.map(({ title, text }, i) => <p key={title} aria-hidden={current !== i}>{text}</p>)}
        </div>
        <Link className="button ma-about" to="/meta-apps/">Подробнее о Meta Apps <span className="arrow" aria-hidden="true" /></Link>
      </div>
    </section>
  );
}
