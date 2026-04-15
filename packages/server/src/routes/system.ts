// System Status API (#50) + Bootstrap API (#30)
import type { FastifyInstance } from 'fastify';
import { sql, eq, desc } from 'drizzle-orm';
import { db } from '../db/index.js';
import {
  agents as agentsTable,
  projects as projectsTable,
  teams as teamsTable,
  meetings as meetingsTable,
} from '../db/schema.js';
import { getRedisConnection } from '../lib/redis.js';
import { env } from '../lib/env.js';
import { successResponse } from '../plugins/response.js';
import { AppError, ERROR_CODES } from '../lib/errors.js';
import {
  llmTasksQueue,
  dlqLlmTasksQueue,
  devTasksQueue,
  devResultsQueue,
  meetingSchedulerQueue,
  cleanupQueue,
  QUEUE_NAMES,
} from '../queues/index.js';
import { getProviders } from '../services/provider.js';
import { getBudgetSettings, getCurrentUsage } from '../services/budget.js';
import { broadcastEvent } from '../ws/event-emitter.js';
import { WS_EVENTS } from '@ai-office/shared';
import type { OfficeLayout } from '@ai-office/shared';
import fs from 'node:fs';
import path from 'node:path';

// ─── Health check with 30s cache ────────────────────────────

interface HealthStatus {
  readonly status: 'ok' | 'degraded' | 'critical';
  readonly postgres: boolean;
  readonly redis: boolean;
  readonly diskUsage: { readonly uploadDir: string; readonly totalBytes: number };
  readonly timestamp: string;
}

let healthCache: { readonly data: HealthStatus; readonly cachedAt: number } | null = null;
const HEALTH_CACHE_TTL_MS = 30_000;

async function getHealthStatus(): Promise<HealthStatus> {
  const now = Date.now();
  if (healthCache !== null && now - healthCache.cachedAt < HEALTH_CACHE_TTL_MS) {
    return healthCache.data;
  }

  let pgOk = false;
  let redisOk = false;

  // PostgreSQL SELECT 1
  try {
    await db.execute(sql`SELECT 1`);
    pgOk = true;
  } catch {
    // PG down
  }

  // Redis PING
  try {
    const redis = getRedisConnection();
    await redis.ping();
    redisOk = true;
  } catch {
    // Redis down
  }

  // Disk usage of UPLOAD_DIR
  let totalBytes = 0;
  const uploadDir = path.resolve(env.UPLOAD_DIR);
  try {
    const entries = fs.readdirSync(uploadDir);
    for (const entry of entries) {
      try {
        const stat = fs.statSync(path.join(uploadDir, entry));
        if (stat.isFile()) {
          totalBytes += stat.size;
        }
      } catch {
        // skip unreadable files
      }
    }
  } catch {
    // directory doesn't exist or not readable
  }

  // Status: ok (both up), degraded (PG up + Redis down), critical (PG down)
  let status: HealthStatus['status'];
  if (pgOk && redisOk) {
    status = 'ok';
  } else if (pgOk) {
    status = 'degraded';
  } else {
    status = 'critical';
  }

  const data: HealthStatus = {
    status,
    postgres: pgOk,
    redis: redisOk,
    diskUsage: { uploadDir, totalBytes },
    timestamp: new Date().toISOString(),
  };

  healthCache = { data, cachedAt: now };
  return data;
}

// ─── Office layout server memory cache ─────────────────────

let officeLayoutCache: OfficeLayout | null = null;

function getOfficeLayout(): OfficeLayout {
  if (officeLayoutCache === null) {
    const layoutPath = path.join(import.meta.dirname, '../config/office-layout.json');
    const raw = fs.readFileSync(layoutPath, 'utf-8');
    officeLayoutCache = JSON.parse(raw) as OfficeLayout;
  }
  return officeLayoutCache;
}

// ─── Route plugin ───────────────────────────────────────────

async function systemRoutes(app: FastifyInstance): Promise<void> {
  // GET /api/system/bootstrap — single call for all initial store hydration data (#30)
  app.get('/api/system/bootstrap', async () => {
    const [
      agentsList,
      projectsList,
      teamsList,
      activeMeetingsList,
      budgetSettingsData,
      providersList,
      queueStatus,
    ] = await Promise.all([
      db.select().from(agentsTable),
      db.select().from(projectsTable).where(sql`${projectsTable.deletedAt} IS NULL`),
      db.select().from(teamsTable),
      db.select().from(meetingsTable).where(
        sql`${meetingsTable.status} IN ('scheduled', 'in_progress')`,
      ),
      getBudgetSettings(),
      getProviders(),
      Promise.all([
        llmTasksQueue.getJobCounts('waiting', 'active', 'completed', 'failed', 'delayed'),
        dlqLlmTasksQueue.getJobCounts('waiting', 'active', 'completed', 'failed'),
      ]),
    ]);

    // Active project: most recent updated_at with status='active'
    const activeProjectRows = await db
      .select()
      .from(projectsTable)
      .where(sql`${projectsTable.status} = 'active' AND ${projectsTable.deletedAt} IS NULL`)
      .orderBy(desc(projectsTable.updatedAt))
      .limit(1);
    const activeProject = activeProjectRows[0] ?? null;

    // Budget info
    let budget: {
      readonly settings: typeof budgetSettingsData;
      readonly todayUsage: number;
      readonly usagePercent: number;
    };

    if (budgetSettingsData !== null) {
      const todayUsage = await getCurrentUsage(budgetSettingsData.timezone);
      const dailyLimit = parseFloat(budgetSettingsData.dailyLimitUsd);
      const usagePercent = dailyLimit > 0 ? (todayUsage / dailyLimit) * 100 : 0;
      budget = {
        settings: budgetSettingsData,
        todayUsage,
        usagePercent: Math.round(usagePercent * 100) / 100,
      };
    } else {
      budget = { settings: null, todayUsage: 0, usagePercent: 0 };
    }

    // Queue summary
    const queue = {
      [QUEUE_NAMES.LLM_TASKS]: queueStatus[0],
      [QUEUE_NAMES.DLQ_LLM_TASKS]: queueStatus[1],
    };

    // Office layout from server memory cache
    const officeLayout = getOfficeLayout();

    const data = {
      agents: agentsList,
      projects: projectsList,
      teams: teamsList,
      activeProject,
      activeMeetings: activeMeetingsList,
      budget,
      providers: providersList,
      queue,
      officeLayout,
    };

    // Warn if response > 1MB
    const jsonSize = Buffer.byteLength(JSON.stringify(data), 'utf-8');
    if (jsonSize > 1_048_576) {
      await broadcastEvent(WS_EVENTS.SYSTEM_BOOTSTRAP_OVERSIZED, {
        sizeBytes: jsonSize,
        message: 'Bootstrap response exceeds 1MB. Consider lightweight mode.',
      });
    }

    return successResponse(data);
  });

  // GET /api/system/health — no auth (excluded by auth middleware)
  app.get('/api/system/health', async () => {
    const health = await getHealthStatus();
    return successResponse(health);
  });

  // GET /api/system/queue — BullMQ queue status for all 6 queues
  app.get('/api/system/queue', async () => {
    const [llm, dlq, dev, devResults, meeting, cleanup] = await Promise.all([
      llmTasksQueue.getJobCounts('waiting', 'active', 'completed', 'failed', 'delayed'),
      dlqLlmTasksQueue.getJobCounts('waiting', 'active', 'completed', 'failed'),
      devTasksQueue.getJobCounts('waiting', 'active', 'completed', 'failed', 'delayed'),
      devResultsQueue.getJobCounts('waiting', 'active', 'completed', 'failed'),
      meetingSchedulerQueue.getJobCounts('waiting', 'active', 'completed', 'failed'),
      cleanupQueue.getJobCounts('waiting', 'active', 'completed', 'failed'),
    ]);

    return successResponse({
      [QUEUE_NAMES.LLM_TASKS]: llm,
      [QUEUE_NAMES.DLQ_LLM_TASKS]: dlq,
      [QUEUE_NAMES.DEV_TASKS]: dev,
      [QUEUE_NAMES.DEV_RESULTS]: devResults,
      [QUEUE_NAMES.MEETING_SCHEDULER]: meeting,
      [QUEUE_NAMES.CLEANUP]: cleanup,
    });
  });

  // GET /api/system/queue/dlq — DLQ job list with details
  app.get('/api/system/queue/dlq', async () => {
    const jobs = await dlqLlmTasksQueue.getJobs(['waiting', 'active', 'failed']);

    const items = jobs.map((job) => ({
      id: job.id,
      name: job.name,
      data: job.data,
      failedReason: job.failedReason ?? null,
      attemptsMade: job.attemptsMade,
      timestamp: job.timestamp ? new Date(job.timestamp).toISOString() : null,
      processedOn: job.processedOn ? new Date(job.processedOn).toISOString() : null,
    }));

    return successResponse(items);
  });

  // POST /api/system/queue/dlq/:jobId/retry — Manual DLQ retry
  // Min 10s interval, reset error_count, restore priority
  app.post<{ Params: { jobId: string } }>(
    '/api/system/queue/dlq/:jobId/retry',
    async (request) => {
      const { jobId } = request.params;
      const job = await dlqLlmTasksQueue.getJob(jobId);

      if (!job) {
        throw new AppError(ERROR_CODES.NOT_FOUND, 'DLQ job not found', 404);
      }

      // Min 10s interval between retries
      if (job.processedOn) {
        const elapsed = Date.now() - job.processedOn;
        if (elapsed < 10_000) {
          throw new AppError(
            ERROR_CODES.RATE_LIMITED,
            'Retry too soon, wait at least 10 seconds',
            429,
            { retryAfterMs: 10_000 - elapsed },
          );
        }
      }

      // Extract original data, strip DLQ metadata
      const {
        originalJobId: _oid,
        failedAt: _fat,
        error: _err,
        attemptsMade: _att,
        ...originalData
      } = job.data as Record<string, unknown>;

      const priority = (typeof originalData.priority === 'number' ? originalData.priority : 3) as number;

      // Re-add to llm-tasks queue with fresh attempts
      await llmTasksQueue.add(
        job.name.replace('dlq:', ''),
        { ...originalData, retriedFromDlq: true },
        {
          priority,
          attempts: 3,
          backoff: { type: 'exponential', delay: 5000 },
        },
      );

      // Remove from DLQ
      await job.remove();

      return successResponse({ retried: true, jobId });
    },
  );

  // DELETE /api/system/queue/dlq/:jobId — Delete DLQ job
  app.delete<{ Params: { jobId: string } }>(
    '/api/system/queue/dlq/:jobId',
    async (request) => {
      const { jobId } = request.params;
      const job = await dlqLlmTasksQueue.getJob(jobId);

      if (!job) {
        throw new AppError(ERROR_CODES.NOT_FOUND, 'DLQ job not found', 404);
      }

      await job.remove();

      return successResponse({ deleted: true, jobId });
    },
  );

  // POST /api/system/cache/invalidate — Delete matching Redis key patterns
  app.post<{ Body: { targets: string[] } }>(
    '/api/system/cache/invalidate',
    async (request) => {
      const { targets } = request.body;

      if (!Array.isArray(targets) || targets.length === 0) {
        throw new AppError(ERROR_CODES.VALIDATION_ERROR, 'targets must be a non-empty array', 400);
      }

      const redis = getRedisConnection();
      let totalInvalidated = 0;

      for (const target of targets) {
        // Use SCAN (safe for large datasets, unlike KEYS)
        const keys: string[] = [];
        let cursor = '0';
        do {
          const [nextCursor, results] = await redis.scan(cursor, 'MATCH', `${target}*`, 'COUNT', 100);
          cursor = nextCursor;
          keys.push(...results);
        } while (cursor !== '0');

        if (keys.length > 0) {
          totalInvalidated += await redis.del(...keys);
        }
      }

      return successResponse({ invalidated: totalInvalidated, targets });
    },
  );
}

export default systemRoutes;
