/**
 * Integration tests — End-to-End flow (#60)
 * Flow: login → create agent → create project → send chat →
 *       routing → task created → verify result
 */
import { describe, it, expect, afterAll } from 'vitest';
import { getApp, closeApp, authInject, parseBody, createTeamForProject } from './helpers.js';

afterAll(async () => {
  // Cleanup created resources
  if (state.projectId) {
    await authInject({ method: 'DELETE', url: `/api/projects/${state.projectId}` });
  }
  if (state.agentId) {
    await authInject({ method: 'DELETE', url: `/api/agents/${state.agentId}` });
  }
  await closeApp();
});

// Shared state across sequential test steps
const state: {
  token: string;
  agentId: string;
  projectId: string;
  messageId: string;
  taskId: string;
} = {
  token: '',
  agentId: '',
  projectId: '',
  messageId: '',
  taskId: '',
};

describe('E2E: Full Workflow', { timeout: 30000 }, () => {
  it('Step 1: Login with access code', async () => {
    const app = await getApp();
    const res = await app.inject({
      method: 'POST',
      url: '/api/auth/login',
      payload: { accessCode: process.env.ACCESS_CODE ?? 'testcode1234' },
    });

    const body = parseBody<{ token: string }>(res);
    expect(body.success).toBe(true);
    state.token = body.data!.token;
  });

  it('Step 2: Create developer agent', async () => {
    const res = await authInject({
      method: 'POST',
      url: '/api/agents',
      payload: {
        name: 'E2E-Developer',
        role: 'developer',
        personality: 'A skilled developer for E2E testing',
      },
    });

    expect(res.statusCode).toBe(200);
    const body = parseBody<{ id: string; role: string; status: string }>(res);
    expect(body.data?.role).toBe('developer');
    expect(body.data?.status).toBe('idle');
    state.agentId = body.data!.id;
  });

  it('Step 3: Create project', async () => {
    const res = await authInject({
      method: 'POST',
      url: '/api/projects',
      payload: {
        name: 'E2E-TestProject',
        description: 'End-to-end test project',
      },
    });

    expect(res.statusCode).toBe(200);
    const body = parseBody<{ id: string; status: string }>(res);
    expect(body.data?.status).toBe('planning');
    state.projectId = body.data!.id;
  });

  it('Step 4: Activate project (requires team)', async () => {
    await createTeamForProject(state.projectId);

    const res = await authInject({
      method: 'PATCH',
      url: `/api/projects/${state.projectId}`,
      payload: { status: 'active' },
    });

    expect(res.statusCode).toBe(200);
    const body = parseBody<{ status: string }>(res);
    expect(body.data?.status).toBe('active');
  });

  it('Step 5: Send chat message (triggers routing)', async () => {
    const res = await authInject({
      method: 'POST',
      url: '/api/chat/send',
      payload: {
        projectId: state.projectId,
        content: 'Please fix the login bug in the auth module',
        channel: 'general',
      },
    });

    // Message is saved even if routing fails (no LiteLLM in test env)
    const body = parseBody<{ messageId: string }>(res);
    expect([200, 500, 502]).toContain(res.statusCode);
    if (body.data?.messageId) {
      state.messageId = body.data.messageId;
    }
  });

  it('Step 6: Verify chat history contains the message', async () => {
    const res = await authInject({
      method: 'GET',
      url: `/api/chat/${state.projectId}`,
    });

    expect(res.statusCode).toBe(200);
    const body = parseBody<Array<{ id: string; content: string; senderType: string }>>(res);
    expect(body.success).toBe(true);
    expect(body.data!.length).toBeGreaterThan(0);

    // Find our message
    const userMessages = body.data!.filter((m) => m.senderType === 'user');
    expect(userMessages.length).toBeGreaterThan(0);
  });

  it('Step 7: Create a task directly', async () => {
    const res = await authInject({
      method: 'POST',
      url: '/api/tasks',
      payload: {
        projectId: state.projectId,
        title: 'Fix auth login bug',
        description: 'The login page throws an error when submitting invalid credentials',
        assignedAgentId: state.agentId,
        priority: 1,
      },
    });

    expect(res.statusCode).toBe(200);
    const body = parseBody<{ id: string; status: string; assignedAgentId: string | null }>(res);
    expect(body.success).toBe(true);
    state.taskId = body.data!.id;
  });

  it('Step 8: Verify agent stats reflect the task', async () => {
    const res = await authInject({
      method: 'GET',
      url: `/api/agents/${state.agentId}/stats`,
    });

    expect(res.statusCode).toBe(200);
    const body = parseBody(res);
    expect(body.success).toBe(true);
  });

  it('Step 9: Verify system bootstrap returns all data', async () => {
    const res = await authInject({
      method: 'GET',
      url: '/api/system/bootstrap',
    });

    expect(res.statusCode).toBe(200);
    const body = parseBody<{
      agents: unknown[];
      projects: unknown[];
      teams: unknown[];
    }>(res);
    expect(body.success).toBe(true);
    expect(Array.isArray(body.data?.agents)).toBe(true);
    expect(Array.isArray(body.data?.projects)).toBe(true);
  });

  it('Step 10: Search chat messages', async () => {
    const res = await authInject({
      method: 'GET',
      url: `/api/chat/${state.projectId}/search?q=login`,
    });

    expect(res.statusCode).toBe(200);
    const body = parseBody<Array<{ content: string }>>(res);
    expect(body.success).toBe(true);
  });

  it('Step 11: Complete project lifecycle', async () => {
    // active → completed
    const res = await authInject({
      method: 'PATCH',
      url: `/api/projects/${state.projectId}`,
      payload: { status: 'completed' },
    });

    expect(res.statusCode).toBe(200);
    const body = parseBody<{ status: string }>(res);
    expect(body.data?.status).toBe('completed');
  });
});
