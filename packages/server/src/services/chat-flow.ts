// Auto-Routing Chat Flow (#40) — End-to-End message routing + agent LLM response
// Entry point for both Auto-Route (general) and Direct Chat (direct) flows
import { eq, sql, desc, and } from 'drizzle-orm';
import { db } from '../db/index.js';
import { agents, chatMessages, tasks, projectFiles } from '../db/schema.js';
import { AppError, ERROR_CODES } from '../lib/errors.js';
import { broadcastEvent } from '../ws/event-emitter.js';
import { WS_EVENTS, SENDER_TYPES, AGENT_STATUS } from '@ai-office/shared';
import { routeMessage, type RoutingOutcome } from './secretary-router.js';
import { getAgentById } from './agent.js';
import { buildSystemPrompt, trimConversationHistory } from './prompt-builder.js';
import { callLlm } from './llm.js';
import { callLlmStream } from './llm-stream.js';

// ─── Types ──────────────────────────────────────────────

export interface ChatFlowOptions {
  readonly projectId: string;
  readonly content: string;
  readonly channel: 'general' | 'direct';
  readonly targetAgentId?: string;
  readonly metadata?: Record<string, unknown>;
  readonly stream?: boolean;
}

export interface ChatFlowResult {
  readonly userMessage: {
    readonly id: string;
    readonly projectId: string;
    readonly content: string;
  };
  readonly routing?: RoutingOutcome;
  readonly agentResponse?: {
    readonly id: string;
    readonly agentId: string;
    readonly agentName: string;
    readonly content: string;
  };
}

// ─── Constants ──────────────────────────────────────────

const CONVERSATION_WINDOW = 50; // sliding window for conversation history
const MAX_FILE_CONTENT_CHARS = 50_000; // max chars for file context

// ─── Helpers: fetch conversation history ─────────────────

async function getConversationHistory(
  projectId: string,
  channel: 'general' | 'direct',
  agentId?: string,
): Promise<ReadonlyArray<{ readonly role: string; readonly content: string }>> {
  const conditions = [eq(chatMessages.projectId, projectId)];

  if (channel === 'direct' && agentId) {
    conditions.push(
      eq(chatMessages.channel, 'direct'),
      sql`(${chatMessages.agentId} = ${agentId} OR ${chatMessages.targetAgentId} = ${agentId})`,
    );
  } else {
    conditions.push(eq(chatMessages.channel, 'general'));
  }

  const messages = await db
    .select({
      senderType: chatMessages.senderType,
      agentId: chatMessages.agentId,
      content: chatMessages.content,
    })
    .from(chatMessages)
    .where(and(...conditions))
    .orderBy(desc(chatMessages.createdAt))
    .limit(CONVERSATION_WINDOW);

  // Reverse to chronological order and map to LLM message format
  return messages.reverse().map((m) => ({
    role: m.senderType === SENDER_TYPES.USER ? 'user' : 'assistant',
    content: m.content,
  }));
}

// ─── Helpers: fetch project files for context ────────────

async function getProjectFileContext(projectId: string, taskDescription?: string | null): Promise<
  ReadonlyArray<{ readonly filename: string; readonly content?: string }>
> {
  const files = await db
    .select({
      id: projectFiles.id,
      filename: projectFiles.filename,
      filepath: projectFiles.filepath,
      mimeType: projectFiles.mimeType,
      sizeBytes: projectFiles.sizeBytes,
      metadata: projectFiles.metadata,
    })
    .from(projectFiles)
    .where(eq(projectFiles.projectId, projectId))
    .limit(20);

  if (files.length === 0) return [];

  // Prioritize files mentioned in task description
  const sortedFiles = taskDescription
    ? [...files].sort((a, b) => {
        const aInTask = taskDescription.includes(a.filename) ? 0 : 1;
        const bInTask = taskDescription.includes(b.filename) ? 0 : 1;
        return aInTask - bInTask;
      })
    : files;

  // Include extracted text from metadata for text-based files
  return sortedFiles.map((f) => {
    const meta = f.metadata as { extractedText?: string } | null;
    const extractedText = meta?.extractedText;
    if (extractedText && extractedText.length <= MAX_FILE_CONTENT_CHARS) {
      return { filename: f.filename, content: extractedText };
    }
    if (extractedText && extractedText.length > MAX_FILE_CONTENT_CHARS) {
      return {
        filename: f.filename,
        content: extractedText.slice(0, MAX_FILE_CONTENT_CHARS) + '\n[truncated]',
      };
    }
    return { filename: f.filename };
  });
}

// ─── Helpers: get current task info for agent ────────────

async function getAgentCurrentTask(agentId: string): Promise<{
  readonly title: string;
  readonly description: string | null;
} | null> {
  const [task] = await db
    .select({ title: tasks.title, description: tasks.description })
    .from(tasks)
    .where(
      and(
        eq(tasks.assignedAgentId, agentId),
        sql`${tasks.status} IN ('assigned', 'in_progress')`,
      ),
    )
    .limit(1);

  return task ?? null;
}

// ─── Helpers: agent status transitions ──────────────────

async function setAgentWorking(agentId: string): Promise<void> {
  await db
    .update(agents)
    .set({ status: AGENT_STATUS.WORKING })
    .where(eq(agents.id, agentId));

  await broadcastEvent(WS_EVENTS.AGENT_STATUS_CHANGED, {
    id: agentId,
    status: AGENT_STATUS.WORKING,
    reason: 'chat_response',
  });
}

async function setAgentIdle(agentId: string): Promise<void> {
  await db
    .update(agents)
    .set({ status: AGENT_STATUS.IDLE })
    .where(eq(agents.id, agentId));

  await broadcastEvent(WS_EVENTS.AGENT_STATUS_CHANGED, {
    id: agentId,
    status: AGENT_STATUS.IDLE,
    reason: 'chat_response_complete',
  });
}

// ─── Helpers: save agent response to chat_messages ───────

async function saveAgentResponse(
  projectId: string,
  agentId: string,
  content: string,
  channel: 'general' | 'direct',
  targetAgentId?: string,
  metadata?: Record<string, unknown>,
) {
  const [message] = await db
    .insert(chatMessages)
    .values({
      projectId,
      agentId,
      senderType: SENDER_TYPES.AGENT,
      channel,
      content,
      targetAgentId: channel === 'direct' ? null : undefined,
      metadata: metadata ?? null,
    })
    .returning();

  await broadcastEvent(WS_EVENTS.CHAT_NEW_MESSAGE, message);
  return message;
}

// ─── Core: agent LLM call with context ──────────────────

async function callAgentWithContext(options: {
  readonly projectId: string;
  readonly agentId: string;
  readonly channel: 'general' | 'direct';
  readonly stream: boolean;
  readonly routingReason?: string;
}): Promise<string> {
  const { projectId, agentId, channel, stream, routingReason } = options;

  // Fetch agent details
  const agent = await getAgentById(agentId);

  // Build context in parallel
  const [conversationHistory, fileContext, currentTask] = await Promise.all([
    getConversationHistory(projectId, channel, agentId),
    getProjectFileContext(projectId),
    getAgentCurrentTask(agentId),
  ]);

  // Build system prompt (3-layer) with chat mode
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
    task: currentTask ?? undefined,
    project: { name: projectId, description: null }, // Will be enriched below
    files: fileContext,
    mode: 'chat',
  });

  // Trim conversation history to fit token budget
  const trimmedHistory = trimConversationHistory(
    conversationHistory as Array<{ role: string; content: string }>,
    promptResult.maxConversationTokens,
    promptResult.maxMessages,
  );

  // Build messages array: system + history
  const messages: Array<{ role: string; content: string }> = [
    { role: 'system', content: promptResult.systemPrompt },
    ...trimmedHistory,
  ];

  const model = agent.llmModel ?? 'claude-haiku';

  // Use streaming for chat responses
  if (stream) {
    const result = await callLlmStream({
      model,
      messages,
      maxTokens: 2048,
      temperature: 0.7,
      projectId,
      agentId,
      scope: 'runtime',
      priority: 2,
    });
    return result.content;
  }

  // Non-streaming fallback
  const result = await callLlm({
    model,
    messages,
    maxTokens: 2048,
    temperature: 0.7,
    agentId,
    scope: 'runtime',
    priority: 2,
  });
  return result.content;
}

// ─── Main: handle incoming chat message ──────────────────

/**
 * Process a chat message through the full flow:
 * - Auto-Route: Secretary routing → confidence branching → agent LLM call
 * - Direct Chat: skip routing → direct agent LLM call
 *
 * Agent status: idle → working (LLM start) → idle (response complete)
 */
export async function handleChatMessage(options: ChatFlowOptions): Promise<ChatFlowResult> {
  const {
    projectId,
    content,
    channel,
    targetAgentId,
    metadata,
    stream = true, // Default: streaming ON for chat
  } = options;

  // 1. Save user message
  const [userMessage] = await db
    .insert(chatMessages)
    .values({
      projectId,
      senderType: SENDER_TYPES.USER,
      channel,
      content,
      targetAgentId: targetAgentId ?? null,
      metadata: metadata ?? null,
    })
    .returning();

  await broadcastEvent(WS_EVENTS.CHAT_NEW_MESSAGE, userMessage);

  // 2. Route to agent
  let resolvedAgentId: string | null = null;
  let routingOutcome: RoutingOutcome | undefined;

  if (channel === 'direct' && targetAgentId) {
    // ── Direct Chat flow: skip routing ──
    resolvedAgentId = targetAgentId;
  } else {
    // ── Auto-Route flow: Secretary → confidence branching ──
    routingOutcome = await routeMessage(content, projectId);

    if (routingOutcome.success) {
      const { result } = routingOutcome;

      if (result.requiresConfirmation) {
        // Confidence 0.7~0.9: return routing suggestion, wait for user confirmation
        // System message about routing suggestion
        await saveAgentResponse(
          projectId,
          result.targetAgentId,
          `Routing suggestion: ${result.targetAgentName}. Reason: ${result.reasoning}. Confidence: ${(result.confidence * 100).toFixed(0)}%. Will auto-assign in 30 seconds.`,
          channel,
          undefined,
          { routedFrom: 'secretary', requiresConfirmation: true, ...metadata },
        );

        return {
          userMessage: { id: userMessage.id, projectId, content },
          routing: routingOutcome,
        };
      }

      resolvedAgentId = result.targetAgentId;

      // System message about routing
      const routingMsg = `Routed to ${result.targetAgentName}. (Reason: ${result.reasoning})`;
      await db.insert(chatMessages).values({
        projectId,
        senderType: SENDER_TYPES.SYSTEM,
        channel,
        content: routingMsg,
        metadata: {
          routedFrom: result.method,
          confidence: result.confidence,
          targetAgentId: result.targetAgentId,
        },
      });
    } else {
      // Routing failed — return failure info as system message
      await db.insert(chatMessages).values({
        projectId,
        senderType: SENDER_TYPES.SYSTEM,
        channel,
        content: routingOutcome.message,
        metadata: { routingError: routingOutcome.error },
      });

      return {
        userMessage: { id: userMessage.id, projectId, content },
        routing: routingOutcome,
      };
    }
  }

  // 3. Agent LLM call
  if (!resolvedAgentId) {
    return {
      userMessage: { id: userMessage.id, projectId, content },
      routing: routingOutcome,
    };
  }

  // Verify agent exists and is not offline
  const targetAgent = await getAgentById(resolvedAgentId);
  if (targetAgent.status === 'offline') {
    throw new AppError(
      ERROR_CODES.AGENT_OFFLINE,
      `Agent ${targetAgent.name} is offline`,
      409,
    );
  }

  // idle → working
  const wasIdle = targetAgent.status === 'idle';
  if (wasIdle) {
    await setAgentWorking(resolvedAgentId);
  }

  try {
    // Call agent with full context (3-layer prompt + conversation + files)
    const responseContent = await callAgentWithContext({
      projectId,
      agentId: resolvedAgentId,
      channel,
      stream,
      routingReason: routingOutcome?.success ? routingOutcome.result.reasoning : undefined,
    });

    // Save agent response (for non-streaming; streaming saves via llm-stream.ts flow)
    let agentMsg;
    if (!stream) {
      agentMsg = await saveAgentResponse(
        projectId,
        resolvedAgentId,
        responseContent,
        channel,
        targetAgentId,
        metadata,
      );
    } else {
      // For streaming, the response needs to be saved after streaming completes
      agentMsg = await saveAgentResponse(
        projectId,
        resolvedAgentId,
        responseContent,
        channel,
        targetAgentId,
        metadata,
      );
    }

    // working → idle
    if (wasIdle) {
      await setAgentIdle(resolvedAgentId);
    }

    return {
      userMessage: { id: userMessage.id, projectId, content },
      routing: routingOutcome,
      agentResponse: agentMsg
        ? {
            id: agentMsg.id,
            agentId: resolvedAgentId,
            agentName: targetAgent.name,
            content: responseContent,
          }
        : undefined,
    };
  } catch (error) {
    // Restore agent to idle on error
    if (wasIdle) {
      await setAgentIdle(resolvedAgentId).catch(() => {});
    }
    throw error;
  }
}

// ─── Confirm routing (for 0.7~0.9 confidence cases) ─────

export async function confirmRouting(
  projectId: string,
  agentId: string,
  originalContent: string,
  stream = true,
): Promise<ChatFlowResult> {
  const agent = await getAgentById(agentId);

  if (agent.status === 'offline') {
    throw new AppError(ERROR_CODES.AGENT_OFFLINE, `Agent ${agent.name} is offline`, 409);
  }

  const wasIdle = agent.status === 'idle';
  if (wasIdle) {
    await setAgentWorking(agentId);
  }

  try {
    const responseContent = await callAgentWithContext({
      projectId,
      agentId,
      channel: 'general',
      stream,
    });

    const agentMsg = await saveAgentResponse(
      projectId,
      agentId,
      responseContent,
      'general',
    );

    if (wasIdle) {
      await setAgentIdle(agentId);
    }

    return {
      userMessage: { id: '', projectId, content: originalContent },
      agentResponse: {
        id: agentMsg.id,
        agentId,
        agentName: agent.name,
        content: responseContent,
      },
    };
  } catch (error) {
    if (wasIdle) {
      await setAgentIdle(agentId).catch(() => {});
    }
    throw error;
  }
}
