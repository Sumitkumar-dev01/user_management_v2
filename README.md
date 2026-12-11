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

The default tests use isolated fixtures and make no application database writes. The opt-in MySQL suite has separate setup requirements below. The API exposes health, documentation, and core authentication. Protected RBAC endpoints remain planned.

## Initialize roles and permissions

With the checked-in migration applied and Prisma Client generated, run this from the project root against the intended database.

```powershell
npm.cmd exec --workspace @ums/backend -- prisma db seed
```

The seed initializes a completely empty RBAC catalog in one Serializable transaction, with up to three attempts for Prisma serialization and unique-constraint conflicts. It preserves valid initialized data and reports missing editable defaults. Unknown records, unsupported mappings, malformed resource/action pairs, incomplete catalogs and missing mandatory grants stop initialization with a sanitized description. The seed does not restore removed editable grants or repair existing catalog records.

| Role | Default grants |
| --- | --- |
| `SUPER_ADMIN` | Administrator management, administrative audit, Super Admin invitation, permission read and update, and self-service |
| `ADMIN` | Regular-user management and approval, regular-user audit, and self-service |
| `USER` | Self-service for the authenticated account |

## Provision the first Super Admin

Run this only after RBAC initialization. A trusted operator must first establish ownership of the mailbox. The separate attestation prompt records that the operator verified it out of band, and bootstrap then sets the email verification timestamp. Confirm the exact database target as `host:port/database` without credentials, for example `localhost:3306/ums`. The password must have at least 12 characters and fit within bcrypt's 72-byte UTF-8 limit.

```powershell
npm.cmd run bootstrap:super-admin --workspace @ums/backend
```

The CLI prompts for missing inputs in an interactive terminal and hides the password as you type it. Noninteractive runs can supply the existing `BOOTSTRAP_*` inputs through environment variables. The CLI requires initialized RBAC data, refuses an occupied email, and serializes initial account creation on the Super Admin role row. Use an invitation for later Super Admin accounts when that workflow is available.

When adding protected routes, authentication must first establish `request.authenticatedPrincipal`. A resource guard takes a server-resolved account or role scope, then checks current MySQL account state and grants. Collection queries must apply the authorized role scope themselves. Future permission writes must resolve and authorize inside their write transaction, with the target role and other affected records locked as needed.

### Phase 2.1 permission policy decision

The approved Phase 2.1 mandatory grants refine the general protected-mapping language in the PRD and HLD. The Database Design's role and mapping schema and the API Design's complete `permissionIds` replacement payload remain applicable.

| Role | Default | Allowed | Mandatory | Editable |
|---|---:|---:|---:|---:|
| `SUPER_ADMIN` | 18 | 18 | 7 | 11 |
| `ADMIN` | 17 | 17 | 4 | 13 |
| `USER` | 4 | 4 | 4 | 0 |
| Total | 39 | 39 | 15 | 24 |

Defaults apply only when seeding. Allowed grants are the assignment ceiling. All roles must retain the four `self:*` grants defined individually in the catalog. Super Admin must also retain `permission:read`, `permission:update`, and `super_admin:invite`. Editable grants are allowed grants minus mandatory ones. A role can have zero editable grants while retaining a valid effective set. The replacement guard checks the complete effective set and only admits Admin and User target roles. The editable classification does not make Super Admin an authorized replacement target.

Membership functions answer questions about persisted role grants. Use the full authorization service for every protected operation. A role guard is a coarse prerequisite. Scope checks must bind to the exact resource or collection predicate used by the operation. Resolve account targets and ownership in persistence, and coordinate authorization and writes in the same transaction when the decision can otherwise become stale.

### Isolated MySQL verification

The opt-in suite requires an empty, exclusively reserved MySQL schema named with the suffix `_rbac_test`. Provision it with separate least-privilege test credentials after approval, then apply the existing migrations to that database only. Before the approved migration operation, set the CLI datasource to the dedicated test target and independently verify its name. Keep the normal development datasource distinct for running the suite. The suite refuses the development database name, validates the actual selected name and checks all application tables for existing records before writing fixtures. It removes its recorded fixtures after the run. Do not point a second process at the dedicated schema during verification.

Provide `TEST_DATABASE_URL` through the local process environment, and keep it out of command history, logs and committed files. Normal startup does not read it. With the test datasource already configured, run:

```powershell
npm.cmd test
npm.cmd run build --workspace @ums/backend
Push-Location backend
try {
  $env:NODE_ENV = 'test'
  $env:RUN_RBAC_MYSQL = '1'
  $env:TEST_DATABASE_CONFIRM = 'ums_rbac_test'
  node --experimental-vm-modules ../node_modules/jest/bin/jest.js --runInBand tests/integration/rbac-mysql.test.mjs
} finally {
  Remove-Item Env:RUN_RBAC_MYSQL, Env:TEST_DATABASE_CONFIRM -ErrorAction SilentlyContinue
  Pop-Location
}
```

Run the opt-in commands in a disposable shell. Setup and migration are separate operator steps. Tests cover real transaction rollback, seed serialization and grant preservation, and distinct MySQL connections competing for the bootstrap role lock.

### Error safety and database configuration

Use controlled public messages for HTTP errors. Internal messages, causes and stacks stay out of responses and diagnostic logs. The validation envelope keeps issue codes and locations, and exposes a top-level path only when it is a declared schema field. Logs use controlled failure categories and request IDs. The Prisma MariaDB pool-acquisition errno maps to dependency unavailability when the adapter supplies its structured metadata.

The runtime and Prisma CLI derive host, port, credentials and schema from the same `DATABASE_URL`. Use a plain MySQL URL for the common local configuration. Runtime defaults to two-second connect, acquire and socket settings with a five-connection pool. An explicit positive `connect_timeout` is interpreted in seconds for CLI parity. Runtime recognizes `sslaccept=strict` and the legacy runtime flag `ssl=true`, with certificate verification retained. Unsupported certificate options (`sslcert`, `sslidentity`, `sslpassword`), conflicting TLS flags and insecure certificate acceptance are rejected by the runtime. The CLI interprets its own connection options. For example, `pool_timeout`, `connection_limit` and `socket_timeout` do not change the runtime adapter's fixed pool and socket settings. Validate paired runtime and CLI settings on the intended database before using a custom TLS configuration.

Deferred work includes configurable bcrypt cost and benchmarking, inherited readiness drain tracking, Redis readiness log routing, request abort logging, and formal OpenAPI response validation. Phase 3 must supply trusted authentication and session checks before protected routes are mounted.

## Phase 3.1 API design addendum

This decision updates API Design v1.0 page 2. Registration requires `name`, `email`, `password`, and `confirmPassword`. Zod rejects unknown fields. Registration returns 201 with safe account fields and does not send verification email or establish a session. New accounts require a later verified lifecycle transition before login.

| Endpoint | Success | Browser requirements |
|---|---|---|
| POST `/api/v1/auth/register` | 201, registered account | Exact trusted `Origin`. Five requests per socket IP per hour. |
| POST `/api/v1/auth/login` | 200, `data.user` and `data.csrfCredential` | Exact trusted `Origin`. Five failed attempts per normalized account per 15 minutes and 25 attempts per socket IP by default. |
| POST `/api/v1/auth/logout` | 200, owned session revoked and cookie cleared | Exact trusted `Origin`, current access cookie and `X-CSRF-Token`. No body is required. |

Keep the CSRF credential in memory and discard it on logout. After reload or CSRF expiry, sign in again to establish a fresh session and credential. There is no credential recovery endpoint. An older session expires naturally unless it is still accessible with its own credential and revoked. Logout returns 401 for missing, malformed, expired, revoked or concurrently revoked credentials. It returns 403 for an ineligible account, rejected Origin or failed CSRF validation. Failed requests do not clear the cookie or claim revocation. On a persistence error, retry with the original credentials when the service recovers. A request that already passed its session check can remain in flight.

The HttpOnly access cookie is host-only with Path `/api/v1` and SameSite=Lax. It is Secure in production. Authentication responses use `Cache-Control: no-store`. The cookie and CSRF expiration are bounded by the signed JWT expiration. The JWT and CSRF credential are signed before the login transaction persists the session. The credentials are delivered only after commit. HTTP delivery is outside the database transaction. Signed session-bound CSRF mitigates cross-site requests. Script running on the trusted origin can still act on behalf of the browser.

Set a trusted `Origin` header explicitly in Postman or another non-browser client. For Swagger hosted on localhost, include the Swagger page's own origin in the local `FRONTEND_ORIGIN` list. Production requires trusted HTTPS origins. Browser preflight does not need cookies or CSRF. The limited operations for verified pending and rejected Users are own status, permitted rejection resubmission, and logout. Only logout is mounted in this phase. A suspended account stays denied until an explicit authorized lifecycle transition, including after its suspension timestamp has passed.

The limiter is process-local and resets on restart. A configurable IP threshold defaults to 25 per 15 minutes. Successful login releases its account reservation and preserves prior failures until they expire. It also preserves IP attempt counts. At memory capacity new keys receive 429 with Retry-After until cleanup frees space. Express retains the default untrusted proxy policy and ignores caller-supplied forwarding headers. Deployment behind a reverse proxy will need an explicit trusted-proxy decision. Password costs 10–14 are supported and default to 12. A benchmark on the intended deployment is still needed.

### Local authentication configuration

Set `JWT_ACCESS_SECRET` and `CSRF_SIGNING_SECRET` in the ignored `backend/.env` before starting the app. Generate them independently using a local cryptographic generator such as Node's `crypto.randomBytes(32).toString("hex")`, and transfer the outputs directly into your local secret configuration without sharing or logging the values. Both must be distinct 64-character hex strings. The access token lifetime is fixed at 15 minutes and bounded by `AUTH_SESSION_SECONDS`. `CSRF_SECONDS` cannot exceed the session lifetime. `JWT_ISSUER`, `JWT_AUDIENCE`, `BCRYPT_COST`, `AUTH_LOGIN_IP_LIMIT`, `AUTH_RATE_CAPACITY`, and `AUTH_RATE_SWEEP_SECONDS` have documented defaults in `backend/.env.example`.

### Phase 3.1 MySQL verification

Use the same explicitly authorized empty and migrated `_rbac_test` database described above. Run the RBAC and authentication suites separately. Supply `TEST_DATABASE_URL` and `TEST_DATABASE_CONFIRM` without printing credentials. Set `NODE_ENV=test` and `RUN_AUTH_MYSQL=1` in a disposable shell, leave `RUN_RBAC_MYSQL` unset, build the backend, and run the following from `backend`.

```powershell
node --experimental-vm-modules ../node_modules/jest/bin/jest.js --runInBand tests/integration/auth-mysql.test.mjs
```

The opt-in suite checks concurrent normalized registration, controlled rollback, login/session persistence, ownership and revocation. Normal `npm.cmd test` does not opt in. Provisioning and applying migrations to a test schema requires separate authorization.

### Interactive local Swagger

Run with `NODE_ENV=development`. Add the exact Swagger origin (normally `http://localhost:3000`) to the existing `FRONTEND_ORIGIN` list in `backend/.env` and restart the API. Open `/api-docs/` on that hostname, expand an operation, choose **Try it out**, and then choose **Execute**. Browser POSTs supply Origin automatically. Registration creates an unverified account, so use an existing eligible account to test login. For logout, copy `data.csrfCredential` from the login response into **Authorize > csrfAuth**. Leave `cookieAuth` blank so the browser uses the HttpOnly cookie from login. Clear the Swagger CSRF authorization after logout.
