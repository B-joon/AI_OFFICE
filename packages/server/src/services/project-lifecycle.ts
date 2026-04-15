// Project State Transition Service (#44) — validation + side effects
import { eq, sql, and, inArray } from 'drizzle-orm';
import { db } from '../db/index.js';
import { projects, tasks, agents, teams, taskEvents } from '../db/schema.js';
import { AppError, ERROR_CODES } from '../lib/errors.js';
import { broadcastEvent } from '../ws/event-emitter.js';
import { WS_EVENTS } from '@ai-office/shared';

// ─── Allowed state transitions ──────────────────────────

const ALLOWED_TRANSITIONS: Readonly<Record<string, readonly string[]>> = {
  planning: ['active', 'completed'],
  active: ['paused', 'completed'],
  paused: ['active', 'completed'],
  completed: ['active'],
};

// ─── Validate transition ────────────────────────────────

export function validateProjectTransition(fromStatus: string, toStatus: string): void {
  const allowed = ALLOWED_TRANSITIONS[fromStatus];
  if (!allowed || !allowed.includes(toStatus)) {
    throw new AppError(
      ERROR_CODES.PROJECT_STATE_INVALID,
      `Invalid project status transition: ${fromStatus} -> ${toStatus}`,
      422,
      { fromStatus, toStatus, allowedTransitions: allowed ?? [] },
    );
  }
}

// ─── Pre-transition validation (guards) ─────────────────

export async function validateTransitionGuards(
  projectId: string,
  fromStatus: string,
  toStatus: string,
): Promise<void> {
  // planning -> active: requires at least 1 team
  if (fromStatus === 'planning' && toStatus === 'active') {
    const [teamCount] = await db
      .select({ count: sql<number>`COUNT(*)::int` })
      .from(teams)
      .where(eq(teams.projectId, projectId));

    if ((teamCount?.count ?? 0) === 0) {
      throw new AppError(
        ERROR_CODES.VALIDATION_ERROR,
        'Cannot activate project: at least 1 team must be assigned',
        400,
        { projectId },
      );
    }
  }
}

// ─── Execute transition side effects ────────────────────

export async function executeTransitionSideEffects(
  projectId: string,
  fromStatus: string,
  toStatus: string,
): Promise<void> {
  if (toStatus === 'paused') {
    await onProjectPaused(projectId);
  } else if (fromStatus === 'paused' && toStatus === 'active') {
    await onProjectResumed(projectId);
  } else if (fromStatus === 'completed' && toStatus === 'active') {
    await onProjectReactivated(projectId);
  }
}

// ─── Paused: tasks -> pending, agents -> idle ───────────

async function onProjectPaused(projectId: string): Promise<void> {
  // Find active tasks in this project
  const activeTasks = await db
    .select({ id: tasks.id, assignedAgentId: tasks.assignedAgentId })
    .from(tasks)
    .where(
      and(
        eq(tasks.projectId, projectId),
        sql`${tasks.status} IN ('assigned', 'in_progress')`,
      ),
    );

  if (activeTasks.length > 0) {
    const taskIds = activeTasks.map((t) => t.id);
    const agentIds = [
      ...new Set(
        activeTasks
          .map((t) => t.assignedAgentId)
          .filter((id): id is string => id !== null),
      ),
    ];

    // Revert tasks to pending
    await db
      .update(tasks)
      .set({ status: 'pending' })
      .where(inArray(tasks.id, taskIds));

    // Record task_events 'paused'
    await db.insert(taskEvents).values(
      activeTasks.map((t) => ({
        taskId: t.id,
        eventType: 'paused',
        agentId: t.assignedAgentId,
        data: { reason: 'Project paused' },
      })),
    );

    // Emit task:paused WS events
    for (const t of activeTasks) {
      await broadcastEvent(WS_EVENTS.TASK_PAUSED, {
        id: t.id,
        projectId,
        reason: 'Project paused',
      });
    }

    // Return agents to idle
    if (agentIds.length > 0) {
      await db
        .update(agents)
        .set({ status: 'idle' })
        .where(
          and(
            inArray(agents.id, agentIds),
            sql`${agents.status} IN ('working', 'learning')`,
          ),
        );

      for (const agentId of agentIds) {
        await broadcastEvent(WS_EVENTS.AGENT_STATUS_CHANGED, {
          id: agentId,
          status: 'idle',
          reason: 'Project paused',
        });
      }
    }
  }
}

// ─── Resumed: emit task:resumed for pending tasks ───────

async function onProjectResumed(projectId: string): Promise<void> {
  const pendingTasks = await db
    .select({ id: tasks.id, assignedAgentId: tasks.assignedAgentId })
    .from(tasks)
    .where(
      and(eq(tasks.projectId, projectId), eq(tasks.status, 'pending')),
    );

  if (pendingTasks.length > 0) {
    // Record task_events 'resumed'
    await db.insert(taskEvents).values(
      pendingTasks.map((t) => ({
        taskId: t.id,
        eventType: 'resumed',
        agentId: t.assignedAgentId,
        data: { reason: 'Project resumed' },
      })),
    );

    for (const t of pendingTasks) {
      await broadcastEvent(WS_EVENTS.TASK_RESUMED, {
        id: t.id,
        projectId,
        reason: 'Project resumed',
      });
    }
  }
}

// ─── Reactivated (completed -> active): reset pipeline ──

async function onProjectReactivated(projectId: string): Promise<void> {
  await db
    .update(projects)
    .set({ pipelineStep: null, pipelineStepStatus: null })
    .where(eq(projects.id, projectId));
}
