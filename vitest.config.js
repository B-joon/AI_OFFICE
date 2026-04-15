import { defineConfig } from 'vitest/config';
export default defineConfig({
    test: {
        projects: [
            {
                extends: true,
                test: {
                    name: 'server',
                    root: './packages/server',
                    include: ['tests/**/*.test.ts', 'src/**/*.test.ts'],
                    environment: 'node',
                    setupFiles: ['tests/setup.ts'],
                    env: {
                        DATABASE_URL: 'postgresql://ai_office:ai_office_dev@localhost:40000/ai_office',
                        REDIS_URL: 'redis://localhost:40001',
                        ACCESS_CODE: 'testcode1234',
                        JWT_SECRET: 'test-jwt-secret-minimum-32-characters-long',
                        ANTHROPIC_API_KEY: 'sk-ant-test-key-for-testing-only',
                        LOG_LEVEL: 'silent',
                    },
                },
            },
            {
                extends: true,
                test: {
                    name: 'client',
                    root: './packages/client',
                    include: ['tests/**/*.test.ts', 'src/**/*.test.ts'],
                    environment: 'node',
                },
            },
        ],
        coverage: {
            provider: 'istanbul',
            reporter: ['text', 'json', 'html'],
            thresholds: {
                statements: 80,
                branches: 80,
                functions: 80,
                lines: 80,
            },
            include: [
                'packages/server/src/services/**',
                'packages/server/src/routes/**',
                'packages/server/src/lib/**',
                'packages/shared/src/**',
            ],
            exclude: [
                '**/*.test.ts',
                '**/node_modules/**',
                'packages/client/src/features/office/engine/**',
            ],
        },
    },
});
//# sourceMappingURL=vitest.config.js.map