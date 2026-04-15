import { useNavigate } from 'react-router-dom';
import { useAuthStore } from '../stores/authStore';
import { useSystemStore } from '../stores/systemStore';
import { useProjectStore } from '../stores/projectStore';

export function Header() {
  const logout = useAuthStore((s) => s.logout);
  const connectionStatus = useSystemStore((s) => s.connectionStatus);
  const projects = useProjectStore((s) => s.projects);
  const activeProject = useProjectStore((s) => s.activeProject);
  const setActiveProject = useProjectStore((s) => s.setActiveProject);
  const navigate = useNavigate();

  const statusColor =
    connectionStatus === 'connected'
      ? 'bg-[var(--color-success)]'
      : connectionStatus === 'connecting'
        ? 'bg-[var(--color-warning)]'
        : 'bg-[var(--color-danger)]';

  const statusLabel =
    connectionStatus === 'connected'
      ? 'Online'
      : connectionStatus === 'connecting'
        ? 'Connecting...'
        : 'Offline';

  const handleProjectChange = (e: React.ChangeEvent<HTMLSelectElement>) => {
    const id = e.target.value;
    const proj = id ? projects.find((p) => p.id === id) ?? null : null;
    setActiveProject(proj);
  };

  return (
    <header className="flex h-12 items-center justify-between border-b border-[var(--color-border)] bg-[var(--color-surface)] px-4">
      {/* Left: Project selector */}
      <div className="flex items-center gap-3">
        <span className="text-sm font-semibold text-[var(--color-text)]">AI Office</span>
        <select
          value={activeProject?.id ?? ''}
          onChange={handleProjectChange}
          className="rounded border border-[var(--color-border)] bg-[var(--color-bg)] px-2 py-1 text-xs text-[var(--color-text)]"
        >
          <option value="">No Project</option>
          {projects
            .filter((p) => !p.deletedAt)
            .map((p) => (
              <option key={p.id} value={p.id}>
                {p.name}
              </option>
            ))}
        </select>
      </div>

      {/* Center: System status */}
      <div className="flex items-center gap-2">
        <span className={`inline-block h-2 w-2 rounded-full ${statusColor}`} />
        <span className="text-xs text-[var(--color-text-muted)]">{statusLabel}</span>
      </div>

      {/* Right: Projects, Settings & Logout */}
      <div className="flex items-center gap-2">
        <button
          onClick={() => navigate('/projects')}
          className="rounded px-2 py-1 text-xs text-[var(--color-text-muted)] transition hover:bg-[var(--color-surface-hover)] hover:text-[var(--color-text)]"
          title="Projects"
        >
          Projects
        </button>
        <button
          onClick={() => navigate('/settings')}
          className="rounded px-2 py-1 text-xs text-[var(--color-text-muted)] transition hover:bg-[var(--color-surface-hover)] hover:text-[var(--color-text)]"
          title="Settings"
        >
          Settings
        </button>
        <button
          onClick={logout}
          className="rounded px-2 py-1 text-xs text-[var(--color-text-muted)] transition hover:bg-[var(--color-surface-hover)] hover:text-[var(--color-danger)]"
        >
          Logout
        </button>
      </div>
    </header>
  );
}
