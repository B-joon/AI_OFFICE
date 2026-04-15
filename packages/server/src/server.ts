import { env } from './lib/env.js';
import { buildApp } from './app.js';
import { closeRedis } from './lib/redis.js';
import { closeAllQueues } from './queues/index.js';
import { stopLlmWorker } from './queues/llm-worker.js';
import { stopCleanupWorker, startCleanupWorker, registerBudgetResetJob } from './queues/cleanup-worker.js';

async function main(): Promise<void> {
  const app = await buildApp();

  // Start workers and register repeat jobs
  startCleanupWorker();
  await registerBudgetResetJob();

  const shutdown = async (signal: string): Promise<void> => {
    app.log.info(`Received ${signal}, shutting down gracefully…`);
    await stopLlmWorker();
    await stopCleanupWorker();
    await closeAllQueues();
    await app.close();
    await closeRedis();
    process.exit(0);
  };

  process.on('SIGTERM', () => shutdown('SIGTERM'));
  process.on('SIGINT', () => shutdown('SIGINT'));

  await app.listen({ host: '0.0.0.0', port: env.PORT });
  app.log.info(`Server listening on http://0.0.0.0:${env.PORT}`);
}

main().catch((err) => {
  console.error('Failed to start server:', err);
  process.exit(1);
});
