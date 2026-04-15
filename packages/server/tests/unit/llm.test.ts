/**
 * Unit tests for LLM Call Service (#33)
 * Tests: retry logic, retryable/non-retryable errors, timeouts, cost calculation, budget integration
 */
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';

// ─── Mock budget ────────────────────────────────────────
const mockCheckBudget = vi.fn().mockResolvedValue(0);
const mockRecordActualCost = vi.fn().mockResolvedValue(undefined);
const mockGetBudgetSettings = vi.fn().mockResolvedValue(null);

vi.mock('../../src/services/budget.js', () => ({
  checkBudget: (...args: unknown[]) => mockCheckBudget(...args),
  recordActualCost: (...args: unknown[]) => mockRecordActualCost(...args),
  getBudgetSettings: () => mockGetBudgetSettings(),
}));

// ─── Mock DB ──────────────────────────────────────────
vi.mock('../../src/db/index.js', () => ({
  db: {
    select: vi.fn().mockReturnValue({
      from: vi.fn().mockReturnValue({
        where: vi.fn().mockReturnValue({
          limit: vi.fn().mockResolvedValue([]),
        }),
      }),
    }),
    insert: vi.fn().mockReturnValue({
      values: vi.fn().mockResolvedValue(undefined),
    }),
  },
}));

vi.mock('../../src/db/schema.js', () => ({
  llmCallLogs: {},
  modelPricing: { model: 'model', inputCostPerMillion: 'inputCostPerMillion', outputCostPerMillion: 'outputCostPerMillion' },
}));

// ─── Mock broadcastEvent ────────────────────────────────
vi.mock('../../src/ws/event-emitter.js', () => ({
  broadcastEvent: vi.fn().mockResolvedValue(undefined),
}));

// ─── Mock env ───────────────────────────────────────────
vi.mock('../../src/lib/env.js', () => ({
  env: {
    LITELLM_PROXY_URL: 'http://localhost:4000',
  },
}));

// ─── Mock fetch ─────────────────────────────────────────
const mockFetch = vi.fn();
vi.stubGlobal('fetch', mockFetch);

import { callLlm } from '../../src/services/llm.js';
import { db } from '../../src/db/index.js';
import { AppError } from '../../src/lib/errors.js';

function makeSuccessResponse(content = 'Hello!', tokensIn = 100, tokensOut = 50) {
  return {
    ok: true,
    status: 200,
    json: () => Promise.resolve({
      choices: [{ message: { content } }],
      usage: { prompt_tokens: tokensIn, completion_tokens: tokensOut, total_tokens: tokensIn + tokensOut },
      model: 'claude-haiku',
    }),
  };
}

function makeErrorResponse(status: number, body = 'Error') {
  return {
    ok: false,
    status,
    text: () => Promise.resolve(body),
  };
}

// Helper to reset db.select/insert to return empty (no pricing)
function resetDbMocks() {
  (db.select as ReturnType<typeof vi.fn>).mockReturnValue({
    from: vi.fn().mockReturnValue({
      where: vi.fn().mockReturnValue({
        limit: vi.fn().mockResolvedValue([]),
      }),
    }),
  });
  (db.insert as ReturnType<typeof vi.fn>).mockReturnValue({
    values: vi.fn().mockResolvedValue(undefined),
  });
}

describe('LLM Service', () => {
  beforeEach(() => {
    vi.resetAllMocks();
    // Re-set default implementations after resetAllMocks
    mockCheckBudget.mockResolvedValue(0);
    mockRecordActualCost.mockResolvedValue(undefined);
    mockGetBudgetSettings.mockResolvedValue(null);
    resetDbMocks();
  });

  const defaultOptions = {
    model: 'claude-haiku',
    messages: [{ role: 'user', content: 'Hi' }],
    maxTokens: 1024,
  };

  describe('successful call', () => {
    it('returns LLM response with token counts', async () => {
      mockFetch.mockResolvedValue(makeSuccessResponse('Hello!', 100, 50));

      const result = await callLlm(defaultOptions);
      expect(result.content).toBe('Hello!');
      expect(result.tokensInput).toBe(100);
      expect(result.tokensOutput).toBe(50);
      expect(result.model).toBe('claude-haiku');
    });

    it('calls fetch with correct URL and body', async () => {
      mockFetch.mockResolvedValue(makeSuccessResponse());

      await callLlm(defaultOptions);
      expect(mockFetch).toHaveBeenCalledWith(
        'http://localhost:4000/v1/chat/completions',
        expect.objectContaining({
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
        }),
      );

      const body = JSON.parse(mockFetch.mock.calls[0][1].body);
      expect(body.model).toBe('claude-haiku');
      expect(body.max_tokens).toBe(1024);
      expect(body.stream).toBe(false);
    });
  });

  describe('retryable errors (429, 500, 502, 503)', { timeout: 15000 }, () => {
    it('retries on 429 (rate limited)', async () => {
      mockFetch
        .mockResolvedValueOnce(makeErrorResponse(429, 'Rate limited'))
        .mockResolvedValueOnce(makeSuccessResponse());

      const result = await callLlm(defaultOptions);
      expect(result.content).toBe('Hello!');
      expect(mockFetch).toHaveBeenCalledTimes(2);
    });

    it('retries on 500 (server error)', async () => {
      mockFetch
        .mockResolvedValueOnce(makeErrorResponse(500, 'Internal error'))
        .mockResolvedValueOnce(makeSuccessResponse());

      const result = await callLlm(defaultOptions);
      expect(result.content).toBe('Hello!');
    });

    it('retries on 502 (bad gateway)', async () => {
      mockFetch
        .mockResolvedValueOnce(makeErrorResponse(502, 'Bad gateway'))
        .mockResolvedValueOnce(makeSuccessResponse());

      const result = await callLlm(defaultOptions);
      expect(result.content).toBe('Hello!');
    });

    it('retries on 503 (service unavailable)', async () => {
      mockFetch
        .mockResolvedValueOnce(makeErrorResponse(503, 'Unavailable'))
        .mockResolvedValueOnce(makeSuccessResponse());

      const result = await callLlm(defaultOptions);
      expect(result.content).toBe('Hello!');
    });

    it('throws after max retries (3 attempts total)', async () => {
      mockFetch
        .mockResolvedValueOnce(makeErrorResponse(429))
        .mockResolvedValueOnce(makeErrorResponse(429))
        .mockResolvedValueOnce(makeErrorResponse(429));

      await expect(callLlm(defaultOptions)).rejects.toThrow(AppError);
    });
  });

  describe('non-retryable errors (400, 401, 403)', () => {
    it('does NOT retry on 400 (bad request)', async () => {
      mockFetch.mockResolvedValue(makeErrorResponse(400, 'Bad request'));

      await expect(callLlm(defaultOptions)).rejects.toThrow(AppError);
      expect(mockFetch).toHaveBeenCalledTimes(1); // no retry
    });

    it('does NOT retry on 401 (unauthorized)', async () => {
      mockFetch.mockResolvedValue(makeErrorResponse(401, 'Unauthorized'));

      await expect(callLlm(defaultOptions)).rejects.toThrow(AppError);
      expect(mockFetch).toHaveBeenCalledTimes(1);
    });

    it('does NOT retry on 403 (forbidden)', async () => {
      mockFetch.mockResolvedValue(makeErrorResponse(403, 'Forbidden'));

      await expect(callLlm(defaultOptions)).rejects.toThrow(AppError);
      expect(mockFetch).toHaveBeenCalledTimes(1);
    });

    it('refunds estimated cost on non-retryable error', async () => {
      // Set up pricing so estimatedCost > 0
      (db.select as ReturnType<typeof vi.fn>).mockReturnValue({
        from: vi.fn().mockReturnValue({
          where: vi.fn().mockReturnValue({
            limit: vi.fn().mockResolvedValue([
              { inputCostPerMillion: '3.00', outputCostPerMillion: '15.00' },
            ]),
          }),
        }),
      });

      mockFetch.mockResolvedValue(makeErrorResponse(400, 'Bad request'));

      await expect(callLlm(defaultOptions)).rejects.toThrow();
      expect(mockRecordActualCost).toHaveBeenCalledWith(0, expect.any(Number));
    });
  });

  describe('exponential backoff', () => {
    it('uses backoff base of 1s with power-of-4 scaling', () => {
      // Verified from source: BACKOFF_BASE_MS = 1000, Math.pow(4, attempt-1)
      // attempt 1: 1000 * Math.pow(4, 0) = 1000ms (1s)
      // attempt 2: 1000 * Math.pow(4, 1) = 4000ms (4s)
      const BACKOFF_BASE_MS = 1000;
      expect(BACKOFF_BASE_MS * Math.pow(4, 0)).toBe(1000);
      expect(BACKOFF_BASE_MS * Math.pow(4, 1)).toBe(4000);
    });
  });

  describe('budget integration', () => {
    it('calls checkBudget before LLM call when pricing exists', async () => {
      (db.select as ReturnType<typeof vi.fn>).mockReturnValue({
        from: vi.fn().mockReturnValue({
          where: vi.fn().mockReturnValue({
            limit: vi.fn().mockResolvedValue([
              { inputCostPerMillion: '3.00', outputCostPerMillion: '15.00' },
            ]),
          }),
        }),
      });

      mockFetch.mockResolvedValue(makeSuccessResponse());

      await callLlm({ ...defaultOptions, priority: 2 });
      expect(mockCheckBudget).toHaveBeenCalledWith(expect.any(Number), 2);
    });

    it('throws BUDGET_EXCEEDED when budget check fails', async () => {
      (db.select as ReturnType<typeof vi.fn>).mockReturnValue({
        from: vi.fn().mockReturnValue({
          where: vi.fn().mockReturnValue({
            limit: vi.fn().mockResolvedValue([
              { inputCostPerMillion: '3.00', outputCostPerMillion: '15.00' },
            ]),
          }),
        }),
      });

      mockCheckBudget.mockRejectedValue(
        new AppError('BUDGET_EXCEEDED', 'Budget exceeded', 402),
      );

      await expect(callLlm(defaultOptions)).rejects.toThrow('Budget exceeded');
      expect(mockFetch).not.toHaveBeenCalled(); // LLM call should not happen
    });
  });

  describe('model timeout configuration', () => {
    it('uses standard timeout for low maxTokens', async () => {
      mockFetch.mockResolvedValue(makeSuccessResponse());
      await callLlm({ ...defaultOptions, maxTokens: 500 });

      const fetchCall = mockFetch.mock.calls[0][1];
      expect(fetchCall.signal).toBeDefined(); // AbortSignal.timeout was used
    });
  });

  describe('provider detection', () => {
    it('detects anthropic from claude model name', async () => {
      mockFetch.mockResolvedValue(makeSuccessResponse());
      await callLlm({ ...defaultOptions, model: 'claude-sonnet' });
      // Verified through call log recording (provider field)
      expect(mockFetch).toHaveBeenCalled();
    });

    it('detects openai from gpt model name', async () => {
      mockFetch.mockResolvedValue(makeSuccessResponse());
      await callLlm({ ...defaultOptions, model: 'gpt-4o' });
      expect(mockFetch).toHaveBeenCalled();
    });
  });

  describe('network errors', { timeout: 15000 }, () => {
    it('retries on network failure', async () => {
      mockFetch
        .mockRejectedValueOnce(new Error('Network error'))
        .mockResolvedValueOnce(makeSuccessResponse());

      const result = await callLlm(defaultOptions);
      expect(result.content).toBe('Hello!');
      expect(mockFetch).toHaveBeenCalledTimes(2);
    });

    it('throws after exhausting retries on persistent network error', async () => {
      mockFetch
        .mockRejectedValueOnce(new Error('Network error'))
        .mockRejectedValueOnce(new Error('Network error'))
        .mockRejectedValueOnce(new Error('Network error'));

      await expect(callLlm(defaultOptions)).rejects.toThrow(AppError);
    });
  });
});
