import { WorkspaceFocus } from './workspace/WorkspacePayments';
import {
  useCallback,
  useEffect,
  useId,
  useMemo,
  useRef,
  useState,
  type CSSProperties,
  type KeyboardEvent,
} from 'react';
import {
  AlertTriangle,
  Angry,
  CalendarDays,
  Check,
  CheckCircle2,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  CloudOff,
  CornerDownRight,
  Frown,
  Laugh,
  BookOpen,
  Layers,
  Loader2,
  Meh,
  Moon,
  NotebookPen,
  Plus,
  Repeat,
  RefreshCw,
  Smile,
  Star,
  Target,
  Trash2,
  Users,
  Zap,
} from 'lucide-react';
import { Popover, PopoverContent, PopoverTrigger } from '../ui/popover';
import { useAutosizeTextarea } from '../hooks/useAutosizeTextarea';
import { confirmAsk, notify } from './AdminFeedback';
import { editPlannerWeek, PlannerConflictError, readPlannerWeek, savePlannerWeek } from './plannerApi';
import { findPlannerDraft, plannerDraftKey, removePlannerDraft, storePlannerDraft, type PlannerDraft } from './plannerDrafts';
import { AdminSelect } from './AdminUI';
import { ProgressBar, ProgressRing, WeekProgressChart } from './AdminPlannerCharts';
import {
  DAYS_IN_WEEK,
  ENERGY_LEVELS,
  MOOD_LEVELS,
  PLANNER_LIMITS,
  SLEEP_OPTIONS,
  WEEKDAY_FULL,
  WEEKDAY_SHORT,
  addDays,
  computeStats,
  createId,
  currentWeekStart,
  emptyWeek,
  formatDayShort,
  formatPercent,
  formatWeekRange,
  formatWeekRangeShort,
  habitProgress,
  applyTemplate,
  countTemplateItems,
  isEmptyTemplate,
  isWeekUntouched,
  mondayOf,
  normalizeWeekData,
  pendingTasks,
  templateFromWeek,
  parseIsoDate,
  shiftWeek,
  toIsoDate,
  todayIndexIn,
  weekDates,
  type PlannerCheckItem,
  type PlannerDay,
  type PlannerDayStats,
  type PlannerHabit,
  type PlannerJournal,
  type PlannerTemplate,
  type PlannerWeekData,
} from './plannerModel';
import { withPlural } from '../../utils/plural';

type SaveState = 'idle' | 'pending' | 'saving' | 'saved' | 'error';

const SAVE_DEBOUNCE_MS = 1200;
const SAVE_RETRY_MS = 5000;
const LOCAL_STORAGE_KEY = 'ww-admin-planner-local-v1';
const LOCAL_TEMPLATE_KEY = 'ww-admin-planner-template-v1';
const SLEEP_NONE = 'none';

const MOOD_ICONS = [Angry, Frown, Meh, Smile, Laugh] as const;

function isLocalEnvironment(): boolean {
  if (typeof window === 'undefined') return false;
  return ['localhost', '127.0.0.1', '[::1]'].includes(window.location.hostname);
}

function readLocalTemplate(): PlannerTemplate | null {
  try {
    const raw = localStorage.getItem(LOCAL_TEMPLATE_KEY);
    return raw ? (JSON.parse(raw) as PlannerTemplate) : null;
  } catch {
    return null;
  }
}

function writeLocalTemplate(template: PlannerTemplate | null): void {
  try {
    if (template) localStorage.setItem(LOCAL_TEMPLATE_KEY, JSON.stringify(template));
    else localStorage.removeItem(LOCAL_TEMPLATE_KEY);
  } catch {
    // приватный режим браузера — сохранять некуда, это не ломает интерфейс
  }
}

function readLocalWeeks(): Record<string, PlannerWeekData> {
  try {
    const raw = localStorage.getItem(LOCAL_STORAGE_KEY);
    return raw ? (JSON.parse(raw) as Record<string, PlannerWeekData>) : {};
  } catch {
    return {};
  }
}

function writeLocalWeek(week: string, data: PlannerWeekData): void {
  const all = readLocalWeeks();
  all[week] = data;
  try { localStorage.setItem(LOCAL_STORAGE_KEY, JSON.stringify(all)); }
  catch { throw new Error('Не удалось сохранить неделю в браузере. Проверьте доступ к локальному хранилищу и повторите.'); }
}

function formatSavedAt(iso: string | null): string {
  if (!iso) return '';
  const parsed = new Date(iso);
  if (Number.isNaN(parsed.getTime())) return '';
  return parsed.toLocaleTimeString('ru-RU', { hour: '2-digit', minute: '2-digit' });
}

/* ---------- Мелкие элементы управления ---------- */

// Сотни полей недели могут менять высоту в одном проходе браузера.
const nativeTextareaSizing = typeof CSS !== 'undefined' && CSS.supports?.('field-sizing', 'content');

function AutoTextarea({
  value,
  onChange,
  onKeyDown,
  placeholder,
  maxLength,
  ariaLabel,
  className = '',
  focusOnMount = false,
  rows = 1,
}: {
  value: string;
  onChange: (value: string) => void;
  onKeyDown?: (event: KeyboardEvent<HTMLTextAreaElement>) => void;
  placeholder?: string;
  maxLength?: number;
  ariaLabel: string;
  className?: string;
  focusOnMount?: boolean;
  rows?: number;
}) {
  const ref = useAutosizeTextarea(value, rows, Infinity, nativeTextareaSizing);

  const autoId = useId();

  useEffect(() => {
    if (!focusOnMount) return;
    const element = ref.current;
    if (!element) return;
    element.focus();
    element.setSelectionRange(element.value.length, element.value.length);
  }, [focusOnMount, ref]);

  return (
    <textarea
      ref={ref}
      id={autoId}
      name="plannerText"
      className={`planner-textarea ${className}`.trim()}
      rows={rows}
      value={value}
      placeholder={placeholder}
      maxLength={maxLength}
      aria-label={ariaLabel}
      onChange={(event) => onChange(event.target.value)}
      onKeyDown={onKeyDown}
    />
  );
}

function CheckBox({
  checked,
  onChange,
  label,
  disabled = false,
}: {
  checked: boolean;
  onChange: (next: boolean) => void;
  label: string;
  disabled?: boolean;
}) {
  return (
    <button
      type="button"
      role="checkbox"
      aria-checked={checked}
      aria-label={label}
      disabled={disabled}
      className="planner-checkbox"
      onClick={() => onChange(!checked)}
    >
      <span className="planner-checkbox__box">
        <Check aria-hidden="true" />
      </span>
    </button>
  );
}

function CheckRow({
  item,
  index,
  placeholder,
  maxLength,
  focusId,
  onToggle,
  onText,
  onRemove,
  onEnter,
  removeLabel,
}: {
  item: PlannerCheckItem;
  index: number;
  placeholder: string;
  maxLength: number;
  focusId: string | null;
  onToggle: (done: boolean) => void;
  onText: (text: string) => void;
  onRemove: () => void;
  onEnter: () => void;
  removeLabel: string;
}) {
  const title = item.text.trim() || `${placeholder} ${index + 1}`;
  return (
    <li className="planner-row" data-done={item.done || undefined}>
      <CheckBox checked={item.done} onChange={onToggle} label={`Отметить: ${title}`} />
      <AutoTextarea
        value={item.text}
        onChange={onText}
        placeholder={placeholder}
        maxLength={maxLength}
        ariaLabel={`${placeholder}, строка ${index + 1}`}
        focusOnMount={focusId === item.id}
        onKeyDown={(event) => {
          if (event.key === 'Enter' && !event.shiftKey) {
            event.preventDefault();
            onEnter();
          }
          if (event.key === 'Backspace' && item.text === '') {
            event.preventDefault();
            onRemove();
          }
        }}
      />
      <button type="button" className="planner-row__remove" onClick={onRemove} aria-label={`${removeLabel}: ${title}`}>
        <Trash2 aria-hidden="true" />
      </button>
    </li>
  );
}

function AddButton({ label, onClick, disabled = false }: { label: string; onClick: () => void; disabled?: boolean }) {
  return (
    <button type="button" className="planner-add" onClick={onClick} disabled={disabled}>
      <Plus aria-hidden="true" /> {label}
    </button>
  );
}

/* ---------- Выбор недели ---------- */

function WeekPicker({ weekStart, onSelect }: { weekStart: string; onSelect: (week: string) => void }) {
  const [open, setOpen] = useState(false);
  const [visibleMonth, setVisibleMonth] = useState(() => {
    const date = parseIsoDate(weekStart);
    return new Date(date.getFullYear(), date.getMonth(), 1);
  });

  const todayIso = toIsoDate(new Date());

  const weeks = useMemo(() => {
    const first = mondayOf(new Date(visibleMonth.getFullYear(), visibleMonth.getMonth(), 1));
    return Array.from({ length: 6 }, (_, rowIndex) => {
      const rowStart = addDays(first, rowIndex * DAYS_IN_WEEK);
      return {
        iso: toIsoDate(rowStart),
        days: Array.from({ length: DAYS_IN_WEEK }, (_, dayIndex) => addDays(rowStart, dayIndex)),
      };
    });
  }, [visibleMonth]);

  const monthLabel = useMemo(
    () => new Intl.DateTimeFormat('ru-RU', { month: 'long', year: 'numeric' }).format(visibleMonth),
    [visibleMonth],
  );

  return (
    <Popover
      open={open}
      onOpenChange={(next) => {
        setOpen(next);
        if (next) {
          const date = parseIsoDate(weekStart);
          setVisibleMonth(new Date(date.getFullYear(), date.getMonth(), 1));
        }
      }}
    >
      <PopoverTrigger asChild>
        <button
          type="button"
          className="planner-week-trigger"
          aria-label={`Неделя ${formatWeekRange(weekStart)}. Выбрать другую неделю`}
        >
          <CalendarDays aria-hidden="true" />
          <span className="planner-week-trigger__full" aria-hidden="true">{formatWeekRange(weekStart)}</span>
          <span className="planner-week-trigger__short" aria-hidden="true">{formatWeekRangeShort(weekStart)}</span>
        </button>
      </PopoverTrigger>
      <PopoverContent align="center" sideOffset={8} className="planner-weekpick">
        <div className="planner-weekpick__head">
          <button
            type="button"
            className="planner-icon-button"
            onClick={() => setVisibleMonth((current) => new Date(current.getFullYear(), current.getMonth() - 1, 1))}
            aria-label="Предыдущий месяц"
          >
            <ChevronLeft aria-hidden="true" />
          </button>
          <strong>{monthLabel}</strong>
          <button
            type="button"
            className="planner-icon-button"
            onClick={() => setVisibleMonth((current) => new Date(current.getFullYear(), current.getMonth() + 1, 1))}
            aria-label="Следующий месяц"
          >
            <ChevronRight aria-hidden="true" />
          </button>
        </div>
        <div className="planner-weekpick__weekdays" aria-hidden="true">
          {WEEKDAY_SHORT.map((day) => <span key={day}>{day}</span>)}
        </div>
        <div className="planner-weekpick__rows">
          {weeks.map((week) => (
            <button
              type="button"
              key={week.iso}
              className="planner-weekpick__row"
              aria-current={week.iso === weekStart ? 'true' : undefined}
              aria-label={`Неделя ${formatWeekRange(week.iso)}`}
              onClick={() => {
                onSelect(week.iso);
                setOpen(false);
              }}
            >
              {week.days.map((day) => {
                const iso = toIsoDate(day);
                return (
                  <span
                    key={iso}
                    className="planner-weekpick__day"
                    data-outside={day.getMonth() !== visibleMonth.getMonth() || undefined}
                    data-today={iso === todayIso || undefined}
                  >
                    {day.getDate()}
                  </span>
                );
              })}
            </button>
          ))}
        </div>
        <button
          type="button"
          className="planner-weekpick__today"
          onClick={() => {
            onSelect(currentWeekStart());
            setOpen(false);
          }}
        >
          Текущая неделя
        </button>
      </PopoverContent>
    </Popover>
  );
}

/* ---------- Карточка дня ---------- */

function WeekStrip({ dates, stats, activeDay, todayIndex, onSelect, journal }: {
  dates: Date[];
  stats: PlannerDayStats[];
  activeDay: number;
  todayIndex: number;
  onSelect: (day: number) => void;
  journal?: PlannerDay[];
}) {
  return (
    <div className="planner-daystrip" role="group" aria-label={journal ? 'День дневника' : 'Выбор дня'}>
      {dates.map((date, index) => {
        const day = stats[index];
        const hasEntry = journal && journalFilled(journal[index].journal);
        const label = journal
          ? (hasEntry ? 'есть запись' : 'без записи')
          : `выполнено ${day.done} из ${day.total}`;
        return (
          <button key={toIsoDate(date)} type="button" aria-pressed={activeDay === index}
            aria-label={`${WEEKDAY_FULL[index]}, ${formatDayShort(date)} · ${label}`}
            className="planner-daystrip__tab" data-today={index === todayIndex || undefined}
            onClick={() => onSelect(index)}>
            <span className="planner-daystrip__name">{WEEKDAY_SHORT[index]}</span>
            <span className="planner-daystrip__date">{date.getDate()}</span>
            {!journal && <span className="planner-daystrip__summary">
              {day.total ? `${day.done} из ${day.total}` : '—'}
            </span>}
            <span className="planner-daystrip__meter" data-filled={(journal ? hasEntry : day.total > 0) || undefined} aria-hidden="true">
              <span style={{ width: journal ? (hasEntry ? '100%' : '0%') : `${day.progress * 100}%` }} />
            </span>
          </button>
        );
      })}
    </div>
  );
}

function DayCard({
  index,
  date,
  day,
  isActive,
  isToday,
  focusId,
  onChange,
  onFocusId,
  addTask,
  onCarryOver,
  carryLabel,
  carryBusy,
}: {
  index: number;
  date: Date;
  day: PlannerDay;
  isActive: boolean;
  isToday: boolean;
  focusId: string | null;
  onChange: (updater: (current: PlannerDay) => PlannerDay) => void;
  onFocusId: (id: string | null) => void;
  addTask: (afterIndex?: number) => void;
  onCarryOver: () => void;
  carryLabel: string;
  carryBusy: boolean;
}) {
  const filled = day.tasks.filter((task) => task.text.trim());
  const done = filled.filter((task) => task.done).length;
  const progress = filled.length ? done / filled.length : 0;

  const addNote = () => {
    const note = { id: createId('note'), text: '' };
    onChange((current) => (
      current.notes.length >= PLANNER_LIMITS.notesPerDay
        ? current
        : { ...current, notes: [...current.notes, note] }
    ));
    onFocusId(note.id);
  };

  return (
    <article
      className="planner-day"
      data-active={isActive || undefined}
      data-today={isToday || undefined}
      aria-label={`${WEEKDAY_FULL[index]}, ${formatDayShort(date)}`}
    >
      <header className="planner-day__head">
        <div className="planner-day__title">
          <h3>{WEEKDAY_FULL[index]}</h3>
          <span className="admin-hint">{formatDayShort(date)}{isToday && <small>Сегодня</small>}</span>
        </div>
        {filled.length > done && (
          <button
            type="button"
            className="planner-day__carry"
            title={carryBusy ? 'Переношу…' : carryLabel}
            onClick={onCarryOver}
            disabled={carryBusy}
          >
            <CornerDownRight aria-hidden="true" />
            <span className="sr-only">{carryBusy ? 'Переношу…' : carryLabel}</span>
          </button>
        )}
        <ProgressRing
          value={progress}
          size="sm"
          label={`Прогресс дня: выполнено ${done} из ${filled.length}`}
        >
          <span className="planner-ring__value">{formatPercent(progress)}</span>
        </ProgressRing>
      </header>

      <div className="planner-day__entries">
        {!day.tasks.length && !day.notes.length && <p className="admin-hint">Нет задач</p>}
        {day.tasks.length > 0 && (
          <ul className="planner-list">
            {day.tasks.map((task, taskIndex) => (
              <CheckRow
                key={task.id}
                item={task}
                index={taskIndex}
                placeholder="Задача"
                maxLength={PLANNER_LIMITS.taskText}
                focusId={focusId}
                removeLabel="Удалить задачу"
                onToggle={(value) => onChange((current) => ({
                  ...current,
                  tasks: current.tasks.map((item) => (item.id === task.id ? { ...item, done: value } : item)),
                }))}
                onText={(text) => onChange((current) => ({
                  ...current,
                  tasks: current.tasks.map((item) => (item.id === task.id ? { ...item, text } : item)),
                }))}
                onRemove={() => onChange((current) => ({
                  ...current,
                  tasks: current.tasks.filter((item) => item.id !== task.id),
                }))}
                onEnter={() => addTask(taskIndex)}
              />
            ))}
          </ul>
        )}
        {day.notes.length > 0 && (
          <section className="planner-day__notes" aria-label={`Заметки дня · ${WEEKDAY_FULL[index]}`}>
            <h4>Заметки дня</h4>
            <ul className="planner-notes">
              {day.notes.map((note, noteIndex) => (
                <li key={note.id} className="planner-note">
                  <span className="planner-row__index" aria-hidden="true">{noteIndex + 1}</span>
                  <AutoTextarea
                    value={note.text}
                    onChange={(text) => onChange((current) => ({
                      ...current,
                      notes: current.notes.map((item) => (item.id === note.id ? { ...item, text } : item)),
                    }))}
                    placeholder="Заметка"
                    maxLength={PLANNER_LIMITS.noteText}
                    ariaLabel={`Заметка ${noteIndex + 1}`}
                    focusOnMount={focusId === note.id}
                  />
                  <button
                    type="button"
                    className="planner-row__remove"
                    onClick={() => onChange((current) => ({
                      ...current,
                      notes: current.notes.filter((item) => item.id !== note.id),
                    }))}
                    aria-label={`Удалить заметку ${noteIndex + 1}`}
                  >
                    <Trash2 aria-hidden="true" />
                  </button>
                </li>
              ))}
            </ul>
          </section>
        )}
      </div>
      <div className="planner-day__actions">
        <AddButton
          label="Добавить задачу"
          onClick={() => addTask()}
          disabled={day.tasks.length >= PLANNER_LIMITS.tasksPerDay}
        />
        <button type="button" className="planner-add planner-add--note" aria-label="Добавить заметку"
          onClick={addNote} disabled={day.notes.length >= PLANNER_LIMITS.notesPerDay}>
          <NotebookPen aria-hidden="true" /> Заметки
        </button>
      </div>
    </article>
  );
}

/* ---------- Дневник ---------- */

function journalFilled(journal: PlannerJournal) {
  return Boolean(journal.sleep || journal.energy || journal.mood ||
    journal.lesson.trim() || journal.gratitude.trim() || journal.thoughts.trim());
}

function JournalCard({
  index,
  date,
  journal,
  isSelected,
  isActive,
  isToday,
  onSelect,
  onChange,
}: {
  index: number;
  date: Date;
  journal: PlannerJournal;
  isSelected: boolean;
  isActive: boolean;
  isToday: boolean;
  onSelect: () => void;
  onChange: (patch: Partial<PlannerJournal>) => void;
}) {
  const panelId = useId();
  const count = [journal.lesson, journal.gratitude, journal.thoughts].filter(value => value.trim()).length;
  return (
    <article className="planner-journal" data-active={isActive || undefined} data-today={isToday || undefined} data-selected={isSelected || undefined}>
      <header className="planner-journal__head">
        <h3>{WEEKDAY_FULL[index]}</h3>
        <span className="admin-hint">{formatDayShort(date)}</span>
      </header>

      <div className="planner-journal__meters">
        <div className="planner-field planner-field--sleep">
          <span className="planner-field__label"><Moon aria-hidden="true" /> Сон</span>
          <AdminSelect
            compact
            ariaLabel={`Сон, ${WEEKDAY_FULL[index]}`}
            value={journal.sleep || SLEEP_NONE}
            placeholder="—"
            options={SLEEP_OPTIONS.map((option) => ({
              value: option || SLEEP_NONE,
              label: option || 'Не указано',
            }))}
            onValueChange={(value) => onChange({ sleep: value === SLEEP_NONE ? '' : value })}
          />
        </div>

        <fieldset className="planner-field planner-field--scale planner-field--energy">
          <legend className="planner-field__label">Энергия</legend>
          <div className="planner-scale" data-scale="energy">
            {ENERGY_LEVELS.map((level) => (
              <button
                type="button"
                key={level.value}
                className="planner-scale__button"
                data-level={level.value}
                aria-pressed={journal.energy === level.value}
                data-filled={journal.energy >= level.value || undefined}
                aria-label={`Энергия: ${level.label}, ${WEEKDAY_FULL[index]}`}
                title={level.label}
                onClick={() => onChange({ energy: journal.energy === level.value ? 0 : level.value })}
              >
                <Zap aria-hidden="true" />
              </button>
            ))}
          </div>
        </fieldset>

        <fieldset className="planner-field planner-field--scale planner-field--mood">
          <legend className="planner-field__label">Настроение</legend>
          <div className="planner-scale" data-scale="mood">
            {MOOD_LEVELS.map((level, moodIndex) => {
              const Icon = MOOD_ICONS[moodIndex];
              return (
                <button
                  type="button"
                  key={level.value}
                  className="planner-scale__button"
                  data-level={level.value}
                  aria-pressed={journal.mood === level.value}
                  aria-label={`Настроение: ${level.label}, ${WEEKDAY_FULL[index]}`}
                  title={level.label}
                  onClick={() => onChange({ mood: journal.mood === level.value ? 0 : level.value })}
                >
                  <Icon aria-hidden="true" />
                </button>
              );
            })}
          </div>
        </fieldset>
      </div>

      <button type="button" className="planner-journal__open" aria-controls={panelId}
        aria-expanded={isActive} onClick={onSelect}
        aria-label={`Записи · ${WEEKDAY_FULL[index]} · ${count} из 3`}>
        <NotebookPen aria-hidden="true" />
        <span>{count ? `Записи · ${count}` : 'Записи'}</span>
        <ChevronDown aria-hidden="true" />
      </button>

      <div id={panelId} className="planner-journal__texts" hidden={!isActive}>
        {([
          ['lesson', 'Урок дня', 'Что понял или чему научился'],
          ['gratitude', 'Благодарность', 'За что сегодня благодарен'],
          ['thoughts', 'Мысли', 'Свободная запись о дне'],
        ] as const).map(([field, label, placeholder]) => (
          <label className="planner-field" key={field}>
            <span className="planner-field__label">{label}</span>
            <AutoTextarea
              value={journal[field]}
              onChange={(value) => onChange({ [field]: value } as Partial<PlannerJournal>)}
              placeholder={placeholder}
              maxLength={PLANNER_LIMITS.journalText}
              ariaLabel={`${label}, ${WEEKDAY_FULL[index]}`}
              className="planner-textarea--boxed"
            />
          </label>
        ))}
      </div>
    </article>
  );
}

/* ---------- Трекер привычек ---------- */

function HabitRow({
  habit,
  index,
  focusId,
  onChange,
  onRemove,
}: {
  habit: PlannerHabit;
  index: number;
  focusId: string | null;
  onChange: (patch: Partial<PlannerHabit>) => void;
  onRemove: () => void;
}) {
  const inputRef = useRef<HTMLInputElement>(null);
  const progress = habitProgress(habit);
  const stars = Math.round(progress * 5);
  const title = habit.name.trim() || `Привычка ${index + 1}`;

  useEffect(() => {
    if (focusId === habit.id) inputRef.current?.focus();
  }, [focusId, habit.id]);

  return (
    <div className="planner-habit" data-complete={progress >= 1 || undefined}>
      <div className="planner-habit__name">
        <input
          ref={inputRef}
          id={`planner-habit-${habit.id}`}
          name="habitName"
          className="planner-input"
          value={habit.name}
          maxLength={PLANNER_LIMITS.habitName}
          placeholder={`Привычка ${index + 1}`}
          aria-label={`Название привычки ${index + 1}`}
          onChange={(event) => onChange({ name: event.target.value })}
        />
        <button
          type="button"
          className="planner-row__remove"
          onClick={onRemove}
          aria-label={`Удалить привычку: ${title}`}
        >
          <Trash2 aria-hidden="true" />
        </button>
      </div>

      <div className="planner-habit__days">
        {WEEKDAY_SHORT.map((weekday, dayIndex) => (
          <label className="planner-habit__day" key={weekday}>
            <span className="planner-habit__weekday" aria-hidden="true">{weekday}</span>
            <CheckBox
              checked={habit.days[dayIndex]}
              label={`${title}: ${WEEKDAY_FULL[dayIndex]}`}
              onChange={(value) => onChange({
                days: habit.days.map((item, itemIndex) => (itemIndex === dayIndex ? value : item)),
              })}
            />
          </label>
        ))}
      </div>

      <div className="planner-habit__progress">
        <span className="planner-stars" aria-hidden="true">
          {[0, 1, 2, 3, 4].map((star) => (
            <Star key={star} className={star < stars ? 'is-on' : ''} style={{ '--planner-star-index': star } as CSSProperties} />
          ))}
        </span>
        <ProgressBar value={progress} label={`${title}: выполнено ${habit.days.filter(Boolean).length} из 7 дней`} />
        <span className="planner-habit__percent tabular-nums">{formatPercent(progress)}</span>
      </div>
    </div>
  );
}

/* ---------- Экран ---------- */

export default function AdminPlanner({ password, onWorkspaceNavigate }: { password: string; onWorkspaceNavigate?: (target: import('../../../../shared/admin-workspace').WorkspaceTarget) => void }) {
  const [weekStart, setWeekStart] = useState(() => currentWeekStart());
  const [data, setData] = useState<PlannerWeekData>(() => emptyWeek());
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState('');
  const [localMode, setLocalMode] = useState(false);
  const [saveState, setSaveState] = useState<SaveState>('idle');
  const [savedAt, setSavedAt] = useState<string | null>(null);
  const [allDays, setAllDays] = useState(() => typeof window !== 'undefined' && window.matchMedia?.('(min-width: 768px)').matches === true);
  const [showTemplate, setShowTemplate] = useState(false);
  const [activeDay, setActiveDay] = useState(() => {
    const index = todayIndexIn(currentWeekStart());
    return index === -1 ? 0 : index;
  });
  const [journalDay, setJournalDay] = useState(activeDay);
  const [journalExpanded, setJournalExpanded] = useState(true);
  const [focusId, setFocusId] = useState<string | null>(null);
  const [editorId] = useState(() => Array.from(crypto.getRandomValues(new Uint32Array(4))).join('-'));
  const [offeredDraft, setOfferedDraft] = useState<PlannerDraft | null>(null);

  const pendingRef = useRef(new Map<string, { data: PlannerWeekData; local: boolean }>());
  const activeSave = useRef<{ week: string; data: PlannerWeekData } | null>(null);
  const revisions = useRef(new Map<string, string | null>());
  const blockedWeeks = useRef(new Set<string>());
  const [conflictWeeks, setConflictWeeks] = useState<string[]>([]);
  // Недели, чья последняя запись не удалась (DA-128): «Не сохранено» —
  // свойство недели, а не всего планера. Иначе сбой записи одной недели
  // помечал несохранённой другую, которую никто не трогал.
  const [failedWeeks, setFailedWeeks] = useState<string[]>([]);
  const timerRef = useRef<number | null>(null);
  const flushRef = useRef<() => Promise<void>>(async () => {});
  const localModeRef = useRef(false);
  const passwordRef = useRef(password);
  const dataRef = useRef(data);
  // Неделя, к которой относится dataRef. После «›» она отстаёт от weekStart,
  // пока не пришёл ответ, и правка обязана сохраняться под своей неделей, а не
  // под той, что уже выбрана в шапке: иначе данные одной недели ложились
  // поверх другой.
  const dataWeekRef = useRef(weekStart);
  const weekStartRef = useRef(weekStart);
  // Номер последнего запроса недели: поздний ответ прошлой недели не должен
  // перезаписать уже открытую.
  const loadSequenceRef = useRef(0);
  // Неделя, чьи данные сейчас загружены, — для автоподстановки шаблона.
  const loadedWeekRef = useRef<string | null>(null);
  const loadRef = useRef<(week: string, discardConflict?: boolean) => Promise<void>>(async () => {});
  passwordRef.current = password;
  localModeRef.current = localMode;
  dataRef.current = data;
  weekStartRef.current = weekStart;

  const dates = useMemo(() => weekDates(weekStart), [weekStart]);
  const stats = useMemo(() => computeStats(data), [data]);
  const todayIso = toIsoDate(new Date());
  const todayIndex = dates.findIndex((date) => toIsoDate(date) === todayIso);

  const flush = useCallback(async () => {
    if (timerRef.current) {
      window.clearTimeout(timerRef.current);
      timerRef.current = null;
    }
    if (activeSave.current) return;
    const first = [...pendingRef.current].find(([week]) => !blockedWeeks.current.has(week));
    if (!first) return;
    const [week, pending] = first;
    pendingRef.current.delete(week);
    activeSave.current = { week, data: pending.data };

    setSaveState('saving');
    let retry = false;
    try {
      if (pending.local) {
        writeLocalWeek(week, pending.data);
      } else {
        const version = await savePlannerWeek(passwordRef.current, week, pending.data, revisions.current.get(week) ?? null);
        revisions.current.set(week, version);
        const key = plannerDraftKey(week, editorId);
        const newer = pendingRef.current.get(week);
        if (newer) storePlannerDraft(key, newer.data, version);
        else removePlannerDraft(key);
      }
      if (dataWeekRef.current === week) setSavedAt(new Date().toISOString());
      setFailedWeeks((weeks) => (weeks.includes(week) ? weeks.filter((item) => item !== week) : weeks));
      setSaveState([...pendingRef.current.keys()].some((key) => !blockedWeeks.current.has(key)) ? 'pending' : 'saved');
    } catch (error) {
      // Возвращаем изменения в очередь и пробуем сами: сеть моргнула или сервер
      // притормозил — пользователю не нужно ничего нажимать.
      if (!pendingRef.current.has(week)) pendingRef.current.set(week, pending);
      if (error instanceof PlannerConflictError) {
        blockedWeeks.current.add(week);
        setConflictWeeks([...blockedWeeks.current]);
        setSaveState('idle');
      } else {
        retry = true;
        setFailedWeeks((weeks) => (weeks.includes(week) ? weeks : [...weeks, week]));
        setSaveState('error');
      }
    } finally {
      activeSave.current = null;
      if ([...pendingRef.current.keys()].some((key) => !blockedWeeks.current.has(key)) && !timerRef.current) {
        timerRef.current = window.setTimeout(() => { void flushRef.current(); }, retry ? SAVE_RETRY_MS : 0);
      }
    }
  }, [editorId]);

  flushRef.current = flush;

  const queueWeekDraft = useCallback((week: string, next: PlannerWeekData, local: boolean) => {
    pendingRef.current.set(week, { data: next, local });
    if (local) return false;
    return storePlannerDraft(plannerDraftKey(week, editorId), next, revisions.current.get(week) ?? null);
  }, [editorId]);

  const scheduleSave = useCallback((week: string, next: PlannerWeekData) => {
    if (week === weekStartRef.current) setOfferedDraft(null);
    const backedUp = queueWeekDraft(week, next, localModeRef.current);
    if (blockedWeeks.current.has(week)) return backedUp;
    setSaveState('pending');
    if (timerRef.current) window.clearTimeout(timerRef.current);
    timerRef.current = window.setTimeout(() => { void flush(); }, SAVE_DEBOUNCE_MS);
    return backedUp;
  }, [flush, queueWeekDraft]);

  const update = useCallback((updater: (current: PlannerWeekData) => PlannerWeekData) => {
    const next = updater(dataRef.current);
    if (next === dataRef.current) return;
    dataRef.current = next;
    setData(next);
    scheduleSave(dataWeekRef.current, next);
  }, [scheduleSave]);

  /**
   * Перечитать неделю, изменить и записать, не трогая то, что на экране.
   * Нужно, когда неделя, которую надо поправить, уже не открыта.
   */
  const rewriteWeek = useCallback(async (week: string, apply: (current: PlannerWeekData) => PlannerWeekData) => {
    if (localModeRef.current) {
      writeLocalWeek(week, apply(normalizeWeekData(readLocalWeeks()[week])));
      return;
    }
    await editPlannerWeek(passwordRef.current, week, apply);
  }, []);

  const [template, setTemplate] = useState<PlannerTemplate | null>(null);
  const [templateMigration, setTemplateMigration] = useState('');
  const [templateBusy, setTemplateBusy] = useState(false);
  const [templateApplied, setTemplateApplied] = useState(false);
  // Неделя, в которую шаблон уже подставляли: без этого он возвращался бы
  // сразу после того, как все дела из него удалили вручную.
  const appliedWeekRef = useRef<string | null>(null);
  // Версия шаблона с сервера (null — шаблона нет): запись и «Забыть шаблон»
  // из старой вкладки не перекрывают свежую правку (DA-82).
  const templateVersionRef = useRef<string | null>(null);

  const loadTemplate = useCallback(async () => {
    try {
      const response = await fetch('/api/admin/planner-template', {
        headers: { 'X-Admin-Password': passwordRef.current },
        credentials: 'same-origin',
        cache: 'no-store',
      });
      const payload = await response.json().catch(() => null) as {
        success?: boolean; template?: PlannerTemplate | null; migration?: string; updatedAt?: string | null;
      } | null;
      if (!response.ok || !payload?.success) {
        if (payload?.migration) setTemplateMigration(payload.migration);
        else if (response.status === 503 && isLocalEnvironment()) setTemplate(readLocalTemplate());
        return;
      }
      setTemplateMigration('');
      templateVersionRef.current = payload.updatedAt ?? null;
      setTemplate(isEmptyTemplate(payload.template ?? null) ? null : payload.template ?? null);
    } catch {
      // Шаблон — удобство, а не основа: планер работает и без него.
    }
  }, []);

  useEffect(() => { void loadTemplate(); }, [loadTemplate]);

  const persistTemplate = useCallback(async (next: PlannerTemplate | null): Promise<boolean> => {
    setTemplateBusy(true);
    try {
      if (localModeRef.current) {
        writeLocalTemplate(next);
        setTemplate(next);
        return true;
      }
      const response = await fetch('/api/admin/planner-template', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'X-Admin-Password': passwordRef.current },
        credentials: 'same-origin',
        body: JSON.stringify({
          password: passwordRef.current,
          template: next || { days: [], goals: [] },
          clear: !next,
          expectedUpdatedAt: templateVersionRef.current,
        }),
      });
      const payload = await response.json().catch(() => null) as {
        success?: boolean; error?: string; template?: PlannerTemplate | null; migration?: string; updatedAt?: string | null;
      } | null;
      if (!response.ok || !payload?.success) {
        if (payload?.migration) setTemplateMigration(payload.migration);
        // Шаблон изменили в другой вкладке: показываем свежий, а не свой снимок.
        if (response.status === 409) void loadTemplate();
        throw new Error(payload?.error || `HTTP ${response.status}`);
      }
      setTemplateMigration('');
      templateVersionRef.current = payload.updatedAt ?? null;
      setTemplate(isEmptyTemplate(payload.template ?? null) ? null : payload.template ?? null);
      return true;
    } catch (error) {
      notify.error('Шаблон не сохранился', error instanceof Error ? error.message : undefined);
      return false;
    } finally {
      setTemplateBusy(false);
    }
  }, [loadTemplate]);

  const [carryingDay, setCarryingDay] = useState<number | null>(null);

  /**
   * Перенос невыполненного на следующий день. Внутри недели это обычная правка
   * текущей записи; из воскресенья задачи уезжают в следующую неделю — это
   * отдельная строка в базе, поэтому её приходится прочитать и сохранить
   * отдельным запросом. Из текущей недели задачи убираются только после того,
   * как следующая действительно сохранилась: иначе при обрыве сети они бы
   * исчезли из одного дня и не появились в другом.
   */
  const carryOver = useCallback(async (index: number) => {
    if (carryingDay !== null) return;
    const moving = pendingTasks(dataRef.current.days[index]);
    if (!moving.length) return;

    const withoutCarried = (day: PlannerDay, carried: PlannerCheckItem[]): PlannerDay => ({
      ...day,
      tasks: day.tasks.filter((task) => !carried.some((item) => item.id === task.id && item.text === task.text && item.done === task.done)),
    });

    if (index < DAYS_IN_WEEK - 1) {
      const capacity = Math.max(0, PLANNER_LIMITS.tasksPerDay - dataRef.current.days[index + 1].tasks.length);
      const carried = moving.slice(0, capacity);
      if (!carried.length) {
        notify.error('В следующем дне нет места', `Там уже ${PLANNER_LIMITS.tasksPerDay} задач — сначала разберите их.`);
        return;
      }
      update((current) => ({
        ...current,
        days: current.days.map((day, dayIndex) => {
          if (dayIndex === index) return withoutCarried(day, carried);
          if (dayIndex === index + 1) return { ...day, tasks: [...day.tasks, ...carried] };
          return day;
        }),
      }));
      notify.success(`Перенесено задач: ${carried.length}`, `Теперь они на ${WEEKDAY_FULL[index + 1]}.`);
      return;
    }

    // Переносим из той недели, чьи данные на экране: после «›» weekStart уже
    // следующий, а задачи ещё прежние.
    const sourceWeek = dataWeekRef.current;
    const nextWeek = shiftWeek(sourceWeek, 1);
    setCarryingDay(index);
    try {
      const local = localModeRef.current;
      const target = local
        ? { data: normalizeWeekData(readLocalWeeks()[nextWeek]), updatedAt: null }
        : await readPlannerWeek(passwordRef.current, nextWeek);
      const targetData = target.data;

      const capacity = Math.max(0, PLANNER_LIMITS.tasksPerDay - targetData.days[0].tasks.length);
      const targetById = new Map(targetData.days[0].tasks.map((task) => [task.id, task]));
      // Тот же ID в следующей неделе — подтверждение прошлого переноса, только
      // если текст совпадает (DA-87). Задачу поправили после частичного
      // переноса — это две разные версии: исходную нельзя удалять как
      // «уже перенесённую», иначе исправленный текст пропадал.
      const conflicting = moving.filter((task) => targetById.has(task.id) && targetById.get(task.id)!.text !== task.text);
      const alreadyThere = moving.filter((task) => targetById.has(task.id) && targetById.get(task.id)!.text === task.text);
      const added = moving.filter((task) => !targetById.has(task.id)).slice(0, capacity);
      const carried = [...alreadyThere, ...added];
      if (!carried.length) {
        throw new Error(conflicting.length
          ? 'В понедельнике следующей недели уже есть эта задача с другим текстом. Сверьте обе версии — ничего не удалено.'
          : `В понедельнике следующей недели уже ${PLANNER_LIMITS.tasksPerDay} задач`);
      }

      const merged: PlannerWeekData = {
        ...targetData,
        days: targetData.days.map((day, dayIndex) => (
          dayIndex === 0 ? { ...day, tasks: [...day.tasks, ...added] } : day
        )),
      };

      if (local) {
        writeLocalWeek(nextWeek, merged);
      } else if (added.length) {
        const version = await savePlannerWeek(passwordRef.current, nextWeek, merged, target.updatedAt);
        if (revisions.current.get(nextWeek) === target.updatedAt) revisions.current.set(nextWeek, version);
      }

      // Пока шли запросы, владелец мог нажать «›»: на экране уже следующая
      // неделя. Перенесённое убирается из той недели, откуда переносили, и
      // ровно там, где она сейчас живёт — на экране, в очереди на сохранение
      // или уже только на сервере. Раньше здесь был update() по текущим
      // данным, и содержимое следующей недели записывалось поверх исходной.
      const withoutCarriedWeek = (week: PlannerWeekData): PlannerWeekData => ({
        ...week,
        days: week.days.map((day, dayIndex) => (dayIndex === index ? withoutCarried(day, carried) : day)),
      });
      if (dataWeekRef.current === sourceWeek) {
        update(withoutCarriedWeek);
      } else if (pendingRef.current.has(sourceWeek)) {
        const pending = pendingRef.current.get(sourceWeek)!;
        queueWeekDraft(sourceWeek, withoutCarriedWeek(pending.data), pending.local);
      } else {
        await rewriteWeek(sourceWeek, withoutCarriedWeek);
      }

      // Если следующая неделя уже открыта или открывается, её прочитали до
      // нашей записи — без перенесённых задач, и первая же правка сохранила
      // бы её без них. Добавляем их в понедельник, пропуская уже имеющиеся,
      // а незавершённую загрузку перечитываем заново.
      const withCarriedWeek = (week: PlannerWeekData): PlannerWeekData => ({
        ...week,
        days: week.days.map((day, dayIndex) => (dayIndex === 0
          ? { ...day, tasks: [...day.tasks, ...carried.filter((task) => !day.tasks.some((item) => item.id === task.id))] }
          : day)),
      });
      if (dataWeekRef.current === nextWeek) {
        update(withCarriedWeek);
      } else if (pendingRef.current.has(nextWeek)) {
        const pending = pendingRef.current.get(nextWeek)!;
        queueWeekDraft(nextWeek, withCarriedWeek(pending.data), pending.local);
      } else if (weekStartRef.current === nextWeek) {
        void loadRef.current(nextWeek);
      }
      notify.success(`Перенесено задач: ${carried.length}`, 'Они ждут в понедельник следующей недели.');
      if (conflicting.length) {
        notify.error(
          `Не перенесено: ${conflicting.length}`,
          'В понедельнике следующей недели уже лежит такая задача с другим текстом. Исходная осталась на месте — сверьте обе версии.',
        );
      }
    } catch (error) {
      notify.error('Не удалось перенести', error instanceof Error ? error.message : undefined);
    } finally {
      setCarryingDay(null);
    }
  }, [carryingDay, queueWeekDraft, rewriteWeek, update]);

  // Неделя на экране совпадает с выбранной и уже загружена. Пока новая
  // неделя грузится, на экране ещё прежняя, и команды шаблона писали бы в
  // неё или сохраняли её цели как общий шаблон (DA-125).
  const weekReady = !loading && loadedWeekRef.current === weekStart && dataWeekRef.current === weekStart;

  const saveWeekAsTemplate = useCallback(async () => {
    if (loadedWeekRef.current !== weekStartRef.current || dataWeekRef.current !== weekStartRef.current) {
      notify.info('Неделя ещё загружается', 'Повторите, когда она откроется.');
      return;
    }
    const next = templateFromWeek(dataRef.current);
    if (isEmptyTemplate(next)) {
      notify.error('Нечего сохранять', 'Сначала заполните задачи или цели недели.');
      return;
    }
    if (await persistTemplate(next)) {
      appliedWeekRef.current = weekStart;
      notify.success('Шаблон недели сохранён', `Повторяющихся дел: ${countTemplateItems(next)}.`);
    }
  }, [persistTemplate, weekStart]);

  const applyTemplateNow = useCallback(() => {
    if (!template) return;
    if (loadedWeekRef.current !== weekStartRef.current || dataWeekRef.current !== weekStartRef.current) {
      notify.info('Неделя ещё загружается', 'Повторите, когда она откроется.');
      return;
    }
    update((current) => applyTemplate(current, template));
    appliedWeekRef.current = weekStart;
    setTemplateApplied(false);
    notify.success('Шаблон подставлен', 'Заполнились только пустые дни — написанное не тронуто.');
  }, [template, update, weekStart]);

  const forgetTemplate = useCallback(async () => {
    if (await persistTemplate(null)) notify.success('Шаблон забыт');
  }, [persistTemplate]);

  const load = useCallback(async (week: string, discardConflict = false) => {
    const requestId = ++loadSequenceRef.current;
    const readDraft = () => pendingRef.current.get(week)?.data || (activeSave.current?.week === week ? activeSave.current.data : undefined);
    const draftAtRequest = readDraft();
    setLoading(true);
    setLoadError('');
    setOfferedDraft(null);
    setTemplateApplied(false);
    // Автоподстановку шаблона не сохраняли, поэтому при возврате на неделю её
    // нужно повторить; до ответа данные принадлежат ещё прошлой неделе.
    loadedWeekRef.current = null;
    appliedWeekRef.current = null;
    try {
      const response = await fetch(`/api/admin/planner?week=${encodeURIComponent(week)}`, {
        headers: { 'X-Admin-Password': passwordRef.current },
        credentials: 'same-origin',
        cache: 'no-store',
      });
      const payload = await response.json().catch(() => null) as {
        success?: boolean;
        error?: string;
        data?: unknown;
        updatedAt?: string | null;
      } | null;
      // Пока ждали, открыли другую неделю (или перечитали эту же): поздний
      // ответ выбрасывается, иначе он лёг бы поверх свежего.
      if (requestId !== loadSequenceRef.current) return;

      if (!response.ok || !payload?.success) {
        // На localhost базы D1 нет — планер продолжает работать в этом браузере,
        // чтобы раздел можно было проверять и в разработке.
        if (response.status === 503 && isLocalEnvironment()) {
          setLocalMode(true);
          localModeRef.current = true;
          dataRef.current = readDraft() || draftAtRequest || normalizeWeekData(readLocalWeeks()[week]);
          dataWeekRef.current = week;
          loadedWeekRef.current = week;
          setData(dataRef.current);
          setSavedAt(null);
          if (!activeSave.current && !pendingRef.current.size) setSaveState('idle');
          return;
        }
        throw new Error(payload?.error || `HTTP ${response.status}`);
      }

      setLocalMode(false);
      localModeRef.current = false;
      const draft = discardConflict ? undefined : readDraft() || draftAtRequest;
      if (discardConflict) {
        pendingRef.current.delete(week);
        removePlannerDraft(plannerDraftKey(week, editorId));
        blockedWeeks.current.delete(week);
        setConflictWeeks([...blockedWeeks.current]);
      }
      if (!draft) revisions.current.set(week, payload.updatedAt ?? null);
      dataRef.current = draft || normalizeWeekData(payload.data);
      if (!draft) {
        setOfferedDraft(findPlannerDraft(week, dataRef.current, plannerDraftKey(week, editorId)));
      }
      dataWeekRef.current = week;
      loadedWeekRef.current = week;
      setData(dataRef.current);
      setSavedAt(payload.updatedAt || null);
      if (!activeSave.current && !pendingRef.current.size) setSaveState('idle');
    } catch (error) {
      if (requestId !== loadSequenceRef.current) return;
      // Без связи с сервером черновик недели из этого браузера всё равно
      // открывается (DA-126): раньше он был виден только после ответа
      // сервера. Версия черновика сохраняется — при записи сервер проверит,
      // не изменилась ли неделя за это время.
      const offline = readDraft() || draftAtRequest || findPlannerDraft(week, normalizeWeekData(null), '')?.data;
      const offlineVersion = readDraft() || draftAtRequest ? undefined : findPlannerDraft(week, normalizeWeekData(null), '')?.version;
      if (offline) {
        if (offlineVersion !== undefined && !revisions.current.has(week)) revisions.current.set(week, offlineVersion);
        dataRef.current = offline;
        dataWeekRef.current = week;
        loadedWeekRef.current = week;
        setData(offline);
        notify.error('Нет связи с сервером', 'Открыта копия недели из этого браузера. Правки сохранятся, когда связь вернётся.');
        return;
      }
      setLoadError(error instanceof Error ? error.message : 'Не удалось загрузить планер');
    } finally {
      if (requestId === loadSequenceRef.current) setLoading(false);
    }
  }, [editorId]);

  loadRef.current = load;

  useEffect(() => {
    void load(weekStart);
  }, [load, weekStart]);

  // Шаблон подставляется сам только в пустую текущую или будущую неделю и без
  // сохранения: пролистывание недель не должно плодить записи в базе. Дела
  // сохранятся вместе с первой же настоящей правкой. Подставлять можно только
  // в данные этой самой недели (loadedWeekRef): иначе шаблон ложился на ещё
  // не заменённые данные прошлой недели и показывал ложный баннер.
  useEffect(() => {
    if (loading || !template || loadedWeekRef.current !== weekStart || appliedWeekRef.current === weekStart) return;
    if (weekStart < currentWeekStart()) return;
    if (!isWeekUntouched(dataRef.current)) return;
    appliedWeekRef.current = weekStart;
    const next = applyTemplate(dataRef.current, template);
    dataRef.current = next;
    setData(next);
    setTemplateApplied(true);
  }, [loading, template, weekStart]);

  // При закрытии вкладки браузер может оборвать запрос. По возможности
  // предупреждаем об этом и отправляем только снимки с известной версией.
  useEffect(() => {
    const warnBeforeUnload = (event: BeforeUnloadEvent) => {
      if (!pendingRef.current.size && !activeSave.current) return;
      event.preventDefault();
      event.returnValue = '';
    };
    const handler = (event: PageTransitionEvent) => {
      if (event.persisted) return;
      for (const [week, pending] of pendingRef.current) {
        if (activeSave.current?.week === week || blockedWeeks.current.has(week)) continue;
        try {
          if (pending.local) writeLocalWeek(week, pending.data);
          else {
            const body = new Blob([JSON.stringify({ password: passwordRef.current, week, data: pending.data, expectedUpdatedAt: revisions.current.get(week) ?? null })], { type: 'application/json' });
            if (!navigator.sendBeacon?.('/api/admin/planner', body)) continue;
          }
          pendingRef.current.delete(week);
        } catch {
          // Keep the draft available when storage is blocked or the page returns from bfcache.
        }
      }
    };
    const onHidden = () => {
      if (document.visibilityState === 'hidden') void flush();
    };
    window.addEventListener('beforeunload', warnBeforeUnload);
    window.addEventListener('pagehide', handler);
    document.addEventListener('visibilitychange', onHidden);
    return () => {
      window.removeEventListener('beforeunload', warnBeforeUnload);
      window.removeEventListener('pagehide', handler);
      document.removeEventListener('visibilitychange', onHidden);
      void flush();
    };
  }, [flush]);

  const goToWeek = useCallback((week: string) => {
    void flush();
    setWeekStart(week);
    const index = todayIndexIn(week);
    setActiveDay(index === -1 ? 0 : index);
    setJournalDay(index === -1 ? 0 : index);
    setJournalExpanded(true);
  }, [flush]);

  const restoreDraft = () => {
    if (!offeredDraft || loadedWeekRef.current !== weekStart) return;
    if (offeredDraft.version !== revisions.current.get(weekStart)) {
      revisions.current.set(weekStart, offeredDraft.version);
      blockedWeeks.current.add(weekStart);
      setConflictWeeks([...blockedWeeks.current]);
    }
    dataRef.current = offeredDraft.data;
    setData(offeredDraft.data);
    if (scheduleSave(weekStart, offeredDraft.data)) removePlannerDraft(offeredDraft.key, offeredDraft.savedAt);
  };

  const addDayTask = (index: number, afterIndex?: number) => {
    if (!weekReady || loadError || dataRef.current.days[index].tasks.length >= PLANNER_LIMITS.tasksPerDay) return;
    const task: PlannerCheckItem = { id: createId('task'), text: '', done: false };
    update((current) => ({
      ...current,
      days: current.days.map((day, i) => {
        if (i !== index) return day;
        const tasks = [...day.tasks];
        tasks.splice(afterIndex === undefined ? tasks.length : afterIndex + 1, 0, task);
        return { ...day, tasks };
      }),
    }));
    setFocusId(task.id);
  };

  const addToday = () => {
    const index = todayIndexIn(weekStart);
    if (index < 0) {
      goToWeek(currentWeekStart());
      return;
    }
    setActiveDay(index);
    setJournalDay(index);
    addDayTask(index);
  };

  const jumpTo = (id: string) => {
    const section = document.getElementById(id);
    if (id === 'planner-workspace' && !section?.firstElementChild) {
      onWorkspaceNavigate?.({ section: 'clients' });
      return;
    }
    section?.scrollIntoView?.({ block: 'start', behavior: window.matchMedia?.('(prefers-reduced-motion: reduce)').matches ? 'instant' : 'smooth' });
  };

  const addGoal = () => {
    const goal: PlannerCheckItem = { id: createId('goal'), text: '', done: false };
    update((current) => (
      current.goals.length >= PLANNER_LIMITS.goals ? current : { ...current, goals: [...current.goals, goal] }
    ));
    setFocusId(goal.id);
  };

  const addHabit = () => {
    const habit: PlannerHabit = {
      id: createId('habit'),
      name: '',
      days: Array.from({ length: DAYS_IN_WEEK }, () => false),
    };
    update((current) => (
      current.habits.length >= PLANNER_LIMITS.habits ? current : { ...current, habits: [...current.habits, habit] }
    ));
    setFocusId(habit.id);
  };

  // Состояние открытой недели (DA-128): сбой записи другой недели здесь не
  // показывается как «Не сохранено».
  const weekFailed = failedWeeks.includes(weekStart);
  const shownState: SaveState = weekFailed
    ? (saveState === 'saving' ? 'saving' : 'error')
    : saveState === 'error' ? (pendingRef.current.has(weekStart) ? 'pending' : 'idle') : saveState;
  const saveBadge = (() => {
    if (conflictWeeks.includes(weekStart)) return { icon: AlertTriangle, text: 'Конфликт версий', className: 'admin-state admin-state--danger', spin: false };
    if (shownState === 'saving') return { icon: Loader2, text: 'Сохраняю…', className: 'admin-state', spin: true };
    if (shownState === 'pending') return { icon: Loader2, text: 'Есть изменения', className: 'admin-state', spin: false };
    if (shownState === 'error') return { icon: AlertTriangle, text: 'Не сохранено', className: 'admin-state admin-state--danger', spin: false };
    if (savedAt) return { icon: CheckCircle2, text: `Сохранено ${formatSavedAt(savedAt)}`, className: 'admin-state admin-state--success', spin: false };
    return { icon: CheckCircle2, text: 'Всё сохранено', className: 'admin-state', spin: false };
  })();
  const SaveIcon = saveBadge.icon;

  const namedHabits = data.habits.filter((habit) => habit.name.trim());

  return (
    <div className="admin-stack admin-stack--lg planner">
      {conflictWeeks.length > 0 && <div className="admin-notice admin-notice--warning" role="alert">
        <p>{conflictWeeks.includes(weekStart)
          ? 'Неделя уже изменена в другой вкладке. Этот черновик остался на экране. Скопируйте нужные правки перед загрузкой версии из базы.'
          : 'В другой неделе есть несохранённый черновик из-за конфликта версий.'}</p>
        {conflictWeeks.includes(weekStart) ? (
          <button type="button" className="admin-button admin-button--compact" disabled={loading} onClick={async () => {
            const confirmed = await confirmAsk({ title: 'Загрузить версию из базы?', description: 'Несохранённые изменения этой недели будут отменены после загрузки.', confirmLabel: 'Загрузить', tone: 'danger' });
            if (confirmed && weekStartRef.current === weekStart) await load(weekStart, true);
          }}>Загрузить версию из базы</button>
        ) : <button type="button" className="admin-button admin-button--compact" onClick={() => goToWeek(conflictWeeks[0])}>Открыть неделю с конфликтом</button>}
      </div>}
      <section className="planner-hero" aria-labelledby="planner-title">
        <div className="planner-toolbar">
          <h2 id="planner-title" className="admin-title">Планер недели</h2>
          <button type="button" className="planner-template-toggle" aria-controls="planner-template"
            aria-expanded={showTemplate} onClick={() => setShowTemplate(!showTemplate)}>
            <Repeat aria-hidden="true" /> Шаблон недели
          </button>
          <div className="planner-weeknav">
            <button
              type="button"
              className="planner-icon-button"
              onClick={() => goToWeek(shiftWeek(weekStart, -1))}
              aria-label="Предыдущая неделя"
            >
              <ChevronLeft aria-hidden="true" />
            </button>
            <WeekPicker weekStart={weekStart} onSelect={goToWeek} />
            <button
              type="button"
              className="planner-icon-button"
              onClick={() => goToWeek(shiftWeek(weekStart, 1))}
              aria-label="Следующая неделя"
            >
              <ChevronRight aria-hidden="true" />
            </button>
          </div>
          <div className="planner-mode" role="group" aria-label="Показывать задачи">
            <button type="button" aria-pressed={!allDays} onClick={() => setAllDays(false)}>День</button>
            <button type="button" aria-pressed={allDays} onClick={() => setAllDays(true)}>Вся неделя</button>
          </div>
          <div className="planner-hero__state">
            <span className={saveBadge.className} role="status" aria-atomic="true">
              <SaveIcon aria-hidden="true" className={saveBadge.spin ? 'animate-spin' : ''} />
              {saveBadge.text}
            </span>
            {shownState === 'error' && (
              <button type="button" className="admin-button admin-button--compact" onClick={() => void flush()}>
                <RefreshCw aria-hidden="true" /> Повторить
              </button>
            )}
          </div>
          {todayIndex >= 0 ? (
            <button type="button" className="admin-button admin-button--primary planner-today" onClick={addToday}
              disabled={!weekReady || Boolean(loadError) || data.days[todayIndex].tasks.length >= PLANNER_LIMITS.tasksPerDay}>
              <Plus aria-hidden="true" /> Добавить задачу на сегодня
            </button>
          ) : (
            <button type="button" className="admin-button planner-today" onClick={() => goToWeek(currentWeekStart())}>
              <CalendarDays aria-hidden="true" /> Сегодня
            </button>
          )}
        </div>

        <div id="planner-template" className="planner-template" hidden={!showTemplate}>
          <div className="planner-template__info">
            <strong><Repeat aria-hidden="true" /> Шаблон недели</strong>
            <span className="admin-hint">
              {templateMigration
                ? `Примените миграцию ${templateMigration} — до неё шаблон негде хранить.`
                : template
                  ? `Повторяющихся дел: ${countTemplateItems(template)}. Новая пустая неделя открывается уже с ними.`
                  : 'Повторяющиеся дела появятся в начале новой недели.'}
            </span>
          </div>
          <div className="planner-template__actions">
            <button
              type="button"
              className="admin-button admin-button--compact"
              disabled={templateBusy || Boolean(templateMigration) || !weekReady}
              onClick={() => void saveWeekAsTemplate()}
            >
              {template ? 'Обновить шаблон' : 'Сделать шаблоном'}
            </button>
            {template && (
              <>
                <button type="button" className="admin-button admin-button--compact" disabled={templateBusy || !weekReady} onClick={applyTemplateNow}>
                  Подставить
                </button>
                <button type="button" className="admin-button admin-button--quiet admin-button--compact" disabled={templateBusy} onClick={() => void forgetTemplate()}>
                  Забыть
                </button>
              </>
            )}
          </div>
        </div>

        {templateApplied && (
          <p className="planner-notice planner-notice--info">
            <Repeat aria-hidden="true" />
            Дела подставлены из шаблона. Они сохранятся, как только вы что-нибудь измените в неделе.
          </p>
        )}

        {localMode && (
          <p className="planner-notice">
            <CloudOff aria-hidden="true" />
            Локальный режим: базы D1 нет, неделя хранится только в этом браузере. На сайте данные пишутся в базу.
          </p>
        )}
      </section>

      {loading && (
        <div className="admin-empty" role="status">
          <Loader2 aria-hidden="true" className="animate-spin" />
          <div><strong>Загружаю неделю</strong><p>{formatWeekRange(weekStart)}</p></div>
        </div>
      )}

      {!loading && loadError && (
        <div className="admin-empty" role="alert">
          <AlertTriangle aria-hidden="true" />
          <div>
            <strong>Планер недоступен</strong>
            <p>{loadError}</p>
          </div>
          <button type="button" className="admin-button admin-button--compact" onClick={() => void load(weekStart)}>
            <RefreshCw aria-hidden="true" /> Повторить
          </button>
        </div>
      )}

      {!loading && !loadError && offeredDraft && (
        <div className="admin-notice admin-stack items-start">
          <p>В этом браузере есть несохранённый черновик недели.</p>
          <button type="button" className="admin-button admin-button--compact" onClick={restoreDraft}>
            Восстановить черновик
          </button>
        </div>
      )}
      {!loading && !loadError && (
        <>
          <section id="planner-days" className="planner-section planner-section--days" aria-label="Дни недели">
            {!allDays && (
              <WeekStrip dates={dates} stats={stats.days} todayIndex={todayIndex} activeDay={activeDay}
                onSelect={(index) => { setActiveDay(index); setJournalDay(index); setJournalExpanded(true); }} />
            )}
            <div className="planner-days" data-week={allDays}>
              {dates.map((date, index) => (
                <DayCard
                  key={toIsoDate(date)}
                  index={index}
                  date={date}
                  day={data.days[index]}
                  isActive={activeDay === index}
                  isToday={todayIndex === index}
                  focusId={focusId}
                  onFocusId={setFocusId}
                  addTask={(afterIndex) => addDayTask(index, afterIndex)}
                  onChange={(updater) => update((current) => ({
                    ...current,
                    days: current.days.map((day, dayIndex) => (dayIndex === index ? updater(day) : day)),
                  }))}
                  onCarryOver={() => void carryOver(index)}
                  carryBusy={carryingDay === index}
                  carryLabel={
                    index === DAYS_IN_WEEK - 1
                      ? 'Перенести на следующую неделю'
                      : index === todayIndex
                        ? 'Перенести невыполненное на завтра'
                        : `Перенести на ${WEEKDAY_FULL[index + 1]}`
                  }
                />
              ))}
              <section className="planner-goals" aria-labelledby="planner-goals">
                <header className="planner-day__head">
                  <Target aria-hidden="true" />
                  <h3 id="planner-goals">{data.goals.length > 1 ? 'Цели недели' : 'Цель недели'}</h3>
                  {stats.goalsTotal > 0 && <span className="admin-hint">{stats.goalsDone} из {stats.goalsTotal}</span>}
                </header>
                <div className="planner-day__entries">
                  {!data.goals.length && <p className="admin-hint">Пока целей нет</p>}
                  <ul className="planner-list planner-list--goals">
                    {data.goals.map((goal, index) => (
                      <CheckRow
                        key={goal.id}
                        item={goal}
                        index={index}
                        placeholder="Цель"
                        maxLength={PLANNER_LIMITS.goalText}
                        focusId={focusId}
                        removeLabel="Удалить цель"
                        onToggle={(value) => update((current) => ({
                          ...current,
                          goals: current.goals.map((item) => (item.id === goal.id ? { ...item, done: value } : item)),
                        }))}
                        onText={(text) => update((current) => ({
                          ...current,
                          goals: current.goals.map((item) => (item.id === goal.id ? { ...item, text } : item)),
                        }))}
                        onRemove={() => update((current) => ({
                          ...current,
                          goals: current.goals.filter((item) => item.id !== goal.id),
                        }))}
                        onEnter={addGoal}
                      />
                    ))}
                  </ul>
                </div>
                <div className="planner-goals-actions">
                  <AddButton label="Добавить цель" onClick={addGoal} disabled={data.goals.length >= PLANNER_LIMITS.goals} />
                </div>
              </section>
            </div>
          </section>

          <section className="planner-summary" aria-labelledby="planner-progress">
            <div className="planner-summary__total">
              <ProgressRing
                value={stats.progress}
                size="lg"
                label={`Прогресс недели: выполнено ${stats.done} из ${withPlural(stats.total, ['задачи', 'задач', 'задач'])}`}
              >
                <span className="planner-ring__hero">{formatPercent(stats.progress)}</span>
                <span className="planner-ring__caption">выполнено</span>
              </ProgressRing>
              <div>
                <h3 id="planner-progress">Прогресс недели</h3>
                <p>{stats.total ? `${stats.done} из ${withPlural(stats.total, ['задачи', 'задач', 'задач'])}` : 'Пока нет задач'}</p>
                {stats.bestDayIndex >= 0 && <span className="admin-hint">Лучший день · {WEEKDAY_FULL[stats.bestDayIndex]}</span>}
                {stats.habitSlots > 0 && <span className="admin-hint">Привычки · {formatPercent(stats.habitChecks / stats.habitSlots)}</span>}
              </div>
            </div>
            <WeekProgressChart
              days={stats.days}
              dates={dates}
              activeIndex={activeDay}
              todayIndex={todayIndex}
              onSelectDay={(index) => {
                setActiveDay(index);
                setJournalDay(index);
                setJournalExpanded(true);
                setAllDays(false);
                jumpTo('planner-days');
              }}
            />
            <nav className="planner-summary__links" aria-label="Перейти из планера">
              <button type="button" onClick={() => jumpTo('planner-workspace')}><Users aria-hidden="true" /> Клиенты и проекты</button>
              <button type="button" onClick={() => jumpTo('planner-habits')}><Layers aria-hidden="true" /> Трекер привычек</button>
              <button type="button" onClick={() => jumpTo('planner-journal')}><BookOpen aria-hidden="true" /> Дневник</button>
            </nav>
          </section>
        </>
      )}
      <div id="planner-workspace">
        <WorkspaceFocus password={password} onNavigate={onWorkspaceNavigate} all />
      </div>
      {!loading && !loadError && (
        <>
          <section className="admin-card planner-section" aria-labelledby="planner-habits">
            <div className="planner-section__head">
              <div>
                <h3 id="planner-habits" className="admin-card-title">Трекер привычек</h3>
                <p className="admin-hint">5–7 привычек, отметка за&nbsp;каждый выполненный&nbsp;день.</p>
              </div>
              <span className="admin-state">
                {stats.habitSlots ? `${stats.habitChecks} из ${stats.habitSlots}` : 'нет привычек'}
              </span>
            </div>

            {namedHabits.length === 0 && data.habits.length === 0 && (
              <p className="admin-hint">Например: «Сон до 23:00», «Зарядка 10 минут», «Чтение 20 страниц».</p>
            )}

            <div className="planner-habits">
              {data.habits.map((habit, index) => (
                <HabitRow
                  key={habit.id}
                  habit={habit}
                  index={index}
                  focusId={focusId}
                  onChange={(patch) => update((current) => ({
                    ...current,
                    habits: current.habits.map((item) => (item.id === habit.id ? { ...item, ...patch } : item)),
                  }))}
                  onRemove={() => update((current) => ({
                    ...current,
                    habits: current.habits.filter((item) => item.id !== habit.id),
                  }))}
                />
              ))}
            </div>
            <AddButton
              label="Добавить привычку"
              onClick={addHabit}
              disabled={data.habits.length >= PLANNER_LIMITS.habits}
            />
          </section>

          <section className="admin-card planner-section planner-log" aria-labelledby="planner-journal">
            <div className="planner-section__head">
              <div>
                <h3 id="planner-journal" className="admin-card-title">Дневник</h3>
              </div>
              <span className="admin-state">
                <NotebookPen aria-hidden="true" />
                {data.days.filter((day) => journalFilled(day.journal)).length} из {DAYS_IN_WEEK} дней
              </span>
            </div>
            <WeekStrip dates={dates} stats={stats.days} activeDay={journalDay} todayIndex={todayIndex}
              onSelect={(index) => { setJournalDay(index); setJournalExpanded(true); }} journal={data.days} />
            <div className="planner-log__head" aria-hidden="true">
              <span>День</span><span>Сон</span><span>Энергия</span><span>Настроение</span><span>Дневник</span>
            </div>
            <div className="planner-journals">
              {dates.map((date, index) => (
                <JournalCard
                  key={toIsoDate(date)}
                  index={index}
                  date={date}
                  journal={data.days[index].journal}
                  isSelected={journalDay === index}
                  isActive={journalExpanded && journalDay === index}
                  isToday={todayIndex === index}
                  onSelect={() => {
                    setJournalDay(index);
                    setJournalExpanded(journalDay !== index || !journalExpanded);
                  }}
                  onChange={(patch) => update((current) => ({
                    ...current,
                    days: current.days.map((day, dayIndex) => (
                      dayIndex === index ? { ...day, journal: { ...day.journal, ...patch } } : day
                    )),
                  }))}
                />
              ))}
            </div>
          </section>
        </>
      )}
    </div>
  );
}
