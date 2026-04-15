// Task service (#45) — CRUD, subtask depth, events, pagination
import { eq, sql, and, desc, asc } from 'drizzle-orm';
import { db } from '../db/index.js';
import { tasks, taskEvents, projects } from '../db/schema.js';
import { AppError, ERROR_CODES } from '../lib/errors.js';
import { broadcastEvent } from '../ws/event-emitter.js';
import { WS_EVENTS } from '@ai-office/shared';
import { transitionTask } from './task-state-machine.js';

// ─── Constants ──────────────────────────────────────────

const MAX_SUBTASK_DEPTH = 3;
const DEFAULT_PAGE_SIZE = 20;
const MAX_PAGE_SIZE = 100;

// ─── Create ─────────────────────────────────────────────

export async function createTask(data: {
  readonly projectId: string;
  readonly title: string;
  readonly description?: string;
  readonly assignedAgentId?: string;
  readonly parentTaskId?: string;
  readonly priority?: number;
  readonly complexity?: string;
  readonly createdBy?: string;
}) {
  // Verify project exists (non-deleted)
  const [project] = await db
    .select({ id: projects.id, status: projects.status, deletedAt: projects.deletedAt })
    .from(projects)
    .where(eq(projects.id, data.projectId))
    .limit(1);

  if (!project || project.deletedAt !== null) {
    throw new AppError(ERROR_CODES.PROJECT_NOT_FOUND, 'Project not found', 404);
  }

  // Subtask depth validation
  let depth = 0;
  if (data.parentTaskId) {
    const [parent] = await db
      .select({ id: tasks.id, depth: tasks.depth, projectId: tasks.projectId })
      .from(tasks)
      .where(eq(tasks.id, data.parentTaskId))
      .limit(1);

    if (!parent) {
      throw new AppError(ERROR_CODES.TASK_NOT_FOUND, 'Parent task not found', 404);
    }

    if (parent.projectId !== data.projectId) {
      throw new AppError(
        ERROR_CODES.VALIDATION_ERROR,
        'Parent task must belong to the same project',
        400,
      );
    }

    depth = parent.depth + 1;
    if (depth > MAX_SUBTASK_DEPTH) {
      throw new AppError(
        ERROR_CODES.MAX_SUBTASK_DEPTH,
        `Maximum subtask depth (${MAX_SUBTASK_DEPTH}) exceeded`,
        422,
        { parentDepth: parent.depth, maxDepth: MAX_SUBTASK_DEPTH },
      );
    }
  }

  const [task] = await db
    .insert(tasks)
    .values({
      projectId: data.projectId,
      title: data.title,
      description: data.description ?? null,
      assignedAgentId: data.assignedAgentId ?? null,
      parentTaskId: data.parentTaskId ?? null,
      depth,
      priority: data.priority ?? 3,
      complexity: data.complexity ?? 'simple',
      createdBy: data.createdBy ?? 'user',
    })
    .returning();

  // Record task_events 'created'
  await db.insert(taskEvents).values({
    taskId: task.id,
    eventType: 'created',
    agentId: null,
    data: {
      title: task.title,
      priority: task.priority,
      complexity: task.complexity,
      parentTaskId: task.parentTaskId,
      createdBy: task.createdBy,
    },
  });

  await broadcastEvent(WS_EVENTS.TASK_CREATED, task);
  return task;
}

// ─── Read (list) ────────────────────────────────────────

export async function getTasks(filters: {
  readonly projectId?: string;
  readonly status?: string;
  readonly page?: number;
  readonly limit?: number;
}) {
  const page = Math.max(1, filters.page ?? 1);
  const limit = Math.min(MAX_PAGE_SIZE, Math.max(1, filters.limit ?? DEFAULT_PAGE_SIZE));
  const offset = (page - 1) * limit;

  const conditions = [];
  if (filters.projectId) conditions.push(eq(tasks.projectId, filters.projectId));
  if (filters.status) conditions.push(eq(tasks.status, filters.status));

  const whereClause = conditions.length > 0 ? and(...conditions) : undefined;

  const [countResult] = await db
    .select({ total: sql<number>`COUNT(*)::int` })
    .from(tasks)
    .where(whereClause);

  const total = countResult?.total ?? 0;

  const taskRows = await db
    .select()
    .from(tasks)
    .where(whereClause)
    .orderBy(asc(tasks.priority), desc(tasks.createdAt))
    .limit(limit)
    .offset(offset);

  return { tasks: taskRows, total, page, limit };
}

// ─── Read (single with subtasks) ────────────────────────

export async function getTaskById(id: string) {
  const [task] = await db
    .select()
    .from(tasks)
    .where(eq(tasks.id, id))
    .limit(1);

  if (!task) {
    throw new AppError(ERROR_CODES.TASK_NOT_FOUND, 'Task not found', 404);
  }

  // Fetch subtasks
  const subtasks = await db
    .select()
    .from(tasks)
    .where(eq(tasks.parentTaskId, id))
    .orderBy(asc(tasks.priority), desc(tasks.createdAt));

  // Fetch recent events
  const events = await db
    .select()
    .from(taskEvents)
    .where(eq(taskEvents.taskId, id))
    .orderBy(desc(taskEvents.createdAt))
    .limit(20);

  return { ...task, subtasks, events };
}

// ─── Update ─────────────────────────────────────────────

export async function updateTask(
  id: string,
  data: {
    readonly title?: string;
    readonly description?: string;
    readonly status?: string;
    readonly assignedAgentId?: string | null;
    readonly priority?: number;
    readonly complexity?: string;
  },
) {
  // Status changes go through the state machine (#46)
  if (data.status !== undefined) {
    const { status, assignedAgentId, ...rest } = data;
    const hasOtherFields = Object.values(rest).some((v) => v !== undefined);

    // Transition via state machine (handles agent sync + events + transaction)
    const updated = await transitionTask(id, status, {
      agentId: assignedAgentId,
    });

    // Apply non-status field changes separately if needed
    if (hasOtherFields) {
      const fieldData: Record<string, unknown> = {};
      if (rest.title !== undefined) fieldData.title = rest.title;
      if (rest.description !== undefined) fieldData.description = rest.description;
      if (rest.priority !== undefined) fieldData.priority = rest.priority;
      if (rest.complexity !== undefined) fieldData.complexity = rest.complexity;

      if (Object.keys(fieldData).length > 0) {
        const [patched] = await db
          .update(tasks)
          .set(fieldData)
          .where(eq(tasks.id, id))
          .returning();
        await broadcastEvent(WS_EVENTS.TASK_UPDATED, patched);
        return patched;
      }
    }

    return updated;
  }

  // Non-status update: simple field change
  const [existing] = await db
    .select()
    .from(tasks)
    .where(eq(tasks.id, id))
    .limit(1);

  if (!existing) {
    throw new AppError(ERROR_CODES.TASK_NOT_FOUND, 'Task not found', 404);
  }

  const updateData: Record<string, unknown> = {};
  if (data.title !== undefined) updateData.title = data.title;
  if (data.description !== undefined) updateData.description = data.description;
  if (data.assignedAgentId !== undefined) updateData.assignedAgentId = data.assignedAgentId;
  if (data.priority !== undefined) updateData.priority = data.priority;
  if (data.complexity !== undefined) updateData.complexity = data.complexity;

  if (Object.keys(updateData).length === 0) {
    throw new AppError(ERROR_CODES.VALIDATION_ERROR, 'No fields to update', 400);
  }

  const [updated] = await db
    .update(tasks)
    .set(updateData)
    .where(eq(tasks.id, id))
    .returning();

  await broadcastEvent(WS_EVENTS.TASK_UPDATED, updated);
  return updated;
}

// ─── Delete (cascade subtasks via FK) ───────────────────

export async function deleteTask(id: string) {
  const [existing] = await db
    .select({ id: tasks.id, title: tasks.title, projectId: tasks.projectId })
    .from(tasks)
    .where(eq(tasks.id, id))
    .limit(1);

  if (!existing) {
    throw new AppError(ERROR_CODES.TASK_NOT_FOUND, 'Task not found', 404);
  }

  // Count subtasks that will be cascade deleted
  const [subtaskCount] = await db
    .select({ count: sql<number>`COUNT(*)::int` })
    .from(tasks)
    .where(eq(tasks.parentTaskId, id));

  await db.delete(tasks).where(eq(tasks.id, id));

  await broadcastEvent(WS_EVENTS.TASK_DELETED, {
    id,
    title: existing.title,
    projectId: existing.projectId,
    cascadedSubtasks: subtaskCount?.count ?? 0,
  });

  return { id, cascadedSubtasks: subtaskCount?.count ?? 0 };
}

// ─── Task events timeline ───────────────────────────────

export async function getTaskEvents(
  taskId: string,
  page: number,
  limit: number,
) {
  const [task] = await db
    .select({ id: tasks.id })
    .from(tasks)
    .where(eq(tasks.id, taskId))
    .limit(1);

  if (!task) {
    throw new AppError(ERROR_CODES.TASK_NOT_FOUND, 'Task not found', 404);
  }

  const offset = (page - 1) * limit;

  const [countResult] = await db
    .select({ total: sql<number>`COUNT(*)::int` })
    .from(taskEvents)
    .where(eq(taskEvents.taskId, taskId));

  const total = countResult?.total ?? 0;

  const events = await db
    .select()
    .from(taskEvents)
    .where(eq(taskEvents.taskId, taskId))
    .orderBy(desc(taskEvents.createdAt))
    .limit(limit)
    .offset(offset);

  return { events, total, page, limit };
}
