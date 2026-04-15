/**
 * Integration tests — Resource CRUD (#60)
 * Tests: Agents, Projects, Tasks CRUD via Fastify inject
 */
import { describe, it, expect, afterAll } from 'vitest';
import { closeApp, authInject, parseBody, createTeamForProject } from './helpers.js';

afterAll(async () => {
  await closeApp();
});

// Track created IDs for cleanup
const createdAgentIds: string[] = [];
const createdProjectIds: string[] = [];
const createdTaskIds: string[] = [];

afterAll(async () => {
  // Cleanup in reverse dependency order: tasks → projects → agents
  for (const id of createdTaskIds) {
    await authInject({ method: 'DELETE', url: `/api/tasks/${id}` });
  }
  for (const id of createdProjectIds) {
    await authInject({ method: 'DELETE', url: `/api/projects/${id}` });
  }
  for (const id of createdAgentIds) {
    await authInject({ method: 'DELETE', url: `/api/agents/${id}` });
  }
});

describe('Agent CRUD', () => {
  let agentId: string;

  it('POST /api/agents — creates an agent', async () => {
    const res = await authInject({
      method: 'POST',
      url: '/api/agents',
      payload: {
        name: 'IntegrationTestDev',
        role: 'developer',
        personality: 'A test developer agent',
      },
    });

    expect(res.statusCode).toBe(200);
    const body = parseBody<{ id: string; name: string; role: string }>(res);
    expect(body.success).toBe(true);
    expect(body.data?.name).toBe('IntegrationTestDev');
    expect(body.data?.role).toBe('developer');
    agentId = body.data!.id;
    createdAgentIds.push(agentId);
  });

  it('GET /api/agents — lists agents', async () => {
    const res = await authInject({
      method: 'GET',
      url: '/api/agents',
    });

    expect(res.statusCode).toBe(200);
    const body = parseBody<Array<{ id: string }>>(res);
    expect(body.success).toBe(true);
    expect(Array.isArray(body.data)).toBe(true);
    expect(body.data!.some((a) => a.id === agentId)).toBe(true);
  });

  it('GET /api/agents/:id — gets single agent with skills', async () => {
    const res = await authInject({
      method: 'GET',
      url: `/api/agents/${agentId}`,
    });

    expect(res.statusCode).toBe(200);
    const body = parseBody<{ id: string; name: string; skills: unknown[] }>(res);
    expect(body.success).toBe(true);
    expect(body.data?.id).toBe(agentId);
    expect(body.data?.name).toBe('IntegrationTestDev');
  });

  it('PATCH /api/agents/:id — updates agent', async () => {
    const res = await authInject({
      method: 'PATCH',
      url: `/api/agents/${agentId}`,
      payload: { name: 'IntegrationTestDevUpdated' },
    });

    expect(res.statusCode).toBe(200);
    const body = parseBody<{ name: string }>(res);
    expect(body.success).toBe(true);
    expect(body.data?.name).toBe('IntegrationTestDevUpdated');
  });

  it('PATCH /api/agents/:id — allows idle↔offline status change', async () => {
    const res = await authInject({
      method: 'PATCH',
      url: `/api/agents/${agentId}`,
      payload: { status: 'offline' },
    });

    expect(res.statusCode).toBe(200);
    const body = parseBody<{ status: string }>(res);
    expect(body.data?.status).toBe('offline');

    // Restore to idle
    await authInject({
      method: 'PATCH',
      url: `/api/agents/${agentId}`,
      payload: { status: 'idle' },
    });
  });

  it('GET /api/agents?role=developer — filters by role', async () => {
    const res = await authInject({
      method: 'GET',
      url: '/api/agents?role=developer',
    });

    expect(res.statusCode).toBe(200);
    const body = parseBody<Array<{ role: string }>>(res);
    expect(body.data!.every((a) => a.role === 'developer')).toBe(true);
  });

  it('GET /api/agents/:id — returns 404 for non-existent agent', async () => {
    const res = await authInject({
      method: 'GET',
      url: '/api/agents/00000000-0000-4000-a000-000000000999',
    });

    expect(res.statusCode).toBe(404);
  });
});

describe('Project CRUD', () => {
  let projectId: string;

  it('POST /api/projects — creates a project', async () => {
    const res = await authInject({
      method: 'POST',
      url: '/api/projects',
      payload: {
        name: 'IntegrationTestProject',
        description: 'A test project for integration testing',
      },
    });

    expect(res.statusCode).toBe(200);
    const body = parseBody<{ id: string; name: string; status: string }>(res);
    expect(body.success).toBe(true);
    expect(body.data?.name).toBe('IntegrationTestProject');
    expect(body.data?.status).toBe('planning');
    projectId = body.data!.id;
    createdProjectIds.push(projectId);
  });

  it('GET /api/projects — lists projects', async () => {
    const res = await authInject({
      method: 'GET',
      url: '/api/projects',
    });

    expect(res.statusCode).toBe(200);
    const body = parseBody<Array<{ id: string }>>(res);
    expect(body.success).toBe(true);
    expect(body.data!.some((p) => p.id === projectId)).toBe(true);
  });

  it('GET /api/projects/:id — gets project with teams and tasks', async () => {
    const res = await authInject({
      method: 'GET',
      url: `/api/projects/${projectId}`,
    });

    expect(res.statusCode).toBe(200);
    const body = parseBody<{ id: string; teams: unknown[]; tasks: unknown[] }>(res);
    expect(body.success).toBe(true);
    expect(body.data?.id).toBe(projectId);
  });

  it('PATCH /api/projects/:id — updates project name', async () => {
    const res = await authInject({
      method: 'PATCH',
      url: `/api/projects/${projectId}`,
      payload: { name: 'IntegrationTestProjectUpdated' },
    });

    expect(res.statusCode).toBe(200);
    const body = parseBody<{ name: string }>(res);
    expect(body.data?.name).toBe('IntegrationTestProjectUpdated');
  });

  it('PATCH /api/projects/:id — transitions project status', async () => {
    // planning → active requires at least 1 team
    await createTeamForProject(projectId);

    const res = await authInject({
      method: 'PATCH',
      url: `/api/projects/${projectId}`,
      payload: { status: 'active' },
    });

    expect(res.statusCode).toBe(200);
    const body = parseBody<{ status: string }>(res);
    expect(body.data?.status).toBe('active');
  });

  it('DELETE /api/projects/:id — soft deletes project', async () => {
    const res = await authInject({
      method: 'DELETE',
      url: `/api/projects/${projectId}`,
    });

    expect(res.statusCode).toBe(200);

    // Verify not in list
    const listRes = await authInject({ method: 'GET', url: '/api/projects' });
    const listBody = parseBody<Array<{ id: string }>>(listRes);
    expect(listBody.data!.some((p) => p.id === projectId)).toBe(false);
  });

  it('PATCH /api/projects/:id — restores soft-deleted project', async () => {
    const res = await authInject({
      method: 'PATCH',
      url: `/api/projects/${projectId}`,
      payload: { restore: true },
    });

    expect(res.statusCode).toBe(200);

    // Verify back in list
    const listRes = await authInject({ method: 'GET', url: '/api/projects' });
    const listBody = parseBody<Array<{ id: string }>>(listRes);
    expect(listBody.data!.some((p) => p.id === projectId)).toBe(true);
  });
});

describe('Task CRUD', () => {
  let projectId: string;
  let taskId: string;

  it('setup: create project for tasks', async () => {
    const res = await authInject({
      method: 'POST',
      url: '/api/projects',
      payload: { name: 'TaskTestProject', description: 'For task tests' },
    });
    projectId = parseBody<{ id: string }>(res).data!.id;
    createdProjectIds.push(projectId);
  });

  it('POST /api/tasks — creates a task', async () => {
    const res = await authInject({
      method: 'POST',
      url: '/api/tasks',
      payload: {
        projectId,
        title: 'IntegrationTestTask',
        description: 'A task for integration testing',
        priority: 2,
      },
    });

    expect(res.statusCode).toBe(200);
    const body = parseBody<{ id: string; title: string; status: string; priority: number }>(res);
    expect(body.success).toBe(true);
    expect(body.data?.title).toBe('IntegrationTestTask');
    expect(body.data?.status).toBe('pending');
    expect(body.data?.priority).toBe(2);
    taskId = body.data!.id;
    createdTaskIds.push(taskId);
  });

  it('GET /api/tasks — lists tasks with pagination', async () => {
    const res = await authInject({
      method: 'GET',
      url: `/api/tasks?projectId=${projectId}`,
    });

    expect(res.statusCode).toBe(200);
    const body = parseBody<Array<{ id: string }>>(res);
    expect(body.success).toBe(true);
    expect(body.meta).toHaveProperty('total');
    expect(body.data!.some((t) => t.id === taskId)).toBe(true);
  });

  it('GET /api/tasks/:id — gets task with subtasks and events', async () => {
    const res = await authInject({
      method: 'GET',
      url: `/api/tasks/${taskId}`,
    });

    expect(res.statusCode).toBe(200);
    const body = parseBody<{ id: string; subtasks: unknown[]; events: unknown[] }>(res);
    expect(body.success).toBe(true);
    expect(body.data?.id).toBe(taskId);
  });

  it('PATCH /api/tasks/:id — updates task', async () => {
    const res = await authInject({
      method: 'PATCH',
      url: `/api/tasks/${taskId}`,
      payload: { title: 'UpdatedTask', priority: 1 },
    });

    expect(res.statusCode).toBe(200);
    const body = parseBody<{ title: string; priority: number }>(res);
    expect(body.data?.title).toBe('UpdatedTask');
    expect(body.data?.priority).toBe(1);
  });

  it('POST /api/tasks — creates subtask', async () => {
    const res = await authInject({
      method: 'POST',
      url: '/api/tasks',
      payload: {
        projectId,
        title: 'SubTask',
        description: 'A subtask',
        parentTaskId: taskId,
      },
    });

    expect(res.statusCode).toBe(200);
    const body = parseBody<{ id: string; parentTaskId: string; depth: number }>(res);
    expect(body.data?.parentTaskId).toBe(taskId);
    expect(body.data?.depth).toBe(1);
    createdTaskIds.push(body.data!.id);
  });

  it('DELETE /api/tasks/:id — deletes task', async () => {
    const res = await authInject({
      method: 'DELETE',
      url: `/api/tasks/${taskId}`,
    });

    expect(res.statusCode).toBe(200);
    // Remove from cleanup list since it's already deleted
    const idx = createdTaskIds.indexOf(taskId);
    if (idx >= 0) createdTaskIds.splice(idx, 1);
  });
});
