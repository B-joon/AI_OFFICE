// Chat service (#39) — message CRUD with cursor pagination + search
import { eq, sql, and, desc, asc, lt, gt } from 'drizzle-orm';
import { db } from '../db/index.js';
import { chatMessages, agents, projects } from '../db/schema.js';
import { AppError, ERROR_CODES } from '../lib/errors.js';
import { broadcastEvent } from '../ws/event-emitter.js';
import { WS_EVENTS, SENDER_TYPES } from '@ai-office/shared';

// ─── Send message ────────────────────────────────────────

export async function sendMessage(data: {
  readonly projectId: string;
  readonly content: string;
  readonly channel: 'general' | 'direct';
  readonly targetAgentId?: string;
  readonly metadata?: Record<string, unknown>;
}) {
  // Validate project exists
  const [project] = await db
    .select({ id: projects.id })
    .from(projects)
    .where(and(eq(projects.id, data.projectId), sql`${projects.deletedAt} IS NULL`))
    .limit(1);

  if (!project) {
    throw new AppError(ERROR_CODES.PROJECT_NOT_FOUND, 'Project not found', 404);
  }

  // Direct channel requires targetAgentId
  if (data.channel === 'direct' && !data.targetAgentId) {
    throw new AppError(
      ERROR_CODES.VALIDATION_ERROR,
      'targetAgentId is required for direct channel',
      400,
    );
  }

  // Validate targetAgentId if provided
  if (data.targetAgentId) {
    const [agent] = await db
      .select({ id: agents.id, status: agents.status })
      .from(agents)
      .where(eq(agents.id, data.targetAgentId))
      .limit(1);

    if (!agent) {
      throw new AppError(ERROR_CODES.AGENT_NOT_FOUND, 'Target agent not found', 404);
    }
    if (agent.status === 'offline') {
      throw new AppError(ERROR_CODES.VALIDATION_ERROR, 'Target agent is offline', 400);
    }
  }

  const [message] = await db
    .insert(chatMessages)
    .values({
      projectId: data.projectId,
      senderType: SENDER_TYPES.USER,
      channel: data.channel,
      content: data.content,
      targetAgentId: data.targetAgentId ?? null,
      metadata: data.metadata ?? null,
    })
    .returning();

  await broadcastEvent(WS_EVENTS.CHAT_NEW_MESSAGE, message);
  return message;
}

// ─── Get messages (cursor-based pagination) ──────────────

export async function getMessages(
  projectId: string,
  cursor?: string,
  limit = 50,
  direction: 'backward' | 'forward' = 'backward',
) {
  // If cursor provided, look up its createdAt for composite sort
  let cursorCreatedAt: Date | null = null;
  if (cursor) {
    const [cursorMsg] = await db
      .select({ createdAt: chatMessages.createdAt })
      .from(chatMessages)
      .where(eq(chatMessages.id, cursor))
      .limit(1);
    if (cursorMsg) {
      cursorCreatedAt = cursorMsg.createdAt;
    }
  }

  // Build query based on direction
  const conditions = [eq(chatMessages.projectId, projectId)];

  if (cursorCreatedAt !== null && cursor) {
    if (direction === 'backward') {
      // Older messages: (createdAt, id) < (cursorCreatedAt, cursorId)
      conditions.push(
        sql`(${chatMessages.createdAt}, ${chatMessages.id}) < (${cursorCreatedAt}, ${cursor})`,
      );
    } else {
      // Newer messages: (createdAt, id) > (cursorCreatedAt, cursorId)
      conditions.push(
        sql`(${chatMessages.createdAt}, ${chatMessages.id}) > (${cursorCreatedAt}, ${cursor})`,
      );
    }
  }

  const orderBy =
    direction === 'backward'
      ? [desc(chatMessages.createdAt), desc(chatMessages.id)]
      : [asc(chatMessages.createdAt), asc(chatMessages.id)];

  // Fetch limit+1 to check hasMore
  const rows = await db
    .select()
    .from(chatMessages)
    .where(and(...conditions))
    .orderBy(...orderBy)
    .limit(limit + 1);

  const hasMore = rows.length > limit;
  const data = hasMore ? rows.slice(0, limit) : rows;

  // Determine nextCursor, hasPrev, hasNext
  const lastItem = data[data.length - 1];
  const nextCursor = hasMore && lastItem ? lastItem.id : null;

  return {
    data,
    meta: {
      nextCursor,
      hasPrev: direction === 'backward' ? !!cursor : hasMore,
      hasNext: direction === 'backward' ? hasMore : !!cursor,
    },
  };
}

// ─── Get direct messages ─────────────────────────────────

export async function getDirectMessages(
  projectId: string,
  agentId: string,
  cursor?: string,
  limit = 50,
) {
  let cursorCreatedAt: Date | null = null;
  if (cursor) {
    const [cursorMsg] = await db
      .select({ createdAt: chatMessages.createdAt })
      .from(chatMessages)
      .where(eq(chatMessages.id, cursor))
      .limit(1);
    if (cursorMsg) {
      cursorCreatedAt = cursorMsg.createdAt;
    }
  }

  const conditions = [
    eq(chatMessages.projectId, projectId),
    eq(chatMessages.channel, 'direct'),
    // Direct messages involving this agent (sent by agent or targeted at agent)
    sql`(${chatMessages.agentId} = ${agentId} OR ${chatMessages.targetAgentId} = ${agentId})`,
  ];

  if (cursorCreatedAt !== null && cursor) {
    conditions.push(
      sql`(${chatMessages.createdAt}, ${chatMessages.id}) < (${cursorCreatedAt}, ${cursor})`,
    );
  }

  const rows = await db
    .select()
    .from(chatMessages)
    .where(and(...conditions))
    .orderBy(desc(chatMessages.createdAt), desc(chatMessages.id))
    .limit(limit + 1);

  const hasMore = rows.length > limit;
  const data = hasMore ? rows.slice(0, limit) : rows;
  const lastItem = data[data.length - 1];

  return {
    data,
    meta: {
      nextCursor: hasMore && lastItem ? lastItem.id : null,
      hasPrev: !!cursor,
      hasNext: hasMore,
    },
  };
}

// ─── Search messages (pg_trgm ILIKE) ─────────────────────

export async function searchMessages(projectId: string, query: string, limit = 20) {
  // ILIKE search with surrounding context (1 message before/after each match)
  const matches = await db
    .select()
    .from(chatMessages)
    .where(and(eq(chatMessages.projectId, projectId), sql`${chatMessages.content} ILIKE ${'%' + query + '%'}`))
    .orderBy(desc(chatMessages.createdAt))
    .limit(limit);

  return matches;
}

// ─── Delete single message (soft-replace for user messages) ──

export async function deleteMessage(id: string) {
  const [message] = await db
    .select()
    .from(chatMessages)
    .where(eq(chatMessages.id, id))
    .limit(1);

  if (!message) {
    throw new AppError(ERROR_CODES.NOT_FOUND, 'Message not found', 404);
  }

  if (message.senderType !== SENDER_TYPES.USER) {
    throw new AppError(
      ERROR_CODES.VALIDATION_ERROR,
      'Only user messages can be deleted',
      400,
    );
  }

  // Soft-replace content
  const [updated] = await db
    .update(chatMessages)
    .set({ content: '[Deleted message]' })
    .where(eq(chatMessages.id, id))
    .returning();

  await broadcastEvent(WS_EVENTS.CHAT_MESSAGE_DELETED, {
    id,
    projectId: message.projectId,
  });

  return updated;
}

// ─── Delete all messages in project (hard delete) ────────

export async function deleteAllMessages(projectId: string) {
  const result = await db
    .delete(chatMessages)
    .where(eq(chatMessages.projectId, projectId));

  return { projectId, deleted: true };
}
