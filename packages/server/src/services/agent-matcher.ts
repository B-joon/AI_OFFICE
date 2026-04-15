// Agent Matcher (#38) — weighted sum scoring for agent assignment
import { sql } from 'drizzle-orm';
import { db } from '../db/index.js';
import { ROLE_TO_SKILL_TYPE } from '../config/agent-prompts.js';

// ─── Types ──────────────────────────────────────────────

export interface AgentMatchResult {
  readonly id: string;
  readonly name: string;
  readonly role: string;
  readonly status: string;
  readonly score: number;
  readonly proficiency: number;
  readonly skillLevel: string;
  readonly activeTasks: number;
}

// ─── Constants ──────────────────────────────────────────

const MAX_ACTIVE_TASKS = 5;

const SKILL_LEVEL_ORDER: Readonly<Record<string, number>> = {
  expert: 4,
  advanced: 3,
  intermediate: 2,
  beginner: 1,
};

// ─── Scoring helpers ────────────────────────────────────

function calculateScore(proficiency: number, activeTasks: number, status: string): number {
  const skillScore = proficiency / 100;
  const workloadScore = 1 - Math.min(activeTasks, MAX_ACTIVE_TASKS) / MAX_ACTIVE_TASKS;
  const availabilityScore = status === 'idle' ? 1.0 : 0.5;
  return skillScore * 0.5 + workloadScore * 0.3 + availabilityScore * 0.2;
}

// ─── Main matcher ───────────────────────────────────────

/**
 * Find the best agent for a given role using weighted scoring.
 * Excludes agents in meeting/offline status.
 * Uses SELECT FOR UPDATE SKIP LOCKED for atomic assignment.
 *
 * Scoring: skill×0.5 + workload×0.3 + availability×0.2
 * Tie-break: ① higher skill level ② earlier created_at
 *
 * @returns Best matching agent or null if none available.
 */
export async function matchAgent(
  role: string,
  _projectId?: string,
): Promise<AgentMatchResult | null> {
  const skillType = ROLE_TO_SKILL_TYPE[role] ?? null;

  return await db.transaction(async (tx) => {
    // Single query: score + sort + lock best candidate via FOR UPDATE SKIP LOCKED
    const rows = (await tx.execute(sql`
      SELECT
        a.id,
        a.name,
        a.role,
        a.status,
        a.created_at,
        COALESCE(s.proficiency, 0)::int AS proficiency,
        COALESCE(s.level, 'beginner') AS skill_level,
        COALESCE(tc.cnt, 0)::int AS active_tasks
      FROM agents a
      LEFT JOIN skills s
        ON s.agent_id = a.id
        AND s.skill_type = ${skillType}
      LEFT JOIN LATERAL (
        SELECT COUNT(*)::int AS cnt
        FROM tasks t
        WHERE t.assigned_agent_id = a.id
          AND t.status IN ('assigned', 'in_progress')
      ) tc ON true
      WHERE a.role = ${role}
        AND a.status NOT IN ('meeting', 'offline')
        AND a.is_deleting = false
      ORDER BY
        (COALESCE(s.proficiency, 0) / 100.0) * 0.5
        + (1.0 - LEAST(COALESCE(tc.cnt, 0), 5) / 5.0) * 0.3
        + (CASE WHEN a.status = 'idle' THEN 1.0 ELSE 0.5 END) * 0.2
        DESC,
        CASE COALESCE(s.level, 'beginner')
          WHEN 'expert' THEN 4 WHEN 'advanced' THEN 3
          WHEN 'intermediate' THEN 2 ELSE 1
        END DESC,
        a.created_at ASC
      LIMIT 1
      FOR UPDATE OF a SKIP LOCKED
    `)) as unknown as Array<{
      id: string;
      name: string;
      role: string;
      status: string;
      created_at: string;
      proficiency: number;
      skill_level: string;
      active_tasks: number;
    }>;

    if (!rows || rows.length === 0) return null;

    const row = rows[0];
    const proficiency = Number(row.proficiency);
    const activeTasks = Number(row.active_tasks);

    return {
      id: row.id,
      name: row.name,
      role: row.role,
      status: row.status,
      score: Math.round(calculateScore(proficiency, activeTasks, row.status) * 1000) / 1000,
      proficiency,
      skillLevel: row.skill_level,
      activeTasks,
    };
  });
}
