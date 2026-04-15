/**
 * PricingSettings (#54) — Per-model input/output pricing edit table.
 * Fetches GET /api/llm/pricing, edits via PATCH /api/llm/pricing/:model.
 */

import { useEffect, useState } from 'react';
import type { ModelPricingRow } from '@shared/types';
import { api } from '../../lib/api';
import type { ApiResponse } from '../../lib/api';

interface EditableRow {
  readonly model: string;
  readonly provider: string;
  readonly inputCost: string;
  readonly outputCost: string;
  readonly isLocal: boolean;
  dirty: boolean;
}

export function PricingSettings() {
  const [rows, setRows] = useState<EditableRow[]>([]);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [success, setSuccess] = useState(false);

  useEffect(() => {
    setLoading(true);
    api
      .get<ApiResponse<ModelPricingRow[]>>('/llm/pricing')
      .then((res) => {
        const data = res.data ?? [];
        setRows(
          data.map((p) => ({
            model: p.model,
            provider: p.provider,
            inputCost: p.inputCostPerMillion,
            outputCost: p.outputCostPerMillion,
            isLocal: p.isLocal,
            dirty: false,
          })),
        );
      })
      .catch(() => setError('Failed to load pricing'))
      .finally(() => setLoading(false));
  }, []);

  const updateRow = (
    index: number,
    field: 'inputCost' | 'outputCost',
    value: string,
  ) => {
    setRows((prev) =>
      prev.map((row, i) =>
        i === index ? { ...row, [field]: value, dirty: true } : row,
      ),
    );
  };

  const handleSave = async () => {
    const dirtyRows = rows.filter((r) => r.dirty);
    if (dirtyRows.length === 0) return;

    setSaving(true);
    setError(null);
    setSuccess(false);

    try {
      await Promise.all(
        dirtyRows.map((r) =>
          api.patch(`/llm/pricing/${encodeURIComponent(r.model)}`, {
            inputCostPerMillion: r.inputCost,
            outputCostPerMillion: r.outputCost,
          }),
        ),
      );
      setRows((prev) => prev.map((r) => ({ ...r, dirty: false })));
      setSuccess(true);
      setTimeout(() => setSuccess(false), 2000);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to save pricing');
    } finally {
      setSaving(false);
    }
  };

  if (loading) {
    return (
      <p className="py-8 text-center text-xs text-[var(--color-text-muted)]">
        Loading pricing...
      </p>
    );
  }

  return (
    <div className="space-y-4">
      <div className="overflow-x-auto">
        <table className="w-full text-left text-xs">
          <thead>
            <tr className="border-b border-[var(--color-border)]">
              <th className="pb-2 pr-2 font-medium text-[var(--color-text-muted)]">
                Model
              </th>
              <th className="pb-2 pr-2 font-medium text-[var(--color-text-muted)]">
                Provider
              </th>
              <th className="pb-2 pr-2 font-medium text-[var(--color-text-muted)]">
                Input ($/M)
              </th>
              <th className="pb-2 font-medium text-[var(--color-text-muted)]">
                Output ($/M)
              </th>
            </tr>
          </thead>
          <tbody>
            {rows.map((row, i) => (
              <tr
                key={row.model}
                className="border-b border-[var(--color-border)]/50"
              >
                <td className="py-2 pr-2">
                  <span className="text-[var(--color-text)]">{row.model}</span>
                  {row.isLocal && (
                    <span className="ml-1 text-[10px] text-[var(--color-text-muted)]">
                      (local)
                    </span>
                  )}
                </td>
                <td className="py-2 pr-2 capitalize text-[var(--color-text-muted)]">
                  {row.provider}
                </td>
                <td className="py-2 pr-2">
                  <input
                    type="text"
                    value={row.inputCost}
                    onChange={(e) => updateRow(i, 'inputCost', e.target.value)}
                    className={`w-20 rounded border px-2 py-1 text-xs text-[var(--color-text)] outline-none focus:border-[var(--color-primary)] ${
                      row.dirty
                        ? 'border-[var(--color-warning)] bg-[var(--color-surface)]'
                        : 'border-[var(--color-border)] bg-[var(--color-bg)]'
                    }`}
                  />
                </td>
                <td className="py-2">
                  <input
                    type="text"
                    value={row.outputCost}
                    onChange={(e) => updateRow(i, 'outputCost', e.target.value)}
                    className={`w-20 rounded border px-2 py-1 text-xs text-[var(--color-text)] outline-none focus:border-[var(--color-primary)] ${
                      row.dirty
                        ? 'border-[var(--color-warning)] bg-[var(--color-surface)]'
                        : 'border-[var(--color-border)] bg-[var(--color-bg)]'
                    }`}
                  />
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>

      {rows.length === 0 && (
        <p className="py-4 text-center text-xs text-[var(--color-text-muted)]">
          No model pricing configured
        </p>
      )}

      {error && <p className="text-xs text-[var(--color-danger)]">{error}</p>}
      {success && <p className="text-xs text-[var(--color-success)]">Pricing saved</p>}

      <button
        onClick={handleSave}
        disabled={saving || !rows.some((r) => r.dirty)}
        className="w-full rounded-lg bg-[var(--color-primary)] px-4 py-2 text-sm font-medium text-white transition hover:bg-[var(--color-primary-hover)] disabled:opacity-50"
      >
        {saving ? 'Saving...' : 'Save Changes'}
      </button>
    </div>
  );
}
