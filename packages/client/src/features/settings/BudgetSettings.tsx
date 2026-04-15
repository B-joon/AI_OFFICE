/**
 * BudgetSettings (#54) — Daily limit, warning/block thresholds,
 * allow over budget, reset time, timezone. Dual validation: warning ≤ block.
 */

import { useState, useEffect, type FormEvent } from 'react';
import { useBudgetStore } from '../../stores/budgetStore';

const TIMEZONE_OPTIONS = [
  'UTC',
  'America/New_York',
  'America/Chicago',
  'America/Los_Angeles',
  'Europe/London',
  'Europe/Berlin',
  'Asia/Tokyo',
  'Asia/Seoul',
  'Asia/Shanghai',
  'Australia/Sydney',
];

export function BudgetSettings() {
  const { settings, todayUsage, usagePercent, fetchBudget, updateBudget, resetBudget } =
    useBudgetStore();

  const [dailyLimit, setDailyLimit] = useState('');
  const [warningThreshold, setWarningThreshold] = useState('');
  const [blockThreshold, setBlockThreshold] = useState('');
  const [allowOverBudget, setAllowOverBudget] = useState(false);
  const [resetHour, setResetHour] = useState('');
  const [timezone, setTimezone] = useState('UTC');
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [success, setSuccess] = useState(false);

  useEffect(() => {
    fetchBudget();
  }, [fetchBudget]);

  useEffect(() => {
    if (!settings) return;
    setDailyLimit(settings.dailyLimitUsd);
    setWarningThreshold(String(settings.warningThreshold));
    setBlockThreshold(String(settings.blockThreshold));
    setAllowOverBudget(settings.allowOverBudget);
    setResetHour(String(settings.resetHour));
    setTimezone(settings.timezone);
  }, [settings]);

  const validate = (): string | null => {
    const limit = Number(dailyLimit);
    const warn = Number(warningThreshold);
    const block = Number(blockThreshold);

    if (isNaN(limit) || limit <= 0) return 'Daily limit must be > 0';
    if (isNaN(warn) || warn < 1 || warn > 100) return 'Warning threshold: 1-100';
    if (isNaN(block) || block < 1 || block > 100) return 'Block threshold: 1-100';
    if (warn > block) return 'Warning threshold must be ≤ block threshold';
    return null;
  };

  const handleSave = async (e: FormEvent) => {
    e.preventDefault();
    const validationError = validate();
    if (validationError) {
      setError(validationError);
      return;
    }

    setSaving(true);
    setError(null);
    setSuccess(false);

    try {
      await updateBudget({
        dailyLimitUsd: Number(dailyLimit),
        warningThreshold: Number(warningThreshold),
        blockThreshold: Number(blockThreshold),
        allowOverBudget,
        resetHour: Number(resetHour),
        timezone,
      });
      setSuccess(true);
      setTimeout(() => setSuccess(false), 2000);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to save');
    } finally {
      setSaving(false);
    }
  };

  const handleReset = async () => {
    if (!confirm('Reset today\'s budget counter to $0?')) return;
    try {
      await resetBudget();
    } catch {
      setError('Failed to reset budget');
    }
  };

  return (
    <div className="space-y-4">
      {/* Current usage */}
      <div className="rounded-lg border border-[var(--color-border)] bg-[var(--color-bg)] p-4">
        <div className="mb-2 flex items-center justify-between">
          <span className="text-xs font-medium text-[var(--color-text-muted)]">
            Today's Usage
          </span>
          <span className="text-sm font-semibold text-[var(--color-text)]">
            ${todayUsage.toFixed(4)}
            {settings ? ` / $${settings.dailyLimitUsd}` : ''}
          </span>
        </div>
        <div className="h-2 w-full rounded-full bg-[var(--color-surface)]">
          <div
            className="h-full rounded-full transition-all"
            style={{
              width: `${Math.min(100, usagePercent)}%`,
              backgroundColor:
                usagePercent >= 100
                  ? 'var(--color-danger)'
                  : usagePercent >= 80
                    ? 'var(--color-warning)'
                    : 'var(--color-primary)',
            }}
          />
        </div>
        <div className="mt-2 flex justify-between text-[10px] text-[var(--color-text-muted)]">
          <span>{usagePercent.toFixed(1)}% used</span>
          <button
            onClick={handleReset}
            className="text-[var(--color-danger)] hover:underline"
          >
            Reset Counter
          </button>
        </div>
      </div>

      {/* Settings form */}
      <form onSubmit={handleSave} className="space-y-3">
        <div>
          <label className="mb-1 block text-xs font-medium text-[var(--color-text-muted)]">
            Daily Limit ($)
          </label>
          <input
            type="number"
            step="0.01"
            min="0.01"
            value={dailyLimit}
            onChange={(e) => setDailyLimit(e.target.value)}
            className="w-full rounded-lg border border-[var(--color-border)] bg-[var(--color-bg)] px-3 py-2 text-sm text-[var(--color-text)] outline-none focus:border-[var(--color-primary)]"
          />
        </div>

        <div className="grid grid-cols-2 gap-3">
          <div>
            <label className="mb-1 block text-xs font-medium text-[var(--color-text-muted)]">
              Warning Threshold (%)
            </label>
            <input
              type="number"
              min="1"
              max="100"
              value={warningThreshold}
              onChange={(e) => setWarningThreshold(e.target.value)}
              className="w-full rounded-lg border border-[var(--color-border)] bg-[var(--color-bg)] px-3 py-2 text-sm text-[var(--color-text)] outline-none focus:border-[var(--color-primary)]"
            />
          </div>
          <div>
            <label className="mb-1 block text-xs font-medium text-[var(--color-text-muted)]">
              Block Threshold (%)
            </label>
            <input
              type="number"
              min="1"
              max="100"
              value={blockThreshold}
              onChange={(e) => setBlockThreshold(e.target.value)}
              className="w-full rounded-lg border border-[var(--color-border)] bg-[var(--color-bg)] px-3 py-2 text-sm text-[var(--color-text)] outline-none focus:border-[var(--color-primary)]"
            />
          </div>
        </div>

        <div className="flex items-center gap-2">
          <input
            type="checkbox"
            id="allowOverBudget"
            checked={allowOverBudget}
            onChange={(e) => setAllowOverBudget(e.target.checked)}
            className="h-4 w-4 rounded border-[var(--color-border)] accent-[var(--color-primary)]"
          />
          <label
            htmlFor="allowOverBudget"
            className="text-xs text-[var(--color-text-muted)]"
          >
            Allow Over Budget (warn only, no blocking)
          </label>
        </div>

        <div className="grid grid-cols-2 gap-3">
          <div>
            <label className="mb-1 block text-xs font-medium text-[var(--color-text-muted)]">
              Reset Hour (0-23)
            </label>
            <input
              type="number"
              min="0"
              max="23"
              value={resetHour}
              onChange={(e) => setResetHour(e.target.value)}
              className="w-full rounded-lg border border-[var(--color-border)] bg-[var(--color-bg)] px-3 py-2 text-sm text-[var(--color-text)] outline-none focus:border-[var(--color-primary)]"
            />
          </div>
          <div>
            <label className="mb-1 block text-xs font-medium text-[var(--color-text-muted)]">
              Timezone
            </label>
            <select
              value={timezone}
              onChange={(e) => setTimezone(e.target.value)}
              className="w-full rounded-lg border border-[var(--color-border)] bg-[var(--color-bg)] px-3 py-2 text-sm text-[var(--color-text)] outline-none focus:border-[var(--color-primary)]"
            >
              {TIMEZONE_OPTIONS.map((tz) => (
                <option key={tz} value={tz}>
                  {tz}
                </option>
              ))}
            </select>
          </div>
        </div>

        {error && <p className="text-xs text-[var(--color-danger)]">{error}</p>}
        {success && (
          <p className="text-xs text-[var(--color-success)]">Settings saved</p>
        )}

        <button
          type="submit"
          disabled={saving}
          className="w-full rounded-lg bg-[var(--color-primary)] px-4 py-2 text-sm font-medium text-white transition hover:bg-[var(--color-primary-hover)] disabled:opacity-50"
        >
          {saving ? 'Saving...' : 'Save Budget Settings'}
        </button>
      </form>
    </div>
  );
}
