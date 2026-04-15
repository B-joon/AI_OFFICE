import postgres from 'postgres';
import { drizzle } from 'drizzle-orm/postgres-js';
import { eq } from 'drizzle-orm';
import * as schema from './schema.js';

const DATABASE_URL = process.env.DATABASE_URL;
if (!DATABASE_URL) {
  console.error('DATABASE_URL is required');
  process.exit(1);
}

const queryClient = postgres(DATABASE_URL, { max: 1 });
const db = drizzle(queryClient, { schema });

async function seed() {
  console.log('Seeding database...');

  // 1. Secretary agent
  const secretaryCharacterConfig = {
    spriteId: 'char-secretary',
    colorPalette: { primary: '#4A90D9', secondary: '#F5A623' },
    deskId: 'desk-1',
    accessories: [],
  };

  await db.insert(schema.agents).values({
    name: 'Secretary',
    role: 'secretary',
    personality: 'Professional, organized, and helpful. Routes tasks to the right team members efficiently.',
    characterConfig: secretaryCharacterConfig,
    status: 'idle',
    llmModel: 'claude-haiku-4-5',
  }).onConflictDoNothing();

  console.log('  - Secretary agent created');

  // 2. Secretary skills (routing, communication, team_coordination)
  const secretaryRows = await db
    .select({ id: schema.agents.id })
    .from(schema.agents)
    .where(eq(schema.agents.role, 'secretary'))
    .limit(1);

  if (secretaryRows.length > 0) {
    const secretaryId = secretaryRows[0].id;
    const skillTypes = ['routing', 'communication', 'team_coordination'];

    for (const skillType of skillTypes) {
      await db.insert(schema.skills).values({
        agentId: secretaryId,
        skillType,
        level: 'beginner',
        proficiency: 0,
      }).onConflictDoNothing();
    }
    console.log('  - Secretary skills created');
  }

  // 3. Provider settings (4 providers)
  const providers = [
    { provider: 'anthropic', rpmLimit: null, tpmLimit: null, internalRatio: 80, maxConcurrent: 3, isEnabled: true },
    { provider: 'openai', rpmLimit: null, tpmLimit: null, internalRatio: 80, maxConcurrent: 3, isEnabled: true },
    { provider: 'google', rpmLimit: null, tpmLimit: null, internalRatio: 80, maxConcurrent: 3, isEnabled: true },
    { provider: 'ollama', rpmLimit: null, tpmLimit: null, internalRatio: 80, maxConcurrent: 1, isEnabled: true },
  ];

  for (const p of providers) {
    await db.insert(schema.providerSettings).values(p).onConflictDoNothing();
  }
  console.log('  - Provider settings created');

  // 4. Budget settings (scope='total')
  await db.insert(schema.budgetSettings).values({
    dailyLimitUsd: '15.00',
    warningThreshold: 80,
    blockThreshold: 100,
    allowOverBudget: false,
    resetHour: 0,
    timezone: 'Asia/Seoul',
    scope: 'total',
  }).onConflictDoNothing();

  console.log('  - Budget settings created');

  // 5. Model pricing
  const models = [
    { model: 'claude-haiku-4-5', provider: 'anthropic', inputCostPerMillion: '0.8000', outputCostPerMillion: '4.0000', isLocal: false },
    { model: 'claude-sonnet-4-6', provider: 'anthropic', inputCostPerMillion: '3.0000', outputCostPerMillion: '15.0000', isLocal: false },
    { model: 'claude-opus-4-6', provider: 'anthropic', inputCostPerMillion: '15.0000', outputCostPerMillion: '75.0000', isLocal: false },
    { model: 'gpt-4o', provider: 'openai', inputCostPerMillion: '2.5000', outputCostPerMillion: '10.0000', isLocal: false },
    { model: 'gemini-2.5-flash', provider: 'google', inputCostPerMillion: '0.1500', outputCostPerMillion: '0.6000', isLocal: false },
    { model: 'ollama/llama3.2', provider: 'ollama', inputCostPerMillion: '0.0000', outputCostPerMillion: '0.0000', isLocal: true },
  ];

  for (const m of models) {
    await db.insert(schema.modelPricing).values(m).onConflictDoNothing();
  }
  console.log('  - Model pricing created');

  console.log('Seed completed successfully.');
  await queryClient.end();
}

seed().catch((err) => {
  console.error('Seed failed:', err);
  process.exit(1);
});
