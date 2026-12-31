# 下一阶段规划：预算权限、部门管理层与公开发布

日期：2026-12-31

## 1. 当前已落地的预算权限边界

- 公司级预算字段包括 `companies.monthlyBudgetCents` 和 `companies.annualBudgetCents`（M2 新增），部门预算存于 `department_budgets`（`month=0` 为年度，`1..12` 为月度）。
- 公司月度与年度预算读取权限仅授予 `finance` 和 `boss`。`employee`、`hr`、`admin` 调用 `GET /company/settings` 时响应不包含 `monthlyBudget` 和 `annualBudget` 字段。
- `admin` 仍可维护企业名称、税号和提醒开关，但提交设置时即使携带 `monthlyBudget` 也不会修改预算；审计记录同样不包含其不应看到的预算值。
- 前端总览、报表分析和设置页同步按角色隐藏预算金额、占比、剩余额度、超预算提示和预算输入框。
- `GET /projects` 仅允许 `finance`、`boss` 访问完整项目预算与归集统计；`GET /projects/options` 只返回项目名称、部门和 ID，供费用录入选择项目使用。
- 项目超预算硬拦截继续由服务端执行，但 409 提示不再暴露预算额度或预算内累计金额。

现有五种基础角色保持不变；“部门管理层”通过 M1 的 `Membership.isDepartmentManager` 与 `departmentId` 组合授权。M2 已按第 2.2 节矩阵实现部门预算读取隔离（未兼任部门管理层的 `hr`／`admin` 不能查看部门预算）。

## 2. 部门管理层权限设计原则

### 2.1 业务角色与预算管理授权分离

保留现有五种基础角色，避免为“人事兼部门负责人”“财务兼部门负责人”等组合持续增加角色枚举。建议新增：

- `departments`：部门档案，含 `companyId`、部门名称、启用状态和负责人信息。
- `Membership.departmentId`：成员主部门，可空；历史成员默认未分配部门。
- `Membership.isDepartmentManager`：是否为本部门管理层，默认 `false`；一个部门允许多名管理层。
- 授权与任职变更全部写审计日志，人员调岗或离任后旧权限立即失效，不依赖前端缓存。

### 2.2 预算可见范围矩阵

| 身份 | 公司月度／年度预算 | 本部门预算 | 其他部门预算 | 项目预算 |
| --- | --- | --- | --- | --- |
| 财务 `finance` | 可见 | 可见 | 可见 | 可见完整数据 |
| BOSS `boss` | 可见 | 可见 | 可见 | 可见完整数据 |
| 部门管理层 | 默认不可见公司总额 | 可见本部门授权范围 | 不可见 | 仅本部门项目可见 |
| 普通员工 `employee` | 不可见 | 不可见 | 不可见 | 不可见预算和成本汇总，只能按名称选择项目 |
| 人事 `hr` | 默认不可见，兼任部门管理层时按本部门范围放行 | 按授权范围 | 不可见 | 按授权范围 |
| 运维 `admin` | 不可见 | 不可见 | 不可见 | 不可见预算和成本汇总 |

公司总额默认不对部门管理层开放，避免部门经理之间反推其他部门预算。后续如确需开放，应增加显式“公司汇总预算可见”授权，而不是扩大基础角色。

### 2.3 服务端强制点

预算权限必须覆盖所有数据出口，而不只覆盖页面：设置接口、项目接口、预算报表、Excel/CSV/JSON 导出、全局搜索、通知内容、超预算错误提示和审计日志查询。统一通过预算权限辅助函数判断，禁止各模块自行硬编码另一套角色名单。

部门费用发生部门需要在费用创建时写入快照，不能每次查询时按员工当前部门实时归属；否则员工调岗会把历史支出和预算占用一起转到新部门。

## 3. 年度预算与月度／部门预算路线

建议按以下顺序实施，避免一次性改动过多：

1. **年度预算基础字段**：公司增加 `annualBudgetCents`（分，`BigInt`），读取规则与月度预算相同；设置页仅授权角色显示月度与年度预算两组字段。
2. **部门预算表**：按部门和年度／月份保存预算、预警比例、是否硬拦截及更新时间；设置唯一约束，禁止重复预算记录。金额统一以分存储。
3. **部门实际支出口径**：费用增加归属部门和发生部门快照；与现有项目维度并存，形成“公司—部门—项目”三层口径。明确未分配部门费用的归属规则，默认只纳入公司汇总，不归入任何部门经理视图。
4. **预算看板**：公司视图向财务／BOSS 展示年度、月度预算执行率；部门管理层视图只展示本部门预算、已发生成本、剩余额度和项目排行。员工首页和报表不出现任何预算数值或比例。
5. **超预算流程**：优先复用现有申请与审批能力，支持“超预算申请 → 部门管理层确认 → 财务复核 → 生效”，记录预算调整前后值、原因和审批人；硬拦截规则在事务内校验，防止并发超支。
6. **提醒与审计**：预算达到预警比例只向财务／BOSS 和对应部门管理层发送通知，不向普通员工推送包含预算金额的通知。通知标题、正文和点击后链接都要做权限复核。

## 4. 里程碑与验收标准

### M1：部门组织与授权模型（已实现）

- 部门增删改查、成员部门分配、部门管理层标记及审计日志完成。
- 兼容现有数据库：新增列和表使用增量迁移，不回写或清空 `mingxi_dev` 用户数据。
- 账号管理界面明确区分基础角色、所属部门和部门管理层身份。
- 验收：五种基础角色和兼任管理层组合的权限矩阵均有单元测试及 API 冒烟测试。

### M2：年度预算与部门预算（已实现）

- 公司年度预算、部门年度预算和部门月度预算可配置，修改立即生效并保留审计记录。
- 预算修改权限、查看权限分离：财务／BOSS 可全局配置；部门管理层（含基础角色兼任）只能查看本部门预算，不可编辑预算，也不能查看公司预算汇总。普通员工、未兼任管理层的 `hr` 和 `admin` 无预算管理入口且 API 返回 403。
- 费用发生部门快照已落地：按费用归属人创建时所在部门写入快照，调岗不改写历史归属；历史存量费用不回填，不计入任何部门预算执行。
- 验收：权限矩阵单元测试、API 冒烟（含跨部门、代录、调岗、停用部门拒绝）和浏览器 E2E（管理层只见本部门、普通员工路由拦截）均已通过。

### M3：超预算协同与经营分析（已实现）

- 超预算申请（部门管理层限本部门、财务/BOSS 可发起）→ 部门管理层确认（禁止自审）→ 财务复核（仅 `finance`）→ 事务内锁定预算行并写入新额度生效；完整审计前后值与审批意见、驳回必填原因、申请人撤回。
- 部门预算 `warnPct`（10–100）与 `hardBlock` 配置；费用新增/修改事务内 `FOR UPDATE` 锁定部门预算行防并发超支，409 提示不含预算数值。
- 预算预警与超支通知只推送给财务/BOSS 与对应启用部门管理层（同周期同级别去重），普通员工、非管理层人事和 admin 不收到；通知读取按当前权限复核标题、正文、未读数与跳转链接，撤权即隐藏。
- 部门预算执行趋势（12 个月预算与实际）、月度环比（1 月跨年至上年 12 月）与同比（零基期返回 null）和年度累计同比已实现；部门管理层仅见本部门序列。`/budgets/export` 导出两个工作表并直接复用趋势接口的权限范围过滤行；项目预算汇总与凭证导出仍限 `finance/boss`（项目排行未向部门管理层开放，避免越过显式授权）。

### M4：首个正式发行候选（已发布 v1.0.0-rc.1 Pre-Release）

- 私有漏洞报告渠道：GitHub Private Vulnerability Reporting 已开启（API 核实 `enabled: true`），`SECURITY.md` 写明直达链接与 Gitee 私下渠道。
- Android 正式 keystore 与高强度密码：独立正式证书 `mingxi-release-prod.jks`（RSA 3072）已生成并与原测试 keystore 分开存放；随机高强度密码保存在 Git 忽略的 `signing-release.local`（需用户离线备份）；`--release` 构建强制拒绝默认密码和少于 16 位密码。
- 第三方许可证清单：`npm run notices`（`scripts/generate-third-party-notices.mjs`）自动遍历前后端与 Electron 运行时依赖生成 `THIRD_PARTY_NOTICES.txt`，随 APK assets、Windows asar 和源码 zip 附带。
- 包内服务器地址检查：两端 release 包预填地址默认留空（首次启动进服务器设置页），在打包过程中直接解包成品 APK 与 `app.asar` 复核 `default-server-url.txt` 不含私有局域网 IP 且许可证文件齐全（`test:release` 单测同步覆盖）。
- 重新构建的 `1.0.0-rc.1` EXE（NSIS，未做商业证书签名）与 APK（正式证书签名）已在 `downloads/release-v1.0.0-rc.1/` 生成，附 `SHA256SUMS.txt`、`RELEASE_NOTES.md` 与源码 zip；本地 `/api/v1/downloads/*` 与新版清单同步更新并通过 HTTP 下载哈希回环核验。
- 许可证与对外文案继续统一使用 Source-Available（MIT with No-Claude Restriction），不标注标准 MIT 或 OSI 开源。**公开发布已完成**：标签 `v1.0.0-rc.1` 指向提交 `475027dcaf46e6a2b1af3df75bf3da36feec78d2`（与重新生成的 `release-check.json` 中 `commit` 一致），Gitee（Release ID `1553420`）与 GitHub 均已创建公开 Pre-Release 并上传 EXE、APK、源码 zip、`SHA256SUMS.txt` 与 `RELEASE_NOTES.md`；提交 `475027d` 的 GitHub CI 检查为 `success`。

## 5. 双仓与 CI 推进顺序

- 保持 Gitee 为主仓 `origin`，GitHub 为同步镜像 `github`。每次确认提交后先推 `origin master`，再推 `github master`，推送后比较两边远程提交 SHA。
- GitHub 托管 `ubuntu-latest` 运行器现已正常接单执行；`fullstack-e2e` 的备份冒烟依赖 `POSTGRES_CONTAINER`，全栈测试启动器已将该变量设为 `E2E_PG_CONTAINER`（或默认 `mingxi-postgres-dev`），本地与 GitHub CI 均须保持全绿。
- CI 工作流支持 `push`、Pull Request 和手动 `workflow_dispatch`。通过 GitHub Git Data API 移动引用而未自动产生 push 工作流时，使用手动触发对最新 `master` 补跑。若多个工作流长时间均未分配运行器，再检查仓库 Actions 设置、账号 Actions 用量／账单限制及 GitHub 托管运行器状态；必要时在确认仓库权限后取消旧排队任务。
- 在 GitHub 托管运行器结果返回前，以本地 `npm run lint`、`npm run build`、后端构建／单测、`npm run test:e2e` 和 `npm run check:opensource` 作为合并与推送门槛。

## 6. 建议立即执行的下一批任务（正式发布确认）

1. 用户离线备份正式 Android keystore（`packaging/android/keystore/mingxi-release-prod.jks`）及密码文件（`packaging/android/keystore/signing-release.local`）到密码管理器或离线介质。
2. 确认 RC 版本号（当前默认 `1.0.0-rc.1`）并确认是否现在打标签 `v1.0.0-rc.1` 推送双仓、在 Gitee 与 GitHub 创建公开 Pre-Release / Release 并上传 `downloads/release-v1.0.0-rc.1/` 下的 APK、EXE、源码 zip 与 `SHA256SUMS.txt`（标签对应提交须与 `release-check.json` 中 `commit` 一致；正式对外文案须声明 Source-Available、Windows 安装包未做商业代码签名、Android 旧测试签名包需卸载重装）。
3. 若未来要向部门管理层开放「本部门项目排行」，须新增显式授权开关与独立的数据过滤（项目预算汇总当前仍仅 `finance/boss` 可见）。
