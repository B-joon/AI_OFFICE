// Chat API routes (#39, #40) — message CRUD + auto-routing chat flow
import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import { successResponse } from '../plugins/response.js';
import { AppError, ERROR_CODES } from '../lib/errors.js';
import {
  sendMessage,
  getMessages,
  getDirectMessages,
  searchMessages,
  deleteMessage,
  deleteAllMessages,
} from '../services/chat.js';
import { handleChatMessage, confirmRouting } from '../services/chat-flow.js';

// ─── Zod schemas ────────────────────────────────────────

const sendMessageSchema = z.object({
  projectId: z.string().uuid(),
  content: z.string().min(1).max(10_000),
  channel: z.enum(['general', 'direct']),
  targetAgentId: z.string().uuid().optional(),
  metadata: z
    .object({
      mentionedAgentIds: z.array(z.string().uuid()).optional(),
      fileRefs: z.array(z.string()).optional(),
      routedFrom: z.string().optional(),
      taskId: z.string().uuid().optional(),
      meetingId: z.string().uuid().optional(),
    })
    .partial()
    .optional(),
});

// ─── Route plugin ───────────────────────────────────────

async function chatRoutes(app: FastifyInstance): Promise<void> {
  // POST /api/chat/send — send message with auto-routing flow (#40)
  app.post('/api/chat/send', async (request) => {
    const body = sendMessageSchema.parse(request.body);
    const result = await handleChatMessage({
      projectId: body.projectId,
      content: body.content,
      channel: body.channel,
      targetAgentId: body.targetAgentId,
      metadata: body.metadata,
      stream: true,
    });
    return successResponse(result);
  });

  // POST /api/chat/confirm-routing — confirm 0.7~0.9 confidence routing
  app.post('/api/chat/confirm-routing', async (request) => {
    const body = z.object({
      projectId: z.string().uuid(),
      agentId: z.string().uuid(),
      originalContent: z.string().max(10_000).default(''),
    }).parse(request.body);

    const result = await confirmRouting(
      body.projectId,
      body.agentId,
      body.originalContent,
    );
    return successResponse(result);
  });

  // GET /api/chat/:projectId — cursor-based message history
  app.get<{
    Params: { projectId: string };
    Querystring: { cursor?: string; limit?: string; direction?: string };
  }>('/api/chat/:projectId', async (request) => {
    const { projectId } = request.params;
    const cursor = request.query.cursor;
    const limit = Math.min(100, Math.max(1, parseInt(request.query.limit ?? '50', 10) || 50));
    const direction =
      request.query.direction === 'forward' ? ('forward' as const) : ('backward' as const);

    const result = await getMessages(projectId, cursor, limit, direction);
    return successResponse(result.data, result.meta);
  });

  // GET /api/chat/:projectId/messages/:agentId — direct chat history
  app.get<{
    Params: { projectId: string; agentId: string };
    Querystring: { cursor?: string; limit?: string };
  }>('/api/chat/:projectId/messages/:agentId', async (request) => {
    const { projectId, agentId } = request.params;
    const cursor = request.query.cursor;
    const limit = Math.min(100, Math.max(1, parseInt(request.query.limit ?? '50', 10) || 50));

    const result = await getDirectMessages(projectId, agentId, cursor, limit);
    return successResponse(result.data, result.meta);
  });

  // GET /api/chat/:projectId/search — pg_trgm ILIKE search
  app.get<{
    Params: { projectId: string };
    Querystring: { q?: string; limit?: string };
  }>('/api/chat/:projectId/search', async (request) => {
    const { projectId } = request.params;
    const q = request.query.q;

    if (!q || q.trim().length === 0) {
      throw new AppError(ERROR_CODES.VALIDATION_ERROR, 'Search query (q) is required', 400);
    }

    const limit = Math.min(50, Math.max(1, parseInt(request.query.limit ?? '20', 10) || 20));
    const results = await searchMessages(projectId, q.trim(), limit);
    return successResponse(results);
  });

  // DELETE /api/chat/messages/:id — soft-replace user message content
  app.delete<{ Params: { id: string } }>('/api/chat/messages/:id', async (request) => {
    const updated = await deleteMessage(request.params.id);
    return successResponse(updated);
  });

  // DELETE /api/chat/:projectId — full hard delete (requires ?confirm=true)
  app.delete<{ Params: { projectId: string }; Querystring: { confirm?: string } }>(
    '/api/chat/:projectId',
    async (request) => {
      if (request.query.confirm !== 'true') {
        throw new AppError(
          ERROR_CODES.VALIDATION_ERROR,
          'Add ?confirm=true to confirm deletion of all messages',
          400,
        );
      }

      const result = await deleteAllMessages(request.params.projectId);
      return successResponse(result);
    },
  );
}

export default chatRoutes;
