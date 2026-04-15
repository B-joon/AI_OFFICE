// LLM Worker (#29, #48) — BullMQ worker for llm-tasks queue
// Concurrency=5, priority processing, DLQ move after 3 retries, task execution integration
import { Worker, type Job } from 'bullmq';
import { QUEUE_NAMES, dlqLlmTasksQueue, getQueueConnection } from './index.js';
import { executeTask } from '../services/task-executor.js';
import { callLlm } from '../services/llm.js';
import { broadcastEvent } from '../ws/event-emitter.js';
import { WS_EVENTS, TASK_EVENT_TYPES } from '@ai-office/shared';

// ─── Types ──────────────────────────────────────────────

export interface LlmJobData {
  readonly taskId?: string;
  readonly agentId?: string;
  readonly model: string;
  readonly messages: ReadonlyArray<{ role: string; content: string }>;
  readonly maxTokens?: number;
  readonly stream?: boolean;
  readonly priority: number;  // 1=user direct, 2=user-triggered, 3=agent auto, 4=background
  readonly jobType?: 'task' | 'llm_call'; // 'task' uses executeTask, 'llm_call' uses callLlm directly
}

export interface LlmJobResult {
  readonly response: string;
  readonly tokensInput: number;
  readonly tokensOutput: number;
  readonly costUsd: number;
  readonly latencyMs: number;
}

// ─── Job processor ───────────────────────────────────────

async function processLlmJob(job: Job<LlmJobData>): Promise<LlmJobResult> {
  job.log(`Processing LLM job: model=${job.data.model}, priority=${job.data.priority}, type=${job.data.jobType ?? 'llm_call'}`);

  const { taskId, agentId, model, messages, maxTokens, priority, jobType } = job.data;

  // Task execution via task-executor (#48)
  if (jobType === 'task' && taskId && agentId) {
    const result = await executeTask(taskId, agentId);
    return {
      response: result.result.summary,
      tokensInput: result.tokensInput,
      tokensOutput: result.tokensOutput,
      costUsd: result.costUsd,
      latencyMs: result.latencyMs,
    };
  }

  // Direct LLM call (non-task jobs)
  const llmResult = await callLlm({
    model,
    messages,
    maxTokens,
    agentId: agentId ?? null,
    taskId: taskId ?? null,
    scope: 'runtime',
    priority,
  });

  return {
    response: llmResult.content,
    tokensInput: llmResult.tokensInput,
    tokensOutput: llmResult.tokensOutput,
    costUsd: llmResult.costUsd,
    latencyMs: llmResult.latencyMs,
  };
}

// ─── Move failed job to DLQ ──────────────────────────────

async function moveToDlq(job: Job<LlmJobData>, error: Error): Promise<void> {
  await dlqLlmTasksQueue.add(
    `dlq:${job.name}`,
    {
      ...job.data,
      originalJobId: job.id,
      failedAt: new Date().toISOString(),
      error: error.message,
      attemptsMade: job.attemptsMade,
    } as Record<string, unknown>,
    { priority: job.data.priority },
  );

  // Emit queue:dlq_added WS event
  await broadcastEvent(WS_EVENTS.QUEUE_DLQ_ADDED, {
    jobId: job.id,
    jobName: job.name,
    taskId: job.data.taskId,
    agentId: job.data.agentId,
    error: error.message,
    attemptsMade: job.attemptsMade,
  });

  // If this is a task job, emit task:escalated
  if (job.data.taskId) {
    await broadcastEvent(WS_EVENTS.TASK_ESCALATED, {
      taskId: job.data.taskId,
      agentId: job.data.agentId,
      message: 'Error repeated, escalating to user',
      error: error.message,
      attemptsMade: job.attemptsMade,
    });
  }
}

// ─── Worker lifecycle ───────────────────────────────────

let llmWorker: Worker<LlmJobData, LlmJobResult> | null = null;

export function startLlmWorker(): Worker<LlmJobData, LlmJobResult> {
  if (llmWorker !== null) {
    return llmWorker;
  }

  llmWorker = new Worker<LlmJobData, LlmJobResult>(
    QUEUE_NAMES.LLM_TASKS,
    processLlmJob,
    {
      connection: getQueueConnection(),
      concurrency: 5,
      limiter: {
        max: 5,
        duration: 1000,
      },
    },
  );

  llmWorker.on('completed', (job) => {
    console.log(`LLM job ${job.id} completed (type=${job.data.jobType ?? 'llm_call'})`);
  });

  llmWorker.on('failed', async (job, error) => {
    if (job === undefined) return;
    console.error(`LLM job ${job.id} failed (attempt ${job.attemptsMade}/${job.opts.attempts ?? 3}): ${error.message}`);

    // Move to DLQ after max retries (3+ failures → DLQ + task:escalated)
    if (job.attemptsMade >= (job.opts.attempts ?? 3)) {
      console.warn(`LLM job ${job.id} moved to DLQ after ${job.attemptsMade} attempts`);
      await moveToDlq(job, error);
    }
  });

  return llmWorker;
}

export async function stopLlmWorker(): Promise<void> {
  if (llmWorker !== null) {
    await llmWorker.close();
    llmWorker = null;
  }
}
