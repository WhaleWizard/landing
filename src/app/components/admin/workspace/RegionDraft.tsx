import { useState } from 'react';
import { ChevronDown, Globe2, Plus, Trash2 } from 'lucide-react';
import { confirmAsk } from '../AdminFeedback';
import { AdminButton } from '../AdminUI';
import { FiguresStrip } from './ProjectResults';
import { emptyGeo, verifyRegions, type Figures, type GeoInput } from './projectInsights';

const fields = [
  ['geo','Страна'], ['spend','Расход'], ['leads','Заявки'], ['sales','Продажи'], ['revenue','Выручка'],
] as const;

export function RegionDraft({currency, values, busy, dirty, onDirty, onApply}: {
  currency: string;
  values: Record<string, unknown>;
  busy: boolean;
  dirty: boolean;
  onDirty: (dirty: boolean) => void;
  onApply: (figures: Partial<Figures>) => void;
}) {
  const [rows, setRows] = useState<GeoInput[]>(() => [emptyGeo()]);
  const result = verifyRegions(rows);
  const update = (next: GeoInput[]) => {
    setRows(next);
    onDirty(next.some(row => Object.values(row).some(v => v.trim())));
  };
  const transfer = async () => {
    if (!('totals' in result) || !dirty) return;
    const changes: Partial<Figures> = {};
    for (const key of ['spend','leads','sales','revenue'] as const) {
      const value = result.totals[key];
      if (value != null) changes[key] = value;
    }
    if (Object.entries(changes).some(([key,value]) => values[key] != null && values[key] !== value)
      && !await confirmAsk({
        title: 'Обновить показатели месяца?',
        description: 'Значения в форме заменятся итогами по странам только для полностью заполненных столбцов.',
        confirmLabel: 'Перенести',
      })) return;
    onApply(changes);
    onDirty(false);
  };
  return <details className="pi-details pi-geo ws-span">
    <summary><Globe2 aria-hidden/>Сложить данные по странам <span>{currency} · только за один месяц</span><ChevronDown aria-hidden/></summary>
    <div>
      <p className="admin-hint">По одной строке на страну в одной валюте. Сохраняется только итог. Для детализации добавьте ссылку на исходный отчёт.</p>
      {rows.map((row, i) => <div className="pi-geo-row" key={i}>
        {fields.map(([key, label]) => <label key={key} className="admin-field">
          <span className="admin-label">{label}</span>
          <input className="admin-input" disabled={busy} value={row[key]} maxLength={key === 'geo' ? 80 : 16}
            autoComplete="off" aria-label={label + ', строка ' + (i+1)}
            inputMode={key === 'geo' ? 'text' : key === 'sales' || key === 'leads' ? 'numeric' : 'decimal'}
            onKeyDown={event => { if (event.key === 'Enter') event.preventDefault(); }}
            onChange={event => update(rows.map((entry, index) => i === index ? {...entry, [key]:event.target.value} : entry))}/>
        </label>)}
        <AdminButton type="button" disabled={busy} aria-label={'Убрать строку ' + (i+1)}
          onClick={() => update(rows.length > 1 ? rows.filter((_, index) => index !== i) : [emptyGeo()])}>
          <Trash2 aria-hidden/>
        </AdminButton>
      </div>)}
      {'totals' in result && <>
        <FiguresStrip values={result.totals} currency={currency}/>
        <p className="admin-hint">В форму попадут только показатели, заполненные у всех стран. Прочерк оставит прежнее значение в форме.</p>
      </>}
      {dirty && 'error' in result && <p className="admin-hint" role="status">{result.error}</p>}
      <div className="pi-bar">
        <AdminButton type="button" compact disabled={busy} onClick={() => update([...rows,emptyGeo()])}>
          <Plus aria-hidden/>Добавить страну
        </AdminButton>
        <AdminButton type="button" compact disabled={busy} onClick={() => update([emptyGeo()])}>Очистить расчёт</AdminButton>
        <AdminButton type="button" compact disabled={busy || !dirty || 'error' in result}
          onClick={() => void transfer()}>Перенести итог в форму</AdminButton>
      </div>
    </div>
  </details>;
}
