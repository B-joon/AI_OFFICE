/**
 * AgentCreateModal (#53) — Modal form for creating a new agent.
 * Fields: name, role, personality, llmModel, skills.
 */

import { useState, type FormEvent } from 'react';
import type { AgentRole } from '@shared/types';
import { AGENT_ROLES } from '@shared/constants';
import { api } from '../../lib/api';

const ROLE_OPTIONS: Array<{ value: AgentRole; label: string }> = [
  { value: AGENT_ROLES.DEVELOPER, label: 'Developer' },
  { value: AGENT_ROLES.DESIGNER, label: 'Designer' },
  { value: AGENT_ROLES.PLANNER, label: 'Planner' },
  { value: AGENT_ROLES.REVIEWER, label: 'Reviewer' },
  { value: AGENT_ROLES.RESEARCHER, label: 'Researcher' },
  { value: AGENT_ROLES.SECRETARY, label: 'Secretary' },
  { value: AGENT_ROLES.CUSTOM, label: 'Custom' },
];

const MODEL_OPTIONS = [
  'claude-3-5-haiku-latest',
  'claude-3-5-sonnet-latest',
  'claude-3-opus-latest',
  'gpt-4o',
  'gemini-2.0-flash',
  'ollama/llama3',
];

const SKILL_OPTIONS = ['coding', 'design', 'planning', 'review', 'research', 'writing'];

interface AgentCreateModalProps {
  readonly open: boolean;
  readonly onClose: () => void;
}

export function AgentCreateModal({ open, onClose }: AgentCreateModalProps) {
  const [name, setName] = useState('');
  const [role, setRole] = useState<AgentRole>('developer');
  const [personality, setPersonality] = useState('');
  const [llmModel, setLlmModel] = useState(MODEL_OPTIONS[0]);
  const [selectedSkills, setSelectedSkills] = useState<string[]>([]);
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  if (!open) return null;

  const toggleSkill = (skill: string) => {
    setSelectedSkills((prev) =>
      prev.includes(skill) ? prev.filter((s) => s !== skill) : [...prev, skill],
    );
  };

  const handleSubmit = async (e: FormEvent) => {
    e.preventDefault();
    if (!name.trim()) return;

    setIsSubmitting(true);
    setError(null);

    try {
      await api.post('/agents', {
        name: name.trim(),
        role,
        personality: personality.trim() || undefined,
        llmModel,
        skills: selectedSkills.length > 0 ? selectedSkills : undefined,
      });
      setName('');
      setPersonality('');
      setSelectedSkills([]);
      onClose();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to create agent');
    } finally {
      setIsSubmitting(false);
    }
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/60"
      onClick={onClose}
    >
      <div
        className="max-h-[85vh] w-full max-w-md overflow-y-auto rounded-xl bg-[var(--color-surface)] p-6 shadow-2xl"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="mb-4 flex items-center justify-between">
          <h2 className="text-lg font-bold text-[var(--color-text)]">Create Agent</h2>
          <button
            onClick={onClose}
            className="text-[var(--color-text-muted)] transition hover:text-[var(--color-text)]"
          >
            &times;
          </button>
        </div>

        <form onSubmit={handleSubmit} className="space-y-4">
          {/* Name */}
          <div>
            <label className="mb-1 block text-xs font-medium text-[var(--color-text-muted)]">
              Name
            </label>
            <input
              type="text"
              value={name}
              onChange={(e) => setName(e.target.value)}
              placeholder="Agent name"
              required
              className="w-full rounded-lg border border-[var(--color-border)] bg-[var(--color-bg)] px-3 py-2 text-sm text-[var(--color-text)] outline-none focus:border-[var(--color-primary)]"
            />
          </div>

          {/* Role */}
          <div>
            <label className="mb-1 block text-xs font-medium text-[var(--color-text-muted)]">
              Role
            </label>
            <select
              value={role}
              onChange={(e) => setRole(e.target.value as AgentRole)}
              className="w-full rounded-lg border border-[var(--color-border)] bg-[var(--color-bg)] px-3 py-2 text-sm text-[var(--color-text)] outline-none focus:border-[var(--color-primary)]"
            >
              {ROLE_OPTIONS.map((opt) => (
                <option key={opt.value} value={opt.value}>
                  {opt.label}
                </option>
              ))}
            </select>
          </div>

          {/* Personality */}
          <div>
            <label className="mb-1 block text-xs font-medium text-[var(--color-text-muted)]">
              Personality
            </label>
            <textarea
              value={personality}
              onChange={(e) => setPersonality(e.target.value)}
              placeholder="Describe the agent's personality..."
              maxLength={2000}
              rows={3}
              className="w-full resize-none rounded-lg border border-[var(--color-border)] bg-[var(--color-bg)] px-3 py-2 text-sm text-[var(--color-text)] outline-none focus:border-[var(--color-primary)]"
            />
            <p className="mt-0.5 text-right text-[10px] text-[var(--color-text-muted)]">
              {personality.length}/2000
            </p>
          </div>

          {/* LLM Model */}
          <div>
            <label className="mb-1 block text-xs font-medium text-[var(--color-text-muted)]">
              LLM Model
            </label>
            <select
              value={llmModel}
              onChange={(e) => setLlmModel(e.target.value)}
              className="w-full rounded-lg border border-[var(--color-border)] bg-[var(--color-bg)] px-3 py-2 text-sm text-[var(--color-text)] outline-none focus:border-[var(--color-primary)]"
            >
              {MODEL_OPTIONS.map((m) => (
                <option key={m} value={m}>
                  {m}
                </option>
              ))}
            </select>
          </div>

          {/* Skills */}
          <div>
            <label className="mb-1 block text-xs font-medium text-[var(--color-text-muted)]">
              Skills
            </label>
            <div className="flex flex-wrap gap-2">
              {SKILL_OPTIONS.map((skill) => (
                <button
                  key={skill}
                  type="button"
                  onClick={() => toggleSkill(skill)}
                  className={`rounded-full px-3 py-1 text-xs font-medium transition ${
                    selectedSkills.includes(skill)
                      ? 'bg-[var(--color-primary)] text-white'
                      : 'bg-[var(--color-bg)] text-[var(--color-text-muted)] hover:text-[var(--color-text)]'
                  }`}
                >
                  {skill}
                </button>
              ))}
            </div>
          </div>

          {/* Character Preview placeholder */}
          <div className="rounded-lg border border-[var(--color-border)] bg-[var(--color-bg)] p-4 text-center">
            <p className="text-xs text-[var(--color-text-muted)]">
              Character preview will be assigned automatically
            </p>
          </div>

          {error && (
            <p className="text-sm text-[var(--color-danger)]">{error}</p>
          )}

          <button
            type="submit"
            disabled={isSubmitting || !name.trim()}
            className="w-full rounded-lg bg-[var(--color-primary)] px-4 py-2.5 text-sm font-medium text-white transition hover:bg-[var(--color-primary-hover)] disabled:cursor-not-allowed disabled:opacity-50"
          >
            {isSubmitting ? 'Creating...' : 'Create Agent'}
          </button>
        </form>
      </div>
    </div>
  );
}
