// Task Execution Engine (#48) — Build prompt → LLM → parse result → save to task
// Used by BullMQ llm-tasks worker for background task execution
import { eq, sql } from 'drizzle-orm';
import { db } from '../db/index.js';
import { tasks, taskEvents, agents } from '../db/schema.js';
import { AppError, ERROR_CODES } from '../lib/errors.js';
import { broadcastEvent } from '../ws/event-emitter.js';
import { WS_EVENTS, TASK_STATUS, TASK_EVENT_TYPES } from '@ai-office/shared';
import { callLlm } from './llm.js';
import { getAgentById } from './agent.js';
import { buildSystemPrompt, trimConversationHistory } from './prompt-builder.js';
import { transitionTask } from './task-state-machine.js';

// ─── Types ──────────────────────────────────────────────

export interface TaskResult {
  readonly summary: string;
  readonly artifacts?: ReadonlyArray<{
    readonly type: string;
    readonly name: string;
    readonly content: string;
  }>;
  readonly metadata?: Record<string, unknown>;
}

export interface TaskExecutionResult {
  readonly taskId: string;
  readonly agentId: string;
  readonly result: TaskResult;
  readonly tokensInput: number;
  readonly tokensOutput: number;
  readonly costUsd: number;
  readonly latencyMs: number;
}

// ─── Constants ──────────────────────────────────────────

const MAX_RESULT_WS_CHARS = 50_000; // > 50K chars → WS sends summary only
const MAX_RETRIES = 3;

// ─── Progress helpers ───────────────────────────────────

/**
 * Progress priority: subtask-based > agent-reported > step-based fallback
 * Step fallback: pending=0, assigned=10, in_progress=50, review=80, completed=100
 */
function getStepBasedProgress(status: string): number {
  switch (status) {
    case TASK_STATUS.PENDING:
      return 0;
    case TASK_STATUS.ASSIGNED:
      return 10;
    case TASK_STATUS.IN_PROGRESS:
      return 50;
    case TASK_STATUS.REVIEW:
      return 80;
    case TASK_STATUS.COMPLETED:
      return 100;
    case TASK_STATUS.FAILED:
      return 0;
    default:
      return 0;
  }
}

async function getSubtaskProgress(taskId: string): Promise<number | null> {
  const [result] = await db
    .select({
      total: sql<number>`COUNT(*)::int`,
      completed: sql<number>`COUNT(*) FILTER (WHERE ${tasks.status} = 'completed')::int`,
    })
    .from(tasks)
    .where(eq(tasks.parentTaskId, taskId));

  if (!result || result.total === 0) return null;
  return Math.round((result.completed / result.total) * 100);
}

function clampProgress(value: number): number {
  return Math.round(Math.max(0, Math.min(100, value)));
}

// ─── Report progress ────────────────────────────────────

async function reportProgress(
  taskId: string,
  agentId: string,
  agentReportedProgress?: number,
): Promise<void> {
  // Priority 1: subtask-based progress
  const subtaskProgress = await getSubtaskProgress(taskId);
  if (subtaskProgress !== null) {
    await emitProgressEvent(taskId, agentId, subtaskProgress, 'subtask');
    return;
  }

  // Priority 2: agent-reported progress
  if (agentReportedProgress !== undefined) {
    await emitProgressEvent(taskId, agentId, clampProgress(agentReportedProgress), 'agent');
    return;
  }

  // Priority 3: step-based fallback
  const [task] = await db
    .select({ status: tasks.status })
    .from(tasks)
    .where(eq(tasks.id, taskId))
    .limit(1);

  if (task) {
    await emitProgressEvent(taskId, agentId, getStepBasedProgress(task.status), 'step');
  }
}

async function emitProgressEvent(
  taskId: string,
  agentId: string,
  progress: number,
  source: string,
): Promise<void> {
  await db.insert(taskEvents).values({
    taskId,
    eventType: TASK_EVENT_TYPES.PROGRESS,
    agentId,
    data: { progress, source },
  });

  await broadcastEvent(WS_EVENTS.TASK_PROGRESS, {
    taskId,
    agentId,
    progress,
    source,
  });
}

// ─── Parse LLM response into TaskResult ──────────────────

function parseTaskResult(content: string): TaskResult {
  // Try to parse structured JSON response first
  try {
    const jsonMatch = content.match(/```json\s*([\s\S]*?)```/);
    if (jsonMatch) {
      const parsed = JSON.parse(jsonMatch[1]);
      if (typeof parsed.summary === 'string') {
        return {
          summary: parsed.summary,
          artifacts: Array.isArray(parsed.artifacts) ? parsed.artifacts : undefined,
          metadata: parsed.metadata ?? undefined,
        };
      }
    }

    // Try raw JSON
    const rawJson = content.match(/\{[\s\S]*"summary"[\s\S]*\}/);
    if (rawJson) {
      const parsed = JSON.parse(rawJson[0]);
      if (typeof parsed.summary === 'string') {
        return {
          summary: parsed.summary,
          artifacts: Array.isArray(parsed.artifacts) ? parsed.artifacts : undefined,
          metadata: parsed.metadata ?? undefined,
        };
      }
    }
  } catch {
    // Not valid JSON — use plain text as summary
  }

  // Fallback: use entire content as summary
  return { summary: content };
}

// ─── Extract progress from LLM response ──────────────────

function extractProgressFromResponse(content: string): number | undefined {
  // Look for progress indicators like "Progress: 75%" or "progress: 0.75"
  const percentMatch = content.match(/progress[:\s]+(\d{1,3})%/i);
  if (percentMatch) {
    return parseInt(percentMatch[1], 10);
  }

  const decimalMatch = content.match(/progress[:\s]+(0?\.\d+|1\.0)/i);
  if (decimalMatch) {
    return Math.round(parseFloat(decimalMatch[1]) * 100);
  }

  return undefined;
}

// ─── Core: execute a task via agent LLM call ─────────────

/**
 * Execute a task: build agent prompt → LLM call → parse result → save
 * No streaming (background tasks/meetings have streaming OFF).
 */
export async function executeTask(
  taskId: string,
  agentId: string,
): Promise<TaskExecutionResult> {
  // Fetch task and agent
  const [task] = await db
    .select()
    .from(tasks)
    .where(eq(tasks.id, taskId))
    .limit(1);

  if (!task) {
    throw new AppError(ERROR_CODES.TASK_NOT_FOUND, 'Task not found', 404);
  }

  const agent = await getAgentById(agentId);

  // Transition: assigned → in_progress
  if (task.status === TASK_STATUS.ASSIGNED) {
    await transitionTask(taskId, TASK_STATUS.IN_PROGRESS, { agentId });
  }

  // Report initial progress
  await reportProgress(taskId, agentId);

  // Build 3-layer system prompt in task mode
  const promptResult = buildSystemPrompt({
    agent: {
      role: agent.role,
      personality: agent.personality,
      skills: agent.skills.map((s) => ({
        skillType: s.skillType,
        level: s.level,
        proficiency: s.proficiency,
      })),
      llmModel: agent.llmModel,
    },
    task: { title: task.title, description: task.description },
    project: { name: task.projectId, description: null },
    mode: 'task',
  });

  // Build messages with task instruction
  const taskInstruction = [
    `Execute the following task:`,
    `Title: ${task.title}`,
    task.description ? `Description: ${task.description}` : '',
    `Priority: ${task.priority}`,
    `Complexity: ${task.complexity}`,
    '',
    'Respond with a JSON object: { "summary": "...", "artifacts": [...], "metadata": {...} }',
    'The summary should be a concise description of what was accomplished.',
    'Include any progress indicators as "Progress: XX%" in your response.',
  ].filter(Boolean).join('\n');

  const messages: Array<{ role: string; content: string }> = [
    { role: 'system', content: promptResult.systemPrompt },
    { role: 'user', content: taskInstruction },
  ];

  const model = agent.llmModel ?? 'claude-haiku';

  try {
    // No streaming for background tasks (#41: streaming OFF for tasks/meetings)
    const llmResult = await callLlm({
      model,
      messages,
      maxTokens: 4096,
      temperature: 0.5,
      agentId,
      taskId,
      scope: 'runtime',
      priority: task.priority,
    });

    // Parse result
    const taskResult = parseTaskResult(llmResult.content);

    // Extract and report agent-reported progress
    const agentProgress = extractProgressFromResponse(llmResult.content);
    if (agentProgress !== undefined) {
      await reportProgress(taskId, agentId, agentProgress);
    }

    // Save result to task.result JSONB
    await db
      .update(tasks)
      .set({ result: taskResult })
      .where(eq(tasks.id, taskId));

    // Transition: in_progress → completed
    await transitionTask(taskId, TASK_STATUS.COMPLETED, {
      agentId,
      data: { summary: taskResult.summary },
    });

    // Emit task:completed with result (truncate for WS if needed)
    const resultStr = JSON.stringify(taskResult);
    if (resultStr.length > MAX_RESULT_WS_CHARS) {
      // > 50K chars: WS sends summary only, full details via REST
      await broadcastEvent(WS_EVENTS.TASK_COMPLETED, {
        taskId,
        agentId,
        summary: taskResult.summary,
        fullResultAvailable: true,
      });
    }

    return {
      taskId,
      agentId,
      result: taskResult,
      tokensInput: llmResult.tokensInput,
      tokensOutput: llmResult.tokensOutput,
      costUsd: llmResult.costUsd,
      latencyMs: llmResult.latencyMs,
    };
  } catch (error) {
    // Increment error count
    await db
      .update(tasks)
      .set({
        errorCount: sql`${tasks.errorCount} + 1`,
        lastError: error instanceof Error ? error.message : String(error),
      })
      .where(eq(tasks.id, taskId));

    // Check if we should fail or let BullMQ retry
    const [updatedTask] = await db
      .select({ errorCount: tasks.errorCount })
      .from(tasks)
      .where(eq(tasks.id, taskId))
      .limit(1);

    if (updatedTask && updatedTask.errorCount >= MAX_RETRIES) {
      // Transition to failed
      await transitionTask(taskId, TASK_STATUS.FAILED, {
        agentId,
        data: {
          error: error instanceof Error ? error.message : String(error),
          errorCount: updatedTask.errorCount,
        },
      });
    }

    throw error;
  }
}
