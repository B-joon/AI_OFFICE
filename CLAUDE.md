# AI Office Project

## Tech Stack
- Node 22, TypeScript, Fastify 5, React 19, PixiJS 8, Zustand 5
- Drizzle ORM, BullMQ 5, Vite 6, Tailwind 4
- PostgreSQL 17, Redis 8, LiteLLM

## Docker Port Mapping

All services use 40000-series ports to avoid Windows Hyper-V reserved port conflicts.

| Service      | Host Port | Container Port | Variable        |
|--------------|-----------|----------------|-----------------|
| PostgreSQL   | 40000     | 5432           | POSTGRES_PORT   |
| Redis        | 40001     | 6379           | REDIS_PORT      |
| LiteLLM      | 40002     | 4000           | LITELLM_PORT    |
| App (server) | 40003     | 3000           | APP_PORT        |
| Vite (client)| 40004     | 5173           | VITE_PORT       |

## Docker Commands

```bash
# Start infra (postgres + redis)
docker-compose up -d postgres redis

# Start all including app dev server
docker-compose --profile dev up -d

# Stop all
docker-compose down

# Run npm commands inside Docker
MSYS_NO_PATHCONV=1 docker run --rm -v "D:/ai_office:/app" -w "/app" node:22-alpine <command>
```

## Connection URLs (local dev)
- DATABASE_URL: `postgresql://ai_office:ai_office_dev@localhost:40000/ai_office`
- REDIS_URL: `redis://localhost:40001`
- LITELLM_PROXY_URL: `http://localhost:40002`

## Monorepo Structure
```
packages/
  shared/   — types, constants (imported by both server & client)
  server/   — Fastify API + WebSocket
  client/   — React + PixiJS + Vite
```

Build order: shared → server → client

## Development Rules
- Local machine: code editing ONLY
- All runtime (npm install, dev server, tests, builds): inside Docker
- Git Bash on Windows: use `MSYS_NO_PATHCONV=1` prefix for docker commands with paths
