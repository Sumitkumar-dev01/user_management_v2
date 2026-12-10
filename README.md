# UMS 2.0

User Management System 2.0 is an npm workspace with an Express API and a React frontend. The four design baselines are in [Docs](Docs/).

| Path | Purpose |
| --- | --- |
| `backend/src` | HTTP entry points and layer-based folders for routes, controllers, services, repositories, queues, and workers |
| `backend/prisma` | Prisma 7 schema and migrations for MySQL |
| `backend/tests` | Unit and integration test folders |
| `frontend/src` | React Router, Redux Toolkit, credentialed Axios client, Tailwind CSS, and folders for role-specific screens |

## Local setup

Use Node.js 22.12+ on the 22.x line or Node.js 24.x, with npm. In PowerShell, run these commands from the workspace root when ready to install dependencies.

```powershell
npm.cmd install
Copy-Item backend/.env.example backend/.env
Copy-Item frontend/.env.example frontend/.env
npm.cmd run dev
```

The frontend opens at http://localhost:5173. The API serves liveness at http://localhost:3000/api/v1/health/live. Readiness at http://localhost:3000/api/v1/health/ready returns HTTP 200 when MySQL and Redis respond, or HTTP 503 when either is unavailable. The frontend and liveness endpoint can start without those services.

Use `npm.cmd run dev:api` or `npm.cmd run dev:web` to start either package independently. Use `npm.cmd run typecheck` and `npm.cmd run build` to check both packages after installation.

After setting `DATABASE_URL` in `backend/.env`, run these commands from the project root to apply the checked-in migrations and generate Prisma Client.

```powershell
npm.cmd exec --workspace @ums/backend -- prisma migrate deploy
npm.cmd run prisma:generate --workspace @ums/backend
```

The scaffold reserves folders for seed and bootstrap scripts, workers, and role-specific screens. Authentication, RBAC, other API routes, Swagger and Postman artifacts, and automated test cases belong to subsequent implementation phases.
