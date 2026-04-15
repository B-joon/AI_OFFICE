// Budget API (#32) — Settings query/update/reset/report
import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import { eq, sql, and, gte, lte } from 'drizzle-orm';
import { db } from '../db/index.js';
import { budgetSettings, dailyUsageSummary } from '../db/schema.js';
import { successResponse } from '../plugins/response.js';
import { AppError, ERROR_CODES } from '../lib/errors.js';
import { broadcastEvent } from '../ws/event-emitter.js';
import { WS_EVENTS } from '@ai-office/shared';
import { getCurrentUsage, getBudgetSettings, resetBudgetCounter } from '../services/budget.js';

// ─── Zod schemas ────────────────────────────────────────────

const patchBudgetSchema = z.object({
  dailyLimitUsd: z.number().positive().optional(),
  warningThreshold: z.number().int().min(1).max(100).optional(),
  blockThreshold: z.number().int().min(1).max(100).optional(),
  allowOverBudget: z.boolean().optional(),
  resetHour: z.number().int().min(0).max(23).optional(),
  timezone: z.string().min(1).optional(),
  scope: z.enum(['total', 'runtime', 'dev']).optional(),
}).refine(
  (d) => {
    if (d.warningThreshold !== undefined && d.blockThreshold !== undefined) {
      return d.warningThreshold <= d.blockThreshold;
    }
    return true;
  },
  { message: 'warningThreshold must be ≤ blockThreshold' },
);

// ─── Route plugin ───────────────────────────────────────────

async function budgetRoutes(app: FastifyInstance): Promise<void> {
  // GET /api/budget — current budget settings + today's usage
  app.get<{ Querystring: { scope?: string } }>(
    '/api/budget',
    async (request) => {
      const scope = (request.query as { scope?: string }).scope ?? 'total';
      const settings = await getBudgetSettings(scope);

      if (settings === null) {
        return successResponse({
          settings: null,
          todayUsage: 0,
          usagePercent: 0,
        });
      }

      const todayUsage = await getCurrentUsage(settings.timezone);
      const dailyLimit = parseFloat(settings.dailyLimitUsd);
      const usagePercent = dailyLimit > 0 ? (todayUsage / dailyLimit) * 100 : 0;

      return successResponse({
        settings,
        todayUsage,
        usagePercent: Math.round(usagePercent * 100) / 100,
      });
    },
  );

  // PATCH /api/budget — update budget settings
  app.patch(
    '/api/budget',
    async (request) => {
      const body = patchBudgetSchema.parse(request.body);
      const scope = body.scope ?? 'total';

      // Fetch existing to cross-validate
      const existing = await getBudgetSettings(scope);

      if (existing !== null) {
        // Cross-validate warning <= block with existing values
        const newWarning = body.warningThreshold ?? existing.warningThreshold;
        const newBlock = body.blockThreshold ?? existing.blockThreshold;
        if (newWarning > newBlock) {
          throw new AppError(
            ERROR_CODES.VALIDATION_ERROR,
            'warningThreshold must be ≤ blockThreshold',
            400,
            { warningThreshold: newWarning, blockThreshold: newBlock },
          );
        }
      }

      const updateData: Record<string, unknown> = {};
      if (body.dailyLimitUsd !== undefined) updateData.dailyLimitUsd = String(body.dailyLimitUsd);
      if (body.warningThreshold !== undefined) updateData.warningThreshold = body.warningThreshold;
      if (body.blockThreshold !== undefined) updateData.blockThreshold = body.blockThreshold;
      if (body.allowOverBudget !== undefined) updateData.allowOverBudget = body.allowOverBudget;
      if (body.resetHour !== undefined) updateData.resetHour = body.resetHour;
      if (body.timezone !== undefined) updateData.timezone = body.timezone;

      if (Object.keys(updateData).length === 0) {
        throw new AppError(ERROR_CODES.VALIDATION_ERROR, 'No fields to update', 400);
      }

      let result;
      if (existing !== null) {
        [result] = await db
          .update(budgetSettings)
          .set(updateData)
          .where(eq(budgetSettings.scope, scope))
          .returning();
      } else {
        // Insert new if not exists
        [result] = await db
          .insert(budgetSettings)
          .values({
            dailyLimitUsd: String(body.dailyLimitUsd ?? 10),
            warningThreshold: body.warningThreshold ?? 80,
            blockThreshold: body.blockThreshold ?? 100,
            allowOverBudget: body.allowOverBudget ?? false,
            resetHour: body.resetHour ?? 0,
            timezone: body.timezone ?? 'Asia/Seoul',
            scope,
          })
          .returning();
      }

      await broadcastEvent(WS_EVENTS.BUDGET_UPDATED, result);

      return successResponse(result);
    },
  );

  // POST /api/budget/reset — force reset daily counter
  app.post('/api/budget/reset', async () => {
    const settings = await getBudgetSettings();
    const timezone = settings?.timezone ?? 'Asia/Seoul';
    await resetBudgetCounter(timezone);
    return successResponse({ reset: true });
  });

  // GET /api/budget/report?period=day|week|month — aggregated cost report
  app.get<{ Querystring: { period?: string } }>(
    '/api/budget/report',
    async (request) => {
      const period = (request.query as { period?: string }).period ?? 'day';

      // Calculate date range
      const now = new Date();
      let startDate: string;
      const endDate = now.toISOString().split('T')[0];

      switch (period) {
        case 'week': {
          const weekAgo = new Date(now);
          weekAgo.setDate(weekAgo.getDate() - 7);
          startDate = weekAgo.toISOString().split('T')[0];
          break;
        }
        case 'month': {
          const monthAgo = new Date(now);
          monthAgo.setMonth(monthAgo.getMonth() - 1);
          startDate = monthAgo.toISOString().split('T')[0];
          break;
        }
        default:
          startDate = endDate;
      }

      // Aggregate by model
      const byModel = await db
        .select({
          model: dailyUsageSummary.model,
          provider: dailyUsageSummary.provider,
          totalCalls: sql<number>`SUM(${dailyUsageSummary.totalCalls})::int`,
          tokensInput: sql<number>`SUM(${dailyUsageSummary.tokensInput})::bigint`,
          tokensOutput: sql<number>`SUM(${dailyUsageSummary.tokensOutput})::bigint`,
          costUsd: sql<string>`SUM(${dailyUsageSummary.costUsd})::numeric(10,4)`,
        })
        .from(dailyUsageSummary)
        .where(
          and(
            gte(dailyUsageSummary.date, startDate),
            lte(dailyUsageSummary.date, endDate),
            sql`${dailyUsageSummary.agentId} IS NULL`,
          ),
        )
        .groupBy(dailyUsageSummary.model, dailyUsageSummary.provider);

      // Aggregate by agent
      const byAgent = await db
        .select({
          agentId: dailyUsageSummary.agentId,
          totalCalls: sql<number>`SUM(${dailyUsageSummary.totalCalls})::int`,
          costUsd: sql<string>`SUM(${dailyUsageSummary.costUsd})::numeric(10,4)`,
        })
        .from(dailyUsageSummary)
        .where(
          and(
            gte(dailyUsageSummary.date, startDate),
            lte(dailyUsageSummary.date, endDate),
            sql`${dailyUsageSummary.agentId} IS NOT NULL`,
          ),
        )
        .groupBy(dailyUsageSummary.agentId);

      const totalCost = byModel.reduce((sum, row) => sum + parseFloat(row.costUsd ?? '0'), 0);

      return successResponse({
        period,
        startDate,
        endDate,
        totalCost: Math.round(totalCost * 10000) / 10000,
        byModel,
        byAgent,
      });
    },
  );
}

export default budgetRoutes;
