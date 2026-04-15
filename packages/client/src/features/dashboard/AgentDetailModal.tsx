/**
 * AgentDetailModal (#53) — Detail view for an agent with skill proficiency bars,
 * stats display, task history, and settings edit.
 */

import { useEffect, useState, type FormEvent } from 'react';
import type { AgentRow, AgentStatus, SkillRow, AgentStats } from '@shared/types';
import { api } from '../../lib/api';
import type { ApiResponse } from '../../lib/api';

const STATUS_COLORS: Record<AgentStatus, string> = {
  idle: 'bg-[#22c55e]',
  working: 'bg-[#3b82f6]',
  meeting: 'bg-[#f59e0b]',
  learning: 'bg-[#a855f7]',
  offline: 'bg-[#6b7280]',
};

const LEVEL_COLORS: Record<string, string> = {
  beginner: '#6b7280',
  intermediate: '#3b82f6',
  advanced: '#f59e0b',
  expert: '#22c55e',
};

type Tab = 'overview' | 'skills' | 'stats' | 'settings';

interface AgentDetailModalProps {
  readonly agent: AgentRow | null;
  readonly onClose: () => void;
}

export function AgentDetailModal({ agent, onClose }: AgentDetailModalProps) {
  const [tab, setTab] = useState<Tab>('overview');
  const [skills, setSkills] = useState<SkillRow[]>([]);
  const [stats, setStats] = useState<AgentStats | null>(null);
  const [loading, setLoading] = useState(false);

  // Edit form state
  const [editName, setEditName] = useState('');
  const [editPersonality, setEditPersonality] = useState('');
  const [editModel, setEditModel] = useState('');
  const [editStatus, setEditStatus] = useState<AgentStatus>('idle');
  const [saving, setSaving] = useState(false);
  const [saveError, setSaveError] = useState<string | null>(null);

  useEffect(() => {
    if (!agent) return;

    setEditName(agent.name);
    setEditPersonality(agent.personality ?? '');
    setEditModel(agent.llmModel ?? '');
    setEditStatus(agent.status);

    setLoading(true);
    Promise.all([
      api
        .get<ApiResponse<AgentRow & { skills: SkillRow[] }>>(`/agents/${agent.id}`)
        .then((res) => setSkills(res.data.skills ?? []))
        .catch(() => setSkills([])),
      api
        .get<ApiResponse<AgentStats>>(`/agents/${agent.id}/stats`)
        .then((res) => setStats(res.data))
        .catch(() => setStats(null)),
    ]).finally(() => setLoading(false));
  }, [agent]);

  if (!agent) return null;

  const handleSave = async (e: FormEvent) => {
    e.preventDefault();
    setSaving(true);
    setSaveError(null);

    try {
      await api.patch(`/agents/${agent.id}`, {
        name: editName.trim(),
        personality: editPersonality.trim() || null,
        llmModel: editModel || null,
        ...(editStatus === 'idle' || editStatus === 'offline'
          ? { status: editStatus }
          : {}),
      });
      onClose();
    } catch (err) {
      setSaveError(err instanceof Error ? err.message : 'Failed to save');
    } finally {
      setSaving(false);
    }
  };

  const handleDelete = async () => {
    if (!confirm(`Delete agent "${agent.name}"? This cannot be undone.`)) return;
    try {
      await api.delete(`/agents/${agent.id}`);
      onClose();
    } catch (err) {
      setSaveError(err instanceof Error ? err.message : 'Failed to delete');
    }
  };

  const tabs: Array<{ key: Tab; label: string }> = [
    { key: 'overview', label: 'Overview' },
    { key: 'skills', label: 'Skills' },
    { key: 'stats', label: 'Stats' },
    { key: 'settings', label: 'Settings' },
  ];

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/60"
      onClick={onClose}
    >
      <div
        className="max-h-[85vh] w-full max-w-lg overflow-y-auto rounded-xl bg-[var(--color-surface)] p-6 shadow-2xl"
        onClick={(e) => e.stopPropagation()}
      >
        {/* Header */}
        <div className="mb-4 flex items-center justify-between">
          <div className="flex items-center gap-2">
            <span
              className={`inline-block h-3 w-3 rounded-full ${STATUS_COLORS[agent.status]}`}
            />
            <h2 className="text-lg font-bold text-[var(--color-text)]">{agent.name}</h2>
          </div>
          <button
            onClick={onClose}
            className="text-[var(--color-text-muted)] transition hover:text-[var(--color-text)]"
          >
            &times;
          </button>
        </div>

        {/* Tabs */}
        <div className="mb-4 flex border-b border-[var(--color-border)]">
          {tabs.map((t) => (
            <button
              key={t.key}
              onClick={() => setTab(t.key)}
              className={`flex-1 pb-2 text-xs font-medium transition ${
                tab === t.key
                  ? 'border-b-2 border-[var(--color-primary)] text-[var(--color-primary)]'
                  : 'text-[var(--color-text-muted)] hover:text-[var(--color-text)]'
              }`}
            >
              {t.label}
            </button>
          ))}
        </div>

        {loading && (
          <p className="py-8 text-center text-xs text-[var(--color-text-muted)]">
            Loading...
          </p>
        )}

        {/* Overview Tab */}
        {!loading && tab === 'overview' && (
          <div className="space-y-3">
            <InfoRow label="Role" value={agent.role} />
            <InfoRow label="Status" value={agent.status} />
            <InfoRow label="Model" value={agent.llmModel ?? 'Default'} />
            <InfoRow label="Team" value={agent.teamId ?? 'None'} />
            <InfoRow
              label="Current Task"
              value={agent.currentTaskId ? agent.currentTaskId.slice(0, 8) + '...' : 'None'}
            />
            {agent.personality && (
              <div>
                <p className="mb-1 text-xs font-medium text-[var(--color-text-muted)]">
                  Personality
                </p>
                <p className="rounded bg-[var(--color-bg)] p-2 text-xs text-[var(--color-text)]">
                  {agent.personality}
                </p>
              </div>
            )}
          </div>
        )}

        {/* Skills Tab */}
        {!loading && tab === 'skills' && (
          <div className="space-y-3">
            {skills.length === 0 ? (
              <p className="py-4 text-center text-xs text-[var(--color-text-muted)]">
                No skills assigned
              </p>
            ) : (
              skills.map((skill) => (
                <div key={skill.id}>
                  <div className="mb-1 flex items-center justify-between">
                    <span className="text-xs font-medium text-[var(--color-text)]">
                      {skill.skillType}
                    </span>
                    <span
                      className="rounded px-1.5 py-0.5 text-[10px] font-medium text-white"
                      style={{ backgroundColor: LEVEL_COLORS[skill.level] ?? '#6b7280' }}
                    >
                      {skill.level}
                    </span>
                  </div>
                  <div className="h-2 w-full rounded-full bg-[var(--color-bg)]">
                    <div
                      className="h-full rounded-full transition-all"
                      style={{
                        width: `${skill.proficiency}%`,
                        backgroundColor: LEVEL_COLORS[skill.level] ?? '#6b7280',
                      }}
                    />
                  </div>
                  <p className="mt-0.5 text-[10px] text-[var(--color-text-muted)]">
                    {skill.proficiency}% &middot; {skill.totalTasks} tasks &middot;{' '}
                    {skill.approvedTasks} approved
                  </p>
                </div>
              ))
            )}
          </div>
        )}

        {/* Stats Tab */}
        {!loading && tab === 'stats' && (
          <div className="space-y-3">
            {stats ? (
              <>
                <StatRow label="Total Tasks" value={String(stats.totalTasks)} />
                <StatRow label="Completed" value={String(stats.completedTasks)} />
                <StatRow label="Failed" value={String(stats.failedTasks)} />
                <StatRow
                  label="Success Rate"
                  value={`${(stats.successRate * 100).toFixed(1)}%`}
                />
                <StatRow
                  label="Avg Response Time"
                  value={
                    stats.avgCompletionTimeMs > 0
                      ? `${(stats.avgCompletionTimeMs / 1000).toFixed(1)}s`
                      : 'N/A'
                  }
                />
              </>
            ) : (
              <p className="py-4 text-center text-xs text-[var(--color-text-muted)]">
                No stats available
              </p>
            )}
          </div>
        )}

        {/* Settings Tab */}
        {!loading && tab === 'settings' && (
          <form onSubmit={handleSave} className="space-y-4">
            <div>
              <label className="mb-1 block text-xs font-medium text-[var(--color-text-muted)]">
                Name
              </label>
              <input
                type="text"
                value={editName}
                onChange={(e) => setEditName(e.target.value)}
                className="w-full rounded-lg border border-[var(--color-border)] bg-[var(--color-bg)] px-3 py-2 text-sm text-[var(--color-text)] outline-none focus:border-[var(--color-primary)]"
              />
            </div>

            <div>
              <label className="mb-1 block text-xs font-medium text-[var(--color-text-muted)]">
                Personality
              </label>
              <textarea
                value={editPersonality}
                onChange={(e) => setEditPersonality(e.target.value)}
                maxLength={2000}
                rows={3}
                className="w-full resize-none rounded-lg border border-[var(--color-border)] bg-[var(--color-bg)] px-3 py-2 text-sm text-[var(--color-text)] outline-none focus:border-[var(--color-primary)]"
              />
            </div>

            <div>
              <label className="mb-1 block text-xs font-medium text-[var(--color-text-muted)]">
                LLM Model
              </label>
              <input
                type="text"
                value={editModel}
                onChange={(e) => setEditModel(e.target.value)}
                className="w-full rounded-lg border border-[var(--color-border)] bg-[var(--color-bg)] px-3 py-2 text-sm text-[var(--color-text)] outline-none focus:border-[var(--color-primary)]"
              />
            </div>

            <div>
              <label className="mb-1 block text-xs font-medium text-[var(--color-text-muted)]">
                Status
              </label>
              <select
                value={editStatus}
                onChange={(e) => setEditStatus(e.target.value as AgentStatus)}
                className="w-full rounded-lg border border-[var(--color-border)] bg-[var(--color-bg)] px-3 py-2 text-sm text-[var(--color-text)] outline-none focus:border-[var(--color-primary)]"
              >
                <option value="idle">Idle</option>
                <option value="offline">Offline</option>
              </select>
              <p className="mt-0.5 text-[10px] text-[var(--color-text-muted)]">
                Only idle/offline can be set manually
              </p>
            </div>

            {saveError && (
              <p className="text-sm text-[var(--color-danger)]">{saveError}</p>
            )}

            <div className="flex gap-2">
              <button
                type="submit"
                disabled={saving || !editName.trim()}
                className="flex-1 rounded-lg bg-[var(--color-primary)] px-4 py-2 text-sm font-medium text-white transition hover:bg-[var(--color-primary-hover)] disabled:opacity-50"
              >
                {saving ? 'Saving...' : 'Save Changes'}
              </button>
              <button
                type="button"
                onClick={handleDelete}
                className="rounded-lg bg-[var(--color-danger)] px-4 py-2 text-sm font-medium text-white transition hover:opacity-80"
              >
                Delete
              </button>
            </div>
          </form>
        )}
      </div>
    </div>
  );
}

function InfoRow({ label, value }: { label: string; value: string }) {
  return (
    <div className="flex items-center justify-between">
      <span className="text-xs text-[var(--color-text-muted)]">{label}</span>
      <span className="text-xs font-medium text-[var(--color-text)]">{value}</span>
    </div>
  );
}

function StatRow({ label, value }: { label: string; value: string }) {
  return (
    <div className="flex items-center justify-between rounded bg-[var(--color-bg)] px-3 py-2">
      <span className="text-xs text-[var(--color-text-muted)]">{label}</span>
      <span className="text-sm font-semibold text-[var(--color-text)]">{value}</span>
    </div>
  );
}
