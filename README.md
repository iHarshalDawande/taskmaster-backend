# taskmaster backend

a collaborative task tracking backend built with a zero-dependency Node.js core (`http`, `crypto`, `node:test`, `node:assert`). it includes rotating JWT auth, team-scoped RBAC, task CRUD with filtering and search, comments and attachments, RFC 6455 WebSocket notifications, an AI task breakdown endpoint, OpenAPI 3.1 docs, and a Prisma + PostgreSQL schema.

![taskmaster openapi docs](./assets/preview.png)

## quick start

```bash
npm start
```

run the integration suite:

```bash
npm test
```

| command | purpose |
| :--- | :--- |
| `npm start` | starts HTTP + WebSocket server on port `3000` (in-memory store by default) |
| `npm test` | runs all 6 integration tests (auth, RBAC, CRUD, comments, WS, AI breakdown) |
| `docker compose up --build` | runs app alongside PostgreSQL 16 |

open `/api/docs` for the OpenAPI UI or `/api/openapi.json` for the raw spec. `postman_collection.json` is included at the root.

## how it works

```mermaid
flowchart TB
  C["REST & WebSocket Clients"] --> R["HTTP Router & JSON Validator"]
  R --> A["Auth & RBAC Middleware"]
  R --> WS["NotificationHub (RFC 6455)"]
  A --> S["Routes & AI Generator Service"]
  S --> REPO["Repository Contract"]
  REPO --> MEM["MemoryRepository (default)"]
  REPO --> PRISMA["Prisma + PostgreSQL (schema.prisma)"]
  S --> AI["AI Provider (Offline / Gemini / OpenAI)"]
```

- **swappable storage.** the default `MemoryRepository` lets anyone boot the server and run tests with zero database setup, while `prisma/schema.prisma` defines the production PostgreSQL schema behind the same repository contract.
- **auth & refresh rotation.** passwords are hashed with `crypto.scrypt` (random 16-byte salt, `timingSafeEqual`). HS256 access and refresh tokens carry unique `jti` claims; refresh tokens rotate on every use and are stored as SHA-256 digests to block replay.
- **team RBAC.** every team, task, comment, and attachment endpoint checks role before reading or mutating state and returns `403 Forbidden` on violations.
- **live updates.** RFC 6455 WebSocket server at `/ws?token=<jwt>` broadcasts task created, updated, assigned, and commented events.
- **ai task breakdowns.** `POST /api/tasks/ai-generate` runs behind a swappable provider (`offline` deterministic default, optional `GEMINI_API_KEY` or `OPENAI_API_KEY`).

## rbac matrix

| action | `OWNER` | `ADMIN` | `MEMBER` | non-member |
| :--- | :---: | :---: | :---: | :---: |
| read team, tasks, comments | yes | yes | yes | `403` |
| create / update tasks & comments | yes | yes | yes | `403` |
| delete tasks | yes | yes | `403` | `403` |
| invite / manage members | yes | yes | `403` | `403` |
| delete team | yes | `403` | `403` | `403` |

## api

| group | endpoints |
| :--- | :--- |
| health & docs | `GET /api/health`, `GET /api/openapi.json`, `GET /api/docs` |
| auth & profile | `POST /api/auth/register`, `POST /api/auth/login`, `POST /api/auth/refresh`, `GET/PATCH /api/me` |
| teams & members | `GET/POST /api/teams`, `GET /api/teams/:id`, `POST /api/teams/:id/members` |
| tasks | `GET/POST /api/tasks` (filter, sort, search, paginate), `GET/PATCH/DELETE /api/tasks/:id`, `POST /api/tasks/ai-generate` |
| collaboration | `GET/POST /api/tasks/:id/comments`, `GET/POST /api/tasks/:id/attachments` |
| realtime | `WS /ws?token=<access_token>` |

## security & next

- payload size cap (`1 MB`), `X-Content-Type-Options: nosniff`, `X-Frame-Options: DENY`, `Referrer-Policy: no-referrer`, and explicit CORS headers.
- set strong 32+ byte `JWT_SECRET` and `JWT_REFRESH_SECRET` values in production.
- next: Redis pub/sub for multi-node WebSocket fan-out, auth rate limiting, and S3 presigned attachment uploads.

## license

[MIT](./LICENSE)

---

<div align="center">
  <a href="https://github.com/iHarshalDawande">
    <img src="./assets/hrshl-mark.png" alt="hrshl." width="96" />
  </a>
</div>
