// Budget Control Service (#31) — Redis pre-debit + warning/block thresholds + reset
import { eq } from 'drizzle-orm';
import { db } from '../db/index.js';
import { budgetSettings } from '../db/schema.js';
import { getRedisConnection } from '../lib/redis.js';
import { broadcastEvent } from '../ws/event-emitter.js';
import { AppError, ERROR_CODES } from '../lib/errors.js';
import { WS_EVENTS } from '@ai-office/shared';
import type { BudgetSettingsRow } from '@ai-office/shared';

// ─── Redis key helpers ──────────────────────────────────────

function budgetDailyKey(dateStr: string): string {
  return `budget:daily:${dateStr}`;
}

function todayDateStr(timezone: string): string {
  return new Date().toLocaleDateString('en-CA', { timeZone: timezone });
}

const BUDGET_KEY_TTL_SECONDS = 48 * 60 * 60; // 48h

// ─── In-memory threshold tracking ───────────────────────────
// Prevents spamming WS events for same threshold crossing in same budget period

let lastWarningDate = '';
let lastExceededDate = '';

// ─── Core functions ─────────────────────────────────────────

/**
 * Fetch budget settings from DB (scope = 'total' default).
 */
export async function getBudgetSettings(scope = 'total'): Promise<BudgetSettingsRow | null> {
  const rows = await db
    .select()
    .from(budgetSettings)
    .where(eq(budgetSettings.scope, scope))
    .limit(1);

  return (rows[0] as BudgetSettingsRow | undefined) ?? null;
}

/**
 * Get current daily usage from Redis counter.
 */
export async function getCurrentUsage(timezone = 'Asia/Seoul'): Promise<number> {
  const redis = getRedisConnection();
  const key = budgetDailyKey(todayDateStr(timezone));
  const raw = await redis.get(key);
  return raw !== null ? parseFloat(raw) : 0;
}

/**
 * Pre-debit budget check (TOCTOU prevention pattern).
 * 1. Redis INCRBYFLOAT with estimated cost
 * 2. Compare with daily limit
 * 3. If exceeded and not allow_over_budget: DECRBYFLOAT rollback + reject
 * 4. Check warning/block thresholds → emit WS events
 *
 * @returns The new cumulative usage after pre-debit
 */
export async function checkBudget(
  estimatedCost: number,
  priority?: number,
): Promise<number> {
  const settings = await getBudgetSettings();
  if (settings === null) {
    // No budget settings configured — allow all
    return 0;
  }

  const dailyLimit = parseFloat(settings.dailyLimitUsd);
  const redis = getRedisConnection();
  const key = budgetDailyKey(todayDateStr(settings.timezone));

  // Atomic pre-debit
  const newUsageStr = await redis.incrbyfloat(key, estimatedCost);
  const newUsage = parseFloat(newUsageStr);

  // Ensure TTL is set
  const ttl = await redis.ttl(key);
  if (ttl === -1) {
    await redis.expire(key, BUDGET_KEY_TTL_SECONDS);
  }

  const usagePercent = (newUsage / dailyLimit) * 100;

  // Block threshold check
  if (usagePercent >= settings.blockThreshold) {
    if (!settings.allowOverBudget) {
      // Allow only priority 1 (user direct) when blocked
      if (priority !== 1) {
        // Rollback pre-debit
        await redis.incrbyfloat(key, -estimatedCost);
        throw new AppError(
          ERROR_CODES.BUDGET_EXCEEDED,
          'Daily budget exceeded. Only user direct requests are allowed.',
          402,
          { currentUsage: newUsage - estimatedCost, dailyLimit, usagePercent: usagePercent - (estimatedCost / dailyLimit) * 100 },
        );
      }
    }

    // Emit exceeded event (once per day)
    const dateStr = todayDateStr(settings.timezone);
    if (lastExceededDate !== dateStr) {
      lastExceededDate = dateStr;
      await broadcastEvent(WS_EVENTS.BUDGET_EXCEEDED, {
        currentUsage: newUsage,
        dailyLimit,
        usagePercent,
        allowOverBudget: settings.allowOverBudget,
      });
    }
  }
  // Warning threshold check
  else if (usagePercent >= settings.warningThreshold) {
    const dateStr = todayDateStr(settings.timezone);
    if (lastWarningDate !== dateStr) {
      lastWarningDate = dateStr;
      await broadcastEvent(WS_EVENTS.BUDGET_WARNING, {
        currentUsage: newUsage,
        dailyLimit,
        usagePercent,
        remaining: dailyLimit - newUsage,
      });
    }
  }

  return newUsage;
}

/**
 * After LLM call completion: correct the difference between estimated and actual cost.
 * Positive diff = additional deduction, negative diff = refund.
 */
export async function recordActualCost(
  actualCost: number,
  estimatedCost: number,
  timezone = 'Asia/Seoul',
): Promise<void> {
  const diff = actualCost - estimatedCost;
  if (Math.abs(diff) < 0.000001) {
    return; // No correction needed
  }

  const redis = getRedisConnection();
  const key = budgetDailyKey(todayDateStr(timezone));
  await redis.incrbyfloat(key, diff);

  // Ensure TTL is set
  const ttl = await redis.ttl(key);
  if (ttl === -1) {
    await redis.expire(key, BUDGET_KEY_TTL_SECONDS);
  }
}

/**
 * Force reset today's budget counter.
 */
export async function resetBudgetCounter(timezone = 'Asia/Seoul'): Promise<void> {
  const redis = getRedisConnection();
  const key = budgetDailyKey(todayDateStr(timezone));
  await redis.del(key);

  // Reset threshold tracking
  lastWarningDate = '';
  lastExceededDate = '';

  await broadcastEvent(WS_EVENTS.BUDGET_RESET, {
    resetAt: new Date().toISOString(),
  });
}

/**
 * Check if budget reset time has arrived (called by BullMQ repeat job every minute).
 * Compares current hour (in budget timezone) with reset_hour setting.
 */
export async function checkBudgetReset(): Promise<boolean> {
  const settings = await getBudgetSettings();
  if (settings === null) {
    return false;
  }

  const nowInTz = new Date().toLocaleString('en-US', { timeZone: settings.timezone });
  const tzDate = new Date(nowInTz);
  const currentHour = tzDate.getHours();
  const currentMinute = tzDate.getMinutes();

  // Only trigger in the first minute of the reset hour
  if (currentHour === settings.resetHour && currentMinute === 0) {
    const redis = getRedisConnection();
    const dateStr = todayDateStr(settings.timezone);
    const key = budgetDailyKey(dateStr);

    // Check if counter exists (avoid unnecessary reset)
    const exists = await redis.exists(key);
    if (exists === 0) {
      return false; // Already reset or no usage today
    }

    await resetBudgetCounter(settings.timezone);
    return true;
  }

  return false;
}
