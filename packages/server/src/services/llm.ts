// LLM Call Service (#33) — LiteLLM proxy integration, budget, retry, logging
import { eq } from 'drizzle-orm';
import { db } from '../db/index.js';
import { llmCallLogs, modelPricing } from '../db/schema.js';
import { env } from '../lib/env.js';
import { AppError, ERROR_CODES } from '../lib/errors.js';
import { checkBudget, recordActualCost, getBudgetSettings } from './budget.js';
import { broadcastEvent } from '../ws/event-emitter.js';
import { WS_EVENTS } from '@ai-office/shared';

// ─── Types ──────────────────────────────────────────────────

export interface LlmCallOptions {
  readonly model: string;
  readonly messages: ReadonlyArray<{ readonly role: string; readonly content: string }>;
  readonly maxTokens?: number;
  readonly temperature?: number;
  readonly stream?: boolean;
  readonly agentId?: string | null;
  readonly taskId?: string | null;
  readonly scope?: 'runtime' | 'dev';
  readonly priority?: number;
}

export interface LlmCallResult {
  readonly content: string;
  readonly model: string;
  readonly tokensInput: number;
  readonly tokensOutput: number;
  readonly costUsd: number;
  readonly latencyMs: number;
}

// ─── Per-model timeout configs (ms) ─────────────────────────

interface TimeoutConfig {
  readonly standard: number;
  readonly complex: number;
}

const MODEL_TIMEOUTS: Record<string, TimeoutConfig> = {
  'claude-haiku': { standard: 60_000, complex: 120_000 },
  'claude-sonnet': { standard: 120_000, complex: 300_000 },
  'claude-opus': { standard: 180_000, complex: 600_000 },
  'gpt-4o': { standard: 120_000, complex: 300_000 },
  'gemini-flash': { standard: 120_000, complex: 300_000 },
  'ollama': { standard: 60_000, complex: 180_000 },
};

function getModelTimeout(model: string, maxTokens?: number): number {
  const isComplex = (maxTokens ?? 0) > 2000;
  for (const [prefix, config] of Object.entries(MODEL_TIMEOUTS)) {
    if (model.toLowerCase().includes(prefix)) {
      return isComplex ? config.complex : config.standard;
    }
  }
  // Default timeout
  return isComplex ? 300_000 : 120_000;
}

// ─── Provider detection from model name ─────────────────────

function detectProvider(model: string): string {
  const lower = model.toLowerCase();
  if (lower.includes('claude')) return 'anthropic';
  if (lower.includes('gpt') || lower.includes('o1') || lower.includes('o3') || lower.includes('o4')) return 'openai';
  if (lower.includes('gemini')) return 'google';
  if (lower.includes('llama') || lower.includes('mistral') || lower.includes('qwen')) return 'ollama';
  return 'unknown';
}

// ─── Cost estimation ────────────────────────────────────────

async function getModelPricing(model: string): Promise<{
  readonly inputCostPerMillion: number;
  readonly outputCostPerMillion: number;
} | null> {
  const [row] = await db
    .select({
      inputCostPerMillion: modelPricing.inputCostPerMillion,
      outputCostPerMillion: modelPricing.outputCostPerMillion,
    })
    .from(modelPricing)
    .where(eq(modelPricing.model, model))
    .limit(1);

  if (!row) return null;

  return {
    inputCostPerMillion: parseFloat(row.inputCostPerMillion),
    outputCostPerMillion: parseFloat(row.outputCostPerMillion),
  };
}

function estimateInputTokens(messages: ReadonlyArray<{ readonly content: string }>): number {
  // Rough tiktoken approximation: ~4 chars per token
  let totalChars = 0;
  for (const msg of messages) {
    totalChars += msg.content.length;
  }
  return Math.ceil(totalChars / 4);
}

function calculateCost(
  tokensInput: number,
  tokensOutput: number,
  inputCostPerMillion: number,
  outputCostPerMillion: number,
): number {
  return (tokensInput * inputCostPerMillion / 1_000_000) + (tokensOutput * outputCostPerMillion / 1_000_000);
}

// ─── Retry logic ────────────────────────────────────────────

const RETRYABLE_STATUS_CODES = new Set([429, 500, 502, 503]);
const MAX_RETRIES = 2;
const BACKOFF_BASE_MS = 1000; // 1s → 4s

function isRetryable(statusCode: number): boolean {
  return RETRYABLE_STATUS_CODES.has(statusCode);
}

async function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

// ─── Text truncation for log storage ────────────────────────

const MAX_LOG_CHARS = 10_000;

function truncateForLog(text: string): string {
  if (text.length <= MAX_LOG_CHARS) return text;
  return text.slice(0, MAX_LOG_CHARS) + ' [truncated]';
}

// ─── Core LLM call function ────────────────────────────────

export async function callLlm(options: LlmCallOptions): Promise<LlmCallResult> {
  const {
    model,
    messages,
    maxTokens = 1024,
    temperature = 0.7,
    agentId = null,
    taskId = null,
    scope = 'runtime',
    priority,
  } = options;

  const provider = detectProvider(model);
  const pricing = await getModelPricing(model);

  // Estimate cost for budget pre-debit
  const estimatedInputTokens = estimateInputTokens(messages);
  const estimatedOutputTokens = Math.ceil(maxTokens * 0.5);
  const estimatedCost = pricing !== null
    ? calculateCost(estimatedInputTokens, estimatedOutputTokens, pricing.inputCostPerMillion, pricing.outputCostPerMillion)
    : 0;

  // Budget pre-debit check
  if (estimatedCost > 0) {
    await checkBudget(estimatedCost, priority);
  }

  const baseURL = env.LITELLM_PROXY_URL ?? 'http://localhost:4000';
  const timeoutMs = getModelTimeout(model, maxTokens);
  const warningTimeoutMs = Math.floor(timeoutMs * 0.8);
  const start = Date.now();

  let lastError: Error | null = null;
  let lastStatusCode = 0;

  for (let attempt = 0; attempt <= MAX_RETRIES; attempt++) {
    if (attempt > 0) {
      // Exponential backoff: 1s, 4s
      const backoffMs = BACKOFF_BASE_MS * Math.pow(4, attempt - 1);
      await sleep(backoffMs);
    }

    try {
      // 80% timeout warning timer
      const warningTimer = setTimeout(() => {
        broadcastEvent(WS_EVENTS.SYSTEM_NOTIFICATION, {
          level: 'warning',
          title: 'LLM Response Pending',
          message: `Waiting for ${model} response...`,
          agentId,
          taskId,
        }).catch(() => {});
      }, warningTimeoutMs);

      const response = await fetch(`${baseURL}/v1/chat/completions`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          model,
          messages,
          max_tokens: maxTokens,
          temperature,
          stream: false,
        }),
        signal: AbortSignal.timeout(timeoutMs),
      });

      clearTimeout(warningTimer);

      lastStatusCode = response.status;

      if (!response.ok) {
        const errorBody = await response.text().catch(() => '');

        // Non-retryable errors: 400, 401, 403
        if (response.status === 400 || response.status === 401 || response.status === 403) {
          // 401/403: instant user notification
          if (response.status === 401 || response.status === 403) {
            await broadcastEvent(WS_EVENTS.SYSTEM_NOTIFICATION, {
              level: 'error',
              title: 'LLM Authentication Failed',
              message: `Provider ${provider} returned ${response.status}. Check API key configuration.`,
            });
          }

          const latencyMs = Date.now() - start;
          await recordCallLog({
            agentId, taskId, model, provider, scope,
            tokensInput: 0, tokensOutput: 0, costUsd: '0',
            latencyMs, statusCode: response.status,
            prompt: truncateForLog(messages.map((m) => `${m.role}: ${m.content}`).join('\n')),
            response: null,
            errorMessage: errorBody.slice(0, 1000),
          });

          // Refund estimated cost
          if (estimatedCost > 0) {
            await recordActualCost(0, estimatedCost);
          }

          throw new AppError(
            ERROR_CODES.LLM_ERROR,
            `LLM call failed with status ${response.status}: ${errorBody.slice(0, 200)}`,
            502,
            { provider, model, statusCode: response.status },
          );
        }

        // Retryable errors: 429, 500, 502, 503
        if (isRetryable(response.status) && attempt < MAX_RETRIES) {
          lastError = new Error(`LLM returned ${response.status}: ${errorBody.slice(0, 200)}`);
          continue;
        }

        // Final retry failed
        const latencyMs = Date.now() - start;
        await recordCallLog({
          agentId, taskId, model, provider, scope,
          tokensInput: 0, tokensOutput: 0, costUsd: '0',
          latencyMs, statusCode: response.status,
          prompt: truncateForLog(messages.map((m) => `${m.role}: ${m.content}`).join('\n')),
          response: null,
          errorMessage: errorBody.slice(0, 1000),
        });

        if (estimatedCost > 0) {
          await recordActualCost(0, estimatedCost);
        }

        throw new AppError(
          ERROR_CODES.LLM_ERROR,
          `LLM call failed after ${attempt + 1} attempts: status ${response.status}`,
          502,
          { provider, model, statusCode: response.status },
        );
      }

      // Success — parse response
      const json = await response.json() as {
        choices: Array<{ message: { content: string } }>;
        usage?: { prompt_tokens: number; completion_tokens: number; total_tokens: number };
        model?: string;
      };

      const latencyMs = Date.now() - start;
      const content = json.choices?.[0]?.message?.content ?? '';
      const tokensInput = json.usage?.prompt_tokens ?? estimatedInputTokens;
      const tokensOutput = json.usage?.completion_tokens ?? 0;
      const actualModel = json.model ?? model;

      // Calculate actual cost
      const actualCost = pricing !== null
        ? calculateCost(tokensInput, tokensOutput, pricing.inputCostPerMillion, pricing.outputCostPerMillion)
        : 0;

      // Correct budget difference
      if (estimatedCost > 0 || actualCost > 0) {
        await recordActualCost(actualCost, estimatedCost);
      }

      // Record call log
      await recordCallLog({
        agentId, taskId, model: actualModel, provider, scope,
        tokensInput, tokensOutput,
        costUsd: String(Math.round(actualCost * 1_000_000) / 1_000_000),
        latencyMs, statusCode: response.status,
        prompt: truncateForLog(messages.map((m) => `${m.role}: ${m.content}`).join('\n')),
        response: truncateForLog(content),
        errorMessage: null,
      });

      return {
        content,
        model: actualModel,
        tokensInput,
        tokensOutput,
        costUsd: actualCost,
        latencyMs,
      };
    } catch (err) {
      // Re-throw AppErrors (already handled)
      if (err instanceof AppError) throw err;

      // Timeout
      if (err instanceof DOMException && err.name === 'TimeoutError') {
        const latencyMs = Date.now() - start;
        await recordCallLog({
          agentId, taskId, model, provider, scope,
          tokensInput: 0, tokensOutput: 0, costUsd: '0',
          latencyMs, statusCode: 0,
          prompt: truncateForLog(messages.map((m) => `${m.role}: ${m.content}`).join('\n')),
          response: null,
          errorMessage: `Timeout after ${timeoutMs}ms`,
        });

        if (estimatedCost > 0) {
          await recordActualCost(0, estimatedCost);
        }

        throw new AppError(
          ERROR_CODES.LLM_TIMEOUT,
          `LLM call timed out after ${timeoutMs}ms for model ${model}`,
          504,
          { provider, model, timeoutMs },
        );
      }

      // Network or other errors — retry if possible
      if (attempt < MAX_RETRIES) {
        lastError = err instanceof Error ? err : new Error(String(err));
        continue;
      }

      // Final failure
      const latencyMs = Date.now() - start;
      const errorMessage = err instanceof Error ? err.message : String(err);

      await recordCallLog({
        agentId, taskId, model, provider, scope,
        tokensInput: 0, tokensOutput: 0, costUsd: '0',
        latencyMs, statusCode: lastStatusCode,
        prompt: truncateForLog(messages.map((m) => `${m.role}: ${m.content}`).join('\n')),
        response: null,
        errorMessage: errorMessage.slice(0, 1000),
      });

      if (estimatedCost > 0) {
        await recordActualCost(0, estimatedCost);
      }

      throw new AppError(
        ERROR_CODES.LLM_ERROR,
        `LLM call failed: ${errorMessage}`,
        502,
        { provider, model },
      );
    }
  }

  // Should not reach here, but TypeScript needs it
  throw lastError ?? new AppError(ERROR_CODES.LLM_ERROR, 'LLM call failed unexpectedly', 502);
}

// ─── Call log recording ─────────────────────────────────────

interface CallLogEntry {
  readonly agentId: string | null;
  readonly taskId: string | null;
  readonly model: string;
  readonly provider: string;
  readonly scope: string;
  readonly tokensInput: number;
  readonly tokensOutput: number;
  readonly costUsd: string;
  readonly latencyMs: number;
  readonly statusCode: number;
  readonly prompt: string;
  readonly response: string | null;
  readonly errorMessage: string | null;
}

async function recordCallLog(entry: CallLogEntry): Promise<void> {
  try {
    await db.insert(llmCallLogs).values({
      agentId: entry.agentId,
      taskId: entry.taskId,
      model: entry.model,
      provider: entry.provider,
      scope: entry.scope,
      tokensInput: entry.tokensInput,
      tokensOutput: entry.tokensOutput,
      costUsd: entry.costUsd,
      latencyMs: entry.latencyMs,
      statusCode: entry.statusCode,
      prompt: entry.prompt,
      response: entry.response,
      errorMessage: entry.errorMessage,
    });
  } catch {
    // Logging failure should not break the LLM call flow
  }
}
