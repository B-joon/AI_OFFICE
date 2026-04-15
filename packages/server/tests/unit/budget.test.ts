/**
 * Unit tests for Budget Control Service (#31)
 * Tests: Redis pre-debit atomicity, warning/block thresholds, TOCTOU prevention, reset
 */
import { describe, it, expect, vi, beforeEach, type Mock } from 'vitest';

// ─── Mock Redis ───────────────────────────────────────────
const mockRedis = {
  get: vi.fn(),
  incrbyfloat: vi.fn(),
  ttl: vi.fn(),
  expire: vi.fn(),
  del: vi.fn(),
  exists: vi.fn(),
};

vi.mock('../../src/lib/redis.js', () => ({
  getRedisConnection: () => mockRedis,
}));

// ─── Mock DB ──────────────────────────────────────────────
vi.mock('../../src/db/index.js', () => ({
  db: {
    select: vi.fn().mockReturnValue({
      from: vi.fn().mockReturnValue({
        where: vi.fn().mockReturnValue({
          limit: vi.fn().mockResolvedValue([]),
        }),
      }),
    }),
  },
}));

// ─── Mock broadcastEvent ──────────────────────────────────
const mockBroadcast = vi.fn().mockResolvedValue(undefined);
vi.mock('../../src/ws/event-emitter.js', () => ({
  broadcastEvent: (...args: unknown[]) => mockBroadcast(...args),
}));

// ─── Import after mocks ──────────────────────────────────
import { checkBudget, getCurrentUsage, recordActualCost, resetBudgetCounter } from '../../src/services/budget.js';
import { db } from '../../src/db/index.js';

// ─── Helper to set up budget settings mock ──────────────
function mockBudgetSettings(settings: {
  dailyLimitUsd?: string;
  warningThreshold?: number;
  blockThreshold?: number;
  allowOverBudget?: boolean;
  timezone?: string;
  resetHour?: number;
  scope?: string;
} | null) {
  const selectMock = vi.fn().mockReturnValue({
    from: vi.fn().mockReturnValue({
      where: vi.fn().mockReturnValue({
        limit: vi.fn().mockResolvedValue(
          settings ? [{
            dailyLimitUsd: settings.dailyLimitUsd ?? '10.00',
            warningThreshold: settings.warningThreshold ?? 80,
            blockThreshold: settings.blockThreshold ?? 100,
            allowOverBudget: settings.allowOverBudget ?? false,
            timezone: settings.timezone ?? 'Asia/Seoul',
            resetHour: settings.resetHour ?? 0,
            scope: settings.scope ?? 'total',
          }] : [],
        ),
      }),
    }),
  });
  (db.select as Mock).mockImplementation(selectMock);
}

describe('BudgetService', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockRedis.ttl.mockResolvedValue(3600); // TTL already set
  });

  describe('getCurrentUsage', () => {
    it('returns 0 when no Redis key exists', async () => {
      mockRedis.get.mockResolvedValue(null);
      const usage = await getCurrentUsage();
      expect(usage).toBe(0);
    });

    it('returns parsed float from Redis', async () => {
      mockRedis.get.mockResolvedValue('5.123456');
      const usage = await getCurrentUsage();
      expect(usage).toBeCloseTo(5.123456);
    });
  });

  describe('checkBudget', () => {
    it('allows all when no budget settings exist', async () => {
      mockBudgetSettings(null);
      const result = await checkBudget(1.0);
      expect(result).toBe(0);
      expect(mockRedis.incrbyfloat).not.toHaveBeenCalled();
    });

    it('performs Redis atomic pre-debit', async () => {
      mockBudgetSettings({ dailyLimitUsd: '10.00' });
      mockRedis.incrbyfloat.mockResolvedValue('3.00');

      const result = await checkBudget(3.0);
      expect(result).toBe(3);
      expect(mockRedis.incrbyfloat).toHaveBeenCalledWith(
        expect.stringContaining('budget:daily:'),
        3.0,
      );
    });

    it('sets TTL on budget key when none exists', async () => {
      mockBudgetSettings({ dailyLimitUsd: '10.00' });
      mockRedis.incrbyfloat.mockResolvedValue('1.00');
      mockRedis.ttl.mockResolvedValue(-1); // No TTL

      await checkBudget(1.0);
      expect(mockRedis.expire).toHaveBeenCalledWith(
        expect.stringContaining('budget:daily:'),
        172800, // 48h
      );
    });

    it('emits warning event at warning threshold (80%)', async () => {
      mockBudgetSettings({ dailyLimitUsd: '10.00', warningThreshold: 80, blockThreshold: 100 });
      mockRedis.incrbyfloat.mockResolvedValue('8.50'); // 85% of $10

      // Reset threshold tracking
      await resetBudgetCounter();
      vi.clearAllMocks();
      mockRedis.ttl.mockResolvedValue(3600);

      mockBudgetSettings({ dailyLimitUsd: '10.00', warningThreshold: 80, blockThreshold: 100 });
      mockRedis.incrbyfloat.mockResolvedValue('8.50');

      await checkBudget(0.5);
      expect(mockBroadcast).toHaveBeenCalledWith(
        'budget:warning',
        expect.objectContaining({
          currentUsage: 8.5,
          dailyLimit: 10,
        }),
      );
    });

    it('blocks non-priority-1 requests when budget exceeded', async () => {
      mockBudgetSettings({ dailyLimitUsd: '10.00', blockThreshold: 100 });
      mockRedis.incrbyfloat.mockResolvedValue('11.00'); // 110%

      // Should rollback and throw
      await expect(checkBudget(1.0, 3)).rejects.toThrow('Daily budget exceeded');
      expect(mockRedis.incrbyfloat).toHaveBeenCalledTimes(2); // debit + rollback
    });

    it('allows priority 1 (user direct) even when budget exceeded', async () => {
      mockBudgetSettings({ dailyLimitUsd: '10.00', blockThreshold: 100 });
      mockRedis.incrbyfloat.mockResolvedValue('11.00');

      // Reset threshold tracking so event fires
      await resetBudgetCounter();
      vi.clearAllMocks();
      mockRedis.ttl.mockResolvedValue(3600);
      mockBudgetSettings({ dailyLimitUsd: '10.00', blockThreshold: 100 });
      mockRedis.incrbyfloat.mockResolvedValue('11.00');

      const result = await checkBudget(1.0, 1);
      expect(result).toBe(11);
    });

    it('allows over-budget when allowOverBudget=true', async () => {
      mockBudgetSettings({ dailyLimitUsd: '10.00', blockThreshold: 100, allowOverBudget: true });
      mockRedis.incrbyfloat.mockResolvedValue('15.00');

      // Reset so event fires
      await resetBudgetCounter();
      vi.clearAllMocks();
      mockRedis.ttl.mockResolvedValue(3600);
      mockBudgetSettings({ dailyLimitUsd: '10.00', blockThreshold: 100, allowOverBudget: true });
      mockRedis.incrbyfloat.mockResolvedValue('15.00');

      const result = await checkBudget(5.0, 3);
      expect(result).toBe(15);
    });

    it('TOCTOU: rollback on block includes original estimated cost', async () => {
      mockBudgetSettings({ dailyLimitUsd: '10.00', blockThreshold: 100 });
      mockRedis.incrbyfloat.mockResolvedValue('10.50'); // 105%

      try {
        await checkBudget(2.5, 4);
      } catch {
        // Should have rolled back with negative estimated cost
        expect(mockRedis.incrbyfloat).toHaveBeenCalledWith(
          expect.stringContaining('budget:daily:'),
          -2.5,
        );
      }
    });
  });

  describe('recordActualCost', () => {
    it('does nothing when actual equals estimated (within epsilon)', async () => {
      await recordActualCost(1.0, 1.0);
      expect(mockRedis.incrbyfloat).not.toHaveBeenCalled();
    });

    it('applies positive diff (additional deduction)', async () => {
      mockRedis.ttl.mockResolvedValue(3600);
      await recordActualCost(1.5, 1.0);
      expect(mockRedis.incrbyfloat).toHaveBeenCalledWith(
        expect.stringContaining('budget:daily:'),
        0.5,
      );
    });

    it('applies negative diff (refund)', async () => {
      mockRedis.ttl.mockResolvedValue(3600);
      await recordActualCost(0.5, 1.0);
      expect(mockRedis.incrbyfloat).toHaveBeenCalledWith(
        expect.stringContaining('budget:daily:'),
        -0.5,
      );
    });
  });

  describe('resetBudgetCounter', () => {
    it('deletes Redis budget key', async () => {
      await resetBudgetCounter();
      expect(mockRedis.del).toHaveBeenCalledWith(
        expect.stringContaining('budget:daily:'),
      );
    });

    it('emits budget:reset event', async () => {
      await resetBudgetCounter();
      expect(mockBroadcast).toHaveBeenCalledWith(
        'budget:reset',
        expect.objectContaining({ resetAt: expect.any(String) }),
      );
    });
  });
});
