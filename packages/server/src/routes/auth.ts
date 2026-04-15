// Auth routes (#26) — POST /api/auth/login, POST /api/auth/verify
import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import { login } from '../services/auth.js';
import { AppError, ERROR_CODES } from '../lib/errors.js';

const loginBodySchema = z.object({
  accessCode: z.string().min(1),
});

export default async function authRoutes(app: FastifyInstance): Promise<void> {
  // POST /api/auth/login — compare access code, return JWT
  app.post('/api/auth/login', async (request, reply) => {
    const parsed = loginBodySchema.safeParse(request.body);
    if (!parsed.success) {
      throw new AppError(ERROR_CODES.VALIDATION_ERROR, 'Invalid request body', 400, {
        issues: parsed.error.issues,
      });
    }

    const result = login(app, parsed.data.accessCode);
    return reply.send({
      success: true,
      data: result,
      error: null,
      meta: null,
    });
  });

  // POST /api/auth/verify — verify JWT from Authorization header
  app.post('/api/auth/verify', {
    preHandler: [app.authenticate],
  }, async (_request, reply) => {
    return reply.send({
      success: true,
      data: { valid: true },
      error: null,
      meta: null,
    });
  });
}
