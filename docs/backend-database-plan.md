# 明晰财务后端支持与数据库规划

## 1. 文档定位与决策摘要

本文规划如何把当前「浏览器 localStorage + 本地明文演示账号」的原型，升级为可供约 10 人小团队远程使用的财务协作系统。**当前已完成 `server/` 后端认证会话、分级账号、权限守卫、修正工单（提单与复核）以及发票/费用/报销/统计/企业设置的 HTTP API，React 前端已切换至后端登录与数据库读写；对象存储附件持久化、工单执行器与公网部署尚未实现。**

核心决策：

| 主题 | 方案 | 原因 |
| --- | --- | --- |
| 架构形态 | **模块化单体 API + 独立异步任务 Worker** | 10 人团队不需要微服务；模块边界清晰，后续可拆 OCR 和报表任务 |
| 后端语言 | TypeScript，Node.js 22 LTS | 与现有 React/TS 技术栈一致，共享领域类型与校验规则 |
| Web 框架 | NestJS（Fastify 适配器） | 模块、守卫、管道和 OpenAPI 结构清晰，便于权限与测试治理 |
| 数据库 | PostgreSQL 16+ | 事务、JSONB、部分唯一索引、行级安全与可靠备份能力成熟 |
| ORM / 迁移 | Prisma ORM + 版本化 SQL/Prisma Migrate | 类型安全、迁移可审查，复杂事务可补充原生 SQL |
| 缓存与队列 | Redis + BullMQ（第一阶段可后加） | 用于 OCR 队列、速率限制和短期任务状态；不作为业务主账本 |
| 文件存储 | S3 兼容对象存储（MinIO 私有部署或合规云存储） | 原始 PDF、XML、图片和以后发票附件不应存 PostgreSQL 大字段 |
| 身份认证 | 第一阶段自建账号密码 + 服务端会话；预留 OIDC | 私网部署简单可控，未来可接企业身份源 |
| 部署 | Docker Compose + HTTPS 反向代理 | 适合小公司内网或一台云服务器自部署，后续可平滑迁云 |
| 前后端并行 | `FinanceRepository` 接口同时提供 Local 和 API 实现 | 后端开发期间不破坏现有可运行的本地版本 |

不优先采用微服务、Kubernetes、多账本分布式事务或一开始自建银行支付通道。10 人规模的主要风险是**权限、金额一致性、原始附件安全和备份恢复**，不是微服务数量不够。

## 2. 目标用户与权限边界

### 2.1 五种角色的服务端权限定义

角色只存在服务端成员关系上，客户端传来的 `role` 字段永远不被信任。

| 能力 | 员工 | 财务 | BOSS | 人事 | admin |
| --- | :---: | :---: | :---: | :---: | :---: |
| 读取自己创建或归属自己的费用、关联发票 | ✓ | ✓ | ✓ | — | ✓ |
| 读取全公司发票、费用和报销台账 | — | ✓ | ✓ | — | ✓ |
| 创建归属自己的费用与报销 | ✓ | ✓ | ✓ | ✓ | ✓ |
| 提交自己的报销 | ✓ | ✓ | ✓ | ✓ | ✓ |
| 审批/驳回他人报销 | — | ✓ | ✓ | — | 开发模式 ✓ |
| 报销统计 | — | ✓ | ✓ | — | ✓ |
| 登记线下打款结果 | — | ✓ | — | — | 开发模式 ✓ |
| 管理账号 | — | — | 受限范围 | 受限员工范围 | 全部角色 |
| 查看密码哈希 | — | — | — | — | —（任何界面都不提供） |

人事虽然能处理「人员账号」，但不能因为人事身份看到全公司的发票金额、供应商或报销明细。

### 2.2 需要明确的业务边界

- **资源归属**：费用必须有 `owner_user_id`（费用归属人）与 `created_by`（录入人）两个概念。员工只能为自己创建费用；财务可以按权限代录并指定归属人。
- **发票可见性**：员工可以读取自己上传的发票，或自己作为费用归属人且关联了发票的记录；财务、BOSS、admin 可看全公司；人事不能看业务票据。仅知道一个发票 UUID 不能直接下载附件。
- **审批职责分离（已按当前产品决策调整）**：当前未接入真实银联、银行或支付 API，打款只是线下登记，因此现阶段不强制禁止财务或 BOSS 自审批。每次审批必须记录操作人和状态历史。未来接入真实资金 API 前，再开启「禁止自审批」和备选审批人流转。
- **admin 模式**：生产环境 admin 只管理系统与账号，不直接执行普通审批或打款。数据错误或重复入账通过 `data_repair_cases` 修正工单处理：admin 提工单，财务或 BOSS 复核，后续由专用、幂等、带前后快照的事务执行器修改账务。本地前端原型仍保留 admin 开发权限便于测试；新后端按此生产策略实现。
- **当前本地共享台账**：迁移到后端时必须启用上面的服务端数据范围，不能简单复用 localStorage 的全公司共享行为。

## 3. 总体架构

```text
手机浏览器 / PWA                 PC 浏览器
        \                            /
         \       HTTPS（TLS 1.2+）   /
          +------------------------+
                   |
          反向代理 / HTTPS 终结
          Caddy 或 Nginx
                   |
       NestJS API（模块化单体，无状态实例）
       ├── Auth / Users / Memberships
       ├── Accounts & Roles
       ├── Invoices / Extraction Drafts
       ├── Expenses / Budgets
       ├── Reimbursements / Approvals
       ├── Payment Registrations
       ├── Reports / Audit
       └── Attachments / Jobs
          |          |             \
          |          |              +--> 异步任务队列（BullMQ / Redis）
          |          |                                |
          |          |                          OCR / 附件 Worker
          |          |                          ├── 类型与病毒检查
          |          |                          ├── PDF 渲染 / OCR
          |          |                          └── 结果写回草稿
          |          |
          |          +--> S3 对象存储（MinIO / 云对象存储）
          |                 原始文件、版本、SHA-256、服务端加密
          |
       PostgreSQL（唯一业务事实来源）
       ├── 业务表、角色成员关系、会话
       ├── 报销明细与金额快照
       ├── 状态历史、付款登记、审计日志
       └── 事务 / 行锁 / 唯一约束
```

### 3.1 为什么 OCR 放在 Worker

- OCR 可能耗时几十秒并占用 CPU/内存，不能长时间占用 HTTP 请求。
- Worker 可设置并发上限（10 人团队初始建议图片 OCR 并发 1～2）、任务超时和重试次数。
- API 立即返回任务 ID，前端轮询 `GET /jobs/:id` 或使用 SSE 获取状态；失败不会阻塞报销和手工录入。
- PDF 解析和图像处理在独立进程或容器中进行，限制文件大小、页数、像素、执行时间和内存。

### 3.2 代码目录建议

为了减少一次大搬迁风险，可分两步实施：

**第一步：保留当前前端根目录不动，新增独立服务端目录**

```text
.
├── src/                     # 现有 React 前端
├── server/                  # 独立 NestJS 服务，自己的 package.json 与迁移
│   ├── src/modules/{auth,accounts,invoices,expenses,reimbursements,reports,attachments,audit}
│   ├── prisma/              # schema 与 migrations
│   └── test/
├── packages/contracts/      # 可选：前后端共享 Zod DTO 与枚举（第二步引入）
└── scripts/
```

**第二步：接口稳定后再整理 npm workspaces**

整理为 `apps/web`、`apps/api`、`packages/contracts`。这一步只调整目录和构建配置，不与数据库初版迁移同时进行，方便定位问题。

### 3.3 前端平滑接入方式

先抽象两个接口，不直接删除现有本地功能：

- `AuthProvider`：当前本地实现与 `ApiAuthProvider`。
- `FinanceRepository`：方法包括发票、费用、报销、统计、账号、设置和备份导出；实现 `LocalFinanceRepository` 与 `ApiFinanceRepository`。

开发环境用环境变量选择：`VITE_DATA_PROVIDER=local|api`。生产团队部署只允许 API 实现，不保留浏览器 localStorage 作为主账本。前端的 `id` 逐步使用 UUID；金额在 API 边界使用「分」字符串或整数，展示层统一转换。

## 4. PostgreSQL 建模原则

1. **主键**使用 UUID；对外 URL 不使用自增序号暴露业务规模。
2. **多租户字段**：所有业务表都有 `company_id`，即使第一阶段只有一家公司。所有查询都必须带公司范围。
3. **金额**：一律用 `BIGINT` 的 `*_amount_cents`（分为单位）保存，禁止用 float/double 存金额。为以后红字发票预留有符号金额；当前业务规则再决定哪些单据允许负值。
4. **时间**：业务日期用 `DATE`，操作时间用 `TIMESTAMPTZ`；应用统一 UTC 存储、按 Asia/Hong_Kong 或企业时区展示。
5. **乐观锁**：报销单、费用和账号关键修改使用 `version INTEGER` 或等价并发控制，防止两个页面互相覆盖。
6. **软删除与不可变财务历史**：主数据可 `deleted_at`；报销审批历史、打款登记和审计日志不物理删除，错误通过冲正/作废记录处理。
7. **枚举代码英文存库**：如 `pending_payment`、`reimbursed`，中文「待打款」「已报销」只在前端显示，避免改文案触发数据库迁移。
8. **唯一约束尽量下沉数据库**：应用检查用于友好提示，数据库约束防止并发下的重复写入。

## 5. 核心数据表设计

以下字段是关键字段清单，不是完整 SQL DDL。所有业务表默认还包含 `id UUID PK`、`company_id UUID`、`created_at TIMESTAMPTZ`、`updated_at TIMESTAMPTZ` 和必要的 `version INTEGER`。

### 5.1 公司、用户、成员角色与会话

#### `companies`

- `name`、`tax_id`、`currency`（默认 `CNY`）、`timezone`（默认 `Asia/Shanghai` 或企业确认时区）
- `monthly_budget_cents BIGINT`、`reminder_enabled BOOLEAN`
- `status`（`active` / `suspended`）

企业法定名称、税号与发票抬头核对使用同一来源；修改税号时保留历史发票原值，不改写已保存发票。

#### `users`（全局身份）

- `username_normalized`（CITEXT 或普通文本+小写唯一索引）、`password_hash`
- `display_name`、`status`（`active` / `disabled`）、`password_changed_at`
- `failed_login_count`、`locked_until`（可选，防暴力破解需配合速率限制）
- `last_login_at`

用户名全局唯一适合第一阶段；如以后允许不同公司重名用户，则改用邮箱/手机号+公司成员关系登录，迁移成本需提前评估。

#### `memberships`（用户属于哪个公司）

- `user_id`、`company_id`、`status`（`active` / `suspended` / `left`）
- `joined_at`、`left_at`
- 唯一约束：`(company_id, user_id)`

#### `membership_roles`

- `membership_id`、`role`（`employee`、`finance`、`boss`、`hr`、`admin`）
- 唯一约束：`(membership_id, role)`

第一阶段一个成员一个主角色即可；保留多角色关联表便于以后「人事兼财务」等兼职角色。权限取所有有效角色权限的并集，但打款等关键权限显式列出，不用简单的 admin 字符串判断散落各代码。

#### `auth_sessions`

- `user_id`、`membership_id`（当前登录公司上下文）
- `token_hash`（只存哈希，不存 Cookie 原文）、`csrf_token_hash`
- `expires_at`、`last_seen_at`、`revoked_at`、`created_ip`、`user_agent`
- 索引：`(token_hash)` 唯一、`(user_id, revoked_at)`

停用账号、修改角色、重置密码时，在同一事务中撤销相关会话或提升用户 `auth_version`，让旧会话立刻失效。

### 5.2 原始附件与对象映射

#### `attachments`

- `sha256`、`byte_size BIGINT`、`mime_type`、`detected_mime_type`、`original_filename`
- `object_bucket`、`object_key`、`storage_version_id`
- `scan_status`（`pending` / `clean` / `infected` / `failed`）
- `upload_status`（`uploading` / `ready` / `aborted`）
- `uploaded_by`、`created_at`、`deleted_at`

#### `invoice_attachments`

- `invoice_id`、`attachment_id`、`sort_order`
- 唯一约束：`(invoice_id, attachment_id)`

对象键只由服务端生成，例如 `companyId/yyyy/mm/randomUuid`，不使用用户传入文件名作为存储路径。原始文件名只作展示元数据。只有状态为 `clean` 且关联公司正确的附件才能签发短时下载链接。

### 5.3 发票与 OCR 提取草稿

#### `invoices`

- `invoice_number`、`invoice_code`（数电票可空）
- `invoice_date DATE`、`invoice_type`
- `buyer_name`、`buyer_tax_id`、`seller_name`、`seller_tax_id`
- `amount_cents BIGINT`、`tax_amount_cents BIGINT`、`currency`
- `category`、`notes`
- `source`（`pdf_text`、`pdf_ocr`、`image_ocr`、`xml`、`manual`、`legacy_import`）
- `created_by`（上传/录入人）、`version`、`deleted_at`
- `raw_text`（可选，限制保存期限；不默认在列表 API 返回）
- `extraction_confidence JSONB`（可选，各字段置信度）

不要在发票表存「长期不变的报销状态」作为唯一事实来源。可以保留缓存字段加速列表，但真实状态由有效报销关联推导，并在同一事务中维护缓存。

建议的部分唯一索引（防止并发重复录入）：

```sql
CREATE UNIQUE INDEX uq_active_invoice_number
ON invoices (company_id, COALESCE(invoice_code, ''), invoice_number)
WHERE invoice_number <> '' AND deleted_at IS NULL;
```

如业务需要保留重复票记录而不是禁止保存，则将该约束改为普通索引，并以「查重警告 + 重复审批阻断」作为规则。产品需要先明确这一点；**当前原型允许保存但提醒，数据库初版建议沿用并记录重复标记**。

#### `invoice_extractions`（OCR 草稿）

- `attachment_id`、`created_by`、`job_id`
- `status`（`queued`、`running`、`needs_review`、`succeeded`、`failed`）
- `draft_json JSONB`（未经确认的提取字段）、`model_info JSONB`
- `error_code`、`error_message`、`started_at`、`finished_at`
- 只有用户确认后才写入 `invoices`，避免半成品 OCR 进入台账。

### 5.4 费用

#### `expenses`

- `owner_user_id`（费用归属人）、`created_by`（录入人）
- `expense_date DATE`、`title`、`category`、`payment_method`
- `amount_cents BIGINT`、`currency`、`vendor`、`notes`
- `invoice_id`（可空，外键；或关联表支持未来一费用多票）
- `deleted_at`、`version`

索引：

- `(company_id, expense_date)`：月度费用统计。
- `(company_id, owner_user_id, expense_date)`：员工只看自己。
- `(company_id, category)`：分类分析。

已进入「审批中、待打款、已报销」的费用不能被普通编辑或删除；草稿和已驳回单据需按状态规则解锁。

### 5.5 报销、明细与状态历史

#### `reimbursements`

- `code`（人类可读报销单号，如 `BX202612-0001`）、`title`
- `applicant_user_id`（实际申请人）、`claimant_name_snapshot`（姓名快照）
- `status`：`draft`（待提交）、`pending_approval`（审批中）、`pending_payment`（待打款）、`reimbursed`（已报销）、`rejected`（已驳回）、`cancelled`（可选）
- `total_amount_cents BIGINT`（提交时冻结的金额快照）
- `note`、`version`
- `submitted_at`、`approved_at`、`rejected_at`、`payment_registered_at`

`applicant_user_id` 永远来自当前登录身份或具备代报权限的服务端逻辑，不信任前端传任意姓名。`claimant_name_snapshot` 保留当时的姓名，后续改名不改写历史单据显示。

#### `reimbursement_items`

- `reimbursement_id`、`expense_id`
- `amount_cents_snapshot BIGINT`
- 唯一约束：`(reimbursement_id, expense_id)`

一个费用同一时间只能参与一张「非终态/已付款占用中」的报销。拒绝后解除占用，但 `reimbursement_items` 仍保留历史快照。并发防重通过事务内锁定相关 `expenses` 行并按状态检查实现；若后期有复杂跨表约束需求，可增加一张 `active_expense_claims` 表，用 `expense_id` 部分唯一索引兜底。

#### `reimbursement_status_history`

- `reimbursement_id`、`from_status`、`to_status`
- `actor_user_id`（每次必须记录实际操作人）
- `note`、`created_at`、`request_id`

只追加，不允许 UPDATE。前端「处理记录」直接读取这张表，解决当前本地审批记录主要只有动作和原因、缺少结构化操作人的问题。

### 5.6 线下打款登记（不是银行支付）

#### `payment_registrations`

- `reimbursement_id`（一张报销单同一时间只有一个有效登记）
- `amount_cents BIGINT`（必须与报销单冻结金额一致）
- `payment_date DATE`、`payment_method`
- `transaction_reference`（可空）、`confirmed_by`
- `confirmed_at`、`idempotency_key`、`note`
- `voided_at`、`voided_by`、`void_reason`（登记错误时作废并重新登记，不物理删除）

约束与规则：

- 只有 `pending_payment` 状态可创建有效登记。
- `idempotency_key` 在公司范围内唯一，网络重试不会重复登记。
- 创建登记、写入历史、把报销状态改为 `reimbursed`、更新发票状态缓存必须在**同一个数据库事务**中完成。
- 作废已登记付款要单独权限、原因和审计事件，不能只把状态改回待打款而不留记录。

### 5.7 审计、幂等和后台任务

#### `audit_logs`

- `company_id`、`actor_user_id`、`action`
- `entity_type`、`entity_id`
- `before_json`、`after_json`（保存必要差异，密码、token、完整敏感原文永不写入）
- `request_id`、`ip_address`（访问受控）、`created_at`

只追加，应用数据库账号不授予 UPDATE/DELETE 审计表的权限；高安全场景再导出到独立日志系统。

#### `idempotency_keys`

- `company_id`、`user_id`、`endpoint`、`idempotency_key`
- `request_hash`、`status`、`response_json`、`created_at`、`expires_at`
- 唯一约束：`(user_id, endpoint, idempotency_key)`

用于创建报销、提交审批和打款登记等接口。相同请求重复提交返回第一次结果；相同 key 不同请求体返回冲突错误。

#### `jobs`

- `type`、`status`、`payload JSONB`、`result JSONB`
- `attempts`、`max_attempts`、`run_at`、`started_at`、`finished_at`
- `error_code`、`error_message`、`created_by`、`company_id`

Worker 通过任务 ID 领取工作，成功结果可重复读取；数据库任务记录用于审计和恢复，Redis/BullMQ 负责调度，不作为唯一任务账本。

## 6. 报销状态机与并发一致性

### 6.1 状态转换表

| 当前状态 | 命令 | 下一状态 | 服务端允许角色 | 同步规则 |
| --- | --- | --- | --- | --- |
| `draft` | submit | `pending_approval` | 申请人本人，或授权的代报财务 | 冻结金额、检查费用占用和票据归属 |
| `pending_approval` | approve | `pending_payment` | 财务、BOSS；开发模式 admin | 记录审批人和时间，不能自审策略按配置执行 |
| `pending_approval` | reject | `rejected` | 财务、BOSS；开发模式 admin | 必填原因，解除费用占用，关联发票恢复可报状态 |
| `rejected` | revise | `draft` | 申请人本人或授权财务 | 保留历史，允许修改草稿明细，不删历史原因 |
| `pending_payment` | record-payment | `reimbursed` | 财务；开发模式 admin | 核对金额与幂等键，写付款登记和状态历史 |
| 非终态 | cancel（后续） | `cancelled` | 按状态配置 | 未审批取消与已付款取消必须分开处理 |

不提供通用的 `PATCH { status: 'reimbursed' }` 接口。所有状态修改必须调用命令接口，由状态机集中校验。

### 6.2 为什么必须加锁

两个财务同时点击「确认打款」时，如果代码只做「先查询状态，再 UPDATE」，可能执行两次。正确做法：

1. 请求进入事务，设置合理的短超时。
2. 对目标报销执行 `SELECT ... FOR UPDATE` 锁定该行，或用 `version` 乐观锁更新并检查受影响行数。
3. 再检查当前状态仍为 `pending_payment`，以及角色和公司权限。
4. 写入 `payment_registrations`（`idempotency_key` 唯一）和状态历史。
5. 更新报销和发票状态缓存，提交事务。

提交报销、审批通过、驳回和重新选择明细也采用同样原则。涉及多笔费用时按固定顺序（例如按 UUID 排序）加锁，降低死锁概率。

## 7. 账号安全、认证与授权实现

### 7.1 密码与会话

- 密码哈希使用 **Argon2id**，参数按服务器基准测试设定目标单次校验约 50～100ms（可参考 OWASP 当前推荐区间调整），绝不复用本地演示密码或明文保存。
- 使用高强度随机密码初始邀请链接或首次激活流程。新部署**禁止**内置 `admin / 123456`。
- 首次管理员初始化通过一次性环境变量/初始化令牌完成，初始化成功后立即禁用初始化通道。
- 登录 Cookie 使用 `HttpOnly`、`Secure`（HTTPS 下）、合适的 `SameSite=Lax`；修改状态的 Cookie 会话接口增加 CSRF Token 校验。
- 服务端会话令牌只存哈希。会话支持空闲超时、绝对过期、主动退出和停用撤销。
- 登录接口按 IP + 账号做速率限制与渐进延迟；不要因连续失败永久锁死导致恶意拒绝服务。
- 修改密码需要验证当前密码（管理员重置除外，但重置也强制下次登录改密）；角色或密码变更会撤销其他会话。
- admin、BOSS 和财务账号优先开启 MFA/TOTP。生产开放公网前建议将 admin 的 MFA 设为强制。

### 7.2 账号管理的服务端规则

- **人事**：只能查询和修改员工范围内账号；角色字段在服务端强制设为或校验为 `employee`。
- **BOSS**：只能管理 `employee`、`finance`、`hr`；不能对 `boss` 或 `admin` 成员执行修改、重置密码或停用。响应和列表在 SQL 查询层就过滤，不依赖前端隐藏。
- **admin**：管理全部角色，但不能通过普通接口移除自己最后一个 admin 身份。
- **最后 admin 保护**：在数据库事务中对 `company` 行加 `FOR UPDATE` 锁（或 PostgreSQL advisory transaction lock），再统计启用中的 admin，防止两个请求并发把最后两个 admin 同时停用。只在应用层先查数量再加一判断是不安全的。
- 账号采用停用/成员关系离职，不物理删除有历史单据的用户；历史 `actor_user_id` 和姓名快照仍可追溯。

### 7.3 权限守卫与查询范围

权限检查分两层：

1. **接口动作权限**：如 `reimbursement:approve`、`payment:register`、`account:manage`。
2. **数据范围**：查询直接附带条件，如 `company_id = 当前公司 AND owner_user_id = 当前用户`，或在 SQL 权限条件下校验目标资源属于当前公司。

禁止先 `findById(id)` 取出全公司记录再靠前端不展示。所有附件下载和导出 CSV 也走同一数据范围检查。

可以额外开启 PostgreSQL Row-Level Security（RLS）作为纵深防御：连接事务设置当前 `company_id`，数据库策略限制跨公司读取。但 RLS 配置与测试较复杂，应在基础权限测试通过后实施，不能替代正确的应用过滤。

## 8. 附件上传、OCR 与安全处理

### 8.1 推荐上传流程

1. `POST /api/v1/attachments/uploads`：客户端提交文件名、大小、MIME 和 SHA-256（可后补），服务端检查权限与配额。
2. 服务端返回短时（例如 5～10 分钟）预签名上传地址，浏览器直接上传到对象存储的隔离暂存前缀。
3. 完成后 `POST /attachments/:id/complete`：服务端检查对象确实存在、大小、SHA-256 和文件头魔数，放入待扫描队列。
4. 安全扫描与必要的内容检查后标记 `clean`，才允许关联发票或下载。
5. 确认入库的发票附件复制/移动到正式前缀，预签名下载地址有效期不超过 5 分钟，并检查用户是否有该发票权限。

小部署也可以由 API 直接接收 multipart，但预签名直传减少 API 内存压力。两种方式都不能信任浏览器给出的 `Content-Type`。

### 8.2 OCR 数据流

1. 用户把已扫描附件加入 OCR，创建 `invoice_extractions` 和任务。
2. Worker 下载文件到隔离临时目录（用后立即清理），限制最大页数和像素。
3. PDF 有文字层则直接提取；否则渲染页面图像并执行 Tesseract（或以后选型服务）。
4. 解析字段并写入 `draft_json`，状态改为 `needs_review`。即使所有字段非空，也不自动入账。
5. 前端展示草稿和原图预览（短期签名地址），用户修改并确认后调用创建发票接口。
6. 创建发票与原始附件关联使用幂等键和发票查重；原票 `sha256` 可帮助发现文件级重复，但内容不同文件号也可能重复，两种规则都要保留。

安全控制包括：解压炸弹/像素炸弹防护、PDF 与图片解析超时、容器只读文件系统、非 root 用户、网络出站按需限制、临时目录权限和定期清理失败任务。

## 9. API 设计概要

统一前缀 `/api/v1`，返回 JSON；错误格式统一：

```json
{
  "error": {
    "code": "REIMBURSEMENT_STATE_CONFLICT",
    "message": "单据状态已变化，请刷新后重试。",
    "requestId": "req_..."
  }
}
```

### 9.1 认证与账号

- `POST /auth/login`、`POST /auth/refresh`（若采用双令牌方案则按需）、`POST /auth/logout`
- `GET /auth/me`：返回用户、成员公司、角色和有效权限列表
- `POST /auth/change-password`、`POST /auth/password-reset/request`、`POST /auth/password-reset/confirm`
- `GET /accounts`：按当前身份范围过滤
- `POST /accounts`：创建/邀请账号
- `PATCH /accounts/:id`：修改姓名、允许范围内角色或状态（禁止通用改密码字段）
- `POST /accounts/:id/password-reset`、`POST /accounts/:id/disable`、`POST /accounts/:id/enable`
- `GET /audit-logs`：admin 和按配置授权的审计角色

### 9.2 发票、附件与 OCR

- `POST /attachments/uploads`、`POST /attachments/:id/complete`
- `GET /attachments/:id/download-url`（服务端再次做权限检查）
- `POST /invoices/extractions`（创建 OCR 任务）、`GET /jobs/:id`
- `GET /invoices`、`POST /invoices`、`GET /invoices/:id`、`PATCH /invoices/:id`
- `DELETE /invoices/:id`（未报销时软删除；已入报销单按规则禁止）
- `GET /invoices/:id/ocr-preview` 或创建提取时返回临时草稿 ID

### 9.3 费用与报销

- `GET /expenses`、`POST /expenses`、`GET /expenses/:id`、`PATCH /expenses/:id`、`DELETE /expenses/:id`
- `GET /reimbursements`、`POST /reimbursements`、`GET /reimbursements/:id`
- `POST /reimbursements/:id/submit`
- `POST /reimbursements/:id/approve`
- `POST /reimbursements/:id/reject`
- `POST /reimbursements/:id/revise`
- `POST /reimbursements/:id/payment-registrations`（登记线下打款）
- `POST /reimbursement-payments/:id/void`（作废错误登记，需专门权限）

列表接口统一支持 `page`、`pageSize`（上限 100）、排序白名单、月份、状态、类别和关键词筛选；导出接口后台生成或限制最大行数，避免一次导出拖垮服务。

### 9.4 报销统计与报表

- `GET /reports/reimbursements?month=YYYY-MM`
  - `pending`（待报销：审批中+待打款）
  - `unreimbursed`（未关联有效报销单的费用）
  - `awaitingPayment`（待打款子集）
  - `paid`（已报销）
  - `total`（合计：全部非取消报销申请；是否含草稿和驳回必须按统一文档口径）
  - 各项同时返回 `amountCents` 和 `count`
- `GET /reports/reimbursements/by-claimant?month=YYYY-MM`
- `GET /reports/monthly-expenses?month=YYYY-MM`
- 报表查询使用同一套 SQL 过滤条件与报销状态定义，避免前端各页面分别写一套口径。

## 10. 审计与字段历史补齐

正式后端必须给所有关键变化记录「谁、何时、从什么状态到什么状态、为什么」：

- 创建、修改和删除费用；
- 人工校正并确认 OCR 草稿；
- 创建、提交、审批、驳回、重新整理报销；
- 登记或作废线下打款；
- 新增、停用、改角色、重置密码；
- 导出报表、下载敏感附件（可记安全日志）。

`before_json` / `after_json` 或明细差异只保留业务必要字段，不记录密码哈希、会话 token 和完整文件二进制。审计查询本身也受权限和隐私保护。

## 11. 本地数据迁移方案

### 11.1 迁移对象与边界

当前可导出的 JSON 包含发票、费用、报销、设置，不包含账号列表与原始附件。`mingxi-accounts-v1` 里又是明文演示密码。

因此采用以下规则：

- **业务数据可迁移**：通过专门的「本地备份导入」管理员工具。
- **密码绝不迁移**：本地明文密码直接丢弃。后端为迁移员工生成一次性邀请/重置链接。
- **原始附件缺失**：迁移发票记录标记 `source = legacy_import`、`has_original_attachment = false`（可用状态字段或查询缺失附件计算），提醒用户后续补传原票。
- **人员映射**：根据 `claimant` 姓名或用户选择的映射表对应到 `users`。重名必须人工选择，禁止系统自动猜；未匹配的历史单据可映射到明确标记的「历史导入占位身份」，但后续仍需管理员确认归属。

### 11.2 导入步骤

1. 管理员上传 JSON，服务端先保存为只读迁移批次，不立即写业务表。
2. 服务端校验版本、字段类型、日期、金额、票号、历史 ID 引用和报销合计，输出预览：新增、跳过重复、需映射、异常数量。
3. 管理员确认企业、人员和账号角色映射，下载错误清单。
4. 服务端在事务中按批次导入，写入 `migration_batches`（文件 SHA-256、导入人、时间、统计）和外部旧 ID 映射。
5. 幂等约束确保同一备份重复导入不会产生第二张发票或重复费用。
6. 抽样核对总金额、每月费用合计、报销单状态和发票数量；原 localStorage 保留只读一段时间，不立即清除。

历史已报销单据导入时同时迁移历史 `payment` 字段为「历史线下登记」，并标记为导入数据；绝不能触发任何付款动作。

## 12. 备份、容灾与运维

### 12.1 备份对象

- PostgreSQL 数据库：业务、权限、状态历史和对象元数据。
- 对象存储：原始发票和附件，必须与数据库元数据匹配。
- 配置与密钥：单独安全备份（不要放进普通代码仓库备份包），否则恢复数据库后无法解密附件或读取配置。

### 12.2 建议策略

小规模自部署起步：

- 数据库每日全量逻辑备份（`pg_dump` 自定义格式）到异机/异地加密存储；更成熟后使用托管数据库或 WAL 归档支持时间点恢复（PITR）。
- 对象存储开启版本控制，并定期同步到另一存储桶/位置。
- 备份加密、密钥与备份分开保存；保留周期例如每日 14 天、每周 8 周、每月 12 个月，按公司合规要求调整。
- 初始目标可设为 **RPO 24 小时、RTO 4 小时**；接入 WAL 后可把 RPO 提升到分钟级。目标不是写出来就算数，要按季度实际恢复演练。

### 12.3 监控与告警

- 服务健康检查区分 liveness（进程存活）与 readiness（数据库/对象存储可用）。
- 结构化日志带 `request_id`、`user_id`、`company_id`（按隐私最小化），不记录密码和完整票据原文。
- 监控 API 5xx、P95 延迟、数据库连接数、磁盘空间、对象存储容量、OCR 队列积压/失败率、备份成功率与证书到期。
- 审计安全告警：短时间大量失败登录、批量下载附件、非工作时间批量改角色、打款登记作废激增。

## 13. 隐私与合规设计要点

- 遵循最小必要原则收集员工与发票信息，提供隐私说明、访问权限说明和数据保留期限。
- 密码、密钥、附件与数据库备份都按敏感数据保护。生产环境使用密钥管理服务或受限环境变量，不硬编码进 Docker 镜像。
- 导出报表和下载附件需要权限控制与日志；导出文件可以加时间戳水印或按需要脱敏。
- 离职成员及时停用会话和成员关系，但按财务档案要求保留历史业务记录，不能因为删用户而删除公司账务。
- 中国境内使用时，需由公司根据个人信息保护、数据安全、会计档案和发票管理相关法规确认保留期限与跨境安排；技术方案不替代法律意见。
- 当前阶段本地测试与后续开源许可决策分开；数据库结构可以考虑未来多公司，但不在代码里提前绑定某家云厂商。

## 14. 部署规格与网络安全

### 14.1 10 人起步规格参考

单机内网/私有云起步可从：

- **4 vCPU、8 GB RAM、100 GB SSD** 起步；
- PostgreSQL 单独数据卷，对象存储单独数据目录；
- OCR Worker 限制 CPU 与内存（例如 1～2 核、1.5～3 GB 内存上限），避免识别图片时拖慢审批；
- 若 OCR 量大，再把 Worker 移到另一台机器。

容量估算：假设 10 人每人每月 100 张票据、每张平均 0.5 MB，每月约 500 MB 原始文件；一年约 6 GB，考虑版本、备份和临时文件后，100 GB 对第一阶段较充裕。实际以样本文件平均大小复核。

### 14.2 网络边界

- 只暴露 HTTPS 反向代理端口；PostgreSQL、Redis 和 MinIO 管理控制台不对公网开放。
- 远程办公不建议直接暴露家用路由器端口，优先企业 VPN/零信任内网访问，或使用正规 HTTPS 域名和云安全组。
- TLS 证书自动续期，安全响应头（HSTS、CSP、X-Content-Type-Options、Referrer-Policy）按前端兼容性配置。
- 开发、测试和生产使用不同数据库和密钥；测试环境不导入生产真实票据。
- Docker 镜像非 root 运行、固定版本并定期更新依赖；数据库迁移在发布前备份并先在演练库执行。

## 15. 分阶段实施路线与验收门

以下工作量按 1 名熟悉 TypeScript 与 Web 后端的工程师粗略估算，**只是排期参考，不是交付承诺**。真实发票识别抽样测试可独立并行进行，不必等后端完成。

### 阶段 A：接口契约与工程骨架（约 1 周）

- 明确状态码枚举、角色权限矩阵、金额单位和报销统计 SQL 口径。
- 建立 `server/` NestJS 工程、PostgreSQL Docker 环境、Prisma schema 与第一批迁移。
- 建立 `FinanceRepository` 前端接口和本地/API 双实现骨架。
- CI 运行 ESLint、类型检查、后端单元测试和真实 PostgreSQL 集成测试。

**验收门**：空库迁移可重复执行；后端健康检查通过；本地前端原功能回归仍通过。

### 阶段 B：认证、公司、账号与审计基础（约 1～2 周）

- 实现 Argon2id、会话 Cookie、CSRF、登录限流、停用和会话撤销。
- 实现公司成员与五种角色；人事/BOSS/admin 分级账号接口完全在服务端过滤。
- 实现初始化管理员安全引导、最后 admin 事务保护、密码重置流程与审计日志。
- 前端接入 `ApiAuthProvider`，不再使用本地明文密码。

**验收门**：越权矩阵自动化测试全通过；并发停用最后 admin 测试通过；改角色后旧会话立即失效。

### 阶段 C：费用、发票元数据、报销与统计主账本（约 2～3 周）

- 实现费用 CRUD、归属与数据范围、发票确认入库与查重。
- 实现报销状态机、金额快照、明细占用、历史操作人、乐观锁和状态命令接口。
- 实现线下打款登记、幂等键、付款登记作废审计和五项报销统计 SQL。
- 前端切到 `ApiFinanceRepository`，用真实 PostgreSQL 跑端到端流程。

**验收门**：双浏览器同时审批/打款只有一个成功；金额与历史完全一致；员工无法通过猜 UUID 读取他人附件或报销。

### 阶段 D：附件对象存储与服务端 OCR（约 1～2 周）

- 接入 S3/MinIO 预签名上传下载、SHA-256、类型魔数和病毒扫描状态。
- 建立 OCR Worker、队列、超时重试、临时文件清理和草稿确认流程。
- 用真实发票抽样方案对「浏览器本地 OCR」与「服务端 OCR」分别跑 50 张主样本，对比准确率、延迟和资源占用。

**验收门**：原附件与数据库备份可一起恢复；跨公司/无权限签名下载失败；OCR 不绕过人工确认直接入账。

### 阶段 E：迁移、私有部署试运行与安全加固（约 1～2 周）

- 开发本地 JSON 迁移预览、人员映射、幂等导入和迁移对账报告。
- Docker Compose 部署测试环境，配置 HTTPS、备份、监控、告警和恢复演练。
- 先用 2～3 人影子运行 1～2 周（线上台账与旧方式并行核对），再扩大到约 10 人。
- 正式公网开放前执行依赖漏洞、越权、附件访问、限流、会话和渗透自查；必要时请第三方安全测试。

**验收门**：迁移金额对账差异为 0；备份恢复演练成功；试运行期间 P0/P1 为 0，角色权限和数据隔离符合清单。

粗略总投入：在不顺延需求的情况下约 **6～10 周**；如果同时自研复杂多级审批、真实银行直连或原生手机 App，周期会明显增加，应拆成独立项目阶段。

## 16. 后端测试矩阵

数据库测试不使用 SQLite 冒充 PostgreSQL，改用 Testcontainers 或 CI 服务容器启动真实 PostgreSQL。

### 16.1 必须有的测试类型

- **状态机单元测试**：覆盖每条允许和禁止的转换；已报销不能回到草稿；打款金额不一致被拒绝。
- **RBAC 与数据范围测试**：五个角色 × 所有端点 × 自己/他人/其他公司资源，形成参数化测试矩阵。
- **数据库集成测试**：唯一发票约束、费用占用、角色成员变更、最后 admin 并发锁、状态历史只追加。
- **并发测试**：两个会话同时 approve、reject、record-payment；重复 idempotency key；并发创建相同票号。
- **附件安全测试**：伪造扩展名、超大文件、空文件、恶意文件名、扫描未完成下载、跨公司下载和过期签名地址。
- **迁移测试**：正常备份、重复导入、重名人员、孤立费用 ID、负数、坏 JSON、部分失败回滚。
- **恢复演练测试**：用备份恢复到全新数据库和对象存储，核对发票数量、报销金额、权限和附件哈希。
- **前端 E2E**：保留现有 Playwright 场景，增加 API 模式配置，确保本地与远端行为一致（除明确的后端数据隔离）。

## 17. 已确认决策与剩余待定项

### 已确认

1. **员工只看自己的发票、费用和报销**：确认「是」，后端服务端查询与命令强制数据范围。
2. **生产 admin 只管系统与账号，但要处理数据错误/重复入账**：采用数据修正工单与审计机制；admin 不直接审批或打款，专用修正执行器按工单复核结果实施。
3. **当前不强制禁止自审批**：因为没有接入真实银联/银行 API，README 明确说明该边界；保留操作人和审计，未来真实资金接口上线前再收紧。
4. **负数/红字发票暂不纳入**：初版数据库 CHECK 与 API 都只接受正数金额。

### 后续开发前仍需确认

5. **重复发票是「禁止保存」还是「允许保存但强提醒并禁止重复报销」**：当前原型接近后者，数据库初版保留非唯一索引以兼容，后续由修正工单处理误重复。
6. **人事是否完全不能看报销金额**：当前按「完全不看业务金额，只看账号与人员状态」实现。
7. **部署位置**：公司内网服务器、公司自有云服务器，还是后续 SaaS；决定 HTTPS、域名、备份和远程访问方式。
8. **企业默认时区与统计口径**：建议按企业实际所在地设置时区，并确认月份按费用发生日还是报销申请日（当前费用与报销已分别按各自日期统计，报告中必须明确）。

## 18. 与真实发票测试方案的并行关系

两条工作线可以同时进行，互不等待：

- **业务负责人 / 测试人员**：按《真实发票抽样与识别准确率测试方案》收集 50 张主样本和 10 张探索样本、录真值、跑当前本地 OCR 基线。
- **后端负责人**：按本文阶段 A、B 建立数据库、认证与账号服务；字段真实准确率基线用于判断「浏览器本地 OCR 是否足够」以及「是否值得在 Worker 中替换/升级 OCR 引擎」。

不要在后端迁移前为了测试删除 localStorage 原数据。先用 JSON 备份并只读保留，待后端迁移对账和恢复演练都通过后再清理。
