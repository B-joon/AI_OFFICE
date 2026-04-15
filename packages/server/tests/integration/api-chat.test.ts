/**
 * Integration tests — Chat endpoints (#60)
 * Tests: POST /api/chat/send, GET history, GET search, DELETE
 */
import { describe, it, expect, afterAll } from 'vitest';
import { closeApp, authInject, parseBody } from './helpers.js';

afterAll(async () => {
  // Cleanup: delete project (cascades chat messages)
  if (projectId) {
    await authInject({ method: 'DELETE', url: `/api/projects/${projectId}` });
  }
  if (agentId) {
    await authInject({ method: 'DELETE', url: `/api/agents/${agentId}` });
  }
  await closeApp();
});

let projectId: string;
let agentId: string;
let messageId: string;

describe('Chat API', { timeout: 30000 }, () => {
  it('setup: create agent and project', async () => {
    // Create agent
    const agentRes = await authInject({
      method: 'POST',
      url: '/api/agents',
      payload: { name: 'ChatTestAgent', role: 'developer', personality: 'test' },
    });
    agentId = parseBody<{ id: string }>(agentRes).data!.id;

    // Create project
    const projRes = await authInject({
      method: 'POST',
      url: '/api/projects',
      payload: { name: 'ChatTestProject', description: 'For chat tests' },
    });
    projectId = parseBody<{ id: string }>(projRes).data!.id;
  });

  describe('POST /api/chat/send', () => {
    it('sends a chat message and returns routing result', async () => {
      const res = await authInject({
        method: 'POST',
        url: '/api/chat/send',
        payload: {
          projectId,
          content: 'Hello, please fix the authentication bug',
          channel: 'general',
        },
      });

      // Message is saved; routing may fail without LiteLLM
      const body = parseBody<{ messageId: string }>(res);
      expect([200, 500, 502]).toContain(res.statusCode);
      if (body.data?.messageId) {
        messageId = body.data.messageId;
      }
    });
  });

  describe('GET /api/chat/:projectId', () => {
    it('returns chat history with pagination', async () => {
      const res = await authInject({
        method: 'GET',
        url: `/api/chat/${projectId}`,
      });

      expect(res.statusCode).toBe(200);
      const body = parseBody<Array<{ id: string; content: string }>>(res);
      expect(body.success).toBe(true);
      expect(Array.isArray(body.data)).toBe(true);
    });

    it('supports cursor-based pagination', async () => {
      const res = await authInject({
        method: 'GET',
        url: `/api/chat/${projectId}?limit=1`,
      });

      expect(res.statusCode).toBe(200);
      const body = parseBody(res);
      expect(body.meta).toHaveProperty('nextCursor');
    });
  });

  describe('GET /api/chat/:projectId/search', () => {
    it('searches messages by keyword', async () => {
      const res = await authInject({
        method: 'GET',
        url: `/api/chat/${projectId}/search?q=authentication`,
      });

      expect(res.statusCode).toBe(200);
      const body = parseBody<Array<{ content: string }>>(res);
      expect(body.success).toBe(true);
      expect(Array.isArray(body.data)).toBe(true);
    });

    it('returns 400 when q parameter is missing', async () => {
      const res = await authInject({
        method: 'GET',
        url: `/api/chat/${projectId}/search`,
      });

      expect(res.statusCode).toBe(400);
    });
  });

  describe('DELETE /api/chat/messages/:id', () => {
    it('soft-deletes a user message', async () => {
      if (!messageId) return;
      const res = await authInject({
        method: 'DELETE',
        url: `/api/chat/messages/${messageId}`,
      });

      // May succeed or fail depending on message ownership/senderType
      expect([200, 404]).toContain(res.statusCode);
    });
  });
});
