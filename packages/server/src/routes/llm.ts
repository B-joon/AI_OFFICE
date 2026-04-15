// LLM Settings API (#34) — Provider/Pricing/Usage
import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import { eq, and, gte, lte, sql } from 'drizzle-orm';
import { db } from '../db/index.js';
import { providerSettings, modelPricing, dailyUsageSummary } from '../db/schema.js';
import { successResponse } from '../plugins/response.js';
import { AppError, ERROR_CODES } from '../lib/errors.js';
import { broadcastEvent } from '../ws/event-emitter.js';
import { WS_EVENTS } from '@ai-office/shared';
import { getProviders, testProvider } from '../services/provider.js';

// ─── Zod schemas ────────────────────────────────────────────

const patchProviderSchema = z.object({
  rpmLimit: z.number().int().min(1).max(100_000).nullable().optional(),
  tpmLimit: z.number().int().min(100).max(10_000_000).nullable().optional(),
  internalRatio: z.number().int().min(1).max(100).optional(),
  maxConcurrent: z.number().int().min(1).max(100).optional(),
  isEnabled: z.boolean().optional(),
});

const patchPricingSchema = z.object({
  inputCostPerMillion: z.number().min(0).optional(),
  outputCostPerMillion: z.number().min(0).optional(),
  isLocal: z.boolean().optional(),
});

// ─── Route plugin ───────────────────────────────────────────

async function llmRoutes(app: FastifyInstance): Promise<void> {
  // GET /api/llm/providers — all providers with key masking + connection status
  app.get('/api/llm/providers', async () => {
    const providers = await getProviders();
    return successResponse(providers);
  });

  // POST /api/llm/providers/:provider/test — lightweight connectivity ping
  app.post<{ Params: { provider: string } }>(
    '/api/llm/providers/:provider/test',
    async (request) => {
      const { provider } = request.params;
      const validProviders = ['anthropic', 'openai', 'google', 'ollama'];

      if (!validProviders.includes(provider)) {
        throw new AppError(
          ERROR_CODES.VALIDATION_ERROR,
          `Invalid provider: ${provider}. Must be one of: ${validProviders.join(', ')}`,
          400,
        );
      }

      const result = await testProvider(provider);
      return successResponse({ provider, ...result });
    },
  );

  // GET /api/llm/usage?period=today|week|month — aggregate from daily_usage_summary
  app.get<{ Querystring: { period?: string } }>(
    '/api/llm/usage',
    async (request) => {
      const period = (request.query as { period?: string }).period ?? 'today';

      const now = new Date();
      const endDate = now.toISOString().split('T')[0];
      let startDate: string;

      switch (period) {
        case 'week': {
          const d = new Date(now);
          d.setDate(d.getDate() - 7);
          startDate = d.toISOString().split('T')[0];
          break;
        }
        case 'month': {
          const d = new Date(now);
          d.setMonth(d.getMonth() - 1);
          startDate = d.toISOString().split('T')[0];
          break;
        }
        default:
          startDate = endDate;
      }

      const rows = await db
        .select({
          date: dailyUsageSummary.date,
          model: dailyUsageSummary.model,
          provider: dailyUsageSummary.provider,
          scope: dailyUsageSummary.scope,
          totalCalls: dailyUsageSummary.totalCalls,
          tokensInput: dailyUsageSummary.tokensInput,
          tokensOutput: dailyUsageSummary.tokensOutput,
          costUsd: dailyUsageSummary.costUsd,
          errorCount: dailyUsageSummary.errorCount,
        })
        .from(dailyUsageSummary)
        .where(
          and(
            gte(dailyUsageSummary.date, startDate),
            lte(dailyUsageSummary.date, endDate),
            sql`${dailyUsageSummary.agentId} IS NULL`,
          ),
        )
        .orderBy(dailyUsageSummary.date);

      const totalCost = rows.reduce((sum, r) => sum + parseFloat(r.costUsd), 0);
      const totalCalls = rows.reduce((sum, r) => sum + r.totalCalls, 0);

      return successResponse({
        period,
        startDate,
        endDate,
        totalCost: Math.round(totalCost * 10000) / 10000,
        totalCalls,
        breakdown: rows,
      });
    },
  );

  // GET /api/llm/usage/today — shortcut for today's usage
  app.get('/api/llm/usage/today', async () => {
    const today = new Date().toISOString().split('T')[0];

    const rows = await db
      .select({
        model: dailyUsageSummary.model,
        provider: dailyUsageSummary.provider,
        totalCalls: dailyUsageSummary.totalCalls,
        tokensInput: dailyUsageSummary.tokensInput,
        tokensOutput: dailyUsageSummary.tokensOutput,
        costUsd: dailyUsageSummary.costUsd,
        errorCount: dailyUsageSummary.errorCount,
      })
      .from(dailyUsageSummary)
      .where(
        and(
          eq(dailyUsageSummary.date, today),
          sql`${dailyUsageSummary.agentId} IS NULL`,
        ),
      );

    const totalCost = rows.reduce((sum, r) => sum + parseFloat(r.costUsd), 0);
    const totalCalls = rows.reduce((sum, r) => sum + r.totalCalls, 0);

    return successResponse({
      date: today,
      totalCost: Math.round(totalCost * 10000) / 10000,
      totalCalls,
      breakdown: rows,
    });
  });

  // PATCH /api/llm/providers/:provider/settings — update provider settings
  app.patch<{ Params: { provider: string } }>(
    '/api/llm/providers/:provider/settings',
    async (request) => {
      const { provider } = request.params;
      const body = patchProviderSchema.parse(request.body);

      // Check if provider settings exist
      const [existing] = await db
        .select()
        .from(providerSettings)
        .where(eq(providerSettings.provider, provider))
        .limit(1);

      let result;
      if (existing) {
        const updateData: Record<string, unknown> = {};
        if (body.rpmLimit !== undefined) updateData.rpmLimit = body.rpmLimit;
        if (body.tpmLimit !== undefined) updateData.tpmLimit = body.tpmLimit;
        if (body.internalRatio !== undefined) updateData.internalRatio = body.internalRatio;
        if (body.maxConcurrent !== undefined) updateData.maxConcurrent = body.maxConcurrent;
        if (body.isEnabled !== undefined) updateData.isEnabled = body.isEnabled;

        if (Object.keys(updateData).length === 0) {
          throw new AppError(ERROR_CODES.VALIDATION_ERROR, 'No fields to update', 400);
        }

        [result] = await db
          .update(providerSettings)
          .set(updateData)
          .where(eq(providerSettings.provider, provider))
          .returning();
      } else {
        // Insert new provider settings
        [result] = await db
          .insert(providerSettings)
          .values({
            provider,
            rpmLimit: body.rpmLimit ?? null,
            tpmLimit: body.tpmLimit ?? null,
            internalRatio: body.internalRatio ?? 80,
            maxConcurrent: body.maxConcurrent ?? 3,
            isEnabled: body.isEnabled ?? true,
          })
          .returning();
      }

      await broadcastEvent(WS_EVENTS.PROVIDER_SETTINGS_CHANGED, {
        provider,
        settings: result,
      });

      return successResponse(result);
    },
  );

  // GET /api/llm/pricing — all model pricing
  app.get('/api/llm/pricing', async () => {
    const rows = await db.select().from(modelPricing).orderBy(modelPricing.provider, modelPricing.model);
    return successResponse(rows);
  });

  // PATCH /api/llm/pricing/:model — update single model pricing
  app.patch<{ Params: { model: string } }>(
    '/api/llm/pricing/:model',
    async (request) => {
      const { model } = request.params;
      const body = patchPricingSchema.parse(request.body);

      const [existing] = await db
        .select()
        .from(modelPricing)
        .where(eq(modelPricing.model, model))
        .limit(1);

      if (!existing) {
        throw new AppError(ERROR_CODES.NOT_FOUND, `Model pricing not found: ${model}`, 404);
      }

      const updateData: Record<string, unknown> = {};
      if (body.inputCostPerMillion !== undefined) {
        updateData.inputCostPerMillion = String(body.inputCostPerMillion);
      }
      if (body.outputCostPerMillion !== undefined) {
        updateData.outputCostPerMillion = String(body.outputCostPerMillion);
      }
      if (body.isLocal !== undefined) {
        updateData.isLocal = body.isLocal;
      }

      if (Object.keys(updateData).length === 0) {
        throw new AppError(ERROR_CODES.VALIDATION_ERROR, 'No fields to update', 400);
      }

      const [result] = await db
        .update(modelPricing)
        .set(updateData)
        .where(eq(modelPricing.model, model))
        .returning();

      return successResponse(result);
    },
  );
}

export default llmRoutes;
