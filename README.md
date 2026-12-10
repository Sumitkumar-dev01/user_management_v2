# UMS 2.0

User Management System 2.0 is an npm workspace with an Express API and a React frontend. The four design baselines are in [Docs](Docs/).

| Path | Purpose |
| --- | --- |
| `backend/src` | HTTP entry points and layer-based folders for routes, controllers, services, repositories, queues, and workers |
| `backend/prisma` | Prisma 7 schema and migrations for MySQL |
| `backend/tests` | Jest and Supertest foundation tests |
| `frontend/src` | React Router, Redux Toolkit, credentialed Axios client, Tailwind CSS, and folders for role-specific screens |

## Local setup

Use Node.js 22.12+ on the 22.x line or Node.js 24.x, npm, and MySQL. Run these commands in PowerShell from the project root.

```powershell
npm.cmd ci
if (!(Test-Path backend/.env)) { Copy-Item backend/.env.example backend/.env }
if (!(Test-Path frontend/.env)) { Copy-Item frontend/.env.example frontend/.env }
```

Set `DATABASE_URL` for your MySQL database in `backend/.env`. Review any pending migrations before deploying them. Generate Prisma Client before starting the API, building, or running the tests.

```powershell
npm.cmd run prisma:validate --workspace @ums/backend
npm.cmd exec --workspace @ums/backend -- prisma migrate status
npm.cmd exec --workspace @ums/backend -- prisma migrate deploy
npm.cmd run prisma:generate --workspace @ums/backend
npm.cmd run dev:api
```

Swagger UI is available at [localhost:3000/api-docs](http://localhost:3000/api-docs/). The frontend can be started separately with `npm.cmd run dev:web`.

| Endpoint | Behavior |
| --- | --- |
| `GET /api/v1/health/live` | Returns 200 while the API process can handle requests. |
| `GET /api/v1/health/ready` | Returns 200 when MySQL and any configured Redis instance respond, or 503 otherwise. |

The API checks MySQL before listening. Set `REDIS_URL` to include a Redis ping in readiness, or leave it blank to run Phase 1 with MySQL alone. Redis will become required when features depend on it. Set `FRONTEND_ORIGIN` to a comma-separated list of allowed browser origins. Log level, console format, file size and retention are configurable in `backend/.env.example`. Rotating JSON logs are written under `backend/logs`.

```powershell
npm.cmd run typecheck
npm.cmd test
npm.cmd run build --workspace @ums/backend
$env:NODE_ENV = 'production'
npm.cmd start --workspace @ums/backend
```

The tests use mocked readiness outcomes and make no application database writes. Phase 1 exposes health and documentation. Authentication and business endpoints are planned for subsequent phases.
