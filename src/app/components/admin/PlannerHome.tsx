import { lazy, Suspense, useLayoutEffect, useState } from 'react';
import { createPortal } from 'react-dom';
import { UserRound, UsersRound } from 'lucide-react';
import type { WorkspaceTarget } from '../../../../shared/admin-workspace';
import AdminPlanner from './AdminPlanner';
import { useWorkspaceNavigation } from './workspace/useWorkspaceGuard';
import '../../../styles/admin-client-week.css';

const ClientWeek = lazy(() => import('./ClientWeek'));

type Props = {
  password: string;
  target?: WorkspaceTarget;
  onWorkspaceNavigate: (target: WorkspaceTarget) => void;
};

export default function PlannerHome({ password, target, onWorkspaceNavigate }: Props) {
  const [clients, setClients] = useState(target?.tab === 'clients');
  const [personalVisited, setPersonalVisited] = useState(!clients);
  const [view, setView] = useState<WorkspaceTarget>(() => target?.tab === 'clients' ? target : { section: 'planner', tab: 'clients' });
  const beforeNavigate = useWorkspaceNavigation();
  const [slot, setSlot] = useState<HTMLElement | null>(null);
  useLayoutEffect(() => { setSlot(document.getElementById('planner-switch-slot')); }, []);
  const tabs = (
    <div role="group" aria-label="Выбор планера" className="client-planner-switch planner-mode">
        <button type="button" aria-pressed={!clients} onClick={() => beforeNavigate(() => {
          setPersonalVisited(true);
          setClients(false);
        })}><UserRound aria-hidden />Личный</button>
        <button type="button" aria-pressed={clients} onClick={() => setClients(true)}>
          <UsersRound aria-hidden />Клиенты
        </button>
    </div>
  );
  return (
    <>
      {slot ? createPortal(tabs, slot) : tabs}
      {/* Keep personal drafts, focus day, selected week and the save queue alive. */}
      {personalVisited && <div hidden={clients} className="planner-personal-slot">
        <AdminPlanner password={password} onWorkspaceNavigate={onWorkspaceNavigate} />
      </div>}
      {clients && <Suspense fallback={<p role="status" className="admin-meta">Открываем неделю клиентов…</p>}>
        <ClientWeek password={password} view={view} onViewChange={setView}
          onNavigate={next => onWorkspaceNavigate({ ...next, returnTo: view })} />
      </Suspense>}
    </>
  );
}
