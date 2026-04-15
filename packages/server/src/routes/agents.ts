// Agent CRUD routes (#35)
import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import { successResponse } from '../plugins/response.js';
import {
  createAgent,
  getAgents,
  getAgentById,
  updateAgent,
  deleteAgent,
  getAgentStats,
  getAgentHistory,
} from '../services/agent.js';

// ─── Zod schemas ────────────────────────────────────────

const createAgentSchema = z.object({
  name: z.string().min(1).max(100),
  role: z
    .enum(['secretary', 'developer', 'designer', 'planner', 'reviewer', 'researcher', 'custom'])
    .optional(),
  personality: z.string().max(2000).optional(),
  skills: z.array(z.string().min(1).max(50)).optional(),
  llmModel: z.string().max(100).optional(),
  characterConfig: z
    .object({
      spriteId: z.string().optional(),
      colorPalette: z.string().optional(),
      accessories: z.array(z.string()).optional(),
    })
    .optional(),
});

const patchAgentSchema = z.object({
  name: z.string().min(1).max(100).optional(),
  personality: z.string().max(2000).optional(),
  llmModel: z.string().max(100).nullable().optional(),
  status: z.enum(['idle', 'offline']).optional(),
  characterConfig: z
    .object({
      spriteId: z.string().optional(),
      colorPalette: z.string().optional(),
      deskId: z.string().optional(),
      accessories: z.array(z.string()).optional(),
    })
    .optional(),
});

// ─── Route plugin ───────────────────────────────────────

async function agentRoutes(app: FastifyInstance): Promise<void> {
  // POST /api/agents — create agent with auto seat assignment
  app.post('/api/agents', async (request) => {
    const body = createAgentSchema.parse(request.body);
    const agent = await createAgent(body);
    return successResponse(agent);
  });

  // GET /api/agents — list agents with optional filters
  app.get<{ Querystring: { status?: string; role?: string } }>(
    '/api/agents',
    async (request) => {
      const { status, role } = request.query;
      const agentList = await getAgents({ status, role });
      return successResponse(agentList);
    },
  );

  // GET /api/agents/:id — single agent with skills + current task
  app.get<{ Params: { id: string } }>('/api/agents/:id', async (request) => {
    const agent = await getAgentById(request.params.id);
    return successResponse(agent);
  });

  // PATCH /api/agents/:id — update agent (only idle↔offline for status)
  app.patch<{ Params: { id: string } }>('/api/agents/:id', async (request) => {
    const body = patchAgentSchema.parse(request.body);
    const updated = await updateAgent(request.params.id, body);
    return successResponse(updated);
  });

  // DELETE /api/agents/:id — delete agent (cascade skills, unassign tasks)
  app.delete<{ Params: { id: string } }>('/api/agents/:id', async (request) => {
    const result = await deleteAgent(request.params.id);
    return successResponse(result);
  });

  // GET /api/agents/:id/stats — computed stats
  app.get<{ Params: { id: string } }>('/api/agents/:id/stats', async (request) => {
    const stats = await getAgentStats(request.params.id);
    return successResponse(stats);
  });

  // GET /api/agents/:id/history — task_events timeline
  app.get<{ Params: { id: string }; Querystring: { page?: string; limit?: string } }>(
    '/api/agents/:id/history',
    async (request) => {
      const page = Math.max(1, parseInt(request.query.page ?? '1', 10) || 1);
      const limit = Math.min(100, Math.max(1, parseInt(request.query.limit ?? '20', 10) || 20));
      const result = await getAgentHistory(request.params.id, page, limit);
      return successResponse(result.events, {
        total: result.total,
        page: result.page,
        limit: result.limit,
      });
    },
  );
}

export default agentRoutes;
