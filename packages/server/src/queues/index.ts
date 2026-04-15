// BullMQ queue infrastructure (#29) — 6 queues + shared connection
import { Queue, type ConnectionOptions } from 'bullmq';
import { env } from '../lib/env.js';

// Parse Redis URL → BullMQ ConnectionOptions
function parseRedisUrl(url: string): ConnectionOptions {
  const parsed = new URL(url);
  return {
    host: parsed.hostname,
    port: Number(parsed.port) || 6379,
    password: parsed.password || undefined,
    db: parsed.pathname ? Number(parsed.pathname.slice(1)) || 0 : 0,
    maxRetriesPerRequest: null,
  };
}

const connection = parseRedisUrl(env.REDIS_URL);

// Queue names
export const QUEUE_NAMES = {
  LLM_TASKS: 'llm-tasks',
  DLQ_LLM_TASKS: 'dlq-llm-tasks',
  DEV_TASKS: 'dev-tasks',
  DEV_RESULTS: 'dev-results',
  MEETING_SCHEDULER: 'meeting-scheduler',
  CLEANUP: 'cleanup',
} as const;

// Default job options per queue
const LLM_JOB_DEFAULTS = {
  attempts: 3,
  backoff: { type: 'exponential' as const, delay: 5000 },
  removeOnComplete: { count: 1000 },
  removeOnFail: { count: 500 },
};

// Queues
export const llmTasksQueue = new Queue(QUEUE_NAMES.LLM_TASKS, {
  connection,
  defaultJobOptions: LLM_JOB_DEFAULTS,
});

export const dlqLlmTasksQueue = new Queue(QUEUE_NAMES.DLQ_LLM_TASKS, {
  connection,
  defaultJobOptions: {
    removeOnComplete: { count: 500 },
    removeOnFail: { count: 200 },
  },
});

export const devTasksQueue = new Queue(QUEUE_NAMES.DEV_TASKS, {
  connection,
  defaultJobOptions: {
    attempts: 3,
    backoff: { type: 'exponential' as const, delay: 5000 },
    removeOnComplete: { count: 500 },
    removeOnFail: { count: 200 },
  },
});

export const devResultsQueue = new Queue(QUEUE_NAMES.DEV_RESULTS, {
  connection,
  defaultJobOptions: {
    removeOnComplete: { count: 500 },
    removeOnFail: { count: 200 },
  },
});

export const meetingSchedulerQueue = new Queue(QUEUE_NAMES.MEETING_SCHEDULER, {
  connection,
  defaultJobOptions: {
    removeOnComplete: { count: 100 },
    removeOnFail: { count: 50 },
  },
});

export const cleanupQueue = new Queue(QUEUE_NAMES.CLEANUP, {
  connection,
  defaultJobOptions: {
    removeOnComplete: { count: 50 },
    removeOnFail: { count: 20 },
  },
});

// Close all queues gracefully
export async function closeAllQueues(): Promise<void> {
  await Promise.all([
    llmTasksQueue.close(),
    dlqLlmTasksQueue.close(),
    devTasksQueue.close(),
    devResultsQueue.close(),
    meetingSchedulerQueue.close(),
    cleanupQueue.close(),
  ]);
}

// Get queue connection options for workers
export function getQueueConnection(): ConnectionOptions {
  return connection;
}
