module.exports = {
  apps: [
    {
      name: 'ai-office-api',
      script: 'packages/server/dist/server.js',
      instances: 1,
      max_memory_restart: '512M',
      kill_timeout: 35000,
      merge_logs: true,
      log_date_format: 'YYYY-MM-DD HH:mm:ss Z',
      env: {
        NODE_ENV: 'production',
      },
    },
  ],
};
