// Cleanup Worker (#29) — BullMQ worker for cleanup queue
// ws_buffer type implemented (#28), other types in Phase 7
import { Worker, type Job } from 'bullmq';
import { QUEUE_NAMES, getQueueConnection, cleanupQueue } from './index.js';
import { cleanupEventBuffer } from '../ws/event-buffer.js';
import { checkBudgetReset } from '../services/budget.js';

export interface CleanupJobData {
  readonly type: 'expired_events' | 'old_logs' | 'orphan_files' | 'ws_buffer' | 'budget_reset_check';
  readonly olderThanDays?: number;
}

export interface CleanupJobResult {
  readonly deletedCount: number;
  readonly type: string;
  readonly completedAt: string;
}

async function processCleanupJob(job: Job<CleanupJobData>): Promise<CleanupJobResult> {
  job.log(`Processing cleanup job: type=${job.data.type}`);

  switch (job.data.type) {
    case 'ws_buffer': {
      // LTRIM ws:event_buffer — remove entries older than 1 hour
      const deletedCount = await cleanupEventBuffer();
      return { deletedCount, type: job.data.type, completedAt: new Date().toISOString() };
    }

    case 'budget_reset_check': {
      // Check if budget reset time has arrived (runs every minute)
      const didReset = await checkBudgetReset();
      return { deletedCount: didReset ? 1 : 0, type: job.data.type, completedAt: new Date().toISOString() };
    }

    // Phase 7 will implement:
    // - expired_events: delete old task_events
    // - old_logs: prune llm_call_logs
    // - orphan_files: remove unreferenced uploaded files
    default:
      return { deletedCount: 0, type: job.data.type, completedAt: new Date().toISOString() };
  }
}

let cleanupWorker: Worker<CleanupJobData, CleanupJobResult> | null = null;

export function startCleanupWorker(): Worker<CleanupJobData, CleanupJobResult> {
  if (cleanupWorker !== null) {
    return cleanupWorker;
  }

  cleanupWorker = new Worker<CleanupJobData, CleanupJobResult>(
    QUEUE_NAMES.CLEANUP,
    processCleanupJob,
    {
      connection: getQueueConnection(),
      concurrency: 1,  // cleanup jobs run sequentially
    },
  );

  cleanupWorker.on('completed', (job) => {
    console.log(`Cleanup job ${job.id} completed: type=${job.data.type}`);
  });

  cleanupWorker.on('failed', (job, error) => {
    console.error(`Cleanup job ${job?.id} failed: ${error.message}`);
  });

  return cleanupWorker;
}

export async function stopCleanupWorker(): Promise<void> {
  if (cleanupWorker !== null) {
    await cleanupWorker.close();
    cleanupWorker = null;
  }
}

/**
 * Register the budget reset check repeat job (every 1 minute).
 * Should be called once at server startup.
 */
export async function registerBudgetResetJob(): Promise<void> {
  await cleanupQueue.add(
    'budget-reset-check',
    { type: 'budget_reset_check' },
    {
      repeat: { every: 60_000 }, // every 1 minute
      removeOnComplete: { count: 5 },
      removeOnFail: { count: 5 },
    },
  );
}
