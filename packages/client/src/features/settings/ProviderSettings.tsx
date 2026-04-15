/**
 * ProviderSettings (#54) — 4 providers (Anthropic/OpenAI/Google/Ollama):
 * connection badge, masked key, RPM/TPM inputs, Test/Test All buttons.
 */

import { useState } from 'react';
import { useSystemStore } from '../../stores/systemStore';
import { api } from '../../lib/api';
import type { ApiResponse } from '../../lib/api';

interface TestResult {
  readonly connected: boolean;
  readonly latencyMs: number;
}

export function ProviderSettings() {
  const providers = useSystemStore((s) => s.providers);
  const [testing, setTesting] = useState<Record<string, boolean>>({});
  const [testResults, setTestResults] = useState<Record<string, TestResult | null>>({});
  const [editValues, setEditValues] = useState<
    Record<string, { rpmLimit: string; tpmLimit: string; maxConcurrent: string }>
  >({});
  const [saving, setSaving] = useState<Record<string, boolean>>({});

  const getEditValue = (provider: string) =>
    editValues[provider] ?? {
      rpmLimit: '',
      tpmLimit: '',
      maxConcurrent: '',
    };

  const handleTest = async (provider: string) => {
    setTesting((prev) => ({ ...prev, [provider]: true }));
    setTestResults((prev) => ({ ...prev, [provider]: null }));
    try {
      const res = await api.post<ApiResponse<TestResult>>(
        `/llm/providers/${provider}/test`,
      );
      setTestResults((prev) => ({ ...prev, [provider]: res.data }));
    } catch {
      setTestResults((prev) => ({
        ...prev,
        [provider]: { connected: false, latencyMs: 0 },
      }));
    } finally {
      setTesting((prev) => ({ ...prev, [provider]: false }));
    }
  };

  const handleTestAll = async () => {
    await Promise.all(providers.map((p) => handleTest(p.provider)));
  };

  const handleSave = async (provider: string) => {
    const vals = getEditValue(provider);
    const p = providers.find((x) => x.provider === provider);
    if (!p) return;

    setSaving((prev) => ({ ...prev, [provider]: true }));
    try {
      await api.patch(`/llm/providers/${provider}/settings`, {
        rpmLimit: vals.rpmLimit ? Number(vals.rpmLimit) : p.rpmLimit,
        tpmLimit: vals.tpmLimit ? Number(vals.tpmLimit) : p.tpmLimit,
        maxConcurrent: vals.maxConcurrent ? Number(vals.maxConcurrent) : p.maxConcurrent,
      });
    } catch {
      // Error handled silently; provider:settings_changed WS event updates store
    } finally {
      setSaving((prev) => ({ ...prev, [provider]: false }));
    }
  };

  const updateEditValue = (
    provider: string,
    field: 'rpmLimit' | 'tpmLimit' | 'maxConcurrent',
    value: string,
  ) => {
    setEditValues((prev) => ({
      ...prev,
      [provider]: { ...getEditValue(provider), [field]: value },
    }));
  };

  return (
    <div className="space-y-4">
      {/* Test All button */}
      <div className="flex justify-end">
        <button
          onClick={handleTestAll}
          className="rounded bg-[var(--color-primary)] px-3 py-1.5 text-xs font-medium text-white transition hover:bg-[var(--color-primary-hover)]"
        >
          Test All
        </button>
      </div>

      <p className="text-[10px] text-[var(--color-text-muted)]">
        API keys are managed in .env file. Restart server after changes.
      </p>

      {/* Provider cards */}
      {providers.map((p) => {
        const vals = getEditValue(p.provider);
        const result = testResults[p.provider];

        return (
          <div
            key={p.provider}
            className="rounded-lg border border-[var(--color-border)] bg-[var(--color-bg)] p-4"
          >
            {/* Provider header */}
            <div className="mb-3 flex items-center justify-between">
              <div className="flex items-center gap-2">
                <span className="text-sm font-semibold capitalize text-[var(--color-text)]">
                  {p.provider}
                </span>
                <ConnectionBadge
                  connected={p.isConnected}
                  enabled={p.isEnabled}
                  testResult={result}
                />
              </div>
              <button
                onClick={() => handleTest(p.provider)}
                disabled={testing[p.provider]}
                className="rounded border border-[var(--color-border)] px-2 py-1 text-[11px] text-[var(--color-text-muted)] transition hover:border-[var(--color-primary)] hover:text-[var(--color-text)] disabled:opacity-50"
              >
                {testing[p.provider] ? 'Testing...' : 'Test'}
              </button>
            </div>

            {/* Masked key */}
            <div className="mb-3">
              <span className="text-xs text-[var(--color-text-muted)]">API Key: </span>
              <span className="font-mono text-xs text-[var(--color-text)]">
                {p.keyConfigured
                  ? p.keyMasked ?? '****configured****'
                  : 'Not configured'}
              </span>
            </div>

            {/* Test result */}
            {result && (
              <p
                className={`mb-3 text-xs ${result.connected ? 'text-[var(--color-success)]' : 'text-[var(--color-danger)]'}`}
              >
                {result.connected
                  ? `Connected (${result.latencyMs}ms)`
                  : 'Connection failed'}
              </p>
            )}

            {/* RPM / TPM / MaxConcurrent */}
            <div className="grid grid-cols-3 gap-2">
              <div>
                <label className="mb-0.5 block text-[10px] text-[var(--color-text-muted)]">
                  RPM Limit
                </label>
                <input
                  type="number"
                  placeholder={String(p.rpmLimit ?? '')}
                  value={vals.rpmLimit}
                  onChange={(e) => updateEditValue(p.provider, 'rpmLimit', e.target.value)}
                  className="w-full rounded border border-[var(--color-border)] bg-[var(--color-surface)] px-2 py-1 text-xs text-[var(--color-text)] outline-none focus:border-[var(--color-primary)]"
                />
              </div>
              <div>
                <label className="mb-0.5 block text-[10px] text-[var(--color-text-muted)]">
                  TPM Limit
                </label>
                <input
                  type="number"
                  placeholder={String(p.tpmLimit ?? '')}
                  value={vals.tpmLimit}
                  onChange={(e) => updateEditValue(p.provider, 'tpmLimit', e.target.value)}
                  className="w-full rounded border border-[var(--color-border)] bg-[var(--color-surface)] px-2 py-1 text-xs text-[var(--color-text)] outline-none focus:border-[var(--color-primary)]"
                />
              </div>
              <div>
                <label className="mb-0.5 block text-[10px] text-[var(--color-text-muted)]">
                  Concurrent
                </label>
                <input
                  type="number"
                  placeholder={String(p.maxConcurrent)}
                  value={vals.maxConcurrent}
                  onChange={(e) =>
                    updateEditValue(p.provider, 'maxConcurrent', e.target.value)
                  }
                  className="w-full rounded border border-[var(--color-border)] bg-[var(--color-surface)] px-2 py-1 text-xs text-[var(--color-text)] outline-none focus:border-[var(--color-primary)]"
                />
              </div>
            </div>

            <button
              onClick={() => handleSave(p.provider)}
              disabled={saving[p.provider]}
              className="mt-3 rounded bg-[var(--color-primary)] px-3 py-1 text-xs font-medium text-white transition hover:bg-[var(--color-primary-hover)] disabled:opacity-50"
            >
              {saving[p.provider] ? 'Saving...' : 'Save'}
            </button>
          </div>
        );
      })}

      {providers.length === 0 && (
        <p className="py-8 text-center text-xs text-[var(--color-text-muted)]">
          No providers configured
        </p>
      )}
    </div>
  );
}

function ConnectionBadge({
  connected,
  enabled,
  testResult,
}: {
  connected: boolean;
  enabled: boolean;
  testResult: TestResult | null;
}) {
  if (!enabled) {
    return (
      <span className="rounded-full bg-[#6b7280]/20 px-2 py-0.5 text-[10px] font-medium text-[#6b7280]">
        Disabled
      </span>
    );
  }

  const isConnected = testResult ? testResult.connected : connected;

  return (
    <span
      className={`rounded-full px-2 py-0.5 text-[10px] font-medium ${
        isConnected
          ? 'bg-[#22c55e]/20 text-[#22c55e]'
          : 'bg-[#ef4444]/20 text-[#ef4444]'
      }`}
    >
      {isConnected ? 'Connected' : 'Disconnected'}
    </span>
  );
}
