/**
 * ProjectList (#55) — Full page project list with status filter,
 * create button, and Open/Resume/Reactivate actions.
 */

import { useState, useMemo, useEffect } from 'react';
import { useNavigate } from 'react-router-dom';
import type { ProjectRow, ProjectStatus } from '@shared/types';
import { useProjectStore } from '../../stores/projectStore';
import { api } from '../../lib/api';
import { ProjectCreateModal } from './ProjectCreateModal';

const STATUS_FILTERS: Array<{ value: 'all' | ProjectStatus; label: string }> = [
  { value: 'all', label: 'All' },
  { value: 'planning', label: 'Planning' },
  { value: 'active', label: 'Active' },
  { value: 'paused', label: 'Paused' },
  { value: 'completed', label: 'Completed' },
];

const STATUS_CONFIG: Record<ProjectStatus, { color: string; label: string }> = {
  planning: { color: '#6b7280', label: 'Planning' },
  active: { color: '#22c55e', label: 'Active' },
  paused: { color: '#f59e0b', label: 'Paused' },
  completed: { color: '#3b82f6', label: 'Completed' },
};

const PIPELINE_NAMES: Record<number, string> = {
  1: 'Ideation',
  2: 'Market Research',
  3: 'Planning & Strategy',
  4: 'Design & Prototype',
  5: 'Development & Testing',
  6: 'Beta Testing',
  7: 'Go-to-Market',
  8: 'Launch',
  9: 'Operations & Growth',
};

function ProjectCard({
  project,
  onOpen,
}: {
  readonly project: ProjectRow;
  readonly onOpen: (id: string) => void;
}) {
  const status = STATUS_CONFIG[project.status];
  const [isActioning, setIsActioning] = useState(false);

  const handleStatusChange = async (e: React.MouseEvent, newStatus: ProjectStatus) => {
    e.stopPropagation();
    setIsActioning(true);
    try {
      await api.patch(`/projects/${project.id}`, { status: newStatus });
    } catch (err) {
      console.error('Failed to update project:', err);
    } finally {
      setIsActioning(false);
    }
  };

  return (
    <button
      onClick={() => onOpen(project.id)}
      className="w-full rounded-lg border border-[var(--color-border)] bg-[var(--color-surface)] p-4 text-left transition hover:border-[var(--color-primary)] hover:bg-[var(--color-surface-hover)]"
    >
      <div className="flex items-start justify-between">
        <div className="min-w-0 flex-1">
          <div className="flex items-center gap-2">
            <span
              className="inline-block h-2.5 w-2.5 shrink-0 rounded-full"
              style={{ backgroundColor: status.color }}
            />
            <h3 className="truncate text-sm font-semibold text-[var(--color-text)]">
              {project.name}
            </h3>
          </div>
          {project.description && (
            <p className="mt-1 line-clamp-2 text-xs text-[var(--color-text-muted)]">
              {project.description}
            </p>
          )}
        </div>
        <span
          className="ml-2 shrink-0 rounded-full px-2 py-0.5 text-[10px] font-medium text-white"
          style={{ backgroundColor: status.color }}
        >
          {status.label}
        </span>
      </div>

      {/* Pipeline step */}
      {project.pipelineStep && (
        <p className="mt-2 text-[11px] text-[var(--color-text-muted)]">
          Step {project.pipelineStep}/9: {PIPELINE_NAMES[project.pipelineStep] ?? ''}
        </p>
      )}

      {/* Actions */}
      <div className="mt-3 flex gap-2" onClick={(e) => e.stopPropagation()}>
        {project.status === 'paused' && (
          <button
            onClick={(e) => handleStatusChange(e, 'active')}
            disabled={isActioning}
            className="rounded bg-[#22c55e] px-2.5 py-1 text-[11px] font-medium text-white transition hover:opacity-90 disabled:opacity-50"
          >
            Resume
          </button>
        )}
        {project.status === 'completed' && (
          <button
            onClick={(e) => handleStatusChange(e, 'active')}
            disabled={isActioning}
            className="rounded bg-[#3b82f6] px-2.5 py-1 text-[11px] font-medium text-white transition hover:opacity-90 disabled:opacity-50"
          >
            Reactivate
          </button>
        )}
      </div>
    </button>
  );
}

export function ProjectList() {
  const navigate = useNavigate();
  const { projects, isLoading, fetchProjects } = useProjectStore();
  const [filter, setFilter] = useState<'all' | ProjectStatus>('all');
  const [showCreate, setShowCreate] = useState(false);

  useEffect(() => {
    fetchProjects();
  }, [fetchProjects]);

  const filteredProjects = useMemo(() => {
    const list = projects.filter((p) => !p.deletedAt);
    if (filter === 'all') return list;
    return list.filter((p) => p.status === filter);
  }, [projects, filter]);

  const counts = useMemo(() => {
    const list = projects.filter((p) => !p.deletedAt);
    return {
      all: list.length,
      planning: list.filter((p) => p.status === 'planning').length,
      active: list.filter((p) => p.status === 'active').length,
      paused: list.filter((p) => p.status === 'paused').length,
      completed: list.filter((p) => p.status === 'completed').length,
    };
  }, [projects]);

  return (
    <div className="flex h-screen flex-col bg-[var(--color-bg)]">
      {/* Header */}
      <header className="flex h-12 items-center border-b border-[var(--color-border)] bg-[var(--color-surface)] px-4">
        <button
          onClick={() => navigate('/')}
          className="mr-3 text-sm text-[var(--color-text-muted)] transition hover:text-[var(--color-text)]"
        >
          &larr; Back
        </button>
        <h1 className="flex-1 text-sm font-semibold text-[var(--color-text)]">Projects</h1>
        <button
          onClick={() => setShowCreate(true)}
          className="rounded bg-[var(--color-primary)] px-3 py-1.5 text-xs font-medium text-white transition hover:bg-[var(--color-primary-hover)]"
        >
          + New Project
        </button>
      </header>

      {/* Status filter */}
      <div className="flex gap-1 overflow-x-auto border-b border-[var(--color-border)] bg-[var(--color-surface)] px-4 py-2">
        {STATUS_FILTERS.map((opt) => (
          <button
            key={opt.value}
            onClick={() => setFilter(opt.value)}
            className={`shrink-0 rounded-full px-2.5 py-1 text-[11px] font-medium transition ${
              filter === opt.value
                ? 'bg-[var(--color-primary)] text-white'
                : 'bg-[var(--color-bg)] text-[var(--color-text-muted)] hover:text-[var(--color-text)]'
            }`}
          >
            {opt.label} ({counts[opt.value as keyof typeof counts] ?? 0})
          </button>
        ))}
      </div>

      {/* Project list */}
      <div className="flex-1 overflow-y-auto p-4">
        <div className="mx-auto max-w-2xl">
          {isLoading ? (
            <p className="text-center text-xs text-[var(--color-text-muted)]">Loading...</p>
          ) : filteredProjects.length === 0 ? (
            <p className="text-center text-xs text-[var(--color-text-muted)]">
              {filter === 'all' ? 'No projects yet' : `No ${filter} projects`}
            </p>
          ) : (
            <div className="space-y-3">
              {filteredProjects.map((project) => (
                <ProjectCard
                  key={project.id}
                  project={project}
                  onOpen={(id) => navigate(`/projects/${id}`)}
                />
              ))}
            </div>
          )}
        </div>
      </div>

      <ProjectCreateModal open={showCreate} onClose={() => setShowCreate(false)} />
    </div>
  );
}
