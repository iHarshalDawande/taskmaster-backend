# TaskMaster Backend API

[![CI](https://github.com/iHarshalDawande/taskmaster-backend/actions/workflows/ci.yml/badge.svg)](https://github.com/iHarshalDawande/taskmaster-backend/actions/workflows/ci.yml)
![License: MIT](https://img.shields.io/badge/License-MIT-117A4B?style=flat-square)
![Last Commit](https://img.shields.io/github/last-commit/iHarshalDawande/taskmaster-backend?style=flat-square&color=1858D6)
![Node.js 20+](https://img.shields.io/badge/Node.js-20%2B-339933?style=flat-square&logo=node.js&logoColor=white)
![OpenAPI 3.1](https://img.shields.io/badge/OpenAPI-3.1-6BA539?style=flat-square&logo=openapiinitiative&logoColor=white)
![Tests Passing](https://img.shields.io/badge/Tests-6%2F6%20Passing-15803D?style=flat-square)

> **In Plain English:** The backend engine for a team task app (like a lightweight Jira/Linear) — handling logins, team permissions, live notifications, and AI-assisted task breakdowns.

> **Why I Built This & Trade-offs (Hiring Managers):** Many backend portfolios break when reviewers don't have Postgres running. I built a **swappable Repository layer** (zero-dependency in-memory default + real `prisma/schema.prisma` for Postgres) and a **swappable AI provider** so anyone can boot the server and run all integration tests in seconds while preserving production auth (`scrypt` + rotating JWT `jti` + RBAC `403`s). **Next:** rate limiting, S3 presigned uploads, and Redis pub/sub for multi-node WebSockets.

**Executive TL;DR:** TaskMaster is a collaborative task tracking backend designed around a **zero-dependency runnable core** (Node.js built-ins `http`, `crypto`, `node:test`, `node:assert`) with **swappable Repository (`Memory` / `Prisma + PostgreSQL`)** and **AI Task Breakdown Provider (`Offline` / `Gemini` / `OpenAI`)** abstractions. It ships production-grade authentication (`scrypt` + HS256 JWT rotation with `jti` replay protection), team-scoped RBAC (`OWNER`, `ADMIN`, `MEMBER`), real-time RFC 6455 WebSocket notifications, comments & attachment metadata, OpenAPI 3.1 docs, Postman collection, and Docker Compose orchestration.

---

## System Architecture

```mermaid
flowchart TB
  %% Top-down layout separates ingress, authorization, domain services, and storage adapters
  subgraph Clients["Clients"]
    RestClient["REST Client (HTTP JSON)"]
    WsClient["WebSocket Client (ws /ws?token=JWT)"]
  end

  subgraph Ingress["Transport & Security Layer"]
    Router["HTTP Router & JSON Validator"]
    AuthMW["Auth & RBAC Middleware"]
    WsHub["NotificationHub (RFC 6455)"]
  end

  subgraph Domain["Routes & Domain Services"]
    AuthRoutes["Auth Routes (/api/auth/*)"]
    TeamRoutes["Team Routes (/api/teams/*)"]
    TaskRoutes["Task Routes (/api/tasks/*)"]
    CollabRoutes["Comments & Attachments Routes"]
    DocsRoutes["Docs Routes (/api/docs, openapi.json)"]
    AiService["TaskBreakdownProvider (AI Generator)"]
  end

  subgraph Adapters["Swappable Provider & Storage Layer"]
    RepoContract["Repository Contract"]
    MemRepo["MemoryRepository (default zero-dep)"]
    PrismaRepo["Prisma + PostgreSQL (schema.prisma)"]
    OfflineAI["OfflineDeterministicProvider"]
    CloudAI["Gemini / OpenAI REST Hooks"]
  end

  RestClient -->|"HTTP Request"| Router
  WsClient <-->|"Upgrade & Events"| WsHub

  Router --> AuthMW
  Router --> DocsRoutes
  AuthMW -->|"401 / 403 or Authorized"| AuthRoutes
  AuthMW --> TeamRoutes
  AuthMW --> TaskRoutes
  AuthMW --> CollabRoutes

  TaskRoutes --> AiService
  AiService --> OfflineAI
  AiService -.->|"Optional env hook"| CloudAI

  AuthRoutes --> RepoContract
  TeamRoutes --> RepoContract
  TaskRoutes --> RepoContract
  CollabRoutes --> RepoContract

  RepoContract --> MemRepo
  RepoContract -.->|"Production swap"| PrismaRepo

  TeamRoutes -->|"team.member_added"| WsHub
  TaskRoutes -->|"task.created / updated / deleted / assigned"| WsHub
  CollabRoutes -->|"comment.created / attachment.added"| WsHub
```

---

## JWT Auth & Refresh Token Rotation

```mermaid
sequenceDiagram
  %% Shows credential verification, unique jti rotation, and stale-token replay detection
  actor Client
  participant API as "Auth Route Handler"
  participant Crypto as "scrypt & HS256 JWT"
  participant Repo as "Repository Store"

  Client->>API: "POST /api/auth/login (email, password)"
  API->>Repo: "getUserByEmail(email)"
  Repo-->>API: "UserRecord (passwordHash)"
  API->>Crypto: "scrypt + timingSafeEqual verify"
  alt "Invalid credentials"
    Crypto-->>API: "false"
    API-->>Client: "401 Unauthorized"
  else "Valid credentials"
    Crypto-->>API: "true"
    API->>Crypto: "sign accessToken + refreshToken (unique jti)"
    API->>Repo: "store SHA-256 digest of refreshToken"
    API-->>Client: "200 OK (accessToken, refreshToken)"
  end

  Note over Client,Repo: "Refresh Token Rotation & Replay Protection"
  Client->>API: "POST /api/auth/refresh (refreshToken)"
  API->>Crypto: "verifyJwt(refreshToken, JWT_REFRESH_SECRET)"
  API->>Repo: "compare SHA-256(refreshToken) == refreshTokenHash"
  alt "Token revoked or previously rotated"
    API-->>Client: "401 Unauthorized (replay blocked)"
  else "Digest matches active token"
    API->>Crypto: "issue new accessToken + refreshToken (new jti)"
    API->>Repo: "overwrite refreshTokenHash with new digest"
    API-->>Client: "200 OK (rotated token pair)"
  end
```

---

## Data Model (ER Diagram)

Reflects the relational schema in [`prisma/schema.prisma`](prisma/schema.prisma) for PostgreSQL 16+:

```mermaid
erDiagram
  USER ||--o{ TEAM_MEMBER : "joins"
  TEAM ||--o{ TEAM_MEMBER : "has"
  TEAM ||--o{ TASK : "contains"
  USER ||--o{ TASK : "creates"
  USER ||--o{ TASK : "assigned_to"
  TASK ||--o{ COMMENT : "has"
  USER ||--o{ COMMENT : "authors"
  TASK ||--o{ ATTACHMENT : "has"
  USER ||--o{ ATTACHMENT : "uploads"

  USER {
    string id PK
    string email UK
    string name
    string password_hash
    string avatar_url
    string bio
    string refresh_token
  }
  TEAM {
    string id PK
    string name
    string description
    string slug UK
  }
  TEAM_MEMBER {
    string id PK
    string team_id FK
    string user_id FK
    enum role "OWNER | ADMIN | MEMBER"
  }
  TASK {
    string id PK
    string team_id FK
    string title
    string description
    enum status "TODO | IN_PROGRESS | IN_REVIEW | DONE"
    enum priority "LOW | MEDIUM | HIGH | URGENT"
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

## RBAC Permission Matrix

Every team-scoped endpoint verifies membership and role via `assertTeamRole()` before reading or mutating state. Unauthorized actions return `403 Forbidden`.

| Action | `OWNER` | `ADMIN` | `MEMBER` | Non-Member |
|--------|:-------:|:-------:|:--------:|:----------:|
| View team details & roster | Allow | Allow | Allow | `403` |
| Invite / add member (`MEMBER` or `ADMIN`) | Allow | Allow | `403` | `403` |
| Assign `OWNER` role | Allow | `403` | `403` | `403` |
| Change existing member role | Allow | `403` | `403` | `403` |
| Remove another team member | Allow | Allow | `403` | `403` |
| Leave team (remove self) | Allow | Allow | Allow | `403` |
| Create / list / read / update tasks | Allow | Allow | Allow | `403` |
| Delete own task | Allow | Allow | Allow | `403` |
| Delete another member's task | Allow | Allow | `403` | `403` |
| Add / list comments & attachment metadata | Allow | Allow | Allow | `403` |
| Delete own comment / attachment | Allow | Allow | Allow | `403` |
| Delete another member's comment / attachment | Allow | Allow | `403` | `403` |
| Run AI task breakdown (`persist=true`) | Allow | Allow | Allow | `403` |

---

## Quick Start

### 1. Zero-Dependency Local Run

Requires Node.js **20+** (zero `npm install` needed to run or test):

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

Latest verified result: `6/6 tests passing, 0 failed` (covering health/OpenAPI/docs, auth & `jti` refresh token rotation, RBAC `403` enforcement, task CRUD/filter/search/sort/pagination, comments & attachments metadata, live RFC 6455 WebSocket handshake & broadcasts, and AI task generator with persistence).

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
| `POST` | `/api/auth/refresh` | Public | Rotate refresh token (`jti`) and issue new token pair |
| `GET` | `/api/auth/me` | Bearer | Current user profile and team memberships |
| `PATCH` | `/api/auth/me` | Bearer | Update user name, bio, or avatar URL |
| `POST` | `/api/teams` | Bearer | Create team (creator becomes `OWNER`) |
| `GET` | `/api/teams` | Bearer | List user teams with roles |
| `GET` | `/api/teams/:teamId` | Member | Team details and member roster |
| `POST` | `/api/teams/:teamId/members` | OWNER / ADMIN | Add or invite user to team (`403` for `MEMBER`) |
| `PATCH` | `/api/teams/:teamId/members/:userId` | OWNER | Change member role (`403` for `ADMIN` / `MEMBER`) |
| `DELETE` | `/api/teams/:teamId/members/:userId` | OWNER / ADMIN / Self | Remove member from team |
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

```text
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
|---------------|------------------|----------|
| `offline` (default) | None | Deterministic engineering task breakdown for local/CI reliability |
| `gemini` | `GEMINI_API_KEY` | Calls Gemini `generateContent` REST API with JSON output mode |
| `openai` | `OPENAI_API_KEY` | Calls OpenAI Chat Completions REST API with JSON output mode |

---

## Security Notes

- **Password hashing**: `crypto.scrypt` (`N=16384, r=8, p=1`) with per-user 16-byte random salt and `crypto.timingSafeEqual` verification.
- **JWT tokens & replay protection**: HS256 signed access and refresh tokens with separate secrets and unique `jti` (`crypto.randomUUID()`) claims; refresh tokens are rotated on every use and stored only as SHA-256 digests (`refreshTokenHash`).
- **RBAC enforcement**: Every team, task, comment, and attachment endpoint verifies team membership and role before reading or mutating state, returning `403 Forbidden` on violations.
- **HTTP hardening**: Payload size cap (`1 MB` default), `X-Content-Type-Options: nosniff`, `X-Frame-Options: DENY`, `Referrer-Policy: no-referrer`, and explicit CORS headers.
- **Production checklist**: Supply strong random `JWT_SECRET` and `JWT_REFRESH_SECRET` values (32+ bytes), terminate TLS at a reverse proxy, and configure `DATABASE_URL` with a Prisma repository implementation.
