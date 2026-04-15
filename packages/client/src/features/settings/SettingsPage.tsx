/**
 * SettingsPage (#54) — Full page with tab structure for
 * Provider, Budget, and Pricing settings.
 */

import { useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { ProviderSettings } from './ProviderSettings';
import { BudgetSettings } from './BudgetSettings';
import { PricingSettings } from './PricingSettings';

type SettingsTab = 'providers' | 'budget' | 'pricing';

const TABS: Array<{ key: SettingsTab; label: string }> = [
  { key: 'providers', label: 'Providers' },
  { key: 'budget', label: 'Budget' },
  { key: 'pricing', label: 'Pricing' },
];

export function SettingsPage() {
  const [tab, setTab] = useState<SettingsTab>('providers');
  const navigate = useNavigate();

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
        <h1 className="text-sm font-semibold text-[var(--color-text)]">Settings</h1>
      </header>

      {/* Tabs */}
      <div className="flex border-b border-[var(--color-border)] bg-[var(--color-surface)]">
        {TABS.map((t) => (
          <button
            key={t.key}
            onClick={() => setTab(t.key)}
            className={`px-4 py-2.5 text-xs font-medium transition ${
              tab === t.key
                ? 'border-b-2 border-[var(--color-primary)] text-[var(--color-primary)]'
                : 'text-[var(--color-text-muted)] hover:text-[var(--color-text)]'
            }`}
          >
            {t.label}
          </button>
        ))}
      </div>

      {/* Content */}
      <div className="flex-1 overflow-y-auto">
        <div className="mx-auto max-w-2xl p-6">
          {tab === 'providers' && <ProviderSettings />}
          {tab === 'budget' && <BudgetSettings />}
          {tab === 'pricing' && <PricingSettings />}
        </div>
      </div>
    </div>
  );
}
