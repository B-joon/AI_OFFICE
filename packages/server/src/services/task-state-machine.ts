// Task State Transition Engine (#46)
// Transition matrix, SELECT FOR UPDATE SKIP LOCKED, agent status sync, single DB transaction
import { eq, sql } from 'drizzle-orm';
import { db } from '../db/index.js';
import { tasks, taskEvents, agents } from '../db/schema.js';
import { AppError, ERROR_CODES } from '../lib/errors.js';
import { broadcastEvent } from '../ws/event-emitter.js';
import { WS_EVENTS, TASK_STATUS, AGENT_STATUS, TASK_EVENT_TYPES } from '@ai-office/shared';

// ─── Transition Matrix ──────────────────────────────────

const ALLOWED_TRANSITIONS: Readonly<Record<string, readonly string[]>> = {
  [TASK_STATUS.PENDING]: [TASK_STATUS.ASSIGNED, TASK_STATUS.FAILED],
  [TASK_STATUS.ASSIGNED]: [TASK_STATUS.PENDING, TASK_STATUS.IN_PROGRESS, TASK_STATUS.FAILED],
  [TASK_STATUS.IN_PROGRESS]: [
    TASK_STATUS.PENDING,
    TASK_STATUS.REVIEW,
    TASK_STATUS.COMPLETED,
    TASK_STATUS.FAILED,
  ],
  [TASK_STATUS.REVIEW]: [TASK_STATUS.IN_PROGRESS, TASK_STATUS.COMPLETED, TASK_STATUS.FAILED],
  [TASK_STATUS.FAILED]: [TASK_STATUS.PENDING],
  [TASK_STATUS.COMPLETED]: [], // final state — no revert
};

export function validateTransition(from: string, to: string): boolean {
  const allowed = ALLOWED_TRANSITIONS[from];
  return allowed !== undefined && allowed.includes(to);
}

// ─── Event type mapping ─────────────────────────────────

function getEventType(toStatus: string, context?: string): string {
  switch (toStatus) {
    case TASK_STATUS.ASSIGNED:
      return TASK_EVENT_TYPES.ASSIGNED;
    case TASK_STATUS.IN_PROGRESS:
      return TASK_EVENT_TYPES.STARTED;
    case TASK_STATUS.REVIEW:
      return TASK_EVENT_TYPES.REVIEW_REQUESTED;
    case TASK_STATUS.COMPLETED:
      return TASK_EVENT_TYPES.COMPLETED;
    case TASK_STATUS.FAILED:
      return TASK_EVENT_TYPES.FAILED;
    case TASK_STATUS.PENDING:
      if (context === 'paused') return TASK_EVENT_TYPES.PAUSED;
      if (context === 'retry') return TASK_EVENT_TYPES.RETRIED;
      return 'unassigned';
    default:
      return toStatus;
  }
}

function getWsEvent(toStatus: string): string {
  switch (toStatus) {
    case TASK_STATUS.ASSIGNED:
      return WS_EVENTS.TASK_ASSIGNED;
    case TASK_STATUS.COMPLETED:
      return WS_EVENTS.TASK_COMPLETED;
    case TASK_STATUS.FAILED:
      return WS_EVENTS.TASK_FAILED;
    default:
      return WS_EVENTS.TASK_UPDATED;
  }
}

// ─── Row type from raw SQL ──────────────────────────────

interface TaskRow {
  [key: string]: unknown;
  id: string;
  status: string;
  assigned_agent_id: string | null;
  error_count: number;
}

interface AgentRow {
  [key: string]: unknown;
  id: string;
  status: string;
  is_deleting: boolean;
}

// ─── Core transition ────────────────────────────────────

/**
 * Transition a task to a new status with full validation,
 * agent status sync, and event recording in a single transaction.
 */
export async function transitionTask(
  taskId: string,
  toStatus: string,
  options?: {
    readonly agentId?: string | null;
    readonly context?: string;
    readonly data?: Record<string, unknown>;
  },
) {
  return db.transaction(async (tx) => {
    // SELECT FOR UPDATE SKIP LOCKED for atomic access
    const lockResult = await tx.execute<TaskRow>(
      sql`SELECT id, status, assigned_agent_id, error_count
          FROM tasks WHERE id = ${taskId}
          FOR UPDATE SKIP LOCKED`,
    );

    if (lockResult.length === 0) {
      throw new AppError(
        ERROR_CODES.TASK_NOT_FOUND,
        'Task not found or locked by another process',
        404,
      );
    }

    const task = lockResult[0];
    const fromStatus = task.status;

    // Validate transition
    if (!validateTransition(fromStatus, toStatus)) {
      throw new AppError(ERROR_CODES.TASK_STATE_INVALID, `Invalid task state transition: ${fromStatus} → ${toStatus}`, 422, {
        fromStatus,
        toStatus,
        allowedTransitions: ALLOWED_TRANSITIONS[fromStatus] ?? [],
      });
    }

    // Build update payload
    const updateData: Record<string, unknown> = { status: toStatus };

    if (options?.agentId !== undefined) {
      updateData.assignedAgentId = options.agentId;
    }

    if (toStatus === TASK_STATUS.IN_PROGRESS && fromStatus !== TASK_STATUS.IN_PROGRESS) {
      updateData.startedAt = new Date();
    }
    if (toStatus === TASK_STATUS.COMPLETED) {
      updateData.completedAt = new Date();
    }

    // Update task
    const [updated] = await tx
      .update(tasks)
      .set(updateData)
      .where(eq(tasks.id, taskId))
      .returning();

    // Record event
    const eventType = getEventType(toStatus, options?.context);
    const agentId = options?.agentId ?? task.assigned_agent_id;

    await tx.insert(taskEvents).values({
      taskId,
      eventType,
      agentId: agentId ?? null,
      data: { fromStatus, toStatus, ...options?.data },
    });

    // Agent status sync
    if (agentId) {
      await syncAgentStatus(tx, agentId, toStatus, fromStatus, taskId);
    }

    // Broadcast task event
    await broadcastEvent(getWsEvent(toStatus), updated);

    return updated;
  });
}

// ─── Agent status sync helper ───────────────────────────

async function syncAgentStatus(
  tx: Parameters<Parameters<typeof db.transaction>[0]>[0],
  agentId: string,
  toStatus: string,
  fromStatus: string,
  taskId: string,
) {
  if (toStatus === TASK_STATUS.ASSIGNED || toStatus === TASK_STATUS.IN_PROGRESS) {
    await tx
      .update(agents)
      .set({ status: AGENT_STATUS.WORKING, currentTaskId: taskId })
      .where(eq(agents.id, agentId));

    await broadcastEvent(WS_EVENTS.AGENT_STATUS_CHANGED, {
      id: agentId,
      status: AGENT_STATUS.WORKING,
      taskId,
    });
  } else if (
    toStatus === TASK_STATUS.COMPLETED ||
    toStatus === TASK_STATUS.FAILED ||
    (toStatus === TASK_STATUS.PENDING && fromStatus !== TASK_STATUS.PENDING)
  ) {
    await tx
      .update(agents)
      .set({ status: AGENT_STATUS.IDLE, currentTaskId: null })
      .where(eq(agents.id, agentId));

    await broadcastEvent(WS_EVENTS.AGENT_STATUS_CHANGED, {
      id: agentId,
      status: AGENT_STATUS.IDLE,
      taskId: null,
    });
  }
}

// ─── Atomic assignment ──────────────────────────────────

/**
 * Atomically assign an agent to a task.
 * Uses SELECT FOR UPDATE SKIP LOCKED on both task and agent rows.
 */
export async function assignTask(taskId: string, agentId: string) {
  return db.transaction(async (tx) => {
    // Lock task
    const taskResult = await tx.execute<TaskRow>(
      sql`SELECT id, status, assigned_agent_id, error_count
          FROM tasks WHERE id = ${taskId}
          FOR UPDATE SKIP LOCKED`,
    );

    if (taskResult.length === 0) {
      throw new AppError(ERROR_CODES.TASK_NOT_FOUND, 'Task not found or locked', 404);
    }

    const task = taskResult[0];
    if (task.status !== TASK_STATUS.PENDING) {
      throw new AppError(
        ERROR_CODES.TASK_STATE_INVALID,
        `Task must be pending to assign, current: ${task.status}`,
        422,
      );
    }

    // Lock and verify agent
    const agentResult = await tx.execute<AgentRow>(
      sql`SELECT id, status, is_deleting
          FROM agents WHERE id = ${agentId}
          FOR UPDATE SKIP LOCKED`,
    );

    if (agentResult.length === 0) {
      throw new AppError(ERROR_CODES.AGENT_NOT_FOUND, 'Agent not found or locked', 404);
    }

    const agent = agentResult[0];
    if (agent.status === AGENT_STATUS.OFFLINE || agent.is_deleting) {
      throw new AppError(ERROR_CODES.AGENT_OFFLINE, 'Agent is offline or being deleted', 409);
    }

    // Update task → assigned
    const [updated] = await tx
      .update(tasks)
      .set({ status: TASK_STATUS.ASSIGNED, assignedAgentId: agentId })
      .where(eq(tasks.id, taskId))
      .returning();

    // Record event
    await tx.insert(taskEvents).values({
      taskId,
      eventType: TASK_EVENT_TYPES.ASSIGNED,
      agentId,
      data: { fromStatus: TASK_STATUS.PENDING, toStatus: TASK_STATUS.ASSIGNED },
    });

    // Agent → working
    await tx
      .update(agents)
      .set({ status: AGENT_STATUS.WORKING, currentTaskId: taskId })
      .where(eq(agents.id, agentId));

    await broadcastEvent(WS_EVENTS.AGENT_STATUS_CHANGED, {
      id: agentId,
      status: AGENT_STATUS.WORKING,
      taskId,
    });
    await broadcastEvent(WS_EVENTS.TASK_ASSIGNED, updated);

    return updated;
  });
}

// ─── Delegate ───────────────────────────────────────────

/**
 * Delegate a task from one agent to another.
 * Event order: task:delegated → agent:status_changed → task:assigned
 */
export async function delegateTask(
  taskId: string,
  toAgentId: string,
  reason?: string,
) {
  return db.transaction(async (tx) => {
    // Lock task
    const taskResult = await tx.execute<TaskRow>(
      sql`SELECT id, status, assigned_agent_id, error_count
          FROM tasks WHERE id = ${taskId}
          FOR UPDATE SKIP LOCKED`,
    );

    if (taskResult.length === 0) {
      throw new AppError(ERROR_CODES.TASK_NOT_FOUND, 'Task not found or locked', 404);
    }

    const task = taskResult[0];
    const fromAgentId = task.assigned_agent_id;

    // Lock new agent
    const agentResult = await tx.execute<AgentRow>(
      sql`SELECT id, status, is_deleting
          FROM agents WHERE id = ${toAgentId}
          FOR UPDATE SKIP LOCKED`,
    );

    if (agentResult.length === 0) {
      throw new AppError(ERROR_CODES.AGENT_NOT_FOUND, 'Target agent not found', 404);
    }

    const newAgent = agentResult[0];
    if (newAgent.status === AGENT_STATUS.OFFLINE || newAgent.is_deleting) {
      throw new AppError(ERROR_CODES.AGENT_OFFLINE, 'Target agent is offline', 409);
    }

    // 1. Record delegation event
    await tx.insert(taskEvents).values({
      taskId,
      eventType: TASK_EVENT_TYPES.DELEGATED,
      agentId: fromAgentId,
      data: {
        fromAgentId,
        toAgentId,
        reason: reason ?? null,
        previousStatus: task.status,
      },
    });

    // 2. Release current agent → idle
    if (fromAgentId) {
      await tx
        .update(agents)
        .set({ status: AGENT_STATUS.IDLE, currentTaskId: null })
        .where(eq(agents.id, fromAgentId));

      await broadcastEvent(WS_EVENTS.AGENT_STATUS_CHANGED, {
        id: fromAgentId,
        status: AGENT_STATUS.IDLE,
        taskId: null,
      });
    }

    // 3. Update task: reset error_count, assign new agent → assigned
    const [updated] = await tx
      .update(tasks)
      .set({
        status: TASK_STATUS.ASSIGNED,
        assignedAgentId: toAgentId,
        errorCount: 0,
      })
      .where(eq(tasks.id, taskId))
      .returning();

    // 4. Record assignment event
    await tx.insert(taskEvents).values({
      taskId,
      eventType: TASK_EVENT_TYPES.ASSIGNED,
      agentId: toAgentId,
      data: {
        fromStatus: task.status,
        toStatus: TASK_STATUS.ASSIGNED,
        delegatedFrom: fromAgentId,
      },
    });

    // 5. New agent → working
    await tx
      .update(agents)
      .set({ status: AGENT_STATUS.WORKING, currentTaskId: taskId })
      .where(eq(agents.id, toAgentId));

    // Emit events in order: delegated → status_changed → assigned
    await broadcastEvent(WS_EVENTS.TASK_DELEGATED, {
      taskId,
      fromAgentId,
      toAgentId,
      reason,
    });
    await broadcastEvent(WS_EVENTS.AGENT_STATUS_CHANGED, {
      id: toAgentId,
      status: AGENT_STATUS.WORKING,
      taskId,
    });
    await broadcastEvent(WS_EVENTS.TASK_ASSIGNED, updated);

    return updated;
  });
}
