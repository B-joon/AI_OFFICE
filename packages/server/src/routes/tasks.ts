// Task CRUD routes (#45) + Feedback API (#49)
import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import { successResponse } from '../plugins/response.js';
import {
  createTask,
  getTasks,
  getTaskById,
  updateTask,
  deleteTask,
  getTaskEvents,
} from '../services/task.js';
import { transitionTask, delegateTask } from '../services/task-state-machine.js';
import { broadcastEvent } from '../ws/event-emitter.js';
import { db } from '../db/index.js';
import { taskEvents } from '../db/schema.js';
import { WS_EVENTS, TASK_STATUS, TASK_EVENT_TYPES } from '@ai-office/shared';
import { AppError, ERROR_CODES } from '../lib/errors.js';

// ─── Zod schemas ────────────────────────────────────────

const createTaskSchema = z.object({
  projectId: z.string().uuid(),
  title: z.string().min(1).max(500),
  description: z.string().max(10000).optional(),
  assignedAgentId: z.string().uuid().optional(),
  parentTaskId: z.string().uuid().optional(),
  priority: z.number().int().min(1).max(4).optional(),
  complexity: z.enum(['simple', 'moderate', 'complex']).optional(),
});

const patchTaskSchema = z.object({
  title: z.string().min(1).max(500).optional(),
  description: z.string().max(10000).optional(),
  status: z
    .enum(['pending', 'assigned', 'in_progress', 'review', 'completed', 'failed'])
    .optional(),
  assignedAgentId: z.string().uuid().nullable().optional(),
  priority: z.number().int().min(1).max(4).optional(),
  complexity: z.enum(['simple', 'moderate', 'complex']).optional(),
});

const rejectSchema = z.object({
  feedback: z.string().min(1).max(5000),
});

const delegateSchema = z.object({
  toAgentId: z.string().uuid(),
  reason: z.string().max(2000).optional(),
});

// ─── Route plugin ───────────────────────────────────────

async function taskRoutes(app: FastifyInstance): Promise<void> {
  // POST /api/tasks — create task with subtask depth validation
  app.post('/api/tasks', async (request) => {
    const body = createTaskSchema.parse(request.body);
    const task = await createTask(body);
    return successResponse(task);
  });

  // GET /api/tasks — offset-based pagination with filters
  app.get<{
    Querystring: {
      projectId?: string;
      status?: string;
      page?: string;
      limit?: string;
    };
  }>('/api/tasks', async (request) => {
    const { projectId, status } = request.query;
    const page = Math.max(1, parseInt(request.query.page ?? '1', 10) || 1);
    const limit = Math.min(100, Math.max(1, parseInt(request.query.limit ?? '20', 10) || 20));

    const result = await getTasks({ projectId, status, page, limit });
    return successResponse(result.tasks, {
      total: result.total,
      page: result.page,
      limit: result.limit,
    });
  });

  // GET /api/tasks/:id — single task with subtasks + events
  app.get<{ Params: { id: string } }>('/api/tasks/:id', async (request) => {
    const task = await getTaskById(request.params.id);
    return successResponse(task);
  });

  // PATCH /api/tasks/:id — update task (state validation deferred to #46)
  app.patch<{ Params: { id: string } }>('/api/tasks/:id', async (request) => {
    const body = patchTaskSchema.parse(request.body);
    const updated = await updateTask(request.params.id, body);
    return successResponse(updated);
  });

  // DELETE /api/tasks/:id — cascade delete subtasks
  app.delete<{ Params: { id: string } }>('/api/tasks/:id', async (request) => {
    const result = await deleteTask(request.params.id);
    return successResponse(result);
  });

  // GET /api/tasks/:id/events — task_events timeline
  app.get<{ Params: { id: string }; Querystring: { page?: string; limit?: string } }>(
    '/api/tasks/:id/events',
    async (request) => {
      const page = Math.max(1, parseInt(request.query.page ?? '1', 10) || 1);
      const limit = Math.min(100, Math.max(1, parseInt(request.query.limit ?? '20', 10) || 20));
      const result = await getTaskEvents(request.params.id, page, limit);
      return successResponse(result.events, {
        total: result.total,
        page: result.page,
        limit: result.limit,
      });
    },
  );

  // ─── Feedback API (#49) ─────────────────────────────────

  // POST /api/tasks/:id/approve — approve task (review→completed) + skill event
  app.post<{ Params: { id: string } }>(
    '/api/tasks/:id/approve',
    async (request) => {
      const { id } = request.params;

      // Verify task is in review status
      const task = await getTaskById(id);
      if (task.status !== TASK_STATUS.REVIEW) {
        throw new AppError(
          ERROR_CODES.TASK_STATE_INVALID,
          `Task must be in review status to approve, current: ${task.status}`,
          422,
        );
      }

      // Transition review → completed
      const updated = await transitionTask(id, TASK_STATUS.COMPLETED, {
        context: 'approved',
        data: { approvedBy: 'user' },
      });

      // Record approved event (for skill growth trigger)
      await db.insert(taskEvents).values({
        taskId: id,
        eventType: TASK_EVENT_TYPES.APPROVED,
        agentId: task.assignedAgentId,
        data: {
          approvedBy: 'user',
          complexity: task.complexity,
        },
      });

      await broadcastEvent(WS_EVENTS.TASK_APPROVED, {
        taskId: id,
        agentId: task.assignedAgentId,
        complexity: task.complexity,
      });

      return successResponse(updated);
    },
  );

  // POST /api/tasks/:id/reject — reject task (review→in_progress) + feedback
  app.post<{ Params: { id: string } }>(
    '/api/tasks/:id/reject',
    async (request) => {
      const { id } = request.params;
      const { feedback } = rejectSchema.parse(request.body);

      // Verify task is in review status
      const task = await getTaskById(id);
      if (task.status !== TASK_STATUS.REVIEW) {
        throw new AppError(
          ERROR_CODES.TASK_STATE_INVALID,
          `Task must be in review status to reject, current: ${task.status}`,
          422,
        );
      }

      // Transition review → in_progress (feedback/revision)
      const updated = await transitionTask(id, TASK_STATUS.IN_PROGRESS, {
        data: { feedback, rejectedBy: 'user' },
      });

      // Record rejected event
      await db.insert(taskEvents).values({
        taskId: id,
        eventType: TASK_EVENT_TYPES.REJECTED,
        agentId: task.assignedAgentId,
        data: { feedback, rejectedBy: 'user' },
      });

      await broadcastEvent(WS_EVENTS.TASK_REJECTED, {
        taskId: id,
        agentId: task.assignedAgentId,
        feedback,
      });

      return successResponse(updated);
    },
  );

  // POST /api/tasks/:id/delegate — delegate task to another agent
  app.post<{ Params: { id: string } }>(
    '/api/tasks/:id/delegate',
    async (request) => {
      const { id } = request.params;
      const { toAgentId, reason } = delegateSchema.parse(request.body);
      const updated = await delegateTask(id, toAgentId, reason);
      return successResponse(updated);
    },
  );
}

export default taskRoutes;
