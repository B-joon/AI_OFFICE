// Project CRUD routes (#42)
import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import { successResponse } from '../plugins/response.js';
import {
  createProject,
  getProjects,
  getProjectById,
  updateProject,
  deleteProject,
} from '../services/project.js';

// ─── Zod schemas ────────────────────────────────────────

const createProjectSchema = z.object({
  name: z.string().min(1).max(200),
  description: z.string().max(5000).optional(),
  teamId: z.string().uuid().optional(),
});

const patchProjectSchema = z.object({
  name: z.string().min(1).max(200).optional(),
  description: z.string().max(5000).optional(),
  status: z.enum(['planning', 'active', 'paused', 'completed']).optional(),
  pipelineStep: z.number().int().min(1).max(9).nullable().optional(),
  pipelineStepStatus: z
    .enum(['in_progress', 'pending_approval', 'revision_requested', 'approved'])
    .nullable()
    .optional(),
  restore: z.boolean().optional(),
});

// ─── Route plugin ───────────────────────────────────────

async function projectRoutes(app: FastifyInstance): Promise<void> {
  // POST /api/projects — create new project (status=planning)
  app.post('/api/projects', async (request) => {
    const body = createProjectSchema.parse(request.body);
    const project = await createProject(body);
    return successResponse(project);
  });

  // GET /api/projects — project list (non-deleted, with team/task summary)
  app.get<{ Querystring: { status?: string } }>('/api/projects', async (request) => {
    const { status } = request.query;
    const projectList = await getProjects({ status });
    return successResponse(projectList);
  });

  // GET /api/projects/:id — single project with teams + tasks
  app.get<{ Params: { id: string } }>('/api/projects/:id', async (request) => {
    const project = await getProjectById(request.params.id);
    return successResponse(project);
  });

  // PATCH /api/projects/:id — update project (name, description, status, pipeline, restore)
  app.patch<{ Params: { id: string } }>('/api/projects/:id', async (request) => {
    const body = patchProjectSchema.parse(request.body);
    const updated = await updateProject(request.params.id, body);
    return successResponse(updated);
  });

  // DELETE /api/projects/:id — soft delete
  app.delete<{ Params: { id: string } }>('/api/projects/:id', async (request) => {
    const deleted = await deleteProject(request.params.id);
    return successResponse(deleted);
  });
}

export default projectRoutes;
