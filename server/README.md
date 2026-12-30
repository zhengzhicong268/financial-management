# 明晰财务后端（`server/`）

## 当前实现范围

本目录是明晰财务后端 API，连接真实的 NestJS（Fastify）、Prisma 和 PostgreSQL；根目录 React 前端已切换为通过本服务登录和读写账务数据。

### 已实现并可运行

- 环境变量启动校验；生产环境强制 `COOKIE_SECURE=true`。
- 健康检查：`GET /api/v1/health/live`、`GET /api/v1/health/ready`。
- 空库一次性管理员引导：`POST /api/v1/auth/bootstrap`，使用 `x-bootstrap-token`；已有用户后永久拒绝重复引导。
- 登录、退出、当前用户（`GET /auth/me` 同时返回当前会话最新 `csrfToken` 供会话恢复与失效刷新使用）、修改密码：`/api/v1/auth/login`、`logout`、`me`、`change-password`。
- Argon2id 密码哈希、数据库不透明会话、HttpOnly Cookie 与 CSRF Token 校验。
- 会话/角色权限守卫；角色调整、重置密码或停用账号后撤销相关会话。
- 分级账号列表、创建、修改与密码重置：`/api/v1/accounts`。
- 服务端最后 admin 保护：公司行 `FOR UPDATE` 锁 + 事务内统计，避免并发停用绕过。
- 数据修正工单：admin 创建，财务或 BOSS 复核，复核通过后由财务/BOSS 调用事务执行器实际改账；admin 不能复核或直接执行改账。
- PostgreSQL 完整初始业务 schema：发票、附件、费用、报销明细与快照、状态历史、线下打款登记、审计、幂等键和修正工单。
- 第一阶段只支持正数发票/费用，SQL CHECK 约束禁止 `amountCents <= 0`。

- 原始附件上传与读取：`POST /api/v1/attachments`（multipart 字段 `file`，最大 10 MB，支持 PDF/XML/JPG/PNG/WebP/BMP；校验文件魔数、拒绝含 `<!ENTITY`/`<!DOCTYPE` 的 XML、同公司 SHA-256 去重，admin 角色不可上传）和 `GET /api/v1/attachments/:id`（默认 `inline` 预览，`?download=1` 强制下载；员工/人事仅可访问本人上传或关联本人可见发票的附件，其余员工返回 403；附件存储目录默认 `server/storage/attachments`，由 `ATTACHMENT_STORAGE_DIR` 配置且已 Git 忽略）。创建或修改发票时可传 `attachmentIds` 关联。
- 企业设置：`GET/PATCH /api/v1/company/settings`（读取所有登录角色可用；修改限财务/BOSS/admin）。
- 发票：`GET/POST /api/v1/invoices`、`PATCH/DELETE /api/v1/invoices/:id`（员工/人事只可见本人上传或关联本人费用的发票；admin 只读）。
- 费用：`GET/POST /api/v1/expenses`、`PATCH/DELETE /api/v1/expenses/:id`（员工/人事只操作本人费用；已进报销单的费用禁止修改/删除，需先驳回或作废报销单）。
- 报销：`GET/POST /api/v1/reimbursements`、`POST /api/v1/reimbursements/:id/advance|reject|payment`、`DELETE /api/v1/reimbursements/:id`（作废为软删除 `CANCELLED` 并释放明细，保留历史与审计）。
- 报销统计接口：`GET /api/v1/reimbursements/stats?month=YYYY-MM`（返回待报销、未报销、其中待打款、已报销、合计）。
- 并发与防重保障：报销明细部分唯一索引保证同一费用同一时间最多进入一个有效报销单；报销状态推进与打款登记使用行 `FOR UPDATE` 锁与事务；打款登记部分唯一索引防止重复有效打款；金额在事务内按费用实时汇总，不信任客户端合计。
- 数据库新增防重复报销部分唯一索引（`reimbursement_items_one_active_per_expense`）与发票 `fileName` / `rawText` 字段。

### 尚未实现（不要误当成已完成）

- 专业杀毒引擎扫描、前端直传短时签名外链与服务端 OCR Worker（S3/MinIO/OSS/COS 对象存储驱动、平滑共存读取与 `backup:s3` 异地导出、文件魔数/XML XXE 校验、SHA-256 去重与权限预览下载均已实现）。
- 公网 HTTPS 反向代理部署、分布式登录限流、消息通知与自动备份。

## 已确认的产品策略

1. **员工数据隔离**：后端权限函数限制员工和人事只能查询归属自己的费用；发票范围按上传人或关联费用归属人计算。
2. **admin 生产职责**：后端生产业务接口里，admin 不能调用审批或线下打款接口。数据错误或重复入账通过「admin 提修正工单 → 财务/BOSS 复核 → 财务/BOSS 预览并由专用事务执行器改账」处理。
3. **不强制禁止自审批**：当前没有接入真实银联、银行或支付 API，打款只是线下登记，因此按你的产品决定，财务和 BOSS 的审批规则**不额外禁止自审批**。但后端始终保存操作人、状态历史与审计记录；未来接入真实资金 API 前必须重新评估职责分离。
4. **负数发票暂不纳入**：数据库 SQL CHECK 约束与接口初版只接受正数发票金额。红字负数需后续单独设计，不允许用绕过校验的方式写入。

## 本地启动（Docker Desktop + PostgreSQL）

### 前置条件

- 已安装并启动 Docker Desktop，且 `docker compose version` 可用。
- Node.js 22 LTS（开发机 Node 24 也可运行当前构建和测试）。

### 1. 启动数据库

```bash
cd server
docker compose up -d postgres
docker compose ps
```

Compose 只把 PostgreSQL 映射到本机 `127.0.0.1:5432`，数据库密码 `dev-only-password` 仅供本地开发，生产必须替换并走密钥管理。

#### 当前开发机已安装环境（2026-12-29 实测）

- Docker Desktop 安装在 `E:\Docker\Docker`（Engine `29.10.2`、Compose `5.8.1`），WSL 数据目录为 `E:\Docker\WslData`。
- 数据库容器 `mingxi-postgres-dev` 已创建并通过健康检查，镜像为 `postgres:16-alpine`。
- 本机新终端若提示找不到 `docker` 或 `docker-credential-desktop`，先在当前 PowerShell 会话执行：
  `$env:Path = "E:\Docker\Docker\resources\bin;" + $env:Path`。

#### 当 Docker Hub 拉取超时时（离线/代理导入）

如果 `docker compose pull` 因 `registry-1.docker.io` 超时失败，可用官方镜像的镜像代理拉取后导入（已实测通过）：

```powershell
# 方式一：引擎直连 DaoCloud 镜像代理命名空间（若代理层下载正常）
docker pull docker.m.daocloud.io/library/postgres:16-alpine
docker tag docker.m.daocloud.io/library/postgres:16-alpine postgres:16-alpine

# 方式二：引擎访问 CloudFront 被重置时，用 crane 在宿主机拉包再 docker load
# crane 来自 github.com/google/go-containerregistry 官方发布，下载后请核对 SHA256
.\crane.exe pull --platform linux/amd64 m.daocloud.io/docker.io/library/postgres:16-alpine postgres-image.tar
docker load -i postgres-image.tar
docker tag m.daocloud.io/docker.io/library/postgres:16-alpine postgres:16-alpine
```

镜像导入后即可正常执行 `docker compose up -d postgres`，Compose 会直接使用本地已有的 `postgres:16-alpine`。

### 2. 配置环境变量与执行迁移

```bash
cp .env.example .env
```

Windows PowerShell 可用：

```powershell
Copy-Item .env.example .env
```

编辑 `.env`：

- 修改 `BOOTSTRAP_ADMIN_TOKEN` 为至少 32 位随机字符串；
- 本地开发保持 `DATABASE_URL` 与 `docker-compose.yml` 的用户名、密码一致。

执行迁移：

```bash
npx prisma migrate deploy
```

或开发时创建新迁移：

```bash
npm run prisma:migrate
```

### 3. 初始化管理员并启动 API

```bash
npm ci
npm run build
npm run start
```

开发热更新：

```bash
npm run dev
```

默认地址 `http://127.0.0.1:3000`，接口前缀 `/api/v1`。先用 `GET /api/v1/health/ready` 检查数据库连接。

### 4. 初始化空库

Windows PowerShell：

```powershell
$env:BOOTSTRAP_TOKEN = "与 server/.env 中相同的初始化令牌"
$body = @{ companyName = "本地测试有限公司"; username = "admin"; name = "我的姓名"; password = "请换成至少12位的密码" } | ConvertTo-Json
Invoke-RestMethod -Method Post -Uri "http://127.0.0.1:3000/api/v1/auth/bootstrap" -Headers @{ "x-bootstrap-token" = $env:BOOTSTRAP_TOKEN } -ContentType "application/json" -Body $body
```

账号密码后端至少 12 位（这是服务端安全要求，和前端旧演示账号的 `123456` 不同）。初始化后请从 `.env` 移除或更换 `BOOTSTRAP_ADMIN_TOKEN`；服务端即使令牌仍存在也不会允许第二次初始化。

## 登录与 CSRF 调用方式

`POST /api/v1/auth/login` 响应体会返回 `csrfToken`，同时设置 HttpOnly Cookie。之后每个非 GET 请求必须同时携带：

- Cookie；
- `x-csrf-token: <登录返回的 csrfToken>`。

示意：

```bash
curl -i -c cookies.txt -H "Content-Type: application/json" \
  -d '{"username":"admin","password":"你的至少12位密码"}' \
  http://127.0.0.1:3000/api/v1/auth/login

# 从登录 JSON 复制 csrfToken 后：
curl -b cookies.txt -H "x-csrf-token: 登录返回的csrfToken" \
  http://127.0.0.1:3000/api/v1/auth/me
```

Cookie 会话使用 `SameSite=Lax`。跨域前端开发时 `CORS_ORIGIN` 必须精确列出前端来源，不能使用 `*`。

## 数据修正工单如何防止「admin 随意改账」

1. admin 通过 `POST /api/v1/data-repairs` 创建工单，类型包括重复发票、重复费用、费用归属错误、打款登记错误和其他账务异常。
2. 工单必须写清 `targetEntityId`、原因和 `proposedChanges`，保存操作人与审计日志。
3. 只有 `finance` 或 `boss` 角色可调用 `POST /data-repairs/:id/review` 复核；admin 角色本身调用会被拒绝。
4. 复核通过后状态为 `APPROVED`（复核用 `updateMany` 条件原子更新防并发重复复核），此步仍**不改业务数据**。
5. 专用执行器接口已实现：
   - `GET /api/v1/data-repairs/:id/preview`（`admin/finance/boss`）：预演执行计划，返回 `summary/action/beforeSnapshot/afterPreview/blockers/executable`，不写业务表。
   - `POST /api/v1/data-repairs/:id/execute`（仅 `finance/boss`）：在单个 PostgreSQL 事务内先锁工单行、校验状态必须为 `APPROVED`（重复执行 409 `REPAIR_ALREADY_EXECUTED`），再锁目标发票/费用/报销单行 `FOR UPDATE`，重新评估该类型的前置条件；任何阻断条件不满足抛 `REPAIR_PRECONDITION_FAILED` 整体回滚零写入。通过后按白名单执行 5 类改账（重复发票及可选联动费用软删、重复费用软删、费用归属人变更、费用字段白名单修改、撤销打款登记并回退待打款），写入 `AuditLog` 与状态历史，并把前后快照存入 `beforeSnapshot/afterSnapshot`，最后置 `EXECUTED` 及 `executedById/executedAt`。
   - `POST /api/v1/data-repairs/:id/cancel`：取消仍处于待复核或已批准未执行状态的工单（不改业务数据）。
   - 前端已提供「数据修正」页面（`/repairs`），支持下拉选择目标、参数预览、复核弹窗、执行前安全预览弹窗和已执行工单前后快照展开查看。

这种设计使 admin 能协助处理重复入账与错误数据，又不会变成生产环境中的普通审批人或直接打款人。

## 测试

### 不依赖数据库的测试

```bash
npm run typecheck
npm run build
npm test
```

覆盖权限范围、员工费用/发票可见性、当前审批与打款规则、Argon2id 哈希、Cookie/CSRF 守卫、角色守卫、最后 admin 事务锁和会话撤销。数据库集成测试在未设置 `RUN_DB_TESTS=1` 时会明确显示跳过。

### 真实 PostgreSQL 集成测试

数据库已启动且已执行 `npx prisma migrate deploy` 后：

```bash
npm run test:db
```

测试使用随机 UUID 创建公司、用户、发票和报销单，只清理自己创建的测试数据。验证：

- 负数发票被数据库正数约束拒绝，正数发票可写入；
- 同一报销单只能有一个有效打款登记；
- 作废后允许重新登记。

### 真实 HTTP 冒烟测试

只在**一次性的空测试数据库**中运行（脚本会创建测试公司、账号和工单，不负责删除所有测试记录）：

1. 用空库执行迁移并启动 API。
2. 将 `BOOTSTRAP_TOKEN` 设置为 `.env` 中的初始化令牌。
3. 执行：

```bash
BOOTSTRAP_TOKEN="你的初始化令牌" npm run smoke:api
```

Windows PowerShell：

```powershell
$env:BOOTSTRAP_TOKEN = "你的初始化令牌"
npm run smoke:api
```

覆盖真实健康检查、一次性 bootstrap、错误密码、Cookie/CSRF、admin/BOSS/人事/财务账号范围、角色越权，以及「admin 不能自行复核修正工单」。

> 注意：同一个数据库只能 bootstrap 一次；重复跑 `smoke:api` 需换一个新建的空数据库（并相应修改 `DATABASE_URL`）。

### 账务闭环测试（在一次性测试库上由根目录编排脚本自动执行）

在仓库根目录运行（自动新建并清理一次性 `mingxi_e2e_*` 测试数据库，不影响开发库 `mingxi_dev`）：

```bash
cd .. # 回到仓库根目录
node scripts/run-fullstack-e2e.mjs
```

也可在 `server/` 单独运行 `npm run smoke:ledger`（要求目标库为空库并已启动后端，`BOOTSTRAP_TOKEN` 环境变量指向初始化令牌；用固定 `finance`/`boss`/`hruser`/`employee` 账号，密码 `Mingxi123456`）。

种子开发数据命令：`npm run seed:dev`（幂等，仅在公司没有费用时写入演示数据；本地预置账号为 `admin`、`boss`、`finance`、`hruser`、`employee`，默认密码 `Mingxi123456`）。

### 2026-12-29 本机实测结果

- `npx prisma validate`、两次迁移 `migrate deploy`：通过，已应用到真实 PostgreSQL 16。
- `npm run typecheck`、`npm run build`：通过。
- `npm test`：20 项单元测试通过（含报销状态机与正负金额/税号校验）。
- `npm run test:db`：4 项真实 PostgreSQL 集成测试全部通过（正数约束、打款唯一、账务全链路状态同步、驳回释放与员工隔离）。
- 全栈联调编排（`node scripts/run-fullstack-e2e.mjs`）：真实 HTTP 账务冒烟 **60 项断言全部通过**（`API_LEDGER_SMOKE_PASS checks=60`），真实 Playwright 浏览器端到端 **18 组场景全部通过**（`BACKEND_UI_E2E_PASS checks=18`）。
- 早期骨架测试 `scripts/smoke-api.mjs`（15 项断言）也在一次性空库验证通过。

## 上线前仍需补齐

- 分布式登录限流（当前骨架尚未启用 Redis 速率限制；内网原型也不能直接把 admin 账号暴露到公网）。
- MFA、会话空闲过期策略、密码泄露检查和更细的会话设备管理。
- 专业杀毒扫描与前端直传短期签名下载（S3/MinIO 对象存储与本地磁盘存储均已实现）。
- 数据修正专用执行器及双人授权规则。
- 数据库备份、WAL/PITR 与真实恢复演练。
