// Provider Service (#34) — provider settings + key masking + connection test
import { eq } from 'drizzle-orm';
import { db } from '../db/index.js';
import { providerSettings } from '../db/schema.js';
import { getRedisConnection } from '../lib/redis.js';
import { env } from '../lib/env.js';
import type { ProviderSettingsRow } from '@ai-office/shared';

// ─── Known providers + env key mapping ──────────────────────

const PROVIDER_ENV_KEYS: Record<string, string | undefined> = {
  anthropic: env.ANTHROPIC_API_KEY,
  openai: env.OPENAI_API_KEY,
  google: env.GEMINI_API_KEY,
  ollama: env.OLLAMA_BASE_URL,
};

const PROVIDER_TEST_URLS: Record<string, string> = {
  anthropic: 'https://api.anthropic.com/v1/messages',
  openai: 'https://api.openai.com/v1/models',
  google: 'https://generativelanguage.googleapis.com/v1/models',
  ollama: '', // derived from env.OLLAMA_BASE_URL
};

// ─── Key masking ────────────────────────────────────────────

/**
 * Mask API key: show prefix + last 4 chars.
 * e.g., "sk-ant-api03-abc...xyz" → "sk-ant-...xyz "
 */
export function maskApiKey(key: string): string {
  if (key.length <= 8) {
    return '****';
  }
  // Find a natural prefix (up to first dash sequence or 8 chars)
  const prefixMatch = key.match(/^[a-zA-Z]+-[a-zA-Z]+-/);
  const prefix = prefixMatch ? prefixMatch[0] : key.slice(0, 6);
  const suffix = key.slice(-4);
  return `${prefix}...${suffix}`;
}

// ─── Provider info ──────────────────────────────────────────

export interface ProviderInfo {
  readonly provider: string;
  readonly isEnabled: boolean;
  readonly isConnected: boolean;
  readonly keyConfigured: boolean;
  readonly keyMasked: string | null;
  readonly rpmLimit: number | null;
  readonly tpmLimit: number | null;
  readonly maxConcurrent: number;
  readonly internalRatio: number;
}

/**
 * Redis-cached connection status (60s TTL per provider).
 */
async function getCachedConnectionStatus(provider: string): Promise<boolean | null> {
  const redis = getRedisConnection();
  const cached = await redis.get(`provider:connected:${provider}`);
  if (cached !== null) {
    return cached === '1';
  }
  return null;
}

async function setCachedConnectionStatus(provider: string, connected: boolean): Promise<void> {
  const redis = getRedisConnection();
  await redis.set(`provider:connected:${provider}`, connected ? '1' : '0', 'EX', 60);
}

/**
 * Get all providers with settings, key info, and connection status.
 */
export async function getProviders(): Promise<ProviderInfo[]> {
  const allSettings = await db.select().from(providerSettings);
  const settingsMap = new Map<string, ProviderSettingsRow>();
  for (const s of allSettings) {
    settingsMap.set(s.provider, s as unknown as ProviderSettingsRow);
  }

  const providers = ['anthropic', 'openai', 'google', 'ollama'];
  const results: ProviderInfo[] = [];

  for (const provider of providers) {
    const settings = settingsMap.get(provider);
    const envKey = PROVIDER_ENV_KEYS[provider];
    const keyConfigured = envKey !== undefined && envKey.length > 0;

    // Check Redis cache for connection status
    const cachedStatus = await getCachedConnectionStatus(provider);
    const isConnected = cachedStatus ?? false;

    results.push({
      provider,
      isEnabled: settings?.isEnabled ?? true,
      isConnected,
      keyConfigured,
      keyMasked: keyConfigured ? maskApiKey(envKey!) : null,
      rpmLimit: settings?.rpmLimit ?? null,
      tpmLimit: settings?.tpmLimit ?? null,
      maxConcurrent: settings?.maxConcurrent ?? 3,
      internalRatio: settings?.internalRatio ?? 80,
    });
  }

  return results;
}

/**
 * Test provider connectivity with a lightweight ping.
 * Returns { connected, latencyMs, error? }
 */
export async function testProvider(provider: string): Promise<{
  readonly connected: boolean;
  readonly latencyMs: number;
  readonly error?: string;
}> {
  const envKey = PROVIDER_ENV_KEYS[provider];
  const start = Date.now();

  try {
    switch (provider) {
      case 'anthropic': {
        if (!envKey) throw new Error('ANTHROPIC_API_KEY not configured');
        const res = await fetch('https://api.anthropic.com/v1/messages', {
          method: 'POST',
          headers: {
            'x-api-key': envKey,
            'anthropic-version': '2023-06-01',
            'content-type': 'application/json',
          },
          body: JSON.stringify({
            model: 'claude-haiku-4-5-20251001',
            max_tokens: 1,
            messages: [{ role: 'user', content: 'Hi' }],
          }),
          signal: AbortSignal.timeout(15_000),
        });
        // 200 or 400 (bad request but key valid) counts as connected
        const connected = res.status < 500;
        const latencyMs = Date.now() - start;
        await setCachedConnectionStatus(provider, connected);
        return { connected, latencyMs };
      }

      case 'openai': {
        if (!envKey) throw new Error('OPENAI_API_KEY not configured');
        const res = await fetch('https://api.openai.com/v1/models', {
          headers: { Authorization: `Bearer ${envKey}` },
          signal: AbortSignal.timeout(15_000),
        });
        const connected = res.status === 200;
        const latencyMs = Date.now() - start;
        await setCachedConnectionStatus(provider, connected);
        return { connected, latencyMs };
      }

      case 'google': {
        if (!envKey) throw new Error('GEMINI_API_KEY not configured');
        const res = await fetch(
          `https://generativelanguage.googleapis.com/v1/models?key=${envKey}`,
          { signal: AbortSignal.timeout(15_000) },
        );
        const connected = res.status === 200;
        const latencyMs = Date.now() - start;
        await setCachedConnectionStatus(provider, connected);
        return { connected, latencyMs };
      }

      case 'ollama': {
        const baseUrl = env.OLLAMA_BASE_URL;
        if (!baseUrl) throw new Error('OLLAMA_BASE_URL not configured');
        const res = await fetch(`${baseUrl}/api/tags`, {
          signal: AbortSignal.timeout(5_000),
        });
        const connected = res.status === 200;
        const latencyMs = Date.now() - start;
        await setCachedConnectionStatus(provider, connected);
        return { connected, latencyMs };
      }

      default:
        throw new Error(`Unknown provider: ${provider}`);
    }
  } catch (err) {
    const latencyMs = Date.now() - start;
    await setCachedConnectionStatus(provider, false);
    return {
      connected: false,
      latencyMs,
      error: err instanceof Error ? err.message : String(err),
    };
  }
}
