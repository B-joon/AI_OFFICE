// LLM Streaming Service (#33, #41) — stream:true → chat:agent_typing WS chunks
// #41: Streaming ON for chat responses only, OFF for background tasks/meetings
import { db } from '../db/index.js';
import { llmCallLogs, modelPricing } from '../db/schema.js';
import { eq } from 'drizzle-orm';
import { env } from '../lib/env.js';
import { AppError, ERROR_CODES } from '../lib/errors.js';
import { checkBudget, recordActualCost } from './budget.js';
import { broadcastEvent } from '../ws/event-emitter.js';
import { WS_EVENTS } from '@ai-office/shared';

// ─── Types ──────────────────────────────────────────────────

export interface LlmStreamOptions {
  readonly model: string;
  readonly messages: ReadonlyArray<{ readonly role: string; readonly content: string }>;
  readonly maxTokens?: number;
  readonly temperature?: number;
  readonly projectId: string;
  readonly agentId: string;
  readonly taskId?: string | null;
  readonly scope?: 'runtime' | 'dev';
  readonly priority?: number;
}

export interface LlmStreamResult {
  readonly content: string;
  readonly model: string;
  readonly tokensInput: number;
  readonly tokensOutput: number;
  readonly costUsd: number;
  readonly latencyMs: number;
}

// ─── Helpers ────────────────────────────────────────────────

function detectProvider(model: string): string {
  const lower = model.toLowerCase();
  if (lower.includes('claude')) return 'anthropic';
  if (lower.includes('gpt') || lower.includes('o1') || lower.includes('o3') || lower.includes('o4')) return 'openai';
  if (lower.includes('gemini')) return 'google';
  return 'ollama';
}

function estimateInputTokens(messages: ReadonlyArray<{ readonly content: string }>): number {
  let totalChars = 0;
  for (const msg of messages) {
    totalChars += msg.content.length;
  }
  return Math.ceil(totalChars / 4);
}

const MAX_LOG_CHARS = 10_000;
const MAX_CHUNK_CHARS = 200;
const STREAM_TIMEOUT_MS = 30_000; // 30s no-chunk timeout

function truncateForLog(text: string): string {
  if (text.length <= MAX_LOG_CHARS) return text;
  return text.slice(0, MAX_LOG_CHARS) + ' [truncated]';
}

// ─── Streaming LLM call ────────────────────────────────────

export async function callLlmStream(options: LlmStreamOptions): Promise<LlmStreamResult> {
  const {
    model,
    messages,
    maxTokens = 1024,
    temperature = 0.7,
    projectId,
    agentId,
    taskId = null,
    scope = 'runtime',
    priority,
  } = options;

  const provider = detectProvider(model);

  // Get pricing for cost calculation
  const [pricingRow] = await db
    .select({
      inputCostPerMillion: modelPricing.inputCostPerMillion,
      outputCostPerMillion: modelPricing.outputCostPerMillion,
    })
    .from(modelPricing)
    .where(eq(modelPricing.model, model))
    .limit(1);

  const pricing = pricingRow
    ? {
        inputCostPerMillion: parseFloat(pricingRow.inputCostPerMillion),
        outputCostPerMillion: parseFloat(pricingRow.outputCostPerMillion),
      }
    : null;

  // Budget pre-debit
  const estimatedInputTokens = estimateInputTokens(messages);
  const estimatedOutputTokens = Math.ceil(maxTokens * 0.5);
  const estimatedCost = pricing !== null
    ? (estimatedInputTokens * pricing.inputCostPerMillion / 1_000_000)
      + (estimatedOutputTokens * pricing.outputCostPerMillion / 1_000_000)
    : 0;

  if (estimatedCost > 0) {
    await checkBudget(estimatedCost, priority);
  }

  const baseURL = env.LITELLM_PROXY_URL ?? 'http://localhost:4000';
  const start = Date.now();

  // Emit streaming start event
  await broadcastEvent(WS_EVENTS.CHAT_STREAMING, {
    projectId,
    agentId,
    isTyping: true,
    chunk: '',
  });

  try {
    const response = await fetch(`${baseURL}/v1/chat/completions`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        model,
        messages,
        max_tokens: maxTokens,
        temperature,
        stream: true,
      }),
      signal: AbortSignal.timeout(600_000), // 10min max for streaming
    });

    if (!response.ok) {
      const errorBody = await response.text().catch(() => '');
      if (estimatedCost > 0) {
        await recordActualCost(0, estimatedCost);
      }
      throw new AppError(
        ERROR_CODES.LLM_ERROR,
        `LLM streaming failed with status ${response.status}: ${errorBody.slice(0, 200)}`,
        502,
        { provider, model, statusCode: response.status },
      );
    }

    if (!response.body) {
      if (estimatedCost > 0) {
        await recordActualCost(0, estimatedCost);
      }
      throw new AppError(ERROR_CODES.LLM_ERROR, 'No response body for streaming', 502);
    }

    // Read SSE stream
    const reader = response.body.getReader();
    const decoder = new TextDecoder();
    let fullContent = '';
    let chunkBuffer = '';
    let lastChunkTime = Date.now();
    let tokensOutput = 0;

    try {
      while (true) {
        // Race reader.read() against a stall timeout (#41: 30s stall detection)
        const readResult = await Promise.race([
          reader.read(),
          new Promise<never>((_, reject) => {
            const timer = setTimeout(() => {
              reject(
                new AppError(
                  ERROR_CODES.LLM_TIMEOUT,
                  `Stream interrupted: no data received for ${STREAM_TIMEOUT_MS / 1000}s`,
                  504,
                ),
              );
            }, STREAM_TIMEOUT_MS);
            // Prevent timer from keeping the process alive
            if (typeof timer === 'object' && 'unref' in timer) {
              (timer as NodeJS.Timeout).unref();
            }
          }),
        ]);

        const { done, value } = readResult;
        if (done) break;

        lastChunkTime = Date.now();
        const text = decoder.decode(value, { stream: true });

        // Parse SSE lines
        const lines = text.split('\n');
        for (const line of lines) {
          if (!line.startsWith('data: ')) continue;
          const data = line.slice(6).trim();
          if (data === '[DONE]') continue;

          try {
            const parsed = JSON.parse(data) as {
              choices?: Array<{ delta?: { content?: string } }>;
              usage?: { prompt_tokens: number; completion_tokens: number };
            };

            const delta = parsed.choices?.[0]?.delta?.content;
            if (delta) {
              fullContent += delta;
              chunkBuffer += delta;
              tokensOutput++;

              // Flush chunk buffer at MAX_CHUNK_CHARS
              if (chunkBuffer.length >= MAX_CHUNK_CHARS) {
                await broadcastEvent(WS_EVENTS.CHAT_STREAMING, {
                  projectId,
                  agentId,
                  isTyping: true,
                  chunk: chunkBuffer,
                });
                chunkBuffer = '';
              }
            }

            // Capture usage from final chunk if provided
            if (parsed.usage) {
              tokensOutput = parsed.usage.completion_tokens;
            }
          } catch {
            // Skip unparseable SSE lines
          }
        }
      }
    } finally {
      reader.releaseLock();
    }

    // Flush remaining buffer
    if (chunkBuffer.length > 0) {
      await broadcastEvent(WS_EVENTS.CHAT_STREAMING, {
        projectId,
        agentId,
        isTyping: true,
        chunk: chunkBuffer,
      });
    }

    // Emit streaming end
    await broadcastEvent(WS_EVENTS.CHAT_STREAMING_END, {
      projectId,
      agentId,
      isTyping: false,
    });

    const latencyMs = Date.now() - start;

    // Estimate output tokens if not provided by API
    if (tokensOutput <= 0) {
      tokensOutput = Math.ceil(fullContent.length / 4);
    }

    // Calculate actual cost
    const actualCost = pricing !== null
      ? (estimatedInputTokens * pricing.inputCostPerMillion / 1_000_000)
        + (tokensOutput * pricing.outputCostPerMillion / 1_000_000)
      : 0;

    // Correct budget
    if (estimatedCost > 0 || actualCost > 0) {
      await recordActualCost(actualCost, estimatedCost);
    }

    // Record call log
    try {
      await db.insert(llmCallLogs).values({
        agentId,
        taskId,
        model,
        provider,
        scope,
        tokensInput: estimatedInputTokens,
        tokensOutput,
        costUsd: String(Math.round(actualCost * 1_000_000) / 1_000_000),
        latencyMs,
        statusCode: 200,
        prompt: truncateForLog(messages.map((m) => `${m.role}: ${m.content}`).join('\n')),
        response: truncateForLog(fullContent),
        errorMessage: null,
      });
    } catch {
      // Log failure should not break the flow
    }

    return {
      content: fullContent,
      model,
      tokensInput: estimatedInputTokens,
      tokensOutput,
      costUsd: actualCost,
      latencyMs,
    };
  } catch (err) {
    // Emit streaming end on error
    await broadcastEvent(WS_EVENTS.CHAT_STREAMING_END, {
      projectId,
      agentId,
      isTyping: false,
    }).catch(() => {});

    if (err instanceof AppError) throw err;

    if (estimatedCost > 0) {
      await recordActualCost(0, estimatedCost).catch(() => {});
    }

    const errorMessage = err instanceof Error ? err.message : String(err);
    throw new AppError(
      ERROR_CODES.LLM_ERROR,
      `LLM streaming failed: ${errorMessage}`,
      502,
      { provider, model },
    );
  }
}
