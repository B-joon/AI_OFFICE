/**
 * Test fixture factories.
 * Creates test data with sensible defaults, override any field.
 * Uses shared types for type safety — camelCase matches Drizzle schema.
 */
import type { AgentInsert, ProjectInsert, TaskInsert, ChatMessageInsert, TeamInsert, SkillInsert, TaskEventInsert } from '@ai-office/shared';
export declare function resetFixtureCounter(): void;
export declare function buildAgent(overrides?: Partial<AgentInsert & {
    id: string;
}>): AgentInsert & {
    id: string;
};
export declare function buildProject(overrides?: Partial<ProjectInsert & {
    id: string;
}>): ProjectInsert & {
    id: string;
};
export declare function buildTask(overrides?: Partial<TaskInsert & {
    id: string;
}>): TaskInsert & {
    id: string;
};
export declare function buildChatMessage(overrides?: Partial<ChatMessageInsert & {
    id: string;
}>): ChatMessageInsert & {
    id: string;
};
export declare function buildTeam(overrides?: Partial<TeamInsert & {
    id: string;
}>): TeamInsert & {
    id: string;
};
export declare function buildSkill(overrides?: Partial<SkillInsert & {
    id: string;
}>): SkillInsert & {
    id: string;
};
export declare function buildTaskEvent(overrides?: Partial<TaskEventInsert & {
    id: string;
}>): TaskEventInsert & {
    id: string;
};
//# sourceMappingURL=fixtures.d.ts.map