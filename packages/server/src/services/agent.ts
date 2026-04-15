// Agent service (#35) — CRUD, seat assignment, stats, history
import { eq, sql, and, inArray, desc } from 'drizzle-orm';
import { db } from '../db/index.js';
import { agents, skills, tasks, taskEvents } from '../db/schema.js';
import { AppError, ERROR_CODES } from '../lib/errors.js';
import { broadcastEvent } from '../ws/event-emitter.js';
import { WS_EVENTS } from '@ai-office/shared';
import type { OfficeLayout } from '@ai-office/shared';
import fs from 'node:fs';
import path from 'node:path';

// ─── Office layout cache for seat assignment ──────────────

let layoutCache: OfficeLayout | null = null;

function getOfficeLayout(): OfficeLayout {
  if (layoutCache === null) {
    const layoutPath = path.join(import.meta.dirname, '../config/office-layout.json');
    layoutCache = JSON.parse(fs.readFileSync(layoutPath, 'utf-8')) as OfficeLayout;
  }
  return layoutCache;
}

async function findAvailableSeat(): Promise<string | null> {
  const layout = getOfficeLayout();
  const allDeskIds = layout.desks.map((d) => d.id);

  // Get occupied desks from non-deleting agents
  const occupiedAgents = await db
    .select({ characterConfig: agents.characterConfig })
    .from(agents)
    .where(eq(agents.isDeleting, false));

  const occupiedDeskIds = new Set(
    occupiedAgents
      .map((a) => {
        const config = a.characterConfig as { deskId?: string } | null;
        return config?.deskId;
      })
      .filter((id): id is string => id !== undefined),
  );

  return allDeskIds.find((id) => !occupiedDeskIds.has(id)) ?? null;
}

// ─── Create ──────────────────────────────────────────────

export async function createAgent(data: {
  readonly name: string;
  readonly role?: string;
  readonly personality?: string;
  readonly skills?: readonly string[];
  readonly llmModel?: string;
  readonly characterConfig?: Record<string, unknown>;
}) {
  // Secretary duplicate check
  if (data.role === 'secretary') {
    const [existing] = await db
      .select({ id: agents.id })
      .from(agents)
      .where(eq(agents.role, 'secretary'))
      .limit(1);
    if (existing) {
      throw new AppError(ERROR_CODES.SECRETARY_ALREADY_EXISTS, 'Secretary agent already exists', 409);
    }
  }

  // Auto-assign seat
  const seatId = await findAvailableSeat();
  if (seatId === null) {
    throw new AppError(ERROR_CODES.DESK_NOT_AVAILABLE, 'No available desks', 409);
  }

  const charConfig = {
    spriteId: (data.characterConfig?.spriteId as string) ?? 'default',
    colorPalette: (data.characterConfig?.colorPalette as string) ?? 'default',
    deskId: seatId,
    accessories: (data.characterConfig?.accessories as string[]) ?? [],
  };

  const [agent] = await db
    .insert(agents)
    .values({
      name: data.name,
      role: data.role ?? 'custom',
      personality: data.personality ?? null,
      llmModel: data.llmModel ?? null,
      characterConfig: charConfig,
    })
    .returning();

  // Insert initial skills
  let insertedSkills: (typeof skills.$inferSelect)[] = [];
  if (data.skills && data.skills.length > 0) {
    insertedSkills = await db
      .insert(skills)
      .values(data.skills.map((skillType) => ({ agentId: agent.id, skillType })))
      .returning();
  }

  const result = { ...agent, skills: insertedSkills };
  await broadcastEvent(WS_EVENTS.AGENT_CREATED, result);
  return result;
}

// ─── Read (list) ─────────────────────────────────────────

export async function getAgents(filters?: { readonly status?: string; readonly role?: string }) {
  const conditions = [];
  if (filters?.status) conditions.push(eq(agents.status, filters.status));
  if (filters?.role) conditions.push(eq(agents.role, filters.role));

  const agentRows =
    conditions.length > 0
      ? await db.select().from(agents).where(and(...conditions))
      : await db.select().from(agents);

  if (agentRows.length === 0) return [];

  // Batch-fetch all skills
  const agentIds = agentRows.map((a) => a.id);
  const allSkills = await db.select().from(skills).where(inArray(skills.agentId, agentIds));

  const skillsByAgent = new Map<string, (typeof allSkills)[number][]>();
  for (const skill of allSkills) {
    const list = skillsByAgent.get(skill.agentId) ?? [];
    list.push(skill);
    skillsByAgent.set(skill.agentId, list);
  }

  return agentRows.map((agent) => ({
    ...agent,
    skills: skillsByAgent.get(agent.id) ?? [],
  }));
}

// ─── Read (single) ───────────────────────────────────────

export async function getAgentById(id: string) {
  const [agent] = await db.select().from(agents).where(eq(agents.id, id)).limit(1);
  if (!agent) {
    throw new AppError(ERROR_CODES.AGENT_NOT_FOUND, 'Agent not found', 404);
  }

  const agentSkills = await db.select().from(skills).where(eq(skills.agentId, id));
  return { ...agent, skills: agentSkills };
}

// ─── Update ──────────────────────────────────────────────

export async function updateAgent(
  id: string,
  data: {
    readonly name?: string;
    readonly personality?: string;
    readonly llmModel?: string | null;
    readonly status?: string;
    readonly characterConfig?: Record<string, unknown>;
  },
) {
  const [existing] = await db.select().from(agents).where(eq(agents.id, id)).limit(1);
  if (!existing) {
    throw new AppError(ERROR_CODES.AGENT_NOT_FOUND, 'Agent not found', 404);
  }

  // Status change: only idle↔offline allowed via manual API
  if (data.status !== undefined) {
    const isIdleToOffline = existing.status === 'idle' && data.status === 'offline';
    const isOfflineToIdle = existing.status === 'offline' && data.status === 'idle';
    if (!isIdleToOffline && !isOfflineToIdle) {
      throw new AppError(
        ERROR_CODES.VALIDATION_ERROR,
        `Manual status change only allowed between idle↔offline. Current: ${existing.status}, Requested: ${data.status}`,
        400,
      );
    }
  }

  const updateData: Record<string, unknown> = {};
  if (data.name !== undefined) updateData.name = data.name;
  if (data.personality !== undefined) updateData.personality = data.personality;
  if (data.llmModel !== undefined) updateData.llmModel = data.llmModel;
  if (data.status !== undefined) updateData.status = data.status;
  if (data.characterConfig !== undefined) updateData.characterConfig = data.characterConfig;

  if (Object.keys(updateData).length === 0) {
    throw new AppError(ERROR_CODES.VALIDATION_ERROR, 'No fields to update', 400);
  }

  const [updated] = await db.update(agents).set(updateData).where(eq(agents.id, id)).returning();

  await broadcastEvent(WS_EVENTS.AGENT_UPDATED, updated);
  return updated;
}

// ─── Delete ──────────────────────────────────────────────

export async function deleteAgent(id: string) {
  const [existing] = await db.select().from(agents).where(eq(agents.id, id)).limit(1);
  if (!existing) {
    throw new AppError(ERROR_CODES.AGENT_NOT_FOUND, 'Agent not found', 404);
  }

  // Mark as deleting
  await db.update(agents).set({ isDeleting: true }).where(eq(agents.id, id));

  // Unassign active tasks → revert to pending
  const activeTaskRows = await db
    .select({ id: tasks.id })
    .from(tasks)
    .where(
      and(eq(tasks.assignedAgentId, id), sql`${tasks.status} IN ('assigned', 'in_progress')`),
    );

  const reassignedTasks = activeTaskRows.length;

  if (reassignedTasks > 0) {
    await db
      .update(tasks)
      .set({ assignedAgentId: null, status: 'pending' })
      .where(
        and(eq(tasks.assignedAgentId, id), sql`${tasks.status} IN ('assigned', 'in_progress')`),
      );
  }

  // Delete agent (cascades skills via FK onDelete: cascade)
  await db.delete(agents).where(eq(agents.id, id));

  await broadcastEvent(WS_EVENTS.AGENT_DELETED, {
    id,
    name: existing.name,
    reassignedTasks,
  });

  return { id, reassignedTasks };
}

// ─── Stats ───────────────────────────────────────────────

export async function getAgentStats(id: string) {
  const [agent] = await db.select({ id: agents.id }).from(agents).where(eq(agents.id, id)).limit(1);
  if (!agent) {
    throw new AppError(ERROR_CODES.AGENT_NOT_FOUND, 'Agent not found', 404);
  }

  const [stats] = await db
    .select({
      totalTasks: sql<number>`COUNT(DISTINCT ${tasks.id})::int`,
      completedTasks: sql<number>`COUNT(DISTINCT CASE WHEN ${tasks.status} = 'completed' THEN ${tasks.id} END)::int`,
      failedTasks: sql<number>`COUNT(DISTINCT CASE WHEN ${tasks.status} = 'failed' THEN ${tasks.id} END)::int`,
      avgCompletionTimeMs: sql<number>`COALESCE(AVG(
        EXTRACT(EPOCH FROM (${tasks.completedAt} - ${tasks.startedAt})) * 1000
      )::int, 0)`,
    })
    .from(tasks)
    .where(eq(tasks.assignedAgentId, id));

  const totalTasks = stats?.totalTasks ?? 0;
  const completedTasks = stats?.completedTasks ?? 0;

  return {
    totalTasks,
    completedTasks,
    failedTasks: stats?.failedTasks ?? 0,
    avgCompletionTimeMs: stats?.avgCompletionTimeMs ?? 0,
    successRate: totalTasks > 0 ? Math.round((completedTasks / totalTasks) * 10000) / 100 : 0,
  };
}

// ─── History ─────────────────────────────────────────────

export async function getAgentHistory(id: string, page: number, limit: number) {
  const [agent] = await db.select({ id: agents.id }).from(agents).where(eq(agents.id, id)).limit(1);
  if (!agent) {
    throw new AppError(ERROR_CODES.AGENT_NOT_FOUND, 'Agent not found', 404);
  }

  const offset = (page - 1) * limit;

  const [countResult] = await db
    .select({ total: sql<number>`COUNT(*)::int` })
    .from(taskEvents)
    .where(eq(taskEvents.agentId, id));

  const total = countResult?.total ?? 0;

  const events = await db
    .select()
    .from(taskEvents)
    .where(eq(taskEvents.agentId, id))
    .orderBy(desc(taskEvents.createdAt))
    .limit(limit)
    .offset(offset);

  return { events, total, page, limit };
}
