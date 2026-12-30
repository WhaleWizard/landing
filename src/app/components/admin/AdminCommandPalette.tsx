import { useEffect, useRef, useState, type ReactNode } from 'react';
import * as Dialog from '@radix-ui/react-dialog';
import { Command } from 'cmdk';
import { Briefcase, FileText, Search, UserRound, X } from 'lucide-react';
import type { DirectoryEntry } from '../../../../shared/admin-workflow';
import type { WorkspaceTarget } from '../../../../shared/admin-workspace';

/**
 * Командная палитра админки: одно окно вместо блужданий по сайдбару.
 * Открывается по Ctrl+K (Cmd+K на маке) из любого раздела.
 *
 * Горячая клавиша ловится по `event.code`, а не по `event.key`: на русской
 * раскладке Ctrl+K даёт «л», и проверка по букве просто не срабатывала бы.
 */

export interface AdminCommand {
  /** Ключ для React, в поиске не участвует. */
  id: string;
  label: string;
  /** Что реально ищется. По умолчанию — сам заголовок. */
  searchText?: string;
  /** Синонимы: «лиды» находят «Заявки». */
  keywords?: string[];
  hint?: string;
  icon?: ReactNode;
  run: () => void;
}

export interface AdminCommandGroup {
  heading: string;
  items: AdminCommand[];
  /**
   * Сколько пунктов показывать, пока запрос пуст. Лимит считается от
   * запроса, а не режет данные заранее: раньше в палитру попадали первые 60
   * публикаций из списка — самые старые, — и свежая статья не находилась
   * вовсе. С запросом ищется по всем пунктам группы.
   */
  emptyQueryLimit?: number;
}

interface AdminCommandPaletteProps {
  password?: string;
  onNavigate?: (target: WorkspaceTarget) => void;
  open: boolean;
  onOpenChange: (open: boolean) => void;
  groups: AdminCommandGroup[];
}

export default function AdminCommandPalette({ open, onOpenChange, groups, password, onNavigate }: AdminCommandPaletteProps) {
  const [search, setSearch] = useState('');
  // Куда вернуть фокус после закрытия. Radix отдаёт его элементу-триггеру, а
  // здесь триггера нет: палитру открывают кнопкой из шапки и с Ctrl+K из
  // любого места. Без этого фокус уходил в body, и после Esc человек с
  // клавиатуры оказывался в начале страницы.
  const restoreFocusRef = useRef<HTMLElement | null>(null);

  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.defaultPrevented || event.repeat || event.code !== 'KeyK' || !(event.metaKey || event.ctrlKey) || event.altKey) return;
      if (!open && event.target instanceof Element && event.target.closest('[role="dialog"], [role="alertdialog"]')) return;
      event.preventDefault();
      onOpenChange(!open);
    };
    document.addEventListener('keydown', onKeyDown);
    return () => document.removeEventListener('keydown', onKeyDown);
  }, [onOpenChange, open]);

  // Запрос не должен переживать закрытие: иначе палитра открывается с чужим
  // текстом и пустым списком.
  useEffect(() => {
    if (!open) setSearch('');
  }, [open]);

  // Снимок активного элемента делается в момент открытия — позже фокус уже
  // внутри палитры.
  useEffect(() => {
    if (!open) return;
    restoreFocusRef.current = document.activeElement instanceof HTMLElement ? document.activeElement : null;
  }, [open]);

  const hasQuery = search.trim() !== '';
  const [entries,setEntries] = useState<DirectoryEntry[]>([]);
  const [directoryStatus,setDirectoryStatus] = useState('');
  useEffect(() => {
    setEntries([]);
    setDirectoryStatus('');
    if (!open || !hasQuery || !onNavigate || password === undefined) return;
    const controller = new AbortController();
    setDirectoryStatus('Ищу в CRM…');
    const timer = window.setTimeout(async () => {
      try {
        const response = await fetch('/api/admin/workflow?view=directory', {
          headers: {'X-Admin-Password': password}, cache:'no-store', signal:controller.signal,
        });
        const result = await response.json();
        if (!response.ok || !Array.isArray(result.entries)) throw new Error();
        if (!controller.signal.aborted) { setEntries(result.entries); setDirectoryStatus(''); }
      } catch {
        if (!controller.signal.aborted) setDirectoryStatus('Поиск в CRM временно недоступен.');
      }
    },150);
    return () => { controller.abort(); window.clearTimeout(timer); };
  },[hasQuery,open,password,onNavigate]);
  const terms = search.trim().toLocaleLowerCase('ru').split(/\s+/);
  const directory: AdminCommandGroup = {heading:'Клиенты, проекты и счета',items:[]};
  if (hasQuery && onNavigate) {
    for (const entry of entries) {
      const {kind,id,name,detail,client_id} = entry;
      const hint = kind==='invoice' ? 'Счёт' : kind==='client' ? 'Клиент' : 'Проект';
      const label = [name || '№'+id, detail!==name && detail].filter(Boolean).join(' · ');
      const searchText = [label,hint,'№'+id,kind==='invoice'?'счет':''].join(' ').trim();
      if (!terms.every(word=>searchText.toLocaleLowerCase('ru').includes(word))) continue;
      const target: WorkspaceTarget = kind==='invoice' ? {section:'finance',invoiceId:id,clientId:client_id ?? undefined}
        : kind==='client' ? {section:'clients',clientId:id} : {section:'projects',workId:id};
      directory.items.push({ id:kind+id, label, hint: hint+' №'+id, searchText, run:()=>onNavigate(target),
        icon:kind==='invoice'?<FileText/>:kind==='client'?<UserRound/>:<Briefcase/> });
      if (directory.items.length>=12) break;
    }
  }
  const visibleGroups = [...groups,directory]
    .map((group) => (
      !hasQuery && group.emptyQueryLimit ? { ...group, items: group.items.slice(0, group.emptyQueryLimit) } : group
    ))
    .filter((group) => group.items.length > 0);

  return (
    <Dialog.Root open={open} onOpenChange={onOpenChange}>
      <Dialog.Portal>
        <Dialog.Overlay className="admin-cmdk__overlay" />
        <Dialog.Content
          className="admin-cmdk__content"
          aria-describedby={undefined}
          onCloseAutoFocus={(event) => {
            const target = restoreFocusRef.current;
            // isConnected: команда могла перерисовать раздел, и прежней
            // кнопки в документе уже нет — тогда пусть работает поведение
            // Radix по умолчанию.
            if (!target || !target.isConnected) return;
            event.preventDefault();
            target.focus();
          }}
        >
          <Dialog.Title className="admin-cmdk__srtitle">Командная палитра</Dialog.Title>
          <Command filter={(value, query, keywords = []) => {
            const terms = query.toLocaleLowerCase('ru').trim().split(/\s+/);
            const text = [value, ...keywords].join(' ').toLocaleLowerCase('ru');
            return terms.every((word) => text.includes(word)) ? (text.startsWith(terms[0]) ? 1 : 0.8) : 0;
          }} label="Командная палитра" loop className="admin-cmdk">
            <div className="admin-cmdk__search">
              <Search aria-hidden="true" />
              <Command.Input
                value={search}
                onValueChange={setSearch}
                placeholder="Раздел, клиент, проект или номер счёта"
              />
              <Dialog.Close asChild><button type="button" className="admin-cmdk-close" aria-label="Закрыть поиск"><X aria-hidden="true" /></button></Dialog.Close>
            </div>
            <Command.List className="admin-cmdk__list">
              <Command.Empty className="admin-cmdk__empty">
                {directoryStatus || 'Ничего не нашлось. Уточните название или номер.'}
              </Command.Empty>
              {visibleGroups.map((group) => (
                <Command.Group key={group.heading} heading={group.heading} className="admin-cmdk__group">
                  {group.items.map((item) => (
                    <Command.Item
                      key={item.id}
                      value={item.searchText || item.label}
                      keywords={item.keywords}
                      className="admin-cmdk__item"
                      onSelect={() => {
                        onOpenChange(false);
                        item.run();
                      }}
                    >
                      {item.icon ? <span className="admin-cmdk__icon" aria-hidden="true">{item.icon}</span> : null}
                      <span className="admin-cmdk__label" title={item.label}>{item.label}</span>
                      {item.hint ? <span className="admin-cmdk__hint">{item.hint}</span> : null}
                    </Command.Item>
                  ))}
                </Command.Group>
              ))}
            </Command.List>
            <footer className="admin-cmdk__foot">
              <span><kbd>↑</kbd><kbd>↓</kbd> выбрать</span>
              <span><kbd>Enter</kbd> открыть</span>
              <span><kbd>Esc</kbd> закрыть</span>
            </footer>
          </Command>
        </Dialog.Content>
      </Dialog.Portal>
    </Dialog.Root>
  );
}
