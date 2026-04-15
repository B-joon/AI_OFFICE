// Redis connection singleton — used by rate-limit, BullMQ, budget, WS
import { Redis } from 'ioredis';
import { env } from './env.js';

let redisInstance: Redis | null = null;

export function getRedisConnection(): Redis {
  if (redisInstance === null) {
    redisInstance = new Redis(env.REDIS_URL, {
      maxRetriesPerRequest: null,  // required by BullMQ
      enableReadyCheck: false,
      lazyConnect: false,
    });
  }
  return redisInstance;
}

export async function closeRedis(): Promise<void> {
  if (redisInstance !== null) {
    await redisInstance.quit();
    redisInstance = null;
  }
}
