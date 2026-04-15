// Rate limiting plugin (#27) — Redis-based @fastify/rate-limit
import fp from 'fastify-plugin';
import rateLimit from '@fastify/rate-limit';
import type { FastifyInstance } from 'fastify';
import { getRedisConnection } from '../lib/redis.js';

async function rateLimitPlugin(app: FastifyInstance): Promise<void> {
  const redis = getRedisConnection();

  await app.register(rateLimit, {
    global: true,
    max: 120,                // default GET: 120/min
    timeWindow: '1 minute',
    redis,
    keyGenerator: (request) => {
      return request.ip;
    },
    addHeadersOnExceeding: {
      'x-ratelimit-limit': true,
      'x-ratelimit-remaining': true,
      'x-ratelimit-reset': true,
    },
    addHeaders: {
      'x-ratelimit-limit': true,
      'x-ratelimit-remaining': true,
      'x-ratelimit-reset': true,
      'retry-after': true,
    },
  });
}

// Route-specific rate limit configs
export const RATE_LIMITS = {
  authLogin: { max: 5, timeWindow: '1 minute' },
  chatSend: { max: 30, timeWindow: '1 minute' },
  fileUpload: { max: 10, timeWindow: '1 minute' },
  write: { max: 60, timeWindow: '1 minute' },
  read: { max: 120, timeWindow: '1 minute' },
} as const;

export default fp(rateLimitPlugin, { name: 'rate-limit' });
