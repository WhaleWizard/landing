import { useCallback, useEffect, useMemo, useState } from 'react';
import {
  AlertTriangle,
  CheckCircle2,
  Circle,
  Copy,
  ExternalLink,
  Filter,
  Layers,
  Plus,
  Rocket,
  RotateCcw,
  Search,
  ShieldAlert,
  Sparkles,
  Trash2,
} from 'lucide-react';
import { confirmAsk, notify } from './AdminFeedback';
import { AdminSelect } from './AdminUI';
import { Dialog, DialogContent, DialogTitle } from '../ui/dialog';

export type LaunchpadCategory = 'tracking' | 'landing' | 'creatives' | 'campaign' | 'legal';
export type LaunchpadPriority = 'critical' | 'important' | 'recommended';

const launchPriority: Record<LaunchpadPriority, number> = { critical: 0, important: 1, recommended: 2 };

// Stable within each priority so marking a task never moves the next one under the pointer.
export function compareLaunchPriority(a: LaunchpadItem, b: LaunchpadItem) {
  return launchPriority[a.priority] - launchPriority[b.priority];
}

export interface LaunchpadItem {
  id: string;
  title: string;
  desc: string;
  category: LaunchpadCategory;
  priority: LaunchpadPriority;
  checkUrl?: string;
  tip?: string;
  isCustom?: boolean;
}

export interface LaunchpadTemplate {
  id: string;
  name: string;
  targetBadge: string;
  description: string;
  items: LaunchpadItem[];
}

export const TEMPLATES: LaunchpadTemplate[] = [
  {
    id: 'meta_leads',
    name: 'Meta Ads — Лидогенерация',
    targetBadge: 'Instagram / Facebook',
    description: 'Комплексный префлайт-чеклист для запуска лид-кампаний на сайт и Instant Forms',
    items: [
      {
        id: 'ml_meta_pixel',
        title: 'Meta Pixel установлен в <head> и шлет PageView',
        desc: 'Проверен расширением Meta Pixel Helper, статус зелёный, нет дублей base code',
        category: 'tracking',
        priority: 'critical',
        checkUrl: 'https://business.facebook.com/events_manager2/',
        tip: 'Убедитесь, что пиксель не грузится дважды через разные плагины или GTM.',
      },
      {
        id: 'ml_meta_capi',
        title: 'Meta CAPI (Conversions API) подключен и синхронизирован',
        desc: 'Серверные события Lead и PageView доходят с дедупликацией по event_id, EMQ (Event Quality) >= 8.0',
        category: 'tracking',
        priority: 'critical',
        tip: 'Сверьте дедупликацию в Test Events — серверное и браузерное события должны схлопываться в одно.',
      },
      {
        id: 'ml_gtm_ga4',
        title: 'GTM и GA4 настроены, поток данных активен',
        desc: 'Целевое действие generate_lead регистрируется в отчёте реального времени GA4',
        category: 'tracking',
        priority: 'important',
      },
      {
        id: 'ml_utm_template',
        title: 'Единый шаблон UTM-меток проверен в URL Parameters',
        // Тот же шаблон, что подставляет конструктор UTM, — два инструмента не советуют разное (CL-09).
        desc: 'Шаблон utm_source=fb&utm_medium=cpc&utm_campaign={{campaign.name}}&utm_content={{ad.name}}&utm_term={{adset.name}}',
        category: 'tracking',
        priority: 'critical',
        tip: 'Не зашивайте UTM прямо в ссылку сайта в Ads Manager, используйте поле URL Parameters.',
      },
      {
        id: 'ml_speed_mobile',
        // 1,8 с — порог «хорошо» для FCP; для LCP он 2,5 с (CL-09).
        title: 'Скорость мобильной посадочной: LCP до 2,5 с',
        desc: 'Тест в PageSpeed Insights пройден, критические стили заинлайнены, картинки в WebP',
        category: 'landing',
        priority: 'critical',
        checkUrl: 'https://pagespeed.web.dev/',
        tip: '90%+ трафика Meta — мобильный. Медленная страница сольет 40% кликов до первой секунды.',
      },
      {
        id: 'ml_form_crm',
        title: 'Тестовая отправка формы сохраняется в CRM и дублируется',
        desc: 'Заявка падает в базу, приходит уведомление в Telegram/Email, менеджер получает контакты',
        category: 'landing',
        priority: 'critical',
      },
      {
        id: 'ml_thankyou_page',
        title: 'Страница «Спасибо» настроена и не индексируется',
        desc: 'Установлен noindex, отслеживается факт конверсии, есть кнопка перехода в соцсеть/мессенджер',
        category: 'landing',
        priority: 'important',
      },
      {
        id: 'ml_privacy_policy',
        title: 'Политика конфиденциальности доступна в 1 клик',
        desc: 'Ссылка есть под каждой формой и в подвале, чекбокс согласия на обработку данных активен',
        category: 'legal',
        priority: 'critical',
        tip: 'Без явного согласия и ссылки на политику модерация Meta может отклонить лид-форму.',
      },
      {
        id: 'ml_creatives_ratio',
        title: 'Креативы подготовлены в пропорциях 1:1, 4:5 и 9:16',
        desc: 'Главный посыл и текст не обрезаются интерфейсом Stories/Reels (безопасные зоны 250px сверху и снизу)',
        category: 'creatives',
        priority: 'important',
      },
      {
        id: 'ml_offer_clarity',
        title: 'Оффер сформулирован по формуле «Результат + Срок + Гарантия»',
        desc: 'Понятный USP, отсутствие двусмысленных обещаний ("100% за 1 день"), триггеры доверия на креативе',
        category: 'creatives',
        priority: 'important',
      },
      {
        id: 'ml_policy_compliance',
        title: 'Креативы проверены на запрещенные темы Advertising Standards',
        desc: 'Нет элементов "До/После", агрессивных стрелок на интимные зоны, фальшивых кнопок play, сенсаций',
        category: 'creatives',
        priority: 'critical',
        tip: 'Избегайте прямого обращения "У вас проблемы с долгами?" — формулируйте через "Как законно списать долги".',
      },
      {
        id: 'ml_daily_budget',
        title: 'Дневной бюджет рассчитан с запасом на обучение (50 конверсий / нед)',
        // 50 конверсий за 7 дней — это ≈ 7 в сутки; при 5 × CPL выходило бы 35 (CL-09).
        desc: 'Бюджет группы ≥ 7 × целевая стоимость лида (CPL) в сутки: так набирается ~50 конверсий за неделю и группа выходит из фазы обучения',
        category: 'campaign',
        priority: 'important',
      },
      {
        id: 'ml_geo_exclusions',
        title: 'Геотаргетинг: выбраны «Люди, живущие здесь», исключены нецелевые регионы',
        desc: 'Убрана галочка "недавно бывавшие здесь", если бизнес оказывает услуги строго локально',
        category: 'campaign',
        priority: 'critical',
      },
      {
        id: 'ml_payment_method',
        title: 'Способ оплаты привязан, лимит аккаунта проверен',
        desc: 'Карта верифицирована, биллинг-порог установлен, баланс покрывает 3-5 дней открутки',
        category: 'campaign',
        priority: 'critical',
      },
    ],
  },
  {
    id: 'google_search',
    name: 'Google Ads — Поиск и PMax',
    targetBadge: 'Google Search / PMax',
    description: 'Чек-лист для запуска поисковых кампаний, смарт-баннеров и Performance Max',
    items: [
      {
        id: 'gs_conversion_tag',
        title: 'Тег конверсии Google Ads (Gtag/GTM) отправляет Enhanced Conversions',
        desc: 'Успешная отправка подтверждена в Google Tag Assistant, хешированные email/phone передаются',
        category: 'tracking',
        priority: 'critical',
        checkUrl: 'https://tagassistant.google.com/',
      },
      {
        id: 'gs_negative_keywords',
        title: 'Списки минус-слов привязаны на уровне кампании/аккаунта',
        desc: 'Базовый список нецелевых запросов ("бесплатно", "скачать", "своими руками", "вакансии", "реферат")',
        category: 'campaign',
        priority: 'critical',
        tip: 'Обязательно проверьте, чтобы минус-слова с широким соответствием случайно не заблокировали целевые ключи.',
      },
      {
        id: 'gs_ad_extensions',
        title: 'Настроены расширения (Assets): быстрые ссылки, уточнения, номер телефона',
        desc: 'Минимум 4 быстрые ссылки с описаниями, 4 уточнения и структурированные описания',
        category: 'creatives',
        priority: 'important',
      },
      {
        id: 'gs_landing_relevance',
        title: 'Релевантность посадочной страницы (Ad Relevance Score)',
        desc: 'H1 и текст посадочной напрямую отвечают на поисковый запрос группы объявлений',
        category: 'landing',
        priority: 'critical',
      },
      {
        id: 'gs_bid_strategy',
        title: 'Выбрана адекватная стратегия назначения ставок',
        desc: 'Для старта без истории: "Максимум кликов" с ограничением макс. цены клика, либо ручной CPC',
        category: 'campaign',
        priority: 'important',
      },
      {
        id: 'gs_search_partners',
        title: 'Отключены поисковые партнеры и КМС в поисковой кампании',
        desc: 'Сняты галочки "Включать поисковых партнеров Google" и "Включать контекстно-медийную сеть"',
        category: 'campaign',
        priority: 'critical',
        tip: 'Поисковые партнеры и КМС в обычной поисковой кампании часто дают мусорный кликфрод.',
      },
      {
        id: 'gs_geo_presence',
        title: 'Геолокация: настройка «Присутствие: Пользователи в целевом местоположении»',
        desc: 'Запрещен показ тем, кто только проявляет интерес к локации из других стран/городов',
        category: 'campaign',
        priority: 'critical',
      },
    ],
  },
  {
    id: 'express_audit',
    name: 'Экспресс-аудит проекта клиента',
    targetBadge: 'Аудит / Онбординг',
    description: 'Быстрая диагностика готовности инфраструктуры нового клиента к приёму платного трафика',
    items: [
      {
        id: 'ea_access_bm',
        title: 'Выданы партнерские доступы в Business Manager / Ads Manager',
        desc: 'Доступ сотрудника или через Business ID агентства с правами рекламодателя (не администратора)',
        category: 'campaign',
        priority: 'critical',
      },
      {
        id: 'ea_domain_verification',
        title: 'Домен верифицирован в Meta Business Manager через DNS TXT',
        // Ручную настройку приоритета событий (AEM) Meta в 2025 году убрала (CL-09).
        desc: 'Статус домена «Подтверждён» в настройках бизнеса Meta',
        category: 'tracking',
        priority: 'important',
      },
      {
        id: 'ea_crm_speed',
        title: 'Скорость обработки лида отделом продаж < 15 минут',
        desc: 'Регламент обработки лидов согласован с клиентом, автоответчик в мессенджере включен',
        category: 'landing',
        priority: 'critical',
        tip: 'Даже идеальный маркетинг бесполезен, если клиент перезванивает через 6 часов.',
      },
      {
        id: 'ea_ssl_cert',
        title: 'SSL-сертификат сайта валиден и автообновляется',
        desc: 'Нет смешанного контента (HTTP ресурсов на HTTPS), перенаправление 301 работает корректно',
        category: 'landing',
        priority: 'critical',
      },
      {
        id: 'ea_unit_economics',
        title: 'Согласованы допустимая стоимость заявки (CPL) и маржинальность',
        desc: 'Зафиксированы плановый средний чек, конверсия отдела продаж в сделку и точка безубыточности',
        category: 'campaign',
        priority: 'critical',
      },
    ],
  },
];

export const CATEGORY_NAMES: Record<LaunchpadCategory, string> = {
  tracking: 'Трекинг и аналитика',
  landing: 'Посадочная страница',
  creatives: 'Креативы и оффер',
  campaign: 'Кампания и биллинг',
  legal: 'Юридические требования',
};

function readChecklistRecord(key: string): Record<string, unknown> {
  try {
    const value: unknown = JSON.parse(localStorage.getItem(key) ?? '{}');
    if (value && typeof value === 'object' && !Array.isArray(value)) return value as Record<string, unknown>;
  } catch {
    // Storage can be unavailable or contain a damaged record.
  }
  return {};
}

type CheckedMap = Record<string, Record<string, boolean>>;

/** Отметки по шаблонам: только известные шаблоны и только true/false. */
function sanitizeCheckedMap(storedChecks: Record<string, unknown>): CheckedMap {
  const checkedMap: CheckedMap = {};
  for (const { id } of TEMPLATES) {
    const checks = storedChecks[id];
    const entries = checks && typeof checks === 'object' && !Array.isArray(checks) ? Object.entries(checks) : [];
    checkedMap[id] = Object.fromEntries(entries.filter(([, value]) => typeof value === 'boolean'));
  }
  return checkedMap;
}

function hasAnyCheck(map: CheckedMap): boolean {
  return Object.values(map).some((checks) => Object.values(checks).some(Boolean));
}

/**
 * Ключ проекта в общем разделе. Отметки хранятся отдельно для каждого
 * названия (CL-05): раньше они были одни на всех, и смена «Клиент А» на
 * «Клиент Б» выдавала клиенту Б чужую готовность и «Запуск разрешен!».
 * Пустое название — общий черновик.
 */
export function launchpadProjectKey(name: string): string {
  return name.trim().replace(/\s+/g, ' ').toLowerCase();
}

const PROJECT_CHECKS_KEY = 'ww_launchpad_checked_by_project';

/**
 * Отметки всех проектов. Прежние общие отметки при первом чтении отдаются
 * тому проекту, чьё название было в поле, — под ним их и ставили.
 */
export function readProjectChecks(legacyProjectName: string): Record<string, CheckedMap> {
  const stored = readChecklistRecord(PROJECT_CHECKS_KEY);
  const projects: Record<string, CheckedMap> = {};
  for (const [key, value] of Object.entries(stored)) {
    if (value && typeof value === 'object' && !Array.isArray(value)) projects[key] = sanitizeCheckedMap(value as Record<string, unknown>);
  }
  let hasStored = false;
  try {
    hasStored = localStorage.getItem(PROJECT_CHECKS_KEY) !== null;
  } catch {
    // Хранилище недоступно — работаем с пустым набором.
  }
  if (!hasStored) {
    const legacy = sanitizeCheckedMap(readChecklistRecord('ww_launchpad_checked'));
    if (hasAnyCheck(legacy)) projects[launchpadProjectKey(legacyProjectName)] = legacy;
  }
  return projects;
}

function writeProjectChecks(projects: Record<string, CheckedMap>) {
  try {
    localStorage.setItem(PROJECT_CHECKS_KEY, JSON.stringify(projects));
  } catch {
    // ignore
  }
}

export function readLaunchpadState(checkedKey: string, customKey: string) {
  const checkedMap = sanitizeCheckedMap(readChecklistRecord(checkedKey));
  const storedItems = readChecklistRecord(customKey);
  const customItems: Record<string, LaunchpadItem[]> = {};
  for (const { id } of TEMPLATES) {
    const items = storedItems[id];
    customItems[id] = Array.isArray(items) ? items
      .filter((item) => item && typeof item.id === 'string' && typeof item.title === 'string'
        && typeof item.desc === 'string' && item.isCustom === true && Object.hasOwn(CATEGORY_NAMES, item.category)
        && ['critical', 'important', 'recommended'].includes(item.priority))
      .map(({ id, title, desc, category, priority }) => ({ id, title, desc, category, priority, isCustom: true })) : [];
  }
  return { checkedMap, customItems };
}

export function launchpadProgress(completed: number, total: number): number {
  if (!total) return 0;
  if (completed === total) return 100;
  return Math.min(99, Math.round((completed / total) * 100));
}

export default function AdminLaunchpad() {
  const [activeTemplateId, setActiveTemplateId] = useState<string>('meta_leads');
  const [clientName, setClientName] = useState<string>('');
  const [searchQuery, setSearchQuery] = useState<string>('');
  const [priorityFilter, setPriorityFilter] = useState<'all' | 'critical' | 'pending' | 'done'>('all');
  const [categoryFilter, setCategoryFilter] = useState<string>('all');
  
  // Custom items added by user
  const [customItems, setCustomItems] = useState<Record<string, LaunchpadItem[]>>({});
  
  // Отметки по проектам: { [проект]: { [шаблон]: { [пункт]: boolean } } } (CL-05)
  const [projectChecks, setProjectChecks] = useState<Record<string, CheckedMap>>({});
  const projectKey = launchpadProjectKey(clientName);
  const checkedMap = useMemo<CheckedMap>(() => projectChecks[projectKey] || {}, [projectChecks, projectKey]);

  // New item modal / form state
  const [isAddingItem, setIsAddingItem] = useState(false);
  const [newItemTitle, setNewItemTitle] = useState('');
  const [newItemDesc, setNewItemDesc] = useState('');
  const [newItemCat, setNewItemCat] = useState<LaunchpadCategory>('tracking');
  const [newItemPri, setNewItemPri] = useState<LaunchpadPriority>('important');

  // Load state from localStorage on initial render
  useEffect(() => {
    const saved = readLaunchpadState('ww_launchpad_checked', 'ww_launchpad_custom');
    setCustomItems(saved.customItems);
    let savedClient = '';
    try {
      savedClient = localStorage.getItem('ww_launchpad_client') || '';
      if (savedClient) setClientName(savedClient);
    } catch {
      // ignore
    }
    setProjectChecks(readProjectChecks(savedClient));
  }, []);

  // Save checked state
  const toggleItem = useCallback((itemId: string) => {
    setProjectChecks((prev) => {
      const project = prev[projectKey] || {};
      const currentTemplateMap = project[activeTemplateId] || {};
      const updated = {
        ...prev,
        [projectKey]: {
          ...project,
          [activeTemplateId]: {
            ...currentTemplateMap,
            [itemId]: !currentTemplateMap[itemId],
          },
        },
      };
      writeProjectChecks(updated);
      return updated;
    });
  }, [activeTemplateId, projectKey]);

  // Handle client name change
  const handleClientNameChange = (val: string) => {
    setClientName(val);
    try {
      localStorage.setItem('ww_launchpad_client', val);
    } catch {
      // ignore
    }
  };

  const currentTemplate = useMemo(() => {
    return TEMPLATES.find((t) => t.id === activeTemplateId) || TEMPLATES[0];
  }, [activeTemplateId]);

  const allItemsForTemplate = useMemo(() => {
    const base = currentTemplate.items;
    const customs = customItems[activeTemplateId] || [];
    return [...base, ...customs];
  }, [currentTemplate, customItems, activeTemplateId]);

  const activeChecked = useMemo(() => {
    return checkedMap[activeTemplateId] || {};
  }, [checkedMap, activeTemplateId]);

  // Filtered items
  const filteredItems = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return allItemsForTemplate.filter((item) => {
      const isChecked = Boolean(activeChecked[item.id]);

      if (priorityFilter === 'critical' && item.priority !== 'critical') return false;
      if (priorityFilter === 'pending' && isChecked) return false;
      if (priorityFilter === 'done' && !isChecked) return false;
      if (categoryFilter !== 'all' && item.category !== categoryFilter) return false;

      if (!q) return true;
      return (
        item.title.toLowerCase().includes(q) ||
        item.desc.toLowerCase().includes(q) ||
        (item.tip && item.tip.toLowerCase().includes(q))
      );
    }).sort(compareLaunchPriority);
  }, [allItemsForTemplate, activeChecked, priorityFilter, categoryFilter, searchQuery]);

  // Stats
  const totalCount = allItemsForTemplate.length;
  const completedCount = allItemsForTemplate.filter((i) => activeChecked[i.id]).length;
  const progressPercent = launchpadProgress(completedCount, totalCount);

  const criticalItems = allItemsForTemplate.filter((i) => i.priority === 'critical');
  const criticalCompleted = criticalItems.filter((i) => activeChecked[i.id]).length;
  const hasCriticalPending = criticalCompleted < criticalItems.length;

  // Add custom item
  const handleAddCustomItem = (e: React.FormEvent) => {
    e.preventDefault();
    if (!newItemTitle.trim()) return;

    const newItem: LaunchpadItem = {
      id: `custom_${Date.now()}`,
      title: newItemTitle.trim(),
      desc: newItemDesc.trim(),
      category: newItemCat,
      priority: newItemPri,
      isCustom: true,
    };

    setCustomItems((prev) => {
      const updated = {
        ...prev,
        [activeTemplateId]: [...(prev[activeTemplateId] || []), newItem],
      };
      try {
        localStorage.setItem('ww_launchpad_custom', JSON.stringify(updated));
      } catch {
        // ignore
      }
      return updated;
    });

    setNewItemTitle('');
    setNewItemDesc('');
    setIsAddingItem(false);
    notify.success('Пункт добавлен в чек-лист');
  };

  // Remove custom item
  const handleRemoveCustomItem = (itemId: string) => {
    setCustomItems((prev) => {
      const updated = {
        ...prev,
        [activeTemplateId]: (prev[activeTemplateId] || []).filter((i) => i.id !== itemId),
      };
      try {
        localStorage.setItem('ww_launchpad_custom', JSON.stringify(updated));
      } catch {
        // ignore
      }
      return updated;
    });
    notify.info('Пункт удален');
  };

  // Reset checklist
  const handleResetChecklist = async () => {
    // Свой диалог, как в карточке клиента, а не системный confirm (CL-07).
    const confirmed = await confirmAsk({
      title: 'Сбросить отметки?',
      description: 'Все отметки выполнения в этом чек-листе для текущего проекта будут сняты.',
      confirmLabel: 'Сбросить',
      tone: 'danger',
    });
    if (!confirmed) return;
    setProjectChecks((prev) => {
      const updated = {
        ...prev,
        [projectKey]: { ...(prev[projectKey] || {}), [activeTemplateId]: {} },
      };
      writeProjectChecks(updated);
      return updated;
    });
    notify.info('Отметки сброшены');
  };

  // Copy launchpad report
  const handleCopyReport = async () => {
    const dateStr = new Date().toLocaleDateString('ru-RU', {
      day: 'numeric',
      month: 'long',
      year: 'numeric',
    });

    let report = `🚀 ПРЕФЛАЙТ-ОТЧЕТ ГОТОВНОСТИ К ЗАПУСКУ\n`;
    report += `Кампания: ${currentTemplate.name}\n`;
    if (clientName) report += `Проект: ${clientName}\n`;
    report += `Дата проверки: ${dateStr}\n`;
    report += `Готовность: ${progressPercent}% (${completedCount}/${totalCount})\n`;
    report += `Критичные точки: ${criticalCompleted}/${criticalItems.length} закрыто\n\n`;

    const categories: LaunchpadCategory[] = ['tracking', 'landing', 'creatives', 'campaign', 'legal'];
    for (const cat of categories) {
      const catItems = allItemsForTemplate.filter((i) => i.category === cat);
      if (catItems.length === 0) continue;

      report += `📁 ${CATEGORY_NAMES[cat].toUpperCase()}:\n`;
      for (const item of catItems) {
        const isDone = Boolean(activeChecked[item.id]);
        const icon = isDone ? '✅' : item.priority === 'critical' ? '🛑 [КРИТИЧНО]' : '⏳';
        report += `  ${icon} ${item.title}\n`;
      }
      report += `\n`;
    }

    if (hasCriticalPending) {
      report += `⚠️ ВНИМАНИЕ: Перед включением рекламы устраните критичные блокираторы!\n`;
    } else {
      report += `✨ Все критичные проверки пройдены. Запуск разрешен!\n`;
    }

    try {
      await navigator.clipboard.writeText(report);
      notify.success('Отчет скопирован в буфер обмена');
    } catch {
      notify.error('Не удалось скопировать отчет');
    }
  };

  return (
    <div className="admin-launchpad-container">
      {/* Top Header */}
      <div className="admin-launchpad-header">
        <div className="admin-launchpad-title-group">
          <div className="admin-launchpad-icon-wrap">
            <Rocket className="h-6 w-6 text-blue-400" />
          </div>
          <div>
            <div className="admin-launchpad-badge-row">
              <span className="admin-launchpad-badge-sub">Подготовка рекламы</span>
            </div>
            <h2 className="admin-launchpad-heading">Чек-листы запуска рекламы</h2>
          </div>
        </div>

        <div className="admin-launchpad-actions">
          <button
            type="button"
            className="admin-button"
            onClick={handleCopyReport}
            title="Скопировать текстовый отчет для клиента или рабочего чата"
          >
            <Copy className="h-4 w-4 mr-1.5" />
            Копировать отчёт
          </button>
          <button
            type="button"
            className="admin-button"
            onClick={handleResetChecklist}
            title="Сбросить все отметки в текущем чек-листе"
          >
            <RotateCcw className="h-4 w-4 mr-1.5" />
            Сброс
          </button>
          <button
            type="button"
            className="admin-button admin-button--primary"
            onClick={() => setIsAddingItem(true)}
          >
            <Plus className="h-4 w-4 mr-1.5" />
            Добавить пункт
          </button>
        </div>
      </div>

      {/* Template Selector Tabs */}
      <div className="admin-launchpad-templates">
        {TEMPLATES.map((tmpl) => (
          <button
            key={tmpl.id}
            type="button"
            className={`admin-launchpad-template-card ${
              activeTemplateId === tmpl.id ? 'active' : ''
            }`}
            onClick={() => { setActiveTemplateId(tmpl.id); setCategoryFilter('all'); setPriorityFilter('all'); setSearchQuery(''); }}
          >
            <div className="admin-launchpad-tmpl-top">
              <span className="admin-launchpad-tmpl-name">{tmpl.name}</span>
              <span className="admin-launchpad-tmpl-target">{tmpl.targetBadge}</span>
            </div>
            <p className="admin-launchpad-tmpl-desc">{tmpl.description}</p>
          </button>
        ))}
      </div>

      {/* Progress & Readiness Banner */}
      <div className="admin-launchpad-status-card">
        <div className="admin-launchpad-status-main">
          <div className="admin-launchpad-progress-indicator">
            <div className="admin-launchpad-progress-ring-box">
              <div className="admin-launchpad-progress-num">{progressPercent}%</div>
            </div>
            <div className="admin-launchpad-progress-label">Готовность</div>
          </div>

          <div className="admin-launchpad-progress-details">
            <div className="admin-launchpad-progress-bar-wrap">
              <div
                className={`admin-launchpad-progress-bar-fill ${
                  progressPercent === 100
                    ? 'complete'
                    : hasCriticalPending
                    ? 'danger'
                    : 'progressing'
                }`}
                style={{ width: `${progressPercent}%` }}
              />
            </div>

            <div className="admin-launchpad-stats-row">
              <span className="admin-launchpad-stat-item">
                Выполнено: <span className="admin-launchpad-stat-count"><strong>{completedCount}</strong>&nbsp;из&nbsp;<strong>{totalCount}</strong></span>
              </span>
              <span
                className={`admin-launchpad-stat-item ${
                  hasCriticalPending ? 'text-red-400 font-semibold' : 'text-emerald-400'
                }`}
              >
                {hasCriticalPending ? (
                  <>
                    <ShieldAlert className="h-4 w-4 inline mr-1 text-red-400" />
                    Критичные блокираторы: {criticalItems.length - criticalCompleted} не закрыто
                  </>
                ) : (
                  <>
                    <CheckCircle2 className="h-4 w-4 inline mr-1 text-emerald-400" />
                    Все критичные точки закрыты ({criticalCompleted}/{criticalItems.length})
                  </>
                )}
              </span>
            </div>
          </div>
        </div>

        {/* Client Name Input */}
        <div className="admin-launchpad-client-input-wrap">
          <label className="admin-launchpad-client-label" htmlFor="admin-launchpad-project">Проект / Кампания:</label>
          <input
            id="admin-launchpad-project"
            type="text"
            className="admin-input admin-launchpad-client-input"
            placeholder="Например: Клиент Smile Dent / Лидген Meta"
            value={clientName}
            aria-describedby="admin-launchpad-project-hint"
            onChange={(e) => handleClientNameChange(e.target.value)}
          />
          <span id="admin-launchpad-project-hint" className="admin-hint">
            {clientName.trim() ? 'Отметки хранятся отдельно для этого проекта.' : 'Без названия — общий черновик. У каждого проекта свои отметки.'}
            {' '}Всё хранится только в этом браузере: на другом устройстве, в приватном окне или после очистки данных сайта отметок не будет.
          </span>
        </div>
      </div>

      {/* Filters & Search Toolbar */}
      <div className="admin-launchpad-toolbar">
        <div className="admin-launchpad-search">
          <Search className="h-4 w-4 text-slate-400" />
          <input
            id="admin-launchpad-search"
            className="admin-launchpad-search-input"
            name="launchpadSearch"
            type="text"
            aria-label="Поиск по чек-листу"
            placeholder="Поиск по чек-листу или подсказкам..."
            value={searchQuery}
            onChange={(e) => setSearchQuery(e.target.value)}
          />
        </div>

        <div className="admin-launchpad-filters">
          <div className="admin-launchpad-filter-group">
            <Filter className="h-3.5 w-3.5 text-slate-400 mr-1.5" />
            <AdminSelect
              ariaLabel="Приоритет пунктов чек-листа"
              className="admin-launchpad-select"
              value={priorityFilter}
              onValueChange={(value) =>
                setPriorityFilter(value as 'all' | 'critical' | 'pending' | 'done')
              }
              options={[
                { value: 'all', label: 'Все приоритеты' },
                { value: 'critical', label: 'Только критичные' },
                { value: 'pending', label: 'Незавершённые' },
                { value: 'done', label: 'Выполненные' },
              ]}
            />
          </div>

          <div className="admin-launchpad-filter-group">
            <Layers className="h-3.5 w-3.5 text-slate-400 mr-1.5" />
            <AdminSelect
              ariaLabel="Категория пунктов чек-листа"
              className="admin-launchpad-select"
              value={categoryFilter}
              onValueChange={setCategoryFilter}
              options={[
                { value: 'all', label: 'Все категории' },
                { value: 'tracking', label: 'Трекинг и CAPI' },
                { value: 'landing', label: 'Посадочная страница' },
                { value: 'creatives', label: 'Креативы и оффер' },
                { value: 'campaign', label: 'Кампания и биллинг' },
                { value: 'legal', label: 'Юридические' },
              ]}
            />
          </div>
        </div>
      </div>

      {/* Checklist Items Container */}
      <div className="admin-launchpad-items-list">
        {filteredItems.length === 0 ? (
          <div className="admin-launchpad-empty">
            <Sparkles className="h-8 w-8 text-slate-500 mb-2" />
            <p className="text-slate-300 font-medium">Нет пунктов по выбранным фильтрам</p>
            <p className="text-xs text-slate-500 mt-1">
              Попробуйте сбросить поисковый запрос или фильтр приоритета
            </p>
          </div>
        ) : (
          filteredItems.map((item) => {
            const isDone = Boolean(activeChecked[item.id]);

            return (
              <div
                key={item.id}
                onClick={(e) => {
                  if ((e.target as HTMLElement).closest('button, a')) return;
                  toggleItem(item.id);
                }}
                className={`admin-launchpad-item ${isDone ? 'done' : ''} ${
                  item.priority === 'critical' && !isDone ? 'critical-pending' : ''
                }`}
              >
                {/* Checkbox */}
                <button
                  type="button"
                  role="checkbox"
                  aria-checked={isDone}
                  aria-label={item.title}
                  onClick={() => toggleItem(item.id)}
                  className="admin-launchpad-item-check-col bg-transparent border-0 p-0 cursor-pointer text-left"
                >
                  {isDone ? (
                    <CheckCircle2 className="h-6 w-6 text-emerald-400 flex-shrink-0 animate-scale-in" aria-hidden="true" />
                  ) : (
                    <Circle className="h-6 w-6 text-slate-600 flex-shrink-0 hover:text-slate-400 transition-colors" aria-hidden="true" />
                  )}
                </button>

                {/* Content */}
                <div className="admin-launchpad-item-content">
                  <div className="admin-launchpad-item-header">
                    <button
                      type="button"
                      onClick={() => toggleItem(item.id)}
                      className={`admin-launchpad-item-title bg-transparent border-0 p-0 text-left cursor-pointer ${isDone ? 'line-through text-slate-500' : ''}`}
                    >
                      {item.title}
                    </button>

                    <div className="admin-launchpad-item-badges">
                      {item.priority === 'critical' && (
                        <span className="admin-launchpad-badge-crit">
                          <AlertTriangle className="h-3 w-3 inline mr-1" />
                          Критично
                        </span>
                      )}
                      <span className="admin-launchpad-badge-cat">
                        {CATEGORY_NAMES[item.category]}
                      </span>
                      {item.isCustom && (
                        <button
                          type="button"
                          className="admin-launchpad-btn-del"
                          title="Удалить пользовательский пункт"
                          aria-label={`Удалить «${item.title}»`}
                          onClick={() => handleRemoveCustomItem(item.id)}
                        >
                          <Trash2 className="h-3.5 w-3.5 text-slate-500 hover:text-red-400" aria-hidden="true" />
                        </button>
                      )}
                    </div>
                  </div>

                  <p
                    className={`admin-launchpad-item-desc ${isDone ? 'text-slate-600' : 'text-slate-400'}`}
                  >
                    {item.desc}
                  </p>

                  {/* Advice / Tip & Check Tool Link */}
                  {(item.tip || item.checkUrl) && (
                    <div
                      className="admin-launchpad-item-footer"
                    >
                      {item.tip && (
                        <span className="admin-launchpad-item-tip">
                          💡 <strong>Совет:</strong> {item.tip}
                        </span>
                      )}
                      {item.checkUrl && (
                        <a
                          href={item.checkUrl}
                          target="_blank"
                          rel="noopener noreferrer"
                          className="admin-launchpad-item-link"
                        >
                          Открыть инструмент проверки
                          <ExternalLink className="h-3 w-3 ml-1" aria-hidden="true" />
                        </a>
                      )}
                    </div>
                  )}
                </div>
              </div>
            );
          })
        )}
      </div>

      {/* Modal for Adding Custom Item */}
      <Dialog open={isAddingItem} onOpenChange={setIsAddingItem}>
          <DialogContent className="admin-root admin-launchpad-modal" aria-describedby={undefined}>
            <DialogTitle>Добавить пункт в чек-лист</DialogTitle>

            <form onSubmit={handleAddCustomItem} className="admin-launchpad-modal-form">
              <div className="admin-form-group">
                <label className="admin-label" htmlFor="admin-launchpad-item-title">Название пункта *</label>
                <input
                  id="admin-launchpad-item-title"
                  name="launchpadItemTitle"
                  type="text"
                  className="admin-input"
                  placeholder="Например: Проверен автоответчик в WhatsApp при заявке"
                  value={newItemTitle}
                  onChange={(e) => setNewItemTitle(e.target.value)}
                />
              </div>

              <div className="admin-form-group">
                <label className="admin-label" htmlFor="admin-launchpad-item-desc">Описание и критерий готовности</label>
                <textarea
                  id="admin-launchpad-item-desc"
                  name="launchpadItemDesc"
                  className="admin-input admin-textarea"
                  rows={2}
                  placeholder="Что именно проверить и какой ожидаемый результат..."
                  value={newItemDesc}
                  onChange={(e) => setNewItemDesc(e.target.value)}
                />
              </div>

              <div className="admin-form-row">
                <div className="admin-form-group flex-1">
                  <label className="admin-label" htmlFor="admin-launchpad-item-category">Категория</label>
                  <select
                    id="admin-launchpad-item-category"
                    name="launchpadItemCategory"
                    className="admin-input"
                    value={newItemCat}
                    onChange={(e) => setNewItemCat(e.target.value as LaunchpadCategory)}
                  >
                    <option value="tracking">Трекинг и аналитика</option>
                    <option value="landing">Посадочная страница</option>
                    <option value="creatives">Креативы и оффер</option>
                    <option value="campaign">Кампания и биллинг</option>
                    <option value="legal">Юридические требования</option>
                  </select>
                </div>

                <div className="admin-form-group flex-1">
                  <label className="admin-label" htmlFor="admin-launchpad-item-priority">Приоритет</label>
                  <select
                    id="admin-launchpad-item-priority"
                    name="launchpadItemPriority"
                    className="admin-input"
                    value={newItemPri}
                    onChange={(e) => setNewItemPri(e.target.value as LaunchpadPriority)}
                  >
                    <option value="critical">Критично (Блокиратор) 🛑</option>
                    <option value="important">Важно ⚡</option>
                    <option value="recommended">Рекомендовано 💡</option>
                  </select>
                </div>
              </div>

              <div className="admin-modal-actions mt-4">
                <button
                  type="button"
                  className="admin-button"
                  onClick={() => setIsAddingItem(false)}
                >
                  Отмена
                </button>
                <button type="submit" className="admin-button admin-button--primary">
                  Сохранить пункт
                </button>
              </div>
            </form>
          </DialogContent>
      </Dialog>
    </div>
  );
}
