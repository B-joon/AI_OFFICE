/**
 * PipelineView (#55) — 9-step pipeline visualization.
 * Completed=checkmark, Current=blue, Pending=gray outline.
 * APPROVAL_GATE/MANUAL_STEP steps show Approve/Revision controls when pending_approval.
 */

import { useState } from 'react';
import type { ProjectRow } from '@shared/types';
import { api } from '../../lib/api';

const PIPELINE_STEPS = [
  { step: 1, name: 'Ideation', type: 'APPROVAL_GATE' },
  { step: 2, name: 'Market Research', type: 'APPROVAL_GATE' },
  { step: 3, name: 'Planning & Strategy', type: 'APPROVAL_GATE' },
  { step: 4, name: 'Design & Prototype', type: 'AUTO_PROCEED' },
  { step: 5, name: 'Development & Testing', type: 'AUTO_PROCEED' },
  { step: 6, name: 'Beta Testing', type: 'AUTO_PROCEED' },
  { step: 7, name: 'Go-to-Market', type: 'APPROVAL_GATE' },
  { step: 8, name: 'Launch', type: 'MANUAL_STEP' },
  { step: 9, name: 'Operations & Growth', type: 'MANUAL_STEP' },
] as const;

const STEP_STATUS_LABELS: Record<string, string> = {
  in_progress: 'In Progress',
  pending_approval: 'Awaiting Approval',
  revision_requested: 'Revision Requested',
  approved: 'Approved',
};

const TYPE_ICON: Record<string, string> = {
  APPROVAL_GATE: '\uD83D\uDD12',
  MANUAL_STEP: '\uD83D\uDC64',
  AUTO_PROCEED: '\u26A1',
};

interface PipelineViewProps {
  readonly project: ProjectRow;
}

export function PipelineView({ project }: PipelineViewProps) {
  const [feedback, setFeedback] = useState('');
  const [isSubmitting, setIsSubmitting] = useState(false);

  const currentStep = project.pipelineStep;
  const stepStatus = project.pipelineStepStatus;
  const showApprovalControls = stepStatus === 'pending_approval' && currentStep !== null;

  const handleApprove = async () => {
    setIsSubmitting(true);
    try {
      await api.patch(`/projects/${project.id}`, { pipelineStepStatus: 'approved' });
    } catch (err) {
      console.error('Failed to approve:', err);
    } finally {
      setIsSubmitting(false);
    }
  };

  const handleRevision = async () => {
    if (!feedback.trim()) return;
    setIsSubmitting(true);
    try {
      await api.patch(`/projects/${project.id}`, {
        pipelineStepStatus: 'revision_requested',
        feedback: feedback.trim(),
      });
      setFeedback('');
    } catch (err) {
      console.error('Failed to request revision:', err);
    } finally {
      setIsSubmitting(false);
    }
  };

  return (
    <div className="space-y-4">
      {/* Step list */}
      <div className="space-y-1">
        {PIPELINE_STEPS.map(({ step, name, type }) => {
          const isCompleted = currentStep !== null && step < currentStep;
          const isCurrent = step === currentStep;

          return (
            <div
              key={step}
              className={`flex items-center gap-3 rounded-lg px-3 py-2.5 ${
                isCurrent
                  ? 'border border-[var(--color-primary)] bg-[var(--color-surface-hover)]'
                  : ''
              }`}
            >
              {/* Indicator */}
              {isCompleted ? (
                <div className="flex h-6 w-6 shrink-0 items-center justify-center rounded-full bg-[#22c55e] text-xs text-white">
                  &#10003;
                </div>
              ) : isCurrent ? (
                <div className="flex h-6 w-6 shrink-0 items-center justify-center rounded-full bg-[var(--color-primary)] text-xs font-bold text-white">
                  {step}
                </div>
              ) : (
                <div className="flex h-6 w-6 shrink-0 items-center justify-center rounded-full border-2 border-[var(--color-border)] text-xs text-[var(--color-text-muted)]">
                  {step}
                </div>
              )}

              {/* Step info */}
              <div className="min-w-0 flex-1">
                <div className="flex items-center gap-2">
                  <span
                    className={`text-sm font-medium ${
                      isCompleted || isCurrent
                        ? 'text-[var(--color-text)]'
                        : 'text-[var(--color-text-muted)]'
                    }`}
                  >
                    {name}
                  </span>
                  <span className="text-[10px]">{TYPE_ICON[type]}</span>
                </div>
                {isCurrent && stepStatus && (
                  <p className="text-[11px] text-[var(--color-text-muted)]">
                    {STEP_STATUS_LABELS[stepStatus] ?? stepStatus}
                  </p>
                )}
              </div>
            </div>
          );
        })}
      </div>

      {/* Approval controls */}
      {showApprovalControls && (
        <div className="space-y-3 rounded-lg border border-[var(--color-border)] bg-[var(--color-bg)] p-4">
          <p className="text-xs font-medium text-[var(--color-text)]">
            Step {currentStep} requires your approval
          </p>

          <button
            onClick={handleApprove}
            disabled={isSubmitting}
            className="rounded-lg bg-[#22c55e] px-4 py-1.5 text-xs font-medium text-white transition hover:opacity-90 disabled:opacity-50"
          >
            Approve
          </button>

          <div className="space-y-2">
            <textarea
              value={feedback}
              onChange={(e) => setFeedback(e.target.value)}
              placeholder="Feedback for revision..."
              rows={2}
              className="w-full resize-none rounded-lg border border-[var(--color-border)] bg-[var(--color-surface)] px-3 py-2 text-xs text-[var(--color-text)] outline-none focus:border-[var(--color-primary)]"
            />
            <button
              onClick={handleRevision}
              disabled={isSubmitting || !feedback.trim()}
              className="rounded-lg bg-[#f59e0b] px-4 py-1.5 text-xs font-medium text-white transition hover:opacity-90 disabled:opacity-50"
            >
              Request Revision
            </button>
          </div>
        </div>
      )}

      {currentStep === null && (
        <p className="text-center text-xs text-[var(--color-text-muted)]">
          Pipeline not started. Activate the project to begin.
        </p>
      )}
    </div>
  );
}
