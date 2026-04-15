// Prompt Builder (#36) — 3-layer system prompt + token budget management
import {
  ROLE_PROMPTS,
  SKILL_LEVEL_CONFIG,
  MODEL_CONTEXT_CONFIGS,
  DEFAULT_CONTEXT_CONFIG,
  type ModelContextConfig,
} from '../config/agent-prompts.js';

// ─── Types ──────────────────────────────────────────────

interface SkillInfo {
  readonly skillType: string;
  readonly level: string;
  readonly proficiency: number;
}

interface AgentInfo {
  readonly role: string;
  readonly personality: string | null;
  readonly skills: readonly SkillInfo[];
  readonly llmModel: string | null;
}

interface TaskContext {
  readonly title: string;
  readonly description: string | null;
}

interface ProjectContext {
  readonly name: string;
  readonly description: string | null;
}

interface FileContext {
  readonly filename: string;
  readonly content?: string;
}

export interface TokenBudget {
  readonly total: number;
  readonly role: number;
  readonly personality: number;
  readonly skills: number;
  readonly projectTask: number;
  readonly files: number;
  readonly conversation: number;
  readonly output: number;
}

export interface PromptBuildResult {
  readonly systemPrompt: string;
  readonly systemTokens: number;
  readonly maxConversationTokens: number;
  readonly maxMessages: number;
  readonly tokenBudget: TokenBudget;
}

// ─── Token estimation (~4 chars/token) ──────────────────

function estimateTokens(text: string): number {
  return Math.ceil(text.length / 4);
}

function truncateToTokenBudget(text: string, maxTokens: number): string {
  const maxChars = maxTokens * 4;
  if (text.length <= maxChars) return text;
  return text.slice(0, maxChars) + '\n[truncated]';
}

// ─── Model config resolution ────────────────────────────

function getModelConfig(model: string | null): ModelContextConfig {
  if (!model) return DEFAULT_CONTEXT_CONFIG;
  const lower = model.toLowerCase();
  for (const [prefix, config] of Object.entries(MODEL_CONTEXT_CONFIGS)) {
    if (lower.includes(prefix)) return config;
  }
  return DEFAULT_CONTEXT_CONFIG;
}

// ─── Budget calculation ─────────────────────────────────
// Task mode: role 5% + personality 5% + skills 5% + project/task 15% + files 20% + conversation 30% + output 20%
// Chat mode: files 10%, conversation 40% (shifted from files to conversation)

function calculateTokenBudget(totalTokens: number, mode: 'task' | 'chat'): TokenBudget {
  const filesPercent = mode === 'chat' ? 0.10 : 0.20;
  const conversationPercent = mode === 'chat' ? 0.40 : 0.30;

  return {
    total: totalTokens,
    role: Math.floor(totalTokens * 0.05),
    personality: Math.floor(totalTokens * 0.05),
    skills: Math.floor(totalTokens * 0.05),
    projectTask: Math.floor(totalTokens * 0.15),
    files: Math.floor(totalTokens * filesPercent),
    conversation: Math.floor(totalTokens * conversationPercent),
    output: Math.floor(totalTokens * 0.20),
  };
}

// ─── Layer 3: Skills context builder ────────────────────

function buildSkillsContext(skills: readonly SkillInfo[]): string {
  if (skills.length === 0) return '';

  const lines: string[] = [];
  for (const skill of skills) {
    const config = SKILL_LEVEL_CONFIG[skill.level] ?? SKILL_LEVEL_CONFIG.beginner;
    lines.push(
      `You are ${skill.skillType} level ${skill.level} (proficiency: ${skill.proficiency}/100). ` +
      `Can create subtasks up to ${config.subtaskDepth} levels deep. ` +
      config.autonomyDescription,
    );
  }
  return lines.join('\n');
}

// ─── Project/task context builder ───────────────────────

function buildProjectTaskContext(task?: TaskContext, project?: ProjectContext): string {
  const parts: string[] = [];
  if (project) {
    parts.push(`Project: ${project.name}`);
    if (project.description) parts.push(`Description: ${project.description}`);
  }
  if (task) {
    parts.push(`Current Task: ${task.title}`);
    if (task.description) parts.push(`Task Details: ${task.description}`);
  }
  return parts.join('\n');
}

// ─── File context builder (respects token budget) ───────

function buildFilesContext(files: readonly FileContext[], maxTokens: number): string {
  if (files.length === 0) return '';

  const parts: string[] = [];
  let tokensUsed = 0;

  for (const file of files) {
    const header = `--- ${file.filename} ---`;
    const headerTokens = estimateTokens(header);

    if (tokensUsed + headerTokens > maxTokens) break;

    if (file.content) {
      const remainingTokens = maxTokens - tokensUsed - headerTokens;
      const content = truncateToTokenBudget(file.content, remainingTokens);
      const section = `${header}\n${content}`;
      parts.push(section);
      tokensUsed += estimateTokens(section);
    } else {
      parts.push(header);
      tokensUsed += headerTokens;
    }
  }

  return parts.join('\n\n');
}

// ─── Main: build 3-layer system prompt ──────────────────

export function buildSystemPrompt(options: {
  readonly agent: AgentInfo;
  readonly task?: TaskContext;
  readonly project?: ProjectContext;
  readonly files?: readonly FileContext[];
  readonly mode?: 'task' | 'chat';
}): PromptBuildResult {
  const { agent, task, project, files, mode = 'task' } = options;
  const modelConfig = getModelConfig(agent.llmModel);
  const budget = calculateTokenBudget(modelConfig.contextTokens, mode);

  // Layer 1: Role base prompt
  const rolePrompt = truncateToTokenBudget(
    ROLE_PROMPTS[agent.role] ?? '',
    budget.role,
  );

  // Layer 2: Agent personality
  const personalityPrompt = agent.personality
    ? truncateToTokenBudget(agent.personality, budget.personality)
    : '';

  // Layer 3: Skills + autonomy context
  const skillsContext = truncateToTokenBudget(
    buildSkillsContext(agent.skills),
    budget.skills,
  );

  // Project/task context
  const projectTaskContext = truncateToTokenBudget(
    buildProjectTaskContext(task, project),
    budget.projectTask,
  );

  // File context
  const filesContext = buildFilesContext(files ?? [], budget.files);

  // Combine all layers into system prompt
  const sections: string[] = [];
  if (rolePrompt) sections.push(rolePrompt);
  if (personalityPrompt) sections.push(`## Personality\n${personalityPrompt}`);
  if (skillsContext) sections.push(`## Skills & Capabilities\n${skillsContext}`);
  if (projectTaskContext) sections.push(`## Current Context\n${projectTaskContext}`);
  if (filesContext) sections.push(`## Project Files\n${filesContext}`);

  const systemPrompt = sections.join('\n\n');
  const systemTokens = estimateTokens(systemPrompt);

  return {
    systemPrompt,
    systemTokens,
    maxConversationTokens: budget.conversation,
    maxMessages: modelConfig.maxMessages,
    tokenBudget: budget,
  };
}

// ─── Conversation history trimming ──────────────────────
// Reduce by 5-message steps to stay within token budget

export function trimConversationHistory(
  messages: ReadonlyArray<{ readonly role: string; readonly content: string }>,
  maxTokens: number,
  maxMessages: number,
): Array<{ readonly role: string; readonly content: string }> {
  // Apply max messages limit first
  let trimmed: Array<{ readonly role: string; readonly content: string }> =
    messages.length > maxMessages
      ? messages.slice(messages.length - maxMessages)
      : [...messages];

  // Reduce by 5-message steps until within token budget
  while (trimmed.length > 0) {
    const totalTokens = trimmed.reduce((sum, m) => sum + estimateTokens(m.content), 0);
    if (totalTokens <= maxTokens) break;
    const removeCount = Math.min(5, trimmed.length);
    trimmed = trimmed.slice(removeCount);
  }

  return trimmed;
}
