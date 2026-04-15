import Fastify, { type FastifyInstance } from 'fastify';
import fastifyCors from '@fastify/cors';
import fastifyCompress from '@fastify/compress';
import fastifyMultipart from '@fastify/multipart';
import fastifyStatic from '@fastify/static';
import path from 'node:path';
import { env } from './lib/env.js';
import authPlugin from './plugins/auth.js';
import responsePlugin from './plugins/response.js';
import rateLimitPlugin from './plugins/rate-limit.js';
import wsServerPlugin from './ws/server.js';
import authRoutes from './routes/auth.js';
import systemRoutes from './routes/system.js';
import budgetRoutes from './routes/budget.js';
import llmRoutes from './routes/llm.js';
import agentRoutes from './routes/agents.js';
import chatRoutes from './routes/chat.js';
import projectRoutes from './routes/projects.js';
import projectFileRoutes from './routes/project-files.js';
import taskRoutes from './routes/tasks.js';

export interface BuildAppOptions {
  readonly logger?: boolean;
  readonly skipRateLimit?: boolean;
}

export async function buildApp(opts?: BuildAppOptions): Promise<FastifyInstance> {
  const app = Fastify({
    logger: {
      level: env.LOG_LEVEL,
      ...(opts?.logger === false ? { level: 'silent' } : {}),
    },
  });

  // --- Plugins (order matters) ---

  // 1. Auth (JWT registration + authenticate decorator)
  await app.register(authPlugin);

  // 2. Error handler (response format)
  await app.register(responsePlugin);

  // 3. CORS — support comma-separated CORS_ORIGIN
  const corsOrigin = env.CORS_ORIGIN === '*'
    ? true
    : env.CORS_ORIGIN.split(',').map((o) => o.trim());

  await app.register(fastifyCors, {
    origin: corsOrigin,
    methods: ['GET', 'POST', 'PATCH', 'DELETE', 'OPTIONS'],
    credentials: true,
  });

  // 4. Compression — gzip, min 1KB
  await app.register(fastifyCompress, {
    threshold: 1024,
  });

  // 5. Rate limiting (Redis-based) — skip in tests if needed
  if (opts?.skipRateLimit !== true) {
    await app.register(rateLimitPlugin);
  }

  // 6. Multipart file upload support (max 50MB)
  await app.register(fastifyMultipart, {
    limits: { fileSize: 50 * 1024 * 1024 },
  });

  // 7. WebSocket server (JWT query param auth + heartbeat)
  await app.register(wsServerPlugin);

  // --- Routes ---

  // Auth routes (no auth required)
  await app.register(authRoutes);

  // System routes (health is no-auth, others require auth)
  await app.register(systemRoutes);

  // Budget routes (protected)
  await app.register(budgetRoutes);

  // LLM routes (protected)
  await app.register(llmRoutes);

  // Agent routes (protected)
  await app.register(agentRoutes);

  // Chat routes (protected)
  await app.register(chatRoutes);

  // Project routes (protected)
  await app.register(projectRoutes);

  // Project file routes (protected)
  await app.register(projectFileRoutes);

  // Task routes (protected)
  await app.register(taskRoutes);

  // Protected routes hook — apply auth to all /api/* except /api/auth/* and /api/system/health
  app.addHook('onRequest', async (request, reply) => {
    const url = request.url.split('?')[0];
    if (
      url.startsWith('/api/') &&
      !url.startsWith('/api/auth/') &&
      url !== '/api/system/health'
    ) {
      await app.authenticate(request, reply);
    }
  });

  // Production SPA static serving
  if (process.env.NODE_ENV === 'production') {
    const clientDist = path.resolve(import.meta.dirname, '../../client/dist');

    await app.register(fastifyStatic, {
      root: clientDist,
      prefix: '/',
      wildcard: false,
    });

    // SPA fallback: non-API/WS routes → index.html
    app.setNotFoundHandler((req, reply) => {
      if (req.url.startsWith('/api/') || req.url.startsWith('/ws')) {
        return reply.status(404).send({ error: 'Not found' });
      }
      return reply.sendFile('index.html');
    });
  }

  return app;
}
