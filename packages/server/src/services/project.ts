// Project service (#42) — CRUD with soft delete, restore, pipeline support
import { eq, sql, and, desc, isNull } from 'drizzle-orm';
import { db } from '../db/index.js';
import { projects, tasks, teams } from '../db/schema.js';
import { AppError, ERROR_CODES } from '../lib/errors.js';
import { broadcastEvent } from '../ws/event-emitter.js';
import { WS_EVENTS } from '@ai-office/shared';
import {
  validateProjectTransition,
  validateTransitionGuards,
  executeTransitionSideEffects,
} from './project-lifecycle.js';

// ─── Create ──────────────────────────────────────────────

export async function createProject(data: {
  readonly name: string;
  readonly description?: string;
  readonly teamId?: string;
}) {
  const [project] = await db
    .insert(projects)
    .values({
      name: data.name,
      description: data.description ?? null,
      status: 'planning',
    })
    .returning();

  await broadcastEvent(WS_EVENTS.PROJECT_CREATED, project);
  return project;
}

// ─── Read (list) ─────────────────────────────────────────

export async function getProjects(filters?: { readonly status?: string }) {
  const conditions = [isNull(projects.deletedAt)];
  if (filters?.status) {
    conditions.push(eq(projects.status, filters.status));
  }

  const projectRows = await db
    .select()
    .from(projects)
    .where(and(...conditions))
    .orderBy(desc(projects.updatedAt));

  if (projectRows.length === 0) return [];

  // Fetch team/task summary for each project
  const projectIds = projectRows.map((p) => p.id);

  // Task summary: count by status per project
  const taskSummary = await db
    .select({
      projectId: tasks.projectId,
      total: sql<number>`COUNT(*)::int`,
      pending: sql<number>`COUNT(*) FILTER (WHERE ${tasks.status} = 'pending')::int`,
      inProgress: sql<number>`COUNT(*) FILTER (WHERE ${tasks.status} IN ('assigned', 'in_progress'))::int`,
      completed: sql<number>`COUNT(*) FILTER (WHERE ${tasks.status} = 'completed')::int`,
      failed: sql<number>`COUNT(*) FILTER (WHERE ${tasks.status} = 'failed')::int`,
    })
    .from(tasks)
    .where(sql`${tasks.projectId} IN (${sql.join(projectIds.map((id) => sql`${id}`), sql`, `)})`)
    .groupBy(tasks.projectId);

  const taskMap = new Map(taskSummary.map((t) => [t.projectId, t]));

  // Team summary per project
  const teamSummary = await db
    .select({
      projectId: teams.projectId,
      teamCount: sql<number>`COUNT(*)::int`,
    })
    .from(teams)
    .where(sql`${teams.projectId} IN (${sql.join(projectIds.map((id) => sql`${id}`), sql`, `)})`)
    .groupBy(teams.projectId);

  const teamMap = new Map(teamSummary.map((t) => [t.projectId, t.teamCount]));

  return projectRows.map((project) => ({
    ...project,
    taskSummary: taskMap.get(project.id) ?? {
      projectId: project.id,
      total: 0,
      pending: 0,
      inProgress: 0,
      completed: 0,
      failed: 0,
    },
    teamCount: teamMap.get(project.id) ?? 0,
  }));
}

// ─── Read (single) ───────────────────────────────────────

export async function getProjectById(id: string) {
  const [project] = await db
    .select()
    .from(projects)
    .where(and(eq(projects.id, id), isNull(projects.deletedAt)))
    .limit(1);

  if (!project) {
    throw new AppError(ERROR_CODES.PROJECT_NOT_FOUND, 'Project not found', 404);
  }

  // Fetch teams and tasks
  const [projectTeams, projectTasks] = await Promise.all([
    db.select().from(teams).where(eq(teams.projectId, id)),
    db.select().from(tasks).where(eq(tasks.projectId, id)).orderBy(desc(tasks.createdAt)),
  ]);

  return {
    ...project,
    teams: projectTeams,
    tasks: projectTasks,
  };
}

// ─── Update ──────────────────────────────────────────────

export async function updateProject(
  id: string,
  data: {
    readonly name?: string;
    readonly description?: string;
    readonly status?: string;
    readonly pipelineStep?: number | null;
    readonly pipelineStepStatus?: string | null;
    readonly restore?: boolean;
  },
) {
  // Fetch including soft-deleted (for restore)
  const [existing] = await db.select().from(projects).where(eq(projects.id, id)).limit(1);
  if (!existing) {
    throw new AppError(ERROR_CODES.PROJECT_NOT_FOUND, 'Project not found', 404);
  }

  // Restore from soft-delete
  if (data.restore === true) {
    if (existing.deletedAt === null) {
      throw new AppError(ERROR_CODES.VALIDATION_ERROR, 'Project is not deleted', 400);
    }
    const [restored] = await db
      .update(projects)
      .set({ deletedAt: null })
      .where(eq(projects.id, id))
      .returning();

    await broadcastEvent(WS_EVENTS.PROJECT_UPDATED, restored);
    return restored;
  }

  // Soft-deleted projects cannot transition state
  if (existing.deletedAt !== null) {
    throw new AppError(
      ERROR_CODES.VALIDATION_ERROR,
      'Cannot update a deleted project. Restore it first.',
      400,
    );
  }

  // Status transition validation (#44)
  if (data.status !== undefined && data.status !== existing.status) {
    validateProjectTransition(existing.status, data.status);
    await validateTransitionGuards(id, existing.status, data.status);
  }

  const updateData: Record<string, unknown> = {};
  if (data.name !== undefined) updateData.name = data.name;
  if (data.description !== undefined) updateData.description = data.description;
  if (data.status !== undefined) updateData.status = data.status;
  if (data.pipelineStep !== undefined) updateData.pipelineStep = data.pipelineStep;
  if (data.pipelineStepStatus !== undefined) updateData.pipelineStepStatus = data.pipelineStepStatus;

  if (Object.keys(updateData).length === 0) {
    throw new AppError(ERROR_CODES.VALIDATION_ERROR, 'No fields to update', 400);
  }

  // Execute transition side effects before DB update
  if (data.status !== undefined && data.status !== existing.status) {
    await executeTransitionSideEffects(id, existing.status, data.status);
  }

  const [updated] = await db
    .update(projects)
    .set(updateData)
    .where(eq(projects.id, id))
    .returning();

  // Emit pipeline_changed if pipeline fields were updated
  if (data.pipelineStep !== undefined || data.pipelineStepStatus !== undefined) {
    await broadcastEvent(WS_EVENTS.PROJECT_PIPELINE_CHANGED, updated);
  } else {
    await broadcastEvent(WS_EVENTS.PROJECT_UPDATED, updated);
  }

  return updated;
}

// ─── Delete (soft) ───────────────────────────────────────

export async function deleteProject(id: string) {
  const [existing] = await db
    .select()
    .from(projects)
    .where(and(eq(projects.id, id), isNull(projects.deletedAt)))
    .limit(1);

  if (!existing) {
    throw new AppError(ERROR_CODES.PROJECT_NOT_FOUND, 'Project not found', 404);
  }

  const [deleted] = await db
    .update(projects)
    .set({ deletedAt: new Date() })
    .where(eq(projects.id, id))
    .returning();

  await broadcastEvent(WS_EVENTS.PROJECT_DELETED, { id, name: existing.name });
  return deleted;
}
