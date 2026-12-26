import { useCallback, useEffect, useMemo, useState } from 'react';
import {
  CheckCircle2,
  Circle,
  Copy,
  ExternalLink,
  Plus,
  Rocket,
  RotateCcw,
  ShieldAlert,
  Trash2,
} from 'lucide-react';
import { confirmAsk, notify } from './AdminFeedback';
import { withPlural } from '../../utils/plural';
import {
  CATEGORY_NAMES,
  TEMPLATES,
  compareLaunchPriority,
  launchpadProgress,
  readLaunchpadState,
  type LaunchpadCategory,
  type LaunchpadItem,
  type LaunchpadPriority,
} from './AdminLaunchpad';

interface ClientLaunchpadProps {
  clientId: number;
  clientName: string;
}

export default function ClientLaunchpad({ clientId, clientName }: ClientLaunchpadProps) {
  const [activeTemplateId, setActiveTemplateId] = useState<string>('meta_leads');
  const [status, setStatus] = useState<'all' | 'pending' | 'done'>('all');
  const [selectedCategory, setSelectedCategory] = useState<string>('all');
  const [checkedMap, setCheckedMap] = useState<Record<string, Record<string, boolean>>>({});
  const [customItems, setCustomItems] = useState<Record<string, LaunchpadItem[]>>({});

  // Add custom item state
  const [isAdding, setIsAdding] = useState(false);
  const [newTitle, setNewTitle] = useState('');
  const [newDesc, setNewDesc] = useState('');
  const [newCategory, setNewCategory] = useState<LaunchpadCategory>('tracking');
  const [newPriority, setNewPriority] = useState<LaunchpadPriority>('important');

  // Load client checklist state from localStorage
  useEffect(() => {
    const saved = readLaunchpadState(`ww_client_launchpad_${clientId}`, `ww_client_launchpad_custom_${clientId}`);
    setCheckedMap(saved.checkedMap);
    setCustomItems(saved.customItems);
  }, [clientId]);

  // Toggle item status
  const toggleItem = useCallback((itemId: string) => {
    setCheckedMap((prev) => {
      const currentTemplateMap = prev[activeTemplateId] || {};
      const updated = {
        ...prev,
        [activeTemplateId]: {
          ...currentTemplateMap,
          [itemId]: !currentTemplateMap[itemId],
        },
      };
      try {
        localStorage.setItem(`ww_client_launchpad_${clientId}`, JSON.stringify(updated));
      } catch {
        // ignore
      }
      return updated;
    });
  }, [activeTemplateId, clientId]);

  const currentTemplate = useMemo(() => {
    return TEMPLATES.find((t) => t.id === activeTemplateId) || TEMPLATES[0];
  }, [activeTemplateId]);

  const allItems = useMemo(() => {
    const base = currentTemplate.items;
    const customs = customItems[activeTemplateId] || [];
    return [...base, ...customs];
  }, [currentTemplate, customItems, activeTemplateId]);

  const activeChecked = useMemo(() => {
    return checkedMap[activeTemplateId] || {};
  }, [checkedMap, activeTemplateId]);

  const filteredItems = useMemo(() => allItems.filter(({ id }) =>
    status === 'all' || Boolean(activeChecked[id]) === (status === 'done')
  ), [allItems, activeChecked, status]);

  const visibleItems = useMemo(() => filteredItems
    .filter(item => selectedCategory === 'all' || item.category === selectedCategory)
    .sort(compareLaunchPriority), [filteredItems, selectedCategory]);

  const completedCount = useMemo(() => {
    return allItems.filter((item) => activeChecked[item.id]).length;
  }, [allItems, activeChecked]);

  const totalCount = allItems.length;
  const progressPercent = launchpadProgress(completedCount, totalCount);

  const criticalPending = useMemo(() => {
    return allItems.filter((item) => item.priority === 'critical' && !activeChecked[item.id]);
  }, [allItems, activeChecked]);

  // Copy launch preflight report
  const handleCopyReport = async () => {
    const completedList = allItems.filter((item) => activeChecked[item.id]);
    const pendingList = allItems.filter((item) => !activeChecked[item.id]);

    let text = `🚀 Префлайт-отчёт запуска рекламы: ${clientName || `Клиент #${clientId}`}\n`;
    text += `Шаблон: ${currentTemplate.name}\n`;
    text += `Готовность: ${progressPercent}% (${completedCount} из ${totalCount})\n\n`;

    if (criticalPending.length > 0) {
      text += `🚨 КРИТИЧЕСКИЕ БЛОКИРАТОРЫ (${criticalPending.length}):\n`;
      criticalPending.forEach((item) => {
        text += `  ⚠️ [КРИТИЧНО] ${item.title}\n`;
      });
      text += `\n`;
    }

    if (pendingList.length > 0) {
      text += `⏳ В работе (${pendingList.length}):\n`;
      pendingList.forEach((item) => {
        const pLabel = item.priority === 'critical' ? 'Критично' : item.priority === 'important' ? 'Важно' : 'Рекомендуется';
        text += `  ◻️ [${pLabel}] ${item.title}\n`;
      });
      text += `\n`;
    }

    if (completedList.length > 0) {
      text += `✅ Выполнено (${completedList.length}):\n`;
      completedList.forEach((item) => {
        text += `  ✓ ${item.title}\n`;
      });
    }

    try {
      await navigator.clipboard.writeText(text);
      notify.success('Отчёт скопирован', 'Готов для отправки клиенту в Telegram/WhatsApp');
    } catch {
      notify.error('Не удалось скопировать в буфер обмена');
    }
  };

  const handleResetChecklist = async () => {
    if (!(await confirmAsk({
      title: 'Сбросить отметки?',
      description: 'Отметки текущего шаблона будут сняты. Индивидуальные задачи останутся в списке.',
      confirmLabel: 'Сбросить',
    }))) return;
    setCheckedMap((prev) => {
      const updated = { ...prev, [activeTemplateId]: {} };
      try {
        localStorage.setItem(`ww_client_launchpad_${clientId}`, JSON.stringify(updated));
      } catch (error) {
        console.warn('[launchpad] failed to persist checklist reset:', error);
      }
      return updated;
    });
    notify.success('Чек-лист сброшен');
  };

  const handleAddCustomItem = (e: React.FormEvent) => {
    e.preventDefault();
    if (!newTitle.trim()) return;

    const newItem: LaunchpadItem = {
      id: `custom_${Date.now()}`,
      title: newTitle.trim(),
      desc: newDesc.trim() || 'Индивидуальная задача клиента',
      category: newCategory,
      priority: newPriority,
      isCustom: true,
    };

    setCustomItems((prev) => {
      const currentList = prev[activeTemplateId] || [];
      const updated = { ...prev, [activeTemplateId]: [...currentList, newItem] };
      try {
        localStorage.setItem(`ww_client_launchpad_custom_${clientId}`, JSON.stringify(updated));
      } catch (error) {
        console.warn('[launchpad] failed to persist custom item:', error);
      }
      return updated;
    });

    setSelectedCategory('all');
    setStatus('all');
    setNewTitle('');
    setNewDesc('');
    setIsAdding(false);
    notify.success('Пункт добавлен в чек-лист клиента');
  };

  const handleDeleteCustomItem = (id: string, e: React.MouseEvent) => {
    e.stopPropagation();
    setCustomItems((prev) => {
      const currentList = prev[activeTemplateId] || [];
      const updated = { ...prev, [activeTemplateId]: currentList.filter((i) => i.id !== id) };
      try {
        localStorage.setItem(`ww_client_launchpad_custom_${clientId}`, JSON.stringify(updated));
      } catch (error) {
        console.warn('[launchpad] failed to persist item removal:', error);
      }
      return updated;
    });
    notify.success('Пункт удален');
  };

  return (
    <section className="admin-panel adm-card client-launchpad" aria-label="Чек-листы запуска рекламы">
      <header className="adm-card__head adm-card__head--row">
        <div>
          <h3 className="admin-card-title flex items-center gap-2">
            <Rocket className="w-4 h-4 text-indigo-400" aria-hidden="true" />
            Чек-листы запуска рекламы
          </h3>
          <p className="admin-hint">
            Выберите шаблон для своей кампании. У каждого свой список задач и свои отметки в этом браузере.
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            className="admin-button admin-button--compact admin-button--quiet"
            onClick={handleCopyReport}
            title="Скопировать префлайт-отчет для клиента"
          >
            <Copy className="w-3.5 h-3.5" aria-hidden="true" /> Отчёт для клиента
          </button>
          <button
            type="button"
            className="admin-button admin-button--compact admin-button--quiet"
            onClick={handleResetChecklist}
            title="Сбросить все отметки"
            aria-label="Сбросить все отметки"
          >
            <RotateCcw className="w-3.5 h-3.5" aria-hidden="true" />
          </button>
        </div>
      </header>

      {/* Выбор шаблона */}
      <div className="flex flex-wrap items-center gap-2 my-2" role="group" aria-label="Выбор шаблона кампании">
        {TEMPLATES.map((tpl) => (
          <button
            key={tpl.id}
            type="button"
            className={`admin-crm-chip ${activeTemplateId === tpl.id ? 'is-active is-primary' : ''}`}
            aria-pressed={activeTemplateId === tpl.id}
            onClick={() => { setActiveTemplateId(tpl.id); setSelectedCategory('all'); setStatus('all'); }}
          >
            {tpl.name}
          </button>
        ))}
      </div>

      {/* Прогресс-бар готовности */}
      <div className="client-launchpad__progress-box">
        <div className="flex items-center justify-between text-xs mb-1">
          <span className="font-semibold text-[var(--adm-fg)]/90">
            Готовность к запуску: {completedCount}&nbsp;из&nbsp;{totalCount} ({progressPercent}%)
          </span>
          <span className={progressPercent === 100 ? 'text-emerald-400 font-bold' : 'text-indigo-400 font-bold'}>
            {progressPercent === 100 ? '✓ Полностью готов' : `${100 - progressPercent}% осталось`}
          </span>
        </div>
        <div className="client-launchpad__progress-track" role="progressbar" aria-valuenow={progressPercent} aria-valuemin={0} aria-valuemax={100}>
          <div
            className={`client-launchpad__progress-fill ${progressPercent === 100 ? 'is-complete' : ''}`}
            style={{ width: `${progressPercent}%` }}
          />
        </div>
      </div>

      {/* Критические блокираторы */}
      {criticalPending.length > 0 && (
        <div className="client-launchpad__blockers-alert" role="alert">
          <ShieldAlert className="w-4 h-4 text-amber-400 shrink-0" aria-hidden="true" />
          <div className="text-xs">
            <strong>{withPlural(criticalPending.length, ['критический шаг блокирует запуск!', 'критических шага блокируют запуск!', 'критических шагов блокируют запуск!'])}</strong>
            <p className="opacity-80">
              Сначала проверьте критичные пункты. Они стоят в начале списка.
            </p>
          </div>
        </div>
      )}

      <div className="client-launchpad__filters">
        <div className="flex flex-wrap gap-2" role="group" aria-label="Категория задач">
          {[['all', 'Все'], ...Object.entries(CATEGORY_NAMES)].map(([key, name]) => {
            const count = key === 'all' ? filteredItems.length : filteredItems.filter(item => item.category === key).length;
            if (!count && key !== 'all' && key !== selectedCategory) return null;
            return (
              <button type="button" key={key} aria-pressed={selectedCategory === key}
                className={`client-launchpad__cat-pill ${selectedCategory === key ? 'is-active' : ''}`}
                onClick={() => setSelectedCategory(key)}>
                {name} ({count})
              </button>
            );
          })}
        </div>
        <div className="admin-segmented" role="group" aria-label="Состояние задач">
          {([['all', 'Все задачи'], ['pending', 'Осталось'], ['done', 'Готово']] as const).map(([key, label]) => (
            <button key={key} type="button" aria-pressed={status === key} className={status === key ? 'is-active' : ''}
              onClick={() => { setStatus(key); setSelectedCategory('all'); }}>
              {label}
            </button>
          ))}
        </div>
      </div>

      <div className="client-launchpad__items-list">
        {!visibleItems.length && (
          <p className="admin-hint" role="status">
            {selectedCategory !== 'all' ? 'В этой категории больше нет подходящих задач.' :
              status === 'done' ? 'Здесь появятся отмеченные задачи.' : 'Все задачи выполнены.'}
          </p>
        )}
        {visibleItems.map((item) => {
          const isDone = Boolean(activeChecked[item.id]);
          return (
            <div
              key={item.id}
              onClick={(e) => {
                if ((e.target as HTMLElement).closest('button, a')) return;
                toggleItem(item.id);
              }}
              className={`client-launchpad__item ${isDone ? 'is-done' : ''} ${item.priority === 'critical' && !isDone ? 'is-critical' : ''}`}
            >
              <button
                type="button"
                role="checkbox"
                aria-checked={isDone}
                aria-label={item.title}
                onClick={() => toggleItem(item.id)}
                className="client-launchpad__item-check bg-transparent border-0 p-0 cursor-pointer"
              >
                {isDone ? (
                  <CheckCircle2 className="w-5 h-5 text-emerald-400" aria-hidden="true" />
                ) : (
                  <Circle className="w-5 h-5 text-zinc-500" aria-hidden="true" />
                )}
              </button>

              <div className="client-launchpad__item-body">
                <div className="flex flex-wrap items-center gap-2">
                  <button
                    type="button"
                    onClick={() => toggleItem(item.id)}
                    className={`client-launchpad__item-title bg-transparent border-0 p-0 text-left cursor-pointer ${isDone ? 'line-through text-zinc-500' : 'text-[var(--adm-fg)]'}`}
                  >
                    {item.title}
                  </button>
                  {item.priority === 'critical' && (
                    <span className="client-launchpad__badge is-critical">Критично</span>
                  )}
                  {item.priority === 'important' && (
                    <span className="client-launchpad__badge is-important">Важно</span>
                  )}
                  <span className="client-launchpad__badge is-cat">
                    {CATEGORY_NAMES[item.category] || item.category}
                  </span>
                </div>
                {item.desc && (
                  <p className="client-launchpad__item-desc text-xs text-zinc-400 mt-0.5">
                    {item.desc}
                  </p>
                )}
                {item.tip && !isDone && (
                  <div className="client-launchpad__item-tip text-[11px] text-indigo-300/90 mt-1">
                    💡 {item.tip}
                  </div>
                )}
              </div>

              <div className="client-launchpad__item-actions" onClick={(e) => e.stopPropagation()}>
                {item.checkUrl && (
                  <a
                    href={item.checkUrl}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="client-launchpad__action-btn"
                    title="Открыть инструмент проверки"
                    aria-label={`Открыть ${item.checkUrl}`}
                  >
                    <ExternalLink className="w-3.5 h-3.5" aria-hidden="true" />
                  </a>
                )}
                {item.isCustom && (
                  <button
                    type="button"
                    className="client-launchpad__action-btn text-rose-400"
                    onClick={(e) => handleDeleteCustomItem(item.id, e)}
                    title="Удалить пункт"
                    aria-label="Удалить пункт"
                  >
                    <Trash2 className="w-3.5 h-3.5" aria-hidden="true" />
                  </button>
                )}
              </div>
            </div>
          );
        })}
      </div>

      {/* Кнопка и форма добавления своего шага */}
      {!isAdding ? (
        <button
          type="button"
          className="admin-button admin-button--quiet admin-button--compact w-full justify-center mt-3 client-checklist-add"
          onClick={() => setIsAdding(true)}
        >
          <Plus className="w-3.5 h-3.5" aria-hidden="true" /> Добавить свой пункт
        </button>
      ) : (
        <form onSubmit={handleAddCustomItem} className="client-launchpad__add-form mt-3 p-3 rounded-lg border border-[var(--adm-border)] bg-[var(--adm-surface-subtle)] space-y-2">
          <label className="admin-field" htmlFor="client-launchpad-title">
            <span className="admin-label">Название шага</span>
            <input
              id="client-launchpad-title"
              name="customStepTitle"
              className="admin-input text-xs w-full"
              value={newTitle}
              onChange={(e) => setNewTitle(e.target.value)}
              autoFocus
            />
          </label>
          <label className="admin-field" htmlFor="client-launchpad-desc">
            <span className="admin-label">Описание (необязательно)</span>
            <input
              id="client-launchpad-desc"
              name="customStepDesc"
              className="admin-input text-xs w-full"
              value={newDesc}
              onChange={(e) => setNewDesc(e.target.value)}
            />
          </label>
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-2">
              <select
                id="client-launchpad-category"
                name="customStepCategory"
                value={newCategory}
                aria-label="Категория шага"
                className="admin-input text-xs py-1"
                onChange={(e) => setNewCategory(e.target.value as LaunchpadCategory)}
              >
                {Object.entries(CATEGORY_NAMES).map(([k, label]) => (
                  <option key={k} value={k}>{label}</option>
                ))}
              </select>
              <select
                id="client-launchpad-priority"
                name="customStepPriority"
                value={newPriority}
                aria-label="Приоритет шага"
                className="admin-input text-xs py-1"
                onChange={(e) => setNewPriority(e.target.value as LaunchpadPriority)}
              >
                <option value="critical">Критично</option>
                <option value="important">Важно</option>
                <option value="recommended">Рекомендуется</option>
              </select>
            </div>
            <div className="flex items-center gap-2">
              <button
                type="button"
                className="admin-button admin-button--quiet admin-button--compact text-xs"
                onClick={() => setIsAdding(false)}
              >
                Отмена
              </button>
              <button
                type="submit"
                disabled={!newTitle.trim()}
                className="admin-button admin-button--primary admin-button--compact text-xs"
              >
                Сохранить
              </button>
            </div>
          </div>
        </form>
      )}
    </section>
  );
}
