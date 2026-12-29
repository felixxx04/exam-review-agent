# 期末复习 Agent

面向大学生期末复习场景的 AI 学习助手。用户可以上传课件或讲义，基于资料进行问答、生成练习题、查看薄弱点，并在 `Ask / Quiz / Review` 三种模式之间切换完成复习闭环。

当前仓库已完成 V2 Phase 1 的 Task 1.1～1.4、Phase 2 的 Task 2.1～2.4，以及 Task 3.1 持久化混合检索。业务默认数据库为 PostgreSQL；资料块向量与全文检索均由 PostgreSQL/pgvector 提供，RRF 和重排在应用层完成。Task 2.4 的 SiliconFlow provider 仅用于 benchmark，不改变生产 provider；Task 3.2 尚未开始。

## 核心功能

- 资料上传：文本型 `PDF / DOCX / PPTX`
- 私人课程：课程、考试日期、长期目标、每日可用时长和会话临时时长
- 智能问答：围绕上传资料进行问答
- 题目生成：按知识点、难度和数量生成练习题
- 错题分析：记录答题结果并输出薄弱点视图
- 数据控制：删除会话、资料、测验、错题和课程记忆；账号注销提供可查询、可重试的删除任务
- 上传配额：默认每用户 100 个文件、2 GiB，管理员可按用户覆盖
- 私有对象存储：服务端生成对象 Key，校验 PDF/Office 文件与 SHA-256，拒绝 POSIX/Windows ZIP 路径穿越、符号链接、加密和压缩炸弹，短期签名下载 URL
- 学习工作台：提供 `Ask / Quiz / Review` 三种模式

## 当前架构

```text
frontend (Next.js 15 / React 19)
  -> 邀请码注册 / 登录 / 会话恢复
  -> Ask / Quiz / Review 工作台
  -> Zustand 交互状态

backend (FastAPI / Python 3.11-3.12)
  -> 邀请码 / Argon2id / JWT / Refresh 轮换 / CSRF
  -> courses / chat / materials / quiz / review / account API
  -> 账号注销任务 / S3 对象与旧本地文件清理 / 用户配额
  -> RAG Agent / Quiz Agent / Tracker Agent
  -> PostgreSQL 17（私人课程、业务数据、错题和资料块元数据）
  -> PostgreSQL + pgvector 0.8.1（持久化 Dense 与全文候选）
  -> 应用层 RRF + Cross-Encoder 重排

local infrastructure (Docker Compose)
  -> PostgreSQL 17 + pgvector 0.8.1
  -> Redis 7.4（Worker 队列）
  -> 私有 MinIO（版本化 Bucket、低权限应用身份、S3 兼容存储）
```

V2 的详细实施路线见 [`docs/superpowers/plans/2026-08-03-exam-review-agent-v2-optimization.md`](docs/superpowers/plans/2026-08-03-exam-review-agent-v2-optimization.md)，稳定架构决策见 `docs/architecture/`。

## 环境要求

| 工具 | 支持版本 | 当前验证版本 |
|---|---|---|
| Python | 3.11 或 3.12 | 3.12.2 |
| Node.js | `>=20.19.0 <21` 或 `>=22.13.0` | 22.22.2 |
| npm | 10 或 11 | 10.9.7 |
| Docker Engine | 27+ | 29.6.2 |
| Docker Compose | 2.30+ | 5.3.1 |

PostgreSQL、Redis 和 MinIO 的容器版本固定在 `compose.yaml`。运行应用不要求本机安装这些服务端软件。

## 本地运行

### 1. 启动基础设施

在项目根目录执行：

```powershell
Copy-Item .env.example .env
docker compose up -d postgres redis minio
docker compose up minio-init
docker compose ps
```

先把根目录 `.env` 中所有 MinIO/S3 占位值替换为本机专用随机值。`minio-init` 创建私有版本化 Bucket、readiness sentinel 与仅有对象读写权限的应用身份；它成功退出后再启动后端。MinIO API 和控制台默认仅绑定 `127.0.0.1`。PostgreSQL、Redis 和私有对象存储都是当前后端 readiness 检查的必需依赖。

PostgreSQL 容器使用 `exam_review_admin` 仅完成初始化，并创建 `NOSUPERUSER NOBYPASSRLS` 的 `exam_review` 应用角色。后端和 Alembic 均使用应用角色连接，确保 `FORCE ROW LEVEL SECURITY` 不会被运行时连接绕过。

### 2. 启动后端

```powershell
cd backend
py -3.12 -m venv .venv
.venv\Scripts\Activate.ps1
python -m pip install --upgrade pip
pip install -r requirements.lock
pip install -e . --no-deps
Copy-Item .env.example .env
alembic upgrade head
uvicorn app.main:app --reload --port 8000
```

启动前至少将 `.env` 中的 `DEEPSEEK_API_KEY`、`JWT_SECRET` 以及 S3 应用身份替换为有效值。后端 `.env` 的 `S3_BUCKET`、`S3_ACCESS_KEY_ID` 和 `S3_SECRET_ACCESS_KEY` 必须与根目录 `.env` 的同名 S3 应用值一致，不能使用 MinIO root 身份。开发环境通过 HTTP 访问时使用示例中的 `AUTH_COOKIE_SECURE=false`；公开部署必须启用 HTTPS 并设为 `true`，`S3_PUBLIC_ENDPOINT_URL` 必须为 HTTPS，非回环的 `S3_ENDPOINT_URL` 也必须使用 HTTPS。只有 API 与 MinIO 处于受信任私有 Docker 网络时，才可显式设置 `S3_ALLOW_INSECURE_HTTP=true` 使用内部 `http://minio:9000`；它绝不能用于公网地址。`POST /api/materials` 在 FastAPI 解析 multipart 前限制整个请求体（包括分块传输），超限直接返回 `413 FILE_TOO_LARGE`。`alembic upgrade head` 会从空 PostgreSQL 数据库建立 V2 Schema 并启用 `vector` Extension；旧 SQLite/Chroma 数据不会迁移。

迁移完成后创建首个管理员（命令会交互式读取并确认密码）：

```powershell
python -m app.cli.create_admin admin --display-name "Administrator"
```

管理员登录后可从工作台 Header 的盾牌入口进入 `http://localhost:3000/admin` 管理后台，也可直接访问该路径。后台提供邀请码列表/创建/禁用恢复、用户禁用恢复，以及资料处理任务查看、优先级调整和失败重试；后端仍以 `require_admin` 作为最终权限边界。邀请码明文只在创建响应和当前页面创建结果中显示，列表不返回邀请码或其哈希。对应 API 为 `GET /api/admin/invites`、`GET /api/admin/users` 和 `GET/PATCH/POST /api/admin/material-jobs...`，邀请码和用户状态变更仍使用 `POST/PATCH /api/auth/...`。普通用户在 `http://localhost:3000/register` 使用邀请码注册；已有账号从 `/login` 登录。

运行状态端点：

- `GET /health/live` 只确认 API 进程存活。
- `GET /health/ready` 检查 PostgreSQL、Redis 和应用身份读取私有对象存储 sentinel 的能力，任一依赖不可用时返回 `503`。

中断上传留下的超时 S3 预留可以由可信运维人员按用户恢复；该命令不打印对象 Key、签名 URL 或凭证：

```powershell
python -m app.cli.recover_material_storage --user-id <trusted-user-id> --older-than-minutes 60
```

### 3. 启动前端

另开终端：

```powershell
cd frontend
npm ci
Copy-Item .env.example .env.local
npm run dev
```

浏览器访问 `http://localhost:3000`。前端默认连接 `http://localhost:8000`，可通过 `NEXT_PUBLIC_API_URL` 覆盖。

## 质量检查

后端测试会强制清空所有模型 API Key，使用内存数据库和测试临时目录，不会读取开发者的真实凭证、下载模型或调用外部 LLM：

```powershell
cd backend
python -m pytest tests -q
python -m pytest tests -q --cov=app
python -m bandit -r app -c pyproject.toml -ll
```

PostgreSQL 容器运行时可额外执行真实 pgvector 检索、RLS、删除和配额集成测试：

```powershell
$env:POSTGRES_INTEGRATION_URL="postgresql+asyncpg://exam_review:exam-review-dev@localhost:5432/exam_review"
python -m pytest tests/integration/test_postgres_retrieval.py tests/integration/test_postgres_rls.py tests/integration/test_postgres_deletion_quotas.py -q
```

私有 MinIO bootstrap 成功后，可用与后端相同的低权限 S3 应用身份运行真实对象存储测试：

```powershell
# Use the port published by the running container (the existing stack may use 19000).
$minioHostPort = (docker compose port minio 9000).Trim().Split(':')[-1]
$env:MINIO_INTEGRATION_ENDPOINT_URL="http://127.0.0.1:$minioHostPort"
$env:MINIO_INTEGRATION_BUCKET="<private-bucket>"
$env:MINIO_INTEGRATION_ACCESS_KEY="<s3-application-access-key>"
$env:MINIO_INTEGRATION_SECRET_KEY="<s3-application-secret>"
# 运行完整 FastAPI 上传/签名下载/删除流程时，还需设置：
$env:POSTGRES_INTEGRATION_URL="postgresql+asyncpg://exam_review:<app-password>@localhost:5432/exam_review"
python -m pytest tests/integration/test_minio_object_storage.py -q
```

最近的 Task 3.1 修复回归：后端全量 `536 passed, 11 skipped`，综合覆盖率 `82%`；真实 PostgreSQL/RLS/删除集成 `9 passed`，真实 pgvector 检索 `1 passed`，真实 MinIO 集成 `2 passed`。真实 pgvector 测试验证了 1024 维向量持久化、Dense/FTS/RRF、类型化 metadata 过滤、课程/资料隔离、服务重启检索和 chunk 清理。当前 Docker/Compose 端口以运行时检查为准；Task 3.2 尚未开始。

前端完整基线：

```powershell
cd frontend
npm run format:check
npm run lint
npm run typecheck
npm run test:coverage
npm run build
npx playwright install chromium
npm run test:e2e
```

E2E Smoke 会拦截后端 API 并使用固定响应，因此不要求 DeepSeek Key 或正在运行的后端。首次执行仍需安装 Chromium。

验证 Compose 配置而不启动容器：

```powershell
docker compose config
```

## 常用端口

| 服务 | 地址 |
|---|---|
| Frontend | `http://localhost:3000` |
| FastAPI | `http://localhost:8000` |
| PostgreSQL | `localhost:5432` |
| Redis | `localhost:6379` |
| MinIO API | `http://localhost:9000` |
| MinIO Console | `http://localhost:9001` |

端口和开发凭证可通过根目录 `.env` 覆盖。`POSTGRES_ADMIN_*` 只用于容器初始化，`POSTGRES_APP_PASSWORD` 对应后端 `DATABASE_URL` 中的应用密码。MinIO root 身份只供 bootstrap 使用；后端和真实对象存储测试只使用低权限 S3 应用身份，所有本地占位值都必须在启动前替换，不能用于公开部署。


## 阶段 5 可部署 Demo

**一句话定位**：这是一个把课程资料变成考前诊断、定向复习任务和新题复测的自适应复习引擎，每个结论都能回到课件页码核验。

`demo/` 是不依赖 Docker、Node.js、PostgreSQL、Redis、MinIO 或第三方 Python 包的部署包。它使用 Python 标准库服务页面和 API，内置操作系统原理的 20 道诊断题与 15 个课件种子块，支持诊断答错、可能错因、页码证据、定向复习、新题复测、掌握状态更新、评测报告、引用问答、无依据拒答和样例重置。

```mermaid
flowchart LR
  HR[HR / 新访客] --> UI[demo 单页界面]
  UI --> API[Python 标准库 HTTP 服务]
  API --> DATA[JSON 诊断题 / 轨迹 / 15 个课件块]
  API --> RRF[BM25 + TF-IDF RRF]
  RRF --> CIT[页码引用与无依据拒答]
  API -. 可选 MODELSCOPE_TOKEN .-> MODEL[魔搭 Qwen/Qwen3.8-27B]
  API --> STATE[runtime/state.json]
  API --> TUNNEL[cloudflared quick tunnel HTTPS]
```

### 评测指标

阶段 2 评测只覆盖操作系统原理和 40 条冻结检索样本。下表与 `eval/REPORT.md` 一致。

| 指标 | 实测值 | 门槛 / 说明 |
|---|---:|---|
| Recall@5 | 32/32 = 1.0000 | ≥ 0.85，通过 |
| MRR@5 | 0.9219 | ≥ 0.75，通过 |
| 引用页码准确率@5 | 32/32 = 1.0000 | ≥ 0.90，通过 |
| 无依据问题正确拒答 | 7/8 | 达到门槛 |
| 可答样本误拒 | 6 条 | 保留风险 |
| 自适应任务命中 | 10/10 | 固定样例状态机验证，非在线生成质量 |

答案有据且正确、诊断题人工合格率没有在阶段 2 重新测量。小样本结果只支持作品集演示，不支持跨课程可靠性宣传。

### Demo 本地运行

```bash
python3 demo/serve.py
# 浏览器打开 http://127.0.0.1:8787
# 健康检查
curl http://127.0.0.1:8787/health/live
```

部署到 Altare 时运行 `bash demo/deploy.sh`。脚本使用 tmux 或 nohup 保活，`watchdog.sh` 做健康检查和重启，隧道选免注册的 cloudflared quick tunnel。没有 `MODELSCOPE_TOKEN` 时页面会明确标为检索摘录模式，不会把摘录冒充生成答案。详细差异和 HR 路径见 [`demo/README.md`](demo/README.md)。

**Demo 链接**：`https://meditation-juvenile-journalist-appearance.trycloudflare.com`（占位）。

### 测试分类

- 后端单元与 API 测试：`backend/tests/`，覆盖认证、课程、检索、测验、复习和阶段 3 自适应接口。
- 评测脚本：`python3 eval/run_eval.py`、`python3 eval/run_adaptive_trajectories.py`。
- 前端组件测试：`cd frontend && npm test`。
- 前端静态门禁：`npm run typecheck`、`npm run lint`、`npm run build`。
- Demo 自测：`demo/SELFTEST.md`，包含 HTTP API 全流程和问答拒答验证。

### AI 工具痕迹清单（只列清单，不删除）

以下目录或文件属于协作、生成或会话记录痕迹，本阶段只登记，不做删除。删除需 Felix 批准。

- `.claude/`、`.codex/`、`.agents/`、`.openclaw/`、`.clawhub/`
- `.superpowers/`、`skills/`、`memory/`
- `.playwright-mcp/`
- `CLAUDE.md`、`SESSION_HANDOFF.md`
- `frontend/DESIGN.md` 及历史交接、评审和截图资产
