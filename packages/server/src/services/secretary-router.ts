// Secretary Agent Routing Service (#37) — LLM-based routing with fallback
import { z } from 'zod';
import { eq, and } from 'drizzle-orm';
import { db } from '../db/index.js';
import { agents } from '../db/schema.js';
import { callLlm } from './llm.js';
import { getAgents } from './agent.js';
import { matchAgent } from './agent-matcher.js';
import { getRedisConnection } from '../lib/redis.js';
import { broadcastEvent } from '../ws/event-emitter.js';
import { WS_EVENTS } from '@ai-office/shared';

// ─── Types ──────────────────────────────────────────────

export interface RoutingResult {
  readonly targetAgentId: string;
  readonly targetAgentName: string;
  readonly confidence: number;
  readonly reasoning: string;
  readonly method: 'secretary' | 'keyword' | 'matcher' | 'cache';
  readonly requiresConfirmation: boolean;
}

export interface RoutingFailure {
  readonly success: false;
  readonly error: 'no_candidates' | 'manual_assignment_needed' | 'all_offline' | 'all_in_meeting';
  readonly message: string;
}

export type RoutingOutcome =
  | { readonly success: true; readonly result: RoutingResult }
  | RoutingFailure;

// ─── Secretary LLM response schema ───────────────────────

const secretaryResponseSchema = z.object({
  targetAgentId: z.string().uuid(),
  confidence: z.number().min(0).max(1),
  reasoning: z.string(),
});

// ─── Keyword -> role mapping for fallback ────────────────

const KEYWORD_ROLE_MAP: ReadonlyArray<{ readonly pattern: RegExp; readonly role: string }> = [
  { pattern: /\b(code|dev|bug|implement|fix|debug|program|function|class|api|backend|frontend|refactor)\b/i, role: 'developer' },
  { pattern: /\b(design|UI|UX|layout|style|CSS|wireframe|mockup|visual|interface|responsive)\b/i, role: 'designer' },
  { pattern: /\b(plan|schedule|roadmap|milestone|timeline|sprint|backlog|prioriti[sz]e|deadline|scope)\b/i, role: 'planner' },
  { pattern: /\b(review|check|audit|test|QA|quality|inspect|verify|validate)\b/i, role: 'reviewer' },
  { pattern: /\b(research|analy[sz]e|investigate|study|data|benchmark|compare|survey|explore)\b/i, role: 'researcher' },
];

// ─── Constants ───────────────────────────────────────────

const ROUTING_CACHE_TTL = 86400; // 24 hours
const MAX_CONSECUTIVE_FAILURES = 3;

// ─── Track consecutive failures (in-memory) ─────────────

let consecutiveFailures = 0;

// ─── Redis cache helpers ─────────────────────────────────

function cacheKey(projectId: string, keywords: string): string {
  return `routing_cache:${projectId}:${keywords}`;
}

function extractKeywords(message: string): string {
  return message
    .toLowerCase()
    .replace(/[^a-z0-9\s]/g, '')
    .split(/\s+/)
    .filter((w) => w.length > 2)
    .sort()
    .slice(0, 10)
    .join(',');
}

async function getCachedRouting(projectId: string, message: string): Promise<RoutingResult | null> {
  const redis = getRedisConnection();
  const cached = await redis.get(cacheKey(projectId, extractKeywords(message)));
  if (!cached) return null;

  try {
    const parsed = JSON.parse(cached) as RoutingResult;
    return { ...parsed, method: 'cache' as const };
  } catch {
    return null;
  }
}

async function setCachedRouting(projectId: string, message: string, result: RoutingResult): Promise<void> {
  try {
    const redis = getRedisConnection();
    await redis.set(
      cacheKey(projectId, extractKeywords(message)),
      JSON.stringify(result),
      'EX',
      ROUTING_CACHE_TTL,
    );
  } catch {
    // Cache failures should not break routing
  }
}

// ─── Secretary lookup ───────────────────────────────────

async function getSecretary(): Promise<{
  readonly id: string;
  readonly status: string;
  readonly llmModel: string | null;
} | null> {
  const [secretary] = await db
    .select({ id: agents.id, status: agents.status, llmModel: agents.llmModel })
    .from(agents)
    .where(and(eq(agents.role, 'secretary'), eq(agents.isDeleting, false)))
    .limit(1);
  return secretary ?? null;
}

// ─── Build agent list for secretary prompt ──────────────

function buildAgentListPrompt(
  agentList: ReadonlyArray<{
    readonly id: string;
    readonly name: string;
    readonly role: string;
    readonly status: string;
    readonly skills: ReadonlyArray<{ readonly skillType: string; readonly level: string }>;
  }>,
): string {
  return agentList
    .filter((a) => a.role !== 'secretary')
    .map((a) => {
      const skillStr =
        a.skills.map((s) => `${s.skillType}(${s.level})`).join(', ') || 'none';
      return `- ${a.id}: ${a.name} (${a.role}) [${a.status}] Skills: ${skillStr}`;
    })
    .join('\n');
}

// ─── Parse secretary LLM response ───────────────────────

function parseSecretaryResponse(
  content: string,
): z.infer<typeof secretaryResponseSchema> | null {
  try {
    const jsonMatch = content.match(/\{[\s\S]*\}/);
    if (!jsonMatch) return null;
    const parsed = JSON.parse(jsonMatch[0]);
    return secretaryResponseSchema.parse(parsed);
  } catch {
    return null;
  }
}

// ─── Consecutive failure check -> auto-offline ──────────

async function checkConsecutiveFailures(secretaryId: string): Promise<void> {
  if (consecutiveFailures >= MAX_CONSECUTIVE_FAILURES) {
    await db
      .update(agents)
      .set({ status: 'offline' })
      .where(eq(agents.id, secretaryId));
    consecutiveFailures = 0;

    await broadcastEvent(WS_EVENTS.AGENT_STATUS_CHANGED, {
      id: secretaryId,
      status: 'offline',
      reason: 'Consecutive routing failures. Secretary auto-disabled.',
    });
    await broadcastEvent(WS_EVENTS.SYSTEM_NOTIFICATION, {
      level: 'warning',
      title: 'Secretary Offline',
      message:
        'Secretary agent has been automatically disabled after 3 consecutive routing failures.',
    });
  }
}

// ─── Keyword fallback routing ───────────────────────────

function matchKeywordRole(message: string): string | null {
  for (const { pattern, role } of KEYWORD_ROLE_MAP) {
    if (pattern.test(message)) return role;
  }
  return null;
}

// ─── Fallback routing chain ─────────────────────────────

async function fallbackRouting(
  message: string,
  projectId: string,
): Promise<RoutingOutcome> {
  // 1. Check routing cache
  const cached = await getCachedRouting(projectId, message);
  if (cached) {
    return { success: true, result: cached };
  }

  // 2. Keyword fallback
  const role = matchKeywordRole(message);
  if (role) {
    const match = await matchAgent(role);
    if (match) {
      const result: RoutingResult = {
        targetAgentId: match.id,
        targetAgentName: match.name,
        confidence: 0.6,
        reasoning: `Keyword-based routing to ${role} agent`,
        method: 'keyword',
        requiresConfirmation: false,
      };
      await setCachedRouting(projectId, message, result);
      return { success: true, result };
    }
  }

  // 3. No match
  return {
    success: false,
    error: 'manual_assignment_needed',
    message: 'Could not determine appropriate agent. Please assign directly.',
  };
}

// ─── Main routing function ──────────────────────────────

export async function routeMessage(
  message: string,
  projectId: string,
): Promise<RoutingOutcome> {
  const secretary = await getSecretary();

  // Secretary offline or missing -> fallback chain
  if (!secretary || secretary.status === 'offline') {
    return await fallbackRouting(message, projectId);
  }

  // Get available agents (exclude secretary, offline, deleting)
  const agentList = await getAgents();
  const candidates = agentList.filter(
    (a) => a.role !== 'secretary' && a.status !== 'offline' && !a.isDeleting,
  );

  if (candidates.length === 0) {
    const allNonSecretary = agentList.filter(
      (a) => a.role !== 'secretary' && !a.isDeleting,
    );
    if (allNonSecretary.length === 0) {
      return { success: false, error: 'no_candidates', message: 'No agents available' };
    }
    const allOffline = allNonSecretary.every((a) => a.status === 'offline');
    return {
      success: false,
      error: allOffline ? 'all_offline' : 'all_in_meeting',
      message: allOffline
        ? 'All agents are offline'
        : 'All agents are in meeting. Message will be queued.',
    };
  }

  // Try Secretary LLM call
  try {
    const agentListPrompt = buildAgentListPrompt(candidates);

    const llmResult = await callLlm({
      model: secretary.llmModel ?? 'claude-haiku',
      messages: [
        {
          role: 'system',
          content: `You are a routing specialist. Analyze the user message and determine which agent should handle it.

Available agents:
${agentListPrompt}

Respond with ONLY valid JSON (no markdown, no explanation):
{"targetAgentId": "uuid-of-best-agent", "confidence": 0.0-1.0, "reasoning": "brief explanation"}

Confidence guide:
- >= 0.9: certain this is the right agent
- 0.7-0.9: likely the right agent
- 0.5-0.7: uncertain, multiple agents could handle this
- < 0.5: very uncertain, user should decide`,
        },
        { role: 'user', content: message },
      ],
      maxTokens: 256,
      temperature: 0.3,
      agentId: secretary.id,
      scope: 'runtime',
      priority: 2,
    });

    // Parse and validate response
    const parsed = parseSecretaryResponse(llmResult.content);
    if (!parsed) {
      consecutiveFailures++;
      await checkConsecutiveFailures(secretary.id);
      return await fallbackRouting(message, projectId);
    }

    // Verify target agent exists in candidates
    const targetAgent = candidates.find((a) => a.id === parsed.targetAgentId);
    if (!targetAgent) {
      consecutiveFailures++;
      await checkConsecutiveFailures(secretary.id);
      return await fallbackRouting(message, projectId);
    }

    // Reset failure counter on success
    consecutiveFailures = 0;

    const baseResult: RoutingResult = {
      targetAgentId: parsed.targetAgentId,
      targetAgentName: targetAgent.name,
      confidence: parsed.confidence,
      reasoning: parsed.reasoning,
      method: 'secretary',
      requiresConfirmation: false,
    };

    // Cache result
    await setCachedRouting(projectId, message, baseResult);

    // Confidence branching
    if (parsed.confidence >= 0.9) {
      // Immediate assignment
      return { success: true, result: baseResult };
    }

    if (parsed.confidence >= 0.7) {
      // Request user confirmation + 30s auto-assign timeout
      return { success: true, result: { ...baseResult, requiresConfirmation: true } };
    }

    if (parsed.confidence >= 0.5) {
      // Delegate to matcher algorithm with target agent's role
      const match = await matchAgent(targetAgent.role, projectId);
      if (match) {
        const matchResult: RoutingResult = {
          targetAgentId: match.id,
          targetAgentName: match.name,
          confidence: 0.6,
          reasoning: `Algorithm routing for ${targetAgent.role}. ${parsed.reasoning}`,
          method: 'matcher',
          requiresConfirmation: false,
        };
        await setCachedRouting(projectId, message, matchResult);
        return { success: true, result: matchResult };
      }
      return await fallbackRouting(message, projectId);
    }

    // < 0.5: manual assignment
    return {
      success: false,
      error: 'manual_assignment_needed',
      message: `Low confidence routing. ${parsed.reasoning}`,
    };
  } catch {
    consecutiveFailures++;
    await checkConsecutiveFailures(secretary.id);
    return await fallbackRouting(message, projectId);
  }
}

// ─── Exported for testing ───────────────────────────────

export function resetConsecutiveFailures(): void {
  consecutiveFailures = 0;
}
