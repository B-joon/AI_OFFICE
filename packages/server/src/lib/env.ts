import { z } from 'zod';
import fs from 'node:fs';
import path from 'node:path';

const envSchema = z.object({
  // Required
  DATABASE_URL: z.string().url(),
  REDIS_URL: z.string().url(),
  ACCESS_CODE: z.string().min(8),
  JWT_SECRET: z.string().min(32),

  // LLM API keys (at least 1 required)
  ANTHROPIC_API_KEY: z.string().optional(),
  OPENAI_API_KEY: z.string().optional(),
  GEMINI_API_KEY: z.string().optional(),

  // Optional with defaults
  PORT: z.coerce.number().default(3000),
  LITELLM_PROXY_URL: z.string().url().optional(),
  OLLAMA_BASE_URL: z.string().url().optional(),
  UPLOAD_DIR: z.string().default('./uploads'),
  BACKUP_DIR: z.string().default('./backups'),
  LOG_LEVEL: z.enum(['fatal', 'error', 'warn', 'info', 'debug', 'trace']).default('info'),
  CORS_ORIGIN: z.string().default('*'),
}).refine(
  (data) => {
    const keys = [data.ANTHROPIC_API_KEY, data.OPENAI_API_KEY, data.GEMINI_API_KEY];
    return keys.some((key) => key !== undefined && key.length > 0);
  },
  { message: 'At least one LLM API key is required (ANTHROPIC_API_KEY, OPENAI_API_KEY, or GEMINI_API_KEY)' },
);

export type Env = z.infer<typeof envSchema>;

function ensureDirectory(dirPath: string): void {
  const resolved = path.resolve(dirPath);
  try {
    fs.mkdirSync(resolved, { recursive: true });
  } catch (err) {
    console.error(`Failed to create directory: ${resolved}`);
    process.exit(1);
  }
}

function validateEnv(): Env {
  const result = envSchema.safeParse(process.env);

  if (!result.success) {
    console.error('Environment validation failed:');
    for (const issue of result.error.issues) {
      const field = issue.path.join('.') || 'env';
      console.error(`  - ${field}: ${issue.message}`);
    }
    process.exit(1);
  }

  // result.data is T | undefined in Zod 4 with .refine(), but guaranteed defined after success check
  const env = result.data!;

  ensureDirectory(env.UPLOAD_DIR);
  ensureDirectory(env.BACKUP_DIR);

  return env;
}

export const env = validateEnv();
