# TaskMaster Backend API

A collaborative task tracking backend built with **Node.js 20+**, **PostgreSQL / Prisma schema**, **JWT authentication**, **team RBAC**, **RFC 6455 WebSocket live notifications**, **comments & attachment metadata**, and a **swappable AI task breakdown generator**.

Runs **immediately with zero external runtime dependencies** using Node built-ins (`http`, `crypto`, `node:test`, `node:assert`) while keeping a production-ready `prisma/schema.prisma`, `Dockerfile`, `docker-compose.yml`, OpenAPI 3.1 spec, and Postman collection in sync.

---

## Architecture

```mermaid
flowchart LR
  Client["REST / WebSocket Client"] -->|HTTP JSON| Router["HTTP Router & Validation"]
  Client -->|WS /ws?token=JWT| Hub["NotificationHub (RFC 6455)"]

  Router --> Auth["Auth & RBAC Middleware"]
  Auth --> Routes["Route Handlers (Auth, Teams, Tasks, Comments, Docs)"]

  Routes --> Repo["Repository Contract"]
  Repo --> Mem["MemoryRepository (default zero-dep)"]
  Repo -.-> Prisma["PostgreSQL via Prisma (schema.prisma)"]

  Routes --> AI["TaskBreakdownProvider Interface"]
  AI --> Offline["OfflineDeterministicProvider"]
  AI -.-> Gemini["Gemini REST Hook"]
  AI -.-> OpenAI["OpenAI REST Hook"]

  Routes -->|Broadcast domain events| Hub
```

### Entity-Relationship Diagram

```mermaid
erDiagram
  USER ||--o{ TEAM_MEMBER : joins
  TEAM ||--o{ TEAM_MEMBER : has
  TEAM ||--o{ TASK : contains
  USER ||--o{ TASK : creates
  USER ||--o{ TASK : assigned_to
  TASK ||--o{ COMMENT : has
  USER ||--o{ COMMENT : authors
  TASK ||--o{ ATTACHMENT : has
  USER ||--o{ ATTACHMENT : uploads

  USER {
    string id PK
    string email UK
    string name
    string password_hash
    string refresh_token
  }
  TEAM {
    string id PK
    string name
    string slug UK
  }
  TEAM_MEMBER {
    string id PK
    string team_id FK
    string user_id FK
    enum role "OWNER|ADMIN|MEMBER"
  }
  TASK {
    string id PK
    string team_id FK
    string title
    enum status "TODO|IN_PROGRESS|IN_REVIEW|DONE"
    enum priority "LOW|MEDIUM|HIGH|URGENT"
    string creator_id FK
    string assignee_id FK
  }
  COMMENT {
    string id PK
    string task_id FK
    string author_id FK
    string body
  }
  ATTACHMENT {
    string id PK
    string task_id FK
    string uploader_id FK
    string filename
    string mime_type
    int size_bytes
    string storage_url
  }
```

---

## Quick Start

### 1. Zero-Dependency Local Run

Requires Node.js **20+** (no `npm install` needed to run or test):

```bash
node src/server.js
```

- API Base: `http://localhost:3000`
- Interactive API Docs: `http://localhost:3000/api/docs`
- OpenAPI 3.1 Spec: `http://localhost:3000/api/openapi.json`
- WebSocket Endpoint: `ws://localhost:3000/ws?token=<accessToken>`

### 2. Run Automated Integration Tests

```bash
node --test tests/api.test.js
```

Or via npm:

```bash
npm test
```

### 3. Docker Compose (API + PostgreSQL 16)

```bash
cp .env.example .env
docker compose up --build
```

---

## API Reference

| Method | Path | Auth | Description |
|--------|------|------|-------------|
| `GET` | `/api/health` | Public | Service health, store mode, and active AI provider |
| `POST` | `/api/auth/register` | Public | Register account, hash password with `scrypt`, issue JWT pair |
| `POST` | `/api/auth/login` | Public | Authenticate credentials and issue JWT pair |
| `POST` | `/api/auth/refresh` | Public | Rotate refresh token and issue new token pair |
| `GET` | `/api/auth/me` | Bearer | Current user profile and team memberships |
| `PATCH` | `/api/auth/me` | Bearer | Update user name, bio, or avatar URL |
| `POST` | `/api/teams` | Bearer | Create team (creator becomes `OWNER`) |
| `GET` | `/api/teams` | Bearer | List user teams with roles |
| `GET` | `/api/teams/:teamId` | Member | Team details and member roster |
| `POST` | `/api/teams/:teamId/members` | OWNER/ADMIN | Add or invite user to team (`403` for `MEMBER`) |
| `PATCH` | `/api/teams/:teamId/members/:userId` | OWNER | Change member role (`403` for `ADMIN`/`MEMBER`) |
| `DELETE` | `/api/teams/:teamId/members/:userId` | OWNER/ADMIN/Self | Remove member from team |
| `POST` | `/api/tasks` | Member | Create task and broadcast `task.created` / `task.assigned` |
| `GET` | `/api/tasks` | Bearer | Filter (`status`, `priority`, `assigneeId`, `teamId`), search (`q`), sort (`sortBy`, `sortOrder`), paginate (`page`, `limit`) |
| `GET` | `/api/tasks/:taskId` | Member | Task detail with comments and attachment metadata |
| `PATCH` | `/api/tasks/:taskId` | Member | Update task and broadcast `task.updated` / `task.assigned` |
| `DELETE` | `/api/tasks/:taskId` | Creator / Admin+ | Delete task (`403` for non-creator `MEMBER`) |
| `POST` | `/api/tasks/ai-generate` | Bearer | Generate structured subtask breakdown (optional `persist=true`) |
| `GET` | `/api/tasks/:taskId/comments` | Member | List comments on a task |
| `POST` | `/api/tasks/:taskId/comments` | Member | Add comment and broadcast `comment.created` |
| `DELETE` | `/api/tasks/:taskId/comments/:commentId` | Author / Admin+ | Delete comment |
| `GET` | `/api/tasks/:taskId/attachments` | Member | List attachment metadata |
| `POST` | `/api/tasks/:taskId/attachments` | Member | Save attachment metadata and broadcast `attachment.added` |
| `DELETE` | `/api/tasks/:taskId/attachments/:attachmentId` | Uploader / Admin+ | Delete attachment metadata |
| `GET` | `/api/openapi.json` | Public | OpenAPI 3.1.0 specification JSON |
| `GET` | `/api/docs` | Public | Zero-dependency interactive API documentation |

---

## WebSocket Real-Time Events

Connect with a valid access JWT:

```
ws://localhost:3000/ws?token=<accessToken>
```

Events broadcast to members of the affected team:
- `connection.ready` — sent immediately after handshake
- `task.created` — new task created (including AI-persisted subtasks)
- `task.updated` — task fields modified
- `task.deleted` — task removed
- `task.assigned` — task assignee set or changed
- `comment.created` — comment added to a task
- `attachment.added` — attachment metadata added to a task
- `team.member_added` — member added to a team

---

## AI Task Breakdown Configuration

`POST /api/tasks/ai-generate` uses a swappable `TaskBreakdownProvider` interface (`src/services/ai-generator.js`):

| `AI_PROVIDER` | Required Env Var | Behavior |
|---------------|-----------------|----------|
| `offline` (default) | None | Deterministic engineering task breakdown for local/CI reliability |
| `gemini` | `GEMINI_API_KEY` | Calls Gemini `generateContent` REST API with JSON output mode |
| `openai` | `OPENAI_API_KEY` | Calls OpenAI Chat Completions REST API with JSON output mode |

---

## Security Notes

- **Password hashing**: `crypto.scrypt` (`N=16384, r=8, p=1`) with per-user 16-byte random salt and `crypto.timingSafeEqual` verification.
- **JWT tokens**: HS256 signed access and refresh tokens with separate secrets; refresh tokens are rotated on use and stored only as SHA-256 digests (`refreshTokenHash`).
- **RBAC enforcement**: Every team/task/comment/attachment endpoint verifies team membership and role before reading or mutating state, returning `403 Forbidden` on violations.
- **HTTP hardening**: Payload size cap (`1 MB` default), `X-Content-Type-Options: nosniff`, `X-Frame-Options: DENY`, `Referrer-Policy: no-referrer`, and explicit CORS headers.
- **Production checklist**: Supply strong random `JWT_SECRET` and `JWT_REFRESH_SECRET` values (32+ bytes), terminate TLS at a reverse proxy, and configure `DATABASE_URL` with a Prisma repository implementation.
