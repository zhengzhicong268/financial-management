<div align="center">

# 明晰财务（Mingxi Finance）

**让每一笔费用清晰有据**

面向个人、自由职业者与 5–30 人小微团队的自部署票据识别、费用报销与轻量财务台账系统

[![License: MIT with No-Claude Restriction](https://img.shields.io/badge/License-MIT_with_No--Claude_Restriction-2f6f4e)](./LICENSE)
[![Stack: React · NestJS · PostgreSQL](https://img.shields.io/badge/Stack-React_%C2%B7_NestJS_%C2%B7_PostgreSQL-3b82f6)](./README.md)
[![Platform: Web · PWA · Windows · Android](https://img.shields.io/badge/Platform-Web_%C2%B7_PWA_%C2%B7_Windows_%C2%B7_Android-64748b)](./README.md)

[项目介绍](#项目介绍) · [快速开始](#快速开始) · [部署指南](#https-与对象存储部署) · [贡献指南](./CONTRIBUTING.md) · [安全政策](./SECURITY.md) · [许可证](#许可证与开源发布说明)

</div>

明晰财务围绕「票据采集 → 自动识别核对 → 费用入账 → 合并报销 → 分级审批 → 线下打款登记 → 对账与凭证导出」构建完整闭环。前端基于 React 与 TypeScript，后端基于 NestJS 与 Fastify，数据持久化采用 PostgreSQL，支持私有化部署、局域网 HTTPS 共享与 S3/MinIO 兼容对象存储，并提供 Web/PWA、Windows 桌面客户端与 Android 客户端。

**核心能力速览**：多格式票据解析（PDF 文字层 / OCR / XML / OFD）、企业名称与税号自动提取及 GB 32100 校验位核对、服务端重复发票硬拦截、五种业务角色权限隔离与可配置多级审批、报销统计五维口径、银行流水导入自动对账、往来单位与对公付款计划、记账凭证 Excel 导出、数据修正工单审批执行与自动备份。

> **许可证声明（License Notice）**
>
> 本软件采用自定义许可证 **MIT License with No-Claude Restriction**（SPDX 自定义标识：`LicenseRef-MIT-No-Claude`）授权，许可全文见 [`LICENSE`](./LICENSE)。该许可证属于**源码可用**许可证（Source-Available License），包含针对特定使用主体的使用限制条款，**不是**未经修改的标准 MIT 许可证，**也不是**开放源代码促进会（OSI）认证的开源许可证。**Claude 用户（Claude User）不在授权范围内，禁止使用本软件。**
>
> **English Summary:** Licensed under the **MIT License with No-Claude Restriction** (`LicenseRef-MIT-No-Claude`). This is a **source-available** license, not the unmodified MIT License and not an OSI-approved open source license. Claude Users, as defined in Part 2 of [`LICENSE`](./LICENSE), are expressly not granted any rights and may not use, copy, modify, or distribute this software.

> **业务边界声明**：系统**不连接银行或银联扣款接口**，「确认打款」指财务在企业网银或银行 App 完成实际转账后回到系统登记日期、方式与流水号；票据 OCR 与版面解析属于信息提取手段，不等同于税务机关官方验真，正式会计处理请结合企业财务制度执行。

## 目录

- [项目介绍](#项目介绍)
- [当前功能](#当前功能)
- [技术栈](#技术栈)
- [快速开始](#快速开始)
- [演示账号](#演示账号)
- [数据与文件说明](#数据与文件说明)
- [HTTPS 与对象存储部署](#https-与对象存储部署)
- [测试与质量检查](#测试与质量检查)
- [项目结构](#项目结构)
- [抽样测试与后端规划文档](#抽样测试与后端规划文档)
- [当前边界与使用提醒](#当前边界与使用提醒)
- [项目展望](#项目展望)
- [许可证与开源发布说明](#许可证与开源发布说明)

## 项目介绍

明晰财务围绕「发票进入系统—自动提取信息—形成费用—合并报销—审批—线下打款登记—月度复盘」设计，希望减少手工录入、重复报销和月末对账的困难。

软件不打算只服务单一操作端：

- **手机端**：随手拍摄或上传发票、补充费用说明、查看自己的报销进度、完成移动审批。
- **PC 端**：集中处理发票、批量核对费用、维护企业规则、查看报销与经营统计。
- **长期方向**：两端连接同一套云端服务和权限体系，同时允许私有部署，让开源用户能够自主决定数据保存在哪里。

## 当前功能

### 发票识别与管理

- 支持 PDF、OFD、XML、JPG、PNG、WebP、BMP 等常见票据文件，单文件上限 10 MB。
- PDF 优先读取文字层，扫描 PDF 可回退到图片 OCR；XML 直接解析；**OFD 电子发票在浏览器本地解包解析**（识别 `Pages/Page_*/Content.xml` 中 `TextObject`/`TextCode` 文字块并按 X/Y 坐标重建视觉行；包内若内嵌数电票结构化 XML 则优先提取结构化标签字段；跳过数字签名目录避免证书时间干扰，限制解压后总体积上限保护浏览器内存）；OFD 解析来源记录为 `OFD版面解析`（数据库枚举 `InvoiceSource.OFD`，迁移 `202612300006_ofd_and_bank_statement`）。OFD 原件上传服务器前同样执行 `PK` ZIP 魔数校验并去重存储，详情页可直接下载核对（浏览器内不渲染矢量版面）。
- 图片使用中文、英文 OCR（Tesseract.js `4.0.0_fast` 轻量模型，中英文首次下载合计约 3.6 MB，浏览器 IndexedDB 缓存后无需重复下载）。
- **手机拍照直传与多图连续识别**：上传弹窗提供独立的「拍照识别发票」（动态设置 `capture="environment"` 调起后置相机）与「选择并识别发票」入口；支持拖拽或一次选择最多 20 个文件排队依次识别，核对保存后自动处理下一张，也支持「跳过这张」。
- **手机超大原图自动压缩**：上传图片（JPG/PNG/WebP）在浏览器内识别与上传前先检测尺寸和体积，最长边超过 2400px 或体积超过 2.5 MB 时按比例缩小并输出白底 JPEG（quality 0.88），超大原图若仍超 8 MB 会二次降到 1800px；仅当压缩后更小才替换原图，上传原文件体积与内存占用显著降低。
- 提取发票号码、开票日期、购买方与销售方名称及税号、价税合计、税额和票种。
- 自动填入识别结果并在确认页展示完整度提示（全部填齐时给出绿色核对提示，缺项时明确列出待补充字段），用户只需核对后保存。
- PDF 解析已内置本地 CMap 与标准字体映射（由 Vite 插件从 `node_modules` 提供，开发/预览/生产构建均可用），解决嵌入式 CID 中文字体导致的发票号码、公司名、金额解码丢失问题；文字块按坐标重建视觉行，并支持「合计」行税额与价税合计交叉验算、文字层缺关键字段时自动回退图片 OCR。
- **重复发票提交层硬拦截（红色警告）**：20 位号码的数电票按发票号码判重（发票代码留空或误填也视为同一张），传统发票按「发票代码 + 发票号码」判重。录入/识别确认页一旦发现同公司未删除的相同发票，立即显示红色拦截警告框、列出已存在记录的销售方/日期/金额/上传人并**禁用提交按钮**；后端 `createInvoice` 与 `updateInvoice` 同样在事务内通过 PostgreSQL 咨询锁查重并以 HTTP 409 `DUPLICATE_INVOICE` 拒绝（覆盖员工互相看不到票据却重复上传、两人同时点击提交只成功一笔、修改票号撞车等场景）。删除发票为软删除，仅未删除票据参与判重。购买方抬头或税号不一致仍保留黄色核对提醒。
- 发票可自动生成关联费用，减少重复录入。
- **税号国标校验位核对（GB 32100）**：发票确认页与设置页对 18 位统一社会信用代码实时计算第 18 位加权校验码，抄错一位时红字提示正确末位；保存接口同样执行校验拦截（15 位旧税号、20 位特殊编码按格式校验）。PDF/XML 识别仍照票面原样提取，方便人工核对票面本身是否开错。

### 费用、报销与统计

- 记录每月费用、类别、支付方式和供应商，支持预算提醒与多维度筛选。
- 多笔费用可合并为报销单，支持待提交、审批中、待打款、已报销和已驳回等状态。
- **可配置多级审批与职责分离（设置与规划 → 报销多级审批规则，仅财务/BOSS 可见可改）**：默认关闭，不影响原有单级流程；开启后报销单总金额**超过**设定阈值（默认 500 元）时按提交时快照走「**财务初审 → BOSS 终审**」两级审批，未超过（含恰好等于）阈值仍由财务或 BOSS 单人审批。初审与终审在服务端严格按当前环节校验角色（BOSS 不可越级初审、财务不可代终审，违反返回 403），列表与详情展示「财务初审中」「待 BOSS 终审」徽标与三级审批链，支持两级阶段中对应角色驳回。另可独立开启「禁止审批本人提交的报销单」，禁止财务/BOSS 审批或驳回自己作为经办人提交的单据。**无论单级还是多级，登记线下打款始终只有财务角色可操作**；修改规则不影响已在审批途中的单据。
- 发票与费用状态随报销进度同步更新，驳回后可以重新整理。
- 提供月度总览、近六个月趋势、类别与供应商分析、报销人汇总。
- 报销详情（审批查看时）直接内嵌每笔关联发票的完整票面信息（发票号码、开票日期、购销双方名称与税号、价税合计、税额）和原始发票卡片，财务/BOSS 可在审批弹窗内直接在线预览或下载 PDF/图片原票，无需切回「发票管理」。
- 支持按人员姓名搜索：发票列表匹配上传人、费用列表匹配归属人、报销列表匹配报销人与关联发票销售方；`Ctrl+K` 全局搜索同样支持按姓名检索并显示归属人。
- 搜索框针对中文拼音输入法做了防拆字优化（`useImeInput`）：拼音组合期间只更新输入框本地草稿、不写 URL `?q=` 参数，候选词上屏（`compositionend`）后才一次性触发筛选，避免受控重渲染把拼音串拆断成 `ddada'cda'che` 之类的重复字符。
- 支持全局搜索、CSV 导出和 JSON 备份恢复。

#### P0 财务效率增强（已实现）

- **报销单勾选批量处理（报销管理页）**：每行新增勾选框与「全选当前筛选」，勾选后显示合计金额并提供：
  - **导出报销单 Excel**：A4 横向打印设置、合计行与「报销人 / 审核 / 审批 / 出纳」四方签字栏，可直接打印签字归档。
  - **打印 / 另存 PDF**：打开干净的横向 A4 排版预览页，浏览器打印选「另存为 PDF」即可存档。
  - **下载发票原件 ZIP**：将勾选报销单关联的发票原件按「报销单号-报销人」文件夹打包，并附 `报销发票清单.csv`；严格复用单据与附件权限（员工只能打包自己可见单据的发票），无原件时明确提示而不给空包。
  - **批量登记打款**（仅 `finance` 角色，与单笔打款一致）：需勾选「已在网银完成实际付款」确认，逐张独立事务登记；非「待打款」单据或重复打款自动跳过并在结果弹窗逐条红字列出原因，不改动被跳过单据的状态。
- **Excel 批量导入费用（费用记录页 →「Excel 批量导入」）**：下载带「填写说明」页的 `.xlsx` 标准模板，上传后逐行校验（日期、正金额两位小数、报销人姓名匹配在职成员且重名拒绝代录、选填发票号码须已存在于发票库）。导入生成的是**未报销费用**（不会自动提交审批），财务/BOSS 可填姓名代录，普通员工只能导入本人名下；成功行立即入账并写入审计日志，失败行逐行给出 Excel 行号与原因。
- **票据工具箱（侧边栏「票据工具」，所有角色可用）**：
  - **拍照票据整理成 PDF**：手机拍的纸质票据自动做 Otsu 阈值与四边形边缘检测、透视拉直裁掉桌面背景（检测不到明确矩形时自动保留原图不乱裁），支持拖拽/按钮调页序、A4 白边居中或原比例输出，纯浏览器合成 PDF。
  - **PDF 合并 / 提取 / 旋转**：多个 PDF 本地合并排序、按页码范围（如 `1-3,5`）提取页面或旋转指定页另存。
  - **号码与大写工具**：税号校验位实时核对、发票号码（8/20 位）与身份证格式校验、单价×数量多行金额转中文大写一键复制。以上处理全部在浏览器本地完成，文件不上传服务器。

**测试产物存放说明**：Vite 已配置忽略监听 `verification/` 与 `backups/`，避免在本地生成测试下载文件或备份时触发文件监听锁冲突。

#### P1 协同、现金流与简易薪酬（已实现）

- **事前申请 / 备用金借款与核销（「申请与借款」页）**：支持备用金借款（`LOAN`）、采购申请（`PURCHASE`）、付款申请（`PAYMENT`）三类申请；财务/BOSS 审批（防并发重复审批）后申请人或财务可关联本人名下的费用进行核销，卡片实时显示「已关联费用金额 / 申请金额」与「已完成报销冲抵金额 / 申请金额」双进度条。结清前须已关联费用，撤回会解除全部关联。
- **项目维度归集与预算预警（「项目预算」页）**：项目可设部门、总预算（0 表示不设预算）、预警比例（默认 80%）和是否开启**超预算硬拦截**。费用录入弹窗可选归属项目；开启硬拦截的项目超出预算时后端拒绝保存（HTTP 409），未开启硬拦截的项目在卡片上用黄色/红色进度条预警。完整项目预算与成本汇总仅 `finance`、`boss` 可读；费用表单的项目选项接口只返回项目名称与部门，超预算错误提示也不暴露预算金额。
- **进项/销项发票方向**：录入确认页可选择进项发票（默认）或销项发票，发票列表支持按进项/销项方向筛选并在单号与详情中标注方向（存量发票默认进项）。
- **收支台账（现金流，「收支台账」页，仅财务/BOSS 写入、admin 只读核查）**：报销单登记线下打款时在事务内自动 upsert 一笔 `REIMBURSEMENT` 支出口径现金流（幂等防重）；撤销打款修正工单或撤销工资发放会自动软删除对应流水，杜绝重复入账或漏删。手工流水支持收支方向、日期、类别、对方单位录入/修改/软删除；自动流水锁定不能手改，页面展示收入、支出、自动支出与净结余。
- **银行流水导入与自动对账（「收支台账 → 银行流水导入与对账」标签页，数据表 `bank_statement_lines`）**：
  - 支持网银导出的 `.xlsx` 与 `.csv`（自动兼容 UTF-8 与 GBK 编码、逗号/分号/Tab 分隔符），自动识别常见表头（交易日期/记账日期、摘要/用途/附言、对方户名/对方单位、收入/支出金额、借方/贷方发生额、借贷标志 + 单列金额正负、余额、交易流水号），也可下载标准导入模板（含格式说明工作表）。
  - **导入预览再确认**：上传后先显示解析行、跳过无效行数与重复提示；重复行默认不勾选（后端按 `companyId + lineHash` 唯一索引 + 事务内查重双重防重复导入，遇并发 `P2002` 冲突自动跳过不中断整批）。
  - **智能推荐匹配**：对账只关联核对、**绝不修改或重复生成收支台账金额**。自动匹配要求方向一致、金额精确到分相等、日期相差不超过 7 天，并按日期接近程度、对方户名重合度与是否自动台账加权打分推荐台账记录；同一台账记录不会被两笔银行流水重复对账。预览表格与列表均支持人工指定关联或取消对账（金额或方向不一致时后端返回明确 400 拒绝）。
  - 权限：财务/BOSS 可导入、对账、删除银行流水副本（删除副本不影响台账原记录）；admin 仅可只读查询和下载模板；普通员工接口返回 403。导入与对账/取消对账/删除均写 `AuditLog` 审计日志。
- **简易工资与个税核算 + 员工「个人工资核算」（「薪酬核算」/「个人工资核算」页）**：
  - **角色边界**：全员薪资档案、月度核算、比例参数与发放记录仅 `finance` 和 `boss` 可见可操作；`admin`、人事（`hr`）和普通员工接口返回 403（保护薪资隐私）。普通员工和人事在侧边栏看到的是 **「个人工资核算」**，包含：① 纯本地即时计算、不在公司留痕的个人工资测算器（税前月薪/劳务收入、社保与公积金基数、专项附加扣除、其他扣款、正式工累计预扣七级个税与劳务报酬按次预扣、查看第几个月 1–12 及全年逐月个税变化表）；② **本人工资条与发放记录**（仅 `userId` 本人的非作废工资记录）。
  - **公司月度核算**：按自然月 `YYYY-MM` 生成或重算（同一员工同月唯一记录），自动汇总本年前期已发薪月份的收入、五险一金与专项附加扣除计算累计应纳税所得额和应预扣税额（已发放的记录受保护不被重算覆盖，需先「撤销发放」）；支持「标记已发放」（自动写入 `PAYROLL` 现金流支出并通知员工）与导出含「银行代发模板」「工资条明细」双工作表的 Excel。
  - **算法示例**：税前 15000 元、默认比例（养老 8%、医疗 2%+10 元、失业 0.5%、公积金 10%）首月五险一金个人扣除 3085 元，累计应纳税所得额 6915 元，个税 **207.45 元**，实发 **11707.55 元**；第 6 个月累计收入跨过 36000 元进入 10% 税率档时当月个税自动按累计差额计算。
- **站内业务通知与问题反馈**：报销提交（通知审批人）、审批通过、被驳回、打款完成，申请审批通过/驳回、核销结清，工资发放，以及反馈被回复时自动写入 `notifications` 表；右上角小铃铛角标合并显示未读站内通知，点击单条自动标为已读并跳转对应页面，也可一键全部已读。右上角用户菜单新增「意见与问题反馈」：员工提交问题后只看得到自己的记录，admin 和 BOSS 可查看全公司反馈并回复，回复后自动推送通知给提交人。

#### 往来单位档案与对公付款计划（阶段三基础闭环，已实现）

新增独立模块 `server/src/modules/partners/`，数据表 `business_partners` 与 `payment_plans`（迁移 `202612300007_partners_and_payment_plans`），前端菜单「往来与付款」（路由 `/partners`，分为「往来单位档案」与「付款计划」两个标签页）：

- **权限边界**：侧边栏与路由仅对 `finance` / `boss` 开放（员工、人事、admin 均不可见且路由重定向）；后端两个控制器类级 `@Roles('finance', 'boss')`，员工和 admin 直接调用接口一律 403（admin 保持不进该财务结构）。
- **往来单位档案（供应商 / 客户）**：
  - 字段含类型、法定名称、税号、联系人/电话、开户行与银行账号（支持一键复制到网银）、默认费用类别、备注与启停状态；软删除不影响历史发票或计划记录。
  - 税号非空时执行 `checkTaxId`（15/18/20 位格式与 18 位 GB 32100 末位校验码核对），前端输入实时红绿提示、后端写入再次校验。
  - 同名未删除档案防重复：PostgreSQL 部分唯一索引 `WHERE "deletedAt" IS NULL` + 事务前查重返回 409 `PARTNER_DUPLICATE`；单位改名时同步更新其付款计划上的名称快照。
  - **从发票一键建档**：「从发票导入供应商」自动聚合未删除进项发票的销售方（排除已建档单位），带出最常见税号与费用类别、发票张数与累计金额，勾选后批量导入；档案列表同步显示每家单位的进项发票统计与待付计划笔数。
- **对公付款计划（线下付款后登记，与报销打款规则一致）**：
  - 新建时可从往来单位档案选择收款方，或**关联一张进项发票自动带出销售方、金额与摘要**；计划付款日期早于当前自然日且仍为待付款时自动显示「逾期未付」（逾期为计算属性，不落库存储）。
  - 顶部卡片汇总待付款金额/笔数、已逾期金额/笔数与本月计划已付金额，支持按全部/待付款/已逾期/已付款/已取消筛选；仅待付款状态可修改金额与日期。
  - **打款职责分离**：BOSS 可创建、修改、取消计划，但**只有财务角色**能执行「确认打款」和「撤销付款」（前端按角色隐藏按钮，后端方法级 `@Roles('finance')` 强制拦截，BOSS 调接口返回 403）。
  - 确认打款弹窗明确说明不会连接银行自动转账，而是登记线下已完成的实际付款（实际付款日期、付款方式、银行回单号/流水号）。确认时在单个事务内用条件状态更新（`status = PENDING → PAID`）防并发重复打款（重复确认返回 409），并 **upsert 一笔 `CashFlowEntry`（`sourceType = 'PAYMENT_PLAN'`、`sourceId = plan.id`）自动生成锁定防重的支出台账流水**（台账中显示「付款计划入账」徽标，手工修改/删除会被 400 拦截）。
  - 撤销付款需填原因外无需改账，事务内把计划退回 `PENDING` 并软删对应的 `PAYMENT_PLAN` 自动流水；已付款计划必须先撤销付款才能取消。产生的 `PAYMENT_PLAN` 现金流同样参与银行流水导入自动对账匹配。全部写操作均记录 `AuditLog`。

#### 记账凭证 Excel 导出与科目映射（阶段三，已实现）

新增独立模块 `server/src/modules/vouchers/` 与纯算法构建器 `voucher.builder.ts`（独立单测 `scripts/test-vouchers.ts`），配置持久化在 `voucher_configs` 表（迁移 `202612300008_voucher_config_payment_date`），前端菜单「记账凭证」（路由 `/vouchers`，仅财务/BOSS 可见；员工、人事、admin 菜单/路由隐藏且接口类级返回 403）。

- **不重复入账的业务单据口径**（按实际收付而非混扫自动现金流）：
  - **已打款报销单**：按 `PaymentRegistration`（`voidedAt = null`）的 `paymentDate` 落在所选月份归集，借方为明细对应类别科目（发票税额按明细金额占票面金额比例分摊，避免部分关联时税额重复计算），贷方 `bankSubject` 为实际打款金额。
  - **已付款对公付款计划**：按 `payment_plans.paymentDate` 实际付款日归集（该列为本次新增可空字段，确认打款写入、撤销付款清空，存量未填记录回退 `paidAt` 上海日期，不丢历史数据）；借方取关联往来单位默认费用类别对应科目，贷方银行科目。
  - **已发放工资**：按 `payroll_records.paymentDate` 归集（状态 `PAID`），借方工资费用科目（应发 `grossCents`），贷方银行科目（实发 `netCents`）与代扣款科目（应发减实发差额）。
  - **手工收支流水**：仅纳入 `sourceType = 'MANUAL'` 且未软删除的 `CashFlowEntry`，收入借银行/贷收入科目，支出借类别科目/贷银行科目。
  - 未打款报销草稿与未执行付款计划不提前入账；报销打款、工资发放、付款计划生成的自动现金流（`REIMBURSEMENT` / `PAYROLL` / `PAYMENT_PLAN`）**不会作为手工流水二次生成凭证**。
- **税额口径可配置（`separateTax`）**：默认 `false`（小规模纳税人/默认口径，税额全额计入费用科目）；一般纳税人开启后单独借方生成进项税额分录，税额不超过对应明细金额。
- **借贷平衡与科目编码保真**：全程以整数「分」运算；若报销明细合计与实际打款存在差额，自动调整首条借方分录保证该凭证借贷分毫不差并生成中文警告提示核对。科目格式约定为 `编码 名称`（`parseSubject` 拆分，无编码时名称照常导出）；科目编码在 Excel 中以文本格式（`@`）写入，`5602.10` 这类末位为 0 的编码不会变成 `5602.1`。
- **Excel 双工作表**：`GET /api/v1/vouchers/export?month=YYYY-MM` 输出 `.xlsx`——工作表 1「记账凭证分录」为纯数据分录行（不在表内混入合计行，方便导入财务软件），工作表 2「科目汇总与平衡校验」列出凭证张数/分录行数/借贷总额与差额、平衡结论、按科目借贷发生额汇总与核对提示。网页预览页同样展示月度借贷平衡卡、各来源笔数、完整分录表与差额警告。
- **配置权限**：`PUT /vouchers/config` 仅财务角色可修改保存；BOSS 可只读查看科目映射、预览和导出凭证（BOSS 调 PUT 返回 403）。配置保存与凭证导出均写 `AuditLog` 审计日志。

### 数据库登录与角色

- 账号保存在 PostgreSQL，密码使用 Argon2id 哈希；登录采用 HttpOnly Cookie 会话与 CSRF 校验，刷新页面不掉线。
- 登录后右上角显示当前账号真实姓名，新建报销单的报销人由服务端取当前登录人快照。
- 员工与 BOSS 可提交报销；财务、BOSS 可审批（开启多级审批后超额单按「财务初审 → BOSS 终审」逐级处理）；**只有财务角色可以登记线下打款**。
- **统一密码策略（最少 6 位 + 大小写字母）**：新建账号、管理员重置密码、自助修改密码、初始化 bootstrap 与注册申请统一要求密码长度 6–128 位且**必须同时包含大写字母和小写字母**（不再强制 12 位）。登录时只按哈希校验，不会把已存在的旧密码格式判为不合法。创建账号、重置密码、修改密码、登录密码、注册申请密码输入框均带右侧**眼睛图标「显示密码 / 隐藏密码」切换按钮**（共用 `PasswordInput` 组件）。
- **全员自助修改密码**：员工、财务、BOSS、人事、admin 均可点击右上角用户菜单 →「修改密码」自助改密。需验证当前密码（错误返回 403 `CURRENT_PASSWORD_INVALID`），新密码须满足上述规则且不能与旧密码相同；密码以 Argon2id 哈希存储，修改成功后**保留当前设备会话、立即注销其他已登录设备会话**，旧密码随即无法登录并写入审计日志。
- **注册申请由人事处理**：未登录访客可在登录页点击「申请开通账号（人事审核）」填写登录账号、真实姓名、密码与申请说明，公开接口 `POST /api/v1/account-requests`（`@Public()`，免登录与 CSRF）。密码到达服务端后**立即用 Argon2id 哈希后再写入 `account_requests` 表**，绝不保存明文，所有接口响应均不返回 `password`/`passwordHash`。同一用户名只能有一条待审核申请，已存在的登录账号名不能重复申请（409）。
  - 人事（HR）登录后在「账号管理」顶部看到「**注册申请审核（由人事处理）**」面板；接口 `GET /api/v1/account-requests`、`POST /:id/approve`、`POST /:id/reject` 仅允许 `hr` 与 `admin` 角色（admin 用于开发运维），**BOSS 与普通员工访问返回 403**，BOSS 界面也不显示该面板。
  - 批准开通在数据库事务内对申请行加 `FOR UPDATE` 行锁防并发重复审批，直接复用已存哈希创建 `User` 与 `Membership`（人事只能批准为「员工」角色，服务端 `manageableRolesFor` 强制，越权传 `finance` 返回 403；admin 可选择角色），同时把申请置为 `APPROVED`。驳回记录驳回原因与处理人、写入审计日志；被驳回的申请不能登录，但申请人可修改资料后重新申请。
- **申请人自助查询进度**：登录页新增「**查询申请进度**」按钮，访客输入申请时的登录账号（无需密码）即可通过公开接口 `GET /api/v1/account-requests/status?username=...`（`@Public()`）查看最新一条申请状态（`PENDING` 待人事审核 / `APPROVED` 已批准开通 / `REJECTED` 已驳回并附驳回原因），查不到时返回 `found: false`。为保护隐私，该公开接口**只返回状态、时间与驳回原因，不返回真实姓名、申请备注或密码哈希**；前端查询弹窗在「已批准」时提供「去登录」一键填入账号名，在「已驳回」时提供「重新提交申请」自动带入账号名打开申请弹窗。

- 财务与 BOSS 可查看「报销统计」，包含待报销、未报销、待打款、已报销和合计；公司月度预算同样仅财务与 BOSS 可见，普通员工、人事与 admin 的设置接口不返回预算字段，页面不显示预算金额、占比或剩余额度。
- **admin 为纯维护与开发测试账号，侧边栏不再显示报销统计、薪酬核算、收支台账、项目预算与申请借款入口**。
- 人事、BOSS 与 admin 可进入「账号管理」，但可查看、创建和修改的账号范围不同。
- **部门与部门管理层（M1）**：支持部门新增、改名、停用和恢复；停用部门保留成员归属但自动撤销该部门的管理层标记。部门结构维护仅 BOSS／admin 可操作；人事可给员工分配部门，但不能授予管理层身份，也不能调动已有管理层到其他部门。成员基础角色、`departmentId` 和 `isDepartmentManager` 分开保存并写审计日志，`AuthContext` 同步携带部门与管理层字段供数据范围校验使用。
- **年度预算与部门预算（M2，「预算管理」页）**：公司新增 `annualBudgetCents` 年度预算字段，公司月度与年度预算仍仅 `finance/boss` 可读写；`GET /company/settings` 对其他角色不返回 `monthlyBudget` 和 `annualBudget`，非授权提交也不会改写预算。部门预算按 `departmentId + year + month`（`month=0` 为年度预算，`1..12` 为月度预算）唯一存储，仅 `finance/boss` 可通过 `PUT /budgets/departments/:departmentId` 配置并写审计日志。`GET /budgets` 对 `finance/boss` 返回公司预算汇总与全部启用部门预算；对兼任部门管理层的基础角色（含 `hr`／`employee` 兼任）只返回本部门预算与执行数据，响应不含 `company` 字段；未兼任管理层的普通员工、人事及 `admin` 返回 403，前端菜单与路由同步拦截。部门费用按**费用发生部门快照**归集：新建费用（含财务代录、Excel 批量导入）在事务内按归属人当时的启用部门写入 `departmentId/departmentName` 快照，普通编辑和员工后续调岗不改写历史快照（数据修正工单变更归属人时会同步更新为新归属人当前部门）。既有历史费用不做回填，部门字段为空时只计入公司汇总、不计入任何部门预算执行。
- **部门预算硬拦截与按权限推送的预警通知（M3 核心已实现）**：
  - 部门预算支持 `warnPct` 预警比例（10–100，默认 80%）与 `hardBlock` 超预算硬拦截开关，仅 `finance/boss` 可在「预算管理 → 编辑预算」中配置，均写审计日志。
  - 开启硬拦截且预算大于 0 的部门（含月度 `month=1..12` 与年度 `month=0` 预算同时校验），在**费用新增、修改金额/日期的同一事务**内先对对应 `department_budgets` 行加 `SELECT ... FOR UPDATE` 行锁，再汇总该部门快照口径费用判断；并发提交被行锁串行化，**并发超支不会突破硬拦截**。越限时整个事务回滚并返回 HTTP 409 `DEPARTMENT_BUDGET_EXCEEDED`，提示文案不包含预算额度或已发生金额；Excel 批量导入逐行复用该事务，超限行列入失败原因。数据修正工单属于人工复核改账通道，不受业务硬拦截约束。
  - 费用导致部门预算达到预警线或超出 100% 时，在同一事务内向**在职 `finance`／`boss` 以及该启用部门的在职部门管理层**（含兼任管理层的员工或人事）发送站内通知，同一周期同一预警级别自动去重，不重复刷屏。普通员工（含录入费用的普通员工本人）、未兼任管理层的人事和 `admin` 均不会收到预算预警。
  - 预算类通知写入 `category='BUDGET'` 与 `departmentId`，跳转链接固定为 `/budgets?year=...&month=...`（预算页支持从 URL 读取初始年份与周期）。`GET /notifications` 每次按**当前数据库权限**复核预算通知的可见性、未读角标和链接：若成员后来被撤销管理层身份或部门被停用，历史预算通知会立即从列表中消失，隐藏期间调用「标为已读」也不会生效，恢复授权后仍未读。
- **超预算申请与两级审批（M3，「预算管理 → 超预算申请」区，数据表 `budget_overrun_requests`）**：
  - 发起权限：部门管理层仅限本部门，`finance/boss` 可为任意启用部门发起；调整后预算须高于当前预算，同一部门同一周期（年度或月度）只允许一笔在途申请。
  - 审批链：`PENDING_MANAGER`（本部门在职管理层确认，**禁止申请人自审**，支持其他管理层或人事兼任管理层确认）→ `PENDING_FINANCE`（**严格仅 `finance` 角色复核**，BOSS、admin、部门管理层均不能代复核）→ 通过后事务内锁定预算行写入新额度生效；不支持跨级审批。驳回必须填写审批意见；申请人可在审批中随时撤回（他人不能代撤回）。
  - 留痕与隔离：申请单保存申请时预算快照、生效前最新预算（`appliedPreviousBudgetCents`）、最终生效额度、各级审批人/时间/意见，并写入 `budget_overrun.create`、各级审核与 `department_budget.update` 审计日志；终审通过后向申请人、相关管理层和财务发送生效结果通知。普通员工、未授权人事与 `admin` 访问列表、详情操作或审批接口一律 403；部门管理层列表仅返回本部门申请（及本人任期内历史申请），越级或跨部门审批均返回 403/409。
- **部门预算执行趋势、同比／环比与权限过滤导出（M3 收尾，已完成）**：「预算管理」页新增趋势区（`GET /budgets/trend?year=&month=`）。返回选定年份 12 个月的预算与费用序列、年度累计与上年费用、焦点月份的环比（与上月比，1 月自动取上年 12 月）和同比（与去年同月比；基期为 0 或负数时返回 `null`，界面显示 `—`）。财务／BOSS 可在下拉框切换「公司整体」或任意启用部门（公司口径含未分配部门快照的历史费用）；部门管理层只返回本部门一条序列，**响应不含 `company` 字段**、页面无跨部门切换下拉框。普通员工、未授权人事与 `admin` 访问返回 403。导出按钮调用 `GET /budgets/export` 下载 `.xlsx`（含「预算执行汇总」「月度趋势明细」两个工作表），服务端**直接复用 `trend` 权限范围生成文件**：部门管理层导出文件只有本部门数据行，不含公司汇总行或其他部门；普通员工与 `admin` 下载返回 403。项目预算列表（`/projects`）与记账凭证导出（`/vouchers/export`）继续保持仅 `finance/boss` 可见。

#### 企业创建与员工绑定公司闭环

底层模型为 `User`（人）与 `Company`（公司）通过 `Membership`（`companyId + userId + role + status`）形成多对多绑定；每次登录会话绑定一个 `membershipId`，所有台账与权限均按 `auth.companyId` 强制隔离。

- **创始人自助创建新企业**：登录页新增「创建新企业工作空间（刚开始使用）」入口，调用公开接口 `POST /api/v1/companies/register`（`/companies/public-config` 返回开关状态供前端控制按钮显隐）。
  - 由环境变量 **`ALLOW_COMPANY_CREATION`** 控制（默认 `true`；公网封闭部署设为 `false` 时前端隐藏入口，后端返回 403 `COMPANY_CREATION_DISABLED`）。
  - 创始人填写企业名称、统一社会信用代码（选填）、姓名、账号、密码（最少 6 位含大小写）后，事务内一次性创建 `Company` + `User` + `Membership`，**创建人角色固定为本公司 `BOSS`**（平台 `admin` 仍只由初始化令牌或已有 admin 管理，bootstrap 创建公司时也会生成邀请码）。
  - 校验同名启用企业（409 `COMPANY_NAME_EXISTS`，提示改用邀请码加入）与重复统一社会信用代码（409 `COMPANY_TAX_ID_EXISTS`）和重复账号名；创建成功后前端自动用新账号登录进入该公司工作台。
- **公司邀请码绑定新员工**：`companies.inviteCode` 为全局唯一 10 位无歧义字符码（迁移 `202612300004_company_invite_code` 已自动为存量公司生成）。
  - HR、BOSS、admin 可在「账号管理」顶部的「**公司邀请码**」卡片查看、复制邀请码或复制带 `?invite=` 参数的**邀请链接**，也可两步确认「重置邀请码」（接口 `GET/POST /api/v1/companies/current/invite-code[/reset]`，仅 `hr/boss/admin` 可用，普通员工 403）。重置后**旧码立即失效**，已绑定成员和已有会话不受影响。
  - 登录页「申请加入公司（人事审核）」弹窗**强制要求填写公司邀请码**（`POST /account-requests` 必填 `inviteCode`），打开 `?invite=` 链接自动填入；后端**只按邀请码定位启用中的公司**（废除了旧版默认塞进第一家公司的逻辑），无效码返回 400 `INVALID_INVITE_CODE`。
  - 申请精准进入目标公司的 `companyId` 队列，**只有该公司的人事（HR）能在审核面板看到并处理**；人事批准后在本公司创建 `Membership` 完成绑定。不同公司邀请码相互隔离，不会串号。
  - **人事小铃铛待办提醒**：`hr` 与 `admin` 右上角「待办提醒」铃铛角标在原有财务提醒基础上累加本公司待审核申请数（独立计数，不受财务提醒开关影响；普通员工与 BOSS 不显示）。点击铃铛会立即拉取最新申请并在待办弹窗中展示「人事待办」区块（姓名、账号与申请说明），点击条目直接跳转「账号管理」审核并触发面板刷新；平时每 45 秒自动轮询，人事批准或驳回后通过页面事件**实时刷新角标**（无需等待轮询）。角标数字样式支持两位数自适应。
- **一人多公司登录选择**：若一个账号在多家启用公司都有有效 `Membership`，登录接口返回 400 `COMPANY_SELECTION_REQUIRED`（含 `details.companies` 候选列表）；登录页会显示「**选择本次登录的公司**」下拉框，选定后携带 `companyId` 重新提交登录即可进入对应公司。
- 账号采用停用保留记录的方式，不直接删除；不能在此页面修改自己的角色或停用自己，系统会保留至少一个启用中的 admin。

### 已确认的权限、自审批与负数发票决策

- **员工数据范围**：员工（及人事的个人账务视图）只能查询自己归属的费用、关联自己的发票和自己的报销单；已在服务端 SQL 查询层强制，不依赖前端隐藏。
- **生产 admin 职责**：admin 只负责**系统维护、账号管理、数据修正工单提单与备份/开发测试**，不纳入财务与薪资结构。具体边界：① 不出现在「员工薪资档案」与月度薪酬核算中（后端对 `role=ADMIN` 成员建/算薪资档案直接返回 400，历史残留档案也自动过滤；本人查询薪酬档案/工资条返回空）；② 不可新建/修改项目预算（接口仅 `finance/boss`）；③ 发票、费用、报销页面对 admin 隐藏「上传发票 / 记录费用 / 批量导入 / 新建报销单 / 记为费用 / 删除」等录入按钮，侧边栏隐藏薪酬核算、收支台账、项目预算、申请借款与报销统计；④ 服务端对所有业务写入保持硬拒绝（即使绕过界面直接发请求也返回 403），改账只能走「数据修正工单」由财务/BOSS 复核执行；⑤ 人事与 BOSS 无权创建或提升任何 `admin` 角色账号（仅现有 admin 可管理 admin 账号）。admin 保留对发票/费用/报销台账和附件原件的**只读核查**权限，方便开发排障与维护审计。遇到重复入账或数据错误时，admin 可提交「数据修正工单」，由财务或 BOSS 复核，后续再由专用、留痕的事务执行器处理。现已完整实现工单前端页面（「数据修正」）、安全预览接口与专用事务执行器：复核通过后由财务/BOSS 在预览弹窗确认触发执行，事务内原子改账并写入前后快照与审计日志。
- **自审批说明**：由于当前没有接入真实银联、银行或支付 API，打款只是线下人工付款后的结果登记，所以系统**默认**不禁止财务或 BOSS 审批自己提交的报销，并完整记录审批人、操作历史与审计日志。若企业希望更严格，可在「设置与规划 → 报销多级审批规则」中打开「禁止审批本人提交的报销单」开关，服务端将拒绝本人单据的审批与驳回（403 `SELF_APPROVAL_FORBIDDEN`）。未来若接入真实资金 API，必须默认开启职责分离并重新评估权限。前后端业务写入均已按后端生产规则执行：admin 可只读查看台账，但录入、审批、打款、建项目预算与薪资核算会被前端隐藏并由服务端拒绝。
- **负数发票暂不纳入**：现阶段不支持红字负数发票入账；本地界面拒绝非正金额，后端初始迁移通过 SQL CHECK 约束保证发票与费用金额为正数。后续如支持，需要单独设计税额、退货冲销和报销口径。

### 线下打款登记

当前软件**没有连接银行 App，也不会发起真实转账**。打款流程是：

1. 报销单审批通过后进入「待打款」。
2. 财务人员先在企业网银或银行 App 中实际付款。
3. 财务回到系统点击「登记已打款」。
4. 填写实际转账日期、付款方式和银行流水号（选填），确认已完成线下付款。
5. 系统将单据标记为「已报销」，保存打款信息和登记人，并写入处理记录。

它的作用是记录真实付款结果、防止漏付或重复付、支撑对账与审计追溯，而不是替代银行完成资金划转。

## 技术栈

- **前端框架**：React 19、TypeScript
- **构建工具**：Vite 7
- **样式与组件**：Tailwind CSS、Radix UI、shadcn/ui、Lucide Icons
- **图表**：Recharts
- **票据处理**：PDF.js、Tesseract.js、DOMParser
- **后端与存储**：NestJS 11 + Fastify、Prisma 6、PostgreSQL 16（Docker 运行）、Argon2id；OCR 识别仍在浏览器本地完成（PDF.js / Tesseract.js / DOMParser）

## 快速开始

### 环境要求

- Node.js 20.19+ / 22.12+ 与 npm 10+（Node 22 LTS 为持续集成基准版本）
- Docker Desktop（Windows / macOS）或 Docker Engine + Docker Compose（Linux），用于运行 PostgreSQL 16 容器
- 推荐 Chrome、Edge 或 Firefox

### 本机一键启动（推荐用于手动测试）

已在本机完成 Docker、PostgreSQL 容器、数据库迁移和种子数据的部署时，直接双击：

- `start-mingxi.bat`：自动启动数据库、迁移/种子检查，并分别打开后端窗口（`3000` 端口）与前端窗口（`5173` 端口）。
- 浏览器打开 `http://localhost:5173`，测试密码统一为 `Mingxi123456`。
- `stop-mingxi.bat`：停止本项目后端与前端进程（保留数据库容器与数据）。

详细手动测试步骤和初始金额参照见 **[《手动自测指南》](./MANUAL_TEST_GUIDE.md)**。

### 本地一键备份与安全恢复（已内置兜底）

备份包含公司财务与账号数据，输出目录 `backups/` 已加入 `.gitignore`，**切勿手动 `git add backups/` 上传**。

- **一键备份**（无需停后端或前端，PostgreSQL `pg_dump` 一致性快照不影响线上读写）：
  - 双击项目根目录的 `backup-mingxi.bat`，或在 `app/` 下运行 `npm run backup:local`。
  - 每次生成 `backups/mingxi-backup-YYYYMMDD-HHmmss-备注.tar.gz` + 同名 `.sha256` 校验文件，包内含自定义格式 `database.dump`、`manifest.json`（生成时间、代码版本、各表有效行数、每个附件的大小与 SHA-256，**绝不写入数据库密码**）以及 `attachments/` 附件目录副本；生成后会用 `pg_restore --list` 和 `tar -tzf` 双重自检。
  - 常用参数：`npm run backup:local -- --label before-migration`（文件名加备注）、`--out D:\MyBackups`（指定目录）、`--keep 14`（仅保留最近 14 份标准备份，默认 14；`0` 不清理）。
- **恢复（默认干跑预检，绝不误覆盖）**：
  1. **先干跑看计划**：`npm run restore:local -- --file backups/xxx.tar.gz`（不带 `--yes` 时只校验压缩包与内部文件的 SHA-256、打印将恢复到哪个库及行数统计，**不改任何数据**）。
  2. **正式恢复**：确认后在命令末尾加 `--yes`，如 `npm run restore:local -- --file backups/xxx.tar.gz --yes`。
- **恢复安全设计**：
  - 若目标库已存在且有数据表，覆盖前**自动在 `backups/` 生成一份 `mingxi-pre-restore-*.tar.gz` 兜底备份**（属于后悔药，永远不会被 `--keep` 自动清理）。
  - 采用「终止连接 → 删除并重建目标数据库 → `pg_restore --exit-on-error`」彻底还原，恢复后自动逐表核对行数与 `manifest.json` 一致；若默认库恢复完成会自动检测 3000 后端健康状态（Prisma 连接池会自动重连）。
  - **附件合并而非覆盖删除**：把备份里的附件补回缺失位置，同哈希文件跳过，本地被篡改的文件自动修复，**绝不删除备份之后新上传的附件文件**（可用 `--no-attachments` 只恢复数据库）。
  - 防呆：禁止恢复到 `postgres`/`template0`/`template1` 系统库；压缩包哈希或内部 dump/附件哈希不一致会在动库前直接拒绝；归档内路径做防目录穿越检查。
  - 支持恢复到**另一个全新库名**做演练：`npm run restore:local -- --file backups/xxx.tar.gz --db mingxi_restore_drill --yes`，验证无误后再决定切换。
- **网页端自动备份（设置 → 设置与规划 → 自动备份与灾难恢复，默认关闭）**：
  - 仅 `finance`（财务）、`boss`（BOSS）、`admin`（系统管理员）可见可操作；普通员工与人事（`hr`）在前端不显示卡片、直接调用接口也会被服务端拒绝（`403`）。
  - 支持自主开关定时备份、设置间隔（1–168 小时）与自动保留份数（1–100 份，默认保留 14 份）、自定义服务器保存目录（默认 `app/backups`）、「立即完整备份一次」、查看最近备份列表与点击「下载」把 `.tar.gz` 异地保存到本机；开启或关闭操作均写入审计日志。
  - 生成的压缩包格式与命令行 `npm run backup:local` 完全一致（`mingxi-backup-v1`），可直接用下方的 `restore:local` 校验和恢复。覆盖数据库的高危恢复不在网页端开放，必须在本机命令行显式加 `--yes`。
- **每日自动备份（可选）**：手动运行一次注册脚本即可加入 Windows 计划任务（不会自动注册）：
  `powershell -ExecutionPolicy Bypass -File .\scripts\register-daily-backup.ps1 -Time "03:00"`（卸载：`Unregister-ScheduledTask -TaskName "MingxiDailyBackup" -Confirm:$false`）。
- **备份恢复自动化自测**：`npm run test:backup` 会在临时库和临时附件目录里完整验证「迁移种子 → 备份 → 篡改 → 干跑不改库 → 正式恢复（含兜底备份与附件合并修复） → 跨库演练恢复 → 篡改包哈希拦截 → 保留策略不删兜底包」，测完自动清理临时库与文件。

### 从零手动启动（换机器或排查时）

```bash
# 1. 启动数据库（PostgreSQL 16，仅映射 127.0.0.1:5432）
cd server
docker compose up -d postgres

# 2. 创建 .env（默认连接 mingxi_dev），执行迁移与种子
cp .env.example .env   # Windows PowerShell: Copy-Item .env.example .env
# 编辑 .env，将 BOOTSTRAP_ADMIN_TOKEN 改为至少 32 位随机字符串
# 如果数据库容器刚初始化还没有 mingxi_dev 库：
docker exec mingxi-postgres-dev createdb -U mingxi mingxi_dev
npx prisma migrate deploy
npm run seed:dev

# 3. 构建并启动后端 API（默认 127.0.0.1:3000）
npm ci
npm run build
npm run start
```

再另开一个终端启动前端：

```bash
npm ci
npm run dev
```

Vite 开发端口为 **5173**，已配置 `/api` 代理到 `http://127.0.0.1:3000`（`changeOrigin: false`），Cookie 同域生效；Vite 已带 `--host 0.0.0.0`，同一局域网手机可通过电脑局域网 IP 的 `5173` 端口访问。

### 常用命令

| 命令 | 作用 |
| --- | --- |
| `npm run dev` | 启动前端开发服务器（5173，`/api` 代理到 3000） |
| `npm run build` | 前端 TypeScript 检查与生产构建 |
| `npm run lint` | 根目录 ESLint（含前端脚本，后端独立检查） |
| `npm run test:e2e` | 一键执行一次性测试库 + 后端(3001) + 图片压缩/工具算法单测 + HTTP 冒烟(294 项) + 浏览器 E2E(65 组)，自动清理临时库 |
| `npm run test:image` | 单独运行手机原图压缩尺寸/触发条件单元测试（3 组） |
| `npm run test:ofd-bank` | 单独运行 OFD 解包版面重建与银行流水表头/借贷标志/GBK CSV 解析单元测试（5 组） |
| `npm run test:vouchers` | 单独运行凭证科目解析、默认映射合并、小规模/一般纳税人税额拆分与借贷平衡单元测试（4 组） |
| `node scripts/verify-mobile-pwa.mjs` | 对正在运行的局域网 HTTPS 网关（默认 `https://127.0.0.1:3443`）实测 manifest、图标、Service Worker、安装指引弹窗、拍照 capture 属性与多图连续识别（只识别不保存，不写业务数据） |
| `npm run test:s3` | 使用**真实官方 MinIO 二进制**运行对象存储集成测试（23 项断言含 S3 备份导出；Windows 无二进制时自动下载） |
| `npm run setup:minio` / `npm run start:minio` | 免 Docker 下载官方 MinIO 到 `tools/minio/` / 启动本机 MinIO 开发实例（9000 端口） |
| `npm run backup:s3` | 将 S3 桶内附件全量导出到本地目录并生成 SHA-256 `manifest.json` |
| `npm run cert:generate` | 生成局域网 HTTPS 证书到 `certs/`（自动包含本机局域网 IPv4 与 localhost SAN） |
| `npm run start:lan-https` | 启动零 Docker 局域网 HTTPS 网关（默认 3443，托管 `dist/` 并反代 `/api`） |
| `npm run prod:init` | 初始化公网 Docker 生产配置 `.env.production`（强随机密码）与证书 |
| `npm run test:parser` | 发票字段解析器单元回归测试（需已安装 `server/` 依赖；仅含虚构数据） |
| `server/` 下 `npm test` | 后端单元测试（权限、CSRF、密码、报销状态机与金额校验） |
| `server/` 下 `npm run test:db` | 后端真实 PostgreSQL 集成测试（约束、状态同步、隔离与防重） |

## 本地测试账号

以下账号由 `server/scripts/seed-dev.mjs` 写入数据库（密码均为 **`Mingxi123456`**，满足最少 6 位含大小写要求；旧版演示密码 `123456` 已不再适用）：

| 身份 | 姓名 | 登录账号 | 主要权限 |
| --- | --- | --- | --- |
| 员工 | 林知夏 | `employee` | 查看/录入自己的发票、费用与报销，提交与整理自己的报销 |
| 财务 | 周予安 | `finance` | 全公司台账、审批、报销统计、**唯一登记线下打款的角色** |
| BOSS | 陈明远 | `boss` | 审批、报销统计、维护员工/财务/人事账号；不可登记打款 |
| 人事 | 顾清岚 | `hruser` | 维护员工账号与本人信息、审核处理登录页注册申请，不处理报销审批与统计 |
| admin 最高管理员 | 开发管理员 | `admin` | 维护与开发测试专用：账号管理、数据修正工单、备份维护与台账只读核查；不进薪资/预算/统计，不直接录入或审批打款 |

> 若未运行 `seed:dev` 而是手工 `bootstrap` 空库，初始只会有一个 `admin` 账号（初始化密码在调用 bootstrap 时指定，至少 12 位）。数据库是空的，不预置任何密码。

### 账号管理规则

| 管理者 | 可见范围 | 可新增或修改的角色 | 限制 |
| --- | --- | --- | --- |
| 人事 | 员工账号和本人 | 员工 | 不可查看/修改 BOSS、财务或 admin |
| BOSS | 除 admin 外的账号 | 员工、财务、人事 | 不可创建、修改其他 BOSS 或 admin |
| admin | 全部账号 | 员工、财务、人事、BOSS、admin | 始终保留至少一个启用中的 admin（数据库事务锁保护） |

- 登录账号要求字母开头、3～32 位字母数字点下划线短横线；密码最少 **6 位且须同时包含大写与小写字母**，Argon2id 哈希入库，列表不返回密码。
- 角色调整、停用账号或重置密码后，目标用户已有会话会被撤销；个人改密也会撤销其他会话。

## 数据与文件说明

- 业务数据保存在 PostgreSQL 的 **`mingxi_dev`** 数据库（由 Docker 卷 `mingxi_pgdata` 持久化，容器/电脑重启后不丢）。
- 前端不再读写 `mingxi-finance-v1` 作为台账来源；首次加载会自动清理旧原型遗留的 `mingxi-current-user-v1` 和 `mingxi-accounts-v1` 明文账号存储。
- 登录会话是不透明 token，以哈希存数据库，浏览器只持有 HttpOnly Cookie；CSRF token 存于当前标签页 `sessionStorage`，并由 `GET /api/v1/auth/me` 重新签发。前端恢复会话时会同步最新 CSRF；遇到 `CSRF_INVALID`（如多标签页覆盖或令牌轮换）会自动调用 `/auth/me` 刷新并无感重试一次。
- 原始发票附件（PDF/图片/XML）在确认保存时按 `STORAGE_DRIVER` 上传到**服务器本地存储目录**（默认 `local`，路径 `server/storage/attachments/`，可用 `ATTACHMENT_STORAGE_DIR` 指定）或 **S3 兼容对象存储桶**（`STORAGE_DRIVER=s3`，见下文「对象存储附件」），按公司 SHA-256 去重。发票详情页支持「在线查看」（PDF 内嵌预览、图片直接查看）和「下载原文件」。员工/人事只能下载本人上传或关联到本人可见发票的附件，财务/BOSS/admin 可只读查看本企业附件。
- 设置页「下载 JSON 备份」只导出当前可见数据副本，不再支持用 JSON 覆盖数据库；误操作处理走数据修正工单设计。
- 图片 OCR 首次使用需联网下载 Tesseract.js `4.0.0_fast` 轻量语言模型（中英文合计约 3.6 MB，随后缓存在浏览器 IndexedDB）；若希望完全内网离线识别，可自行下载 `chi_sim.traineddata.gz` 与 `eng.traineddata.gz` 放到静态目录并修改 `src/lib/ocr.ts` 中的 `langPath`。OCR 结果不等于税务验真，保存前需人工核对。


## 一台电脑当服务器与开源部署归属说明

### 把一台电脑固定作为团队服务器启动（一键脚本）

直接双击根目录 **`start-mingxi-server.bat`**（或运行 `powershell -ExecutionPolicy Bypass -File scripts/start-mingxi-server.ps1`）即可：
1. 自动检查并尝试拉起 Docker Desktop（未安装会提示先装 Docker Desktop 和 Node.js 22）；
2. 自动生成强随机密码的 `.env.production`（若不存在）和包含本机 IPv4 SAN 的自签名 HTTPS 证书（`certs/`）；
3. 构建并启动 Docker 生产栈（PostgreSQL + API + Nginx HTTPS，默认 80/443 端口，数据库 5432 不对公网开放），容器策略为 `restart: unless-stopped`；
4. 终端直接打印本机与局域网各设备的 HTTPS 访问地址。

把电脑设置成「开机自动登录 + Docker Desktop 设置勾选 Start Docker Desktop when you sign in + Windows 电源设置永不睡眠」，这台电脑就是一台稳定的 7×24 团队服务器。想让局域网外的手机（4G/5G）也能访问，有两种方式：
- **正式推荐**：把同一套 `docker-compose.prod.yml` 部署到带公网 IP 的云服务器，域名 A 记录指向该云服务器 IP，`certs/` 换成该域名的正规 CA 证书。
- **需要公网远程访问**：将同一套 `docker-compose.prod.yml` 部署到带公网 IP 的云服务器并绑定域名证书（见下文），由部署者使用自己的服务器与域名。

### 开源部署后：局域网、公网域名与数据的归属

- **代码不含任何部署者的域名、账号密钥、密码或证书私钥**：`certs/`、`.env.production`、`server/.env`、`tools/` 均已在 `.gitignore` 中。默认域名是 `localhost`，HTTPS 证书在每台部署机器本地现生成。
- **局域网各归各**：局域网地址由部署机器自身的 IP 决定；不同机器各自连接各自的 PostgreSQL 数据库，数据互不相通。
- **公网域名归各自部署者所有**：域名归注册商或隧道账号绑定，先到先得。别人访问某个公网域名时，流量只会回到该域名当前所指向的服务器及其数据库。
- **公网安全建议**：公网实例请使用强密码，并将 `.env.production` 中的 `ALLOW_COMPANY_CREATION` 设为 `false`（员工仅通过邀请码 + 人事审核加入）；不需要公网访问时停止公网入口进程即可，局域网使用不受影响。

## HTTPS 与对象存储部署

系统现在提供两条互补的远程访问路径，以及可平滑切换的 S3 对象存储附件后端。**默认配置保持本机现状**（`STORAGE_DRIVER=local` 本地磁盘 + `http://localhost:5173` 开发模式），不配置任何新变量也能照常运行。

### 局域网 HTTPS（零 Docker，手机/其他电脑远程上传发票）

适合 10 人小公司先在办公室同一 Wi-Fi 下使用：电脑当服务器，员工用手机浏览器拍照/传发票，全程走 **HTTPS 加密传输**，Cookie 会话与后端权限隔离照常生效。

1. 确认本机后端（3000）与数据库已在运行（见「快速开始」）。
2. 首次生成证书并构建前端生产包（`certs/` 与私钥已加入 `.gitignore`，绝不入库）：
   ```bash
   npm run cert:generate
   npm run build
   ```
   - 证书 SAN 会自动包含 `localhost`、`127.0.0.1` 和本机所有非虚拟网卡 IPv4 地址；如需追加域名/固定 IP，运行 `node scripts/generate-https-cert.mjs --domain 你的域名 --ip 192.168.x.x --force`。
3. 启动局域网 HTTPS 网关（也可直接双击根目录 **`start-lan-https.bat`**，它会自动补证书和构建）：
   ```bash
   npm run start:lan-https
   ```
4. 终端会打印局域网地址（例如 `https://192.168.1.100:3443`，本机为 `https://127.0.0.1:3443`）。员工手机连接**同一个 Wi-Fi** 即可打开上传发票。

**关于证书警告与防火墙（务必告知团队成员）**：
- 默认是自签名证书，浏览器首次打开会提示「不安全 / 连接不是私密连接」，点 **「高级」→「继续前往 192.168.x.x」** 即可正常使用，数据本身已被 TLS 加密。手机若介意警告，可把 `certs/fullchain.pem` 安装到手机「信任的根证书/CA 证书」（安卓/iOS 设置内操作，需用户自行确认信任）。
- 首次启动 Windows 若弹出「Windows 安全中心警报（网络访问）」，请勾选 **「专用网络」** 并允许，否则其他电脑/手机连不进来。系统绝不自动改系统防火墙规则。
- 网关支持**首字节协议嗅探**：在手机或电脑浏览器只输入 `IP:端口`（不带 `https://`）时，会自动 302 跳转到 `https://` 地址，避免 TLS 握手失败。
- **手机热点客户端隔离**：若电脑连的是手机热点（如 `192.168.43.x` 网段），部分品牌手机热点默认开启客户端隔离（AP Isolation），同热点下的设备之间无法互访。此时请将电脑和手机改连普通 Wi-Fi 路由器，再访问终端打印的局域网地址。
- 若后端在 `server/.env` 中把 `COOKIE_SECURE` 设为了 `true`，请确认浏览器全部通过上述 `https://` 地址访问（`npm run start:lan-https` 网关会把 `X-Forwarded-Proto: https` 透传给后端）。

### 原生客户端安装包与网页下载中心（Android APK / Windows EXE）

网页内置「下载中心」（公开路由 `/download`，**未登录员工也能直接访问**；登录页按钮与登录后侧边栏底部均有「下载客户端安装包」入口）。页面展示当前服务器地址、可扫码打开的二维码（手机相机/微信扫码进入下载页）、各平台版本、文件大小、构建时间和可复制核对的 SHA-256 校验值。

目前提供两种真实可安装的安装包（**客户端是连接你服务器的轻量外壳，不含本地数据库副本，数据与网页端实时同步**）：

| 平台 | 安装包格式 | 客户端能力 | 构建命令 |
| --- | --- | --- | --- |
| Android 8.0+ | `.apk` 原生 WebView 壳（约 50 KB） | 首启预填默认服务器地址可修改、原生相机直拍与相册多选上传（`onShowFileChooser`）、自签名证书弹窗确认信任、顶栏一键刷新/更换服务器 | `npm run build:android` |
| Windows 10/11 x64 | `.exe` NSIS 安装向导（约 87 MB） | 桌面图标与开始菜单、首启预填服务器地址（菜单 `系统 → 更改服务器地址` 或 `Ctrl+Shift+S` 切换）、自签名证书确认弹窗、中文菜单与刷新快捷键 | `npm run build:windows` |

一键同时构建两个平台：`npm run build:packages`。

**指定安装包默认预填的服务器地址**：默认自动选择本机非虚拟局域网 IPv4 加 `:3443`，也可手动指定：
```bash
npm run build:android -- --server-url https://192.168.1.20:3443
npm run build:windows -- --server-url https://finance.example.com
```

**构建环境要求**：
- Windows 安装包：首次构建会自动在 `packaging/electron/` 安装 `electron` 与 `electron-builder`（使用 npmmirror 镜像加速），中间产物放在系统临时目录避免杀软/工作区文件监听锁冲突。若当前终端基于 Electron-as-Node（带 `ELECTRON_RUN_AS_NODE`），脚本会自动下载官方便携版纯净 Node 到 `tools/pure-node/` 执行打包。
- Android APK：无需 Gradle/Android Studio，直接使用本机 JDK（含 `javac`/`jar`/`keytool`）与 Android SDK（`build-tools` + `platforms/android-*.android.jar`）。通过 `JAVA_HOME` 与 `ANDROID_HOME` 环境变量或 `--java-home` 指定路径；默认自动探测常见安装目录。

**签名与安装提示**：
- **APK 签名**：首次构建会在 `packaging/android/keystore/mingxi-release.keystore`（已加入 `.gitignore`）生成自签名证书并用密码 `mingxi-local-123456` 签名。可用环境变量 `ANDROID_KEYSTORE_PASS` / `ANDROID_KEY_PASS` 指定自定义密码。**正式分发或开源发布前请换成自己妥善保管的 keystore**——Android 要求同包名后续更新必须使用相同证书签名，换证书会导致旧用户无法覆盖安装（需先卸载重装）。`keytool` 路径在 `JAVA_HOME/bin` 下。
- **Windows 代码签名**：本地打包未配置商业代码签名证书，双击安装时如出现蓝色 SmartScreen 提示，选择「更多信息 → 仍要运行」即可。已实测 NSIS 静默安装、GUI 正常启动并优雅退出、静默卸载全流程。

**后端下载接口与存放目录**：
- 安装包及 `downloads/manifest.json` 存放在仓库根目录 `downloads/`（`.gitignore` 已忽略所有安装包二进制，只跟踪目录说明 README），后端提供公开只读接口 `GET /api/v1/downloads/packages`、`GET /api/v1/downloads/android`、`GET /api/v1/downloads/windows`（不含任何业务数据，未构建对应包时返回 404 `PACKAGE_NOT_BUILT`）。
- 可用 `DOWNLOAD_PACKAGE_DIR` 环境变量自定义存放目录。Docker 生产编排 `docker-compose.prod.yml` 已将宿主机 `./downloads` 只读挂载到容器 `/app/downloads`；Docker 服务器上构建安装包时同样把 `.apk`/`.exe` 和 `manifest.json` 放进该目录即可被网页下载中心识别。
- 局域网 HTTPS 网关（3443）与 Vite 开发代理会自动把上述 `/api/v1/downloads/*` 请求转发给后端，下载走同源 HTTPS 加密传输。
- 验证脚本：`node scripts/verify-download-center.mjs`（默认打 `https://127.0.0.1:3443`，可用 `DOWNLOAD_TEST_URL` 覆盖）会实测未登录访问、二维码渲染、两个安装包真实下载并逐字节核对 SHA-256、登录用户侧边栏入口跳转。

#### 客户端版本自动检查更新（一键下载新版安装包）

- 构建时脚本会为当次安装包生成唯一 `buildId`（形如 `1.0.0.mya7pjxcoi8`），写入安卓 `assets/client-build-id.txt` 或 Electron `client-build.json`，同时记录进 `downloads/manifest.json` 并由 `/api/v1/downloads/packages` 公开返回。
- 原生客户端识别方式：安卓通过 User-Agent 后缀 `MingxiClient-android/<buildId>` 传递；Windows 通过预加载桥接 `window.mingxiDesktop.clientInfo` 传递。普通浏览器与 PWA 不携带该标识，不会弹原生安装包更新提示（网页版刷新即自动用最新代码）。
- **自动与手动触发**：登录进入工作台后约 2.5 秒自动检查一次，之后每 5 分钟及窗口重新聚焦（60 秒节流）时检查；当服务端对应平台的 `buildId` 与客户端本地不一致时，右上角弹出「发现新版客户端安装包」卡片，可一键下载或「忽略此版本」（同一 `buildId` 忽略后不再重复弹，下次新构建重新提醒）。
- **手动检查入口**：右上角头像下拉菜单新增「检查客户端更新」。手动检查会重新展示之前忽略过的更新卡片；已是最新时提示「当前客户端已是最新版本」。
- **一键下载体验**：Windows 桌面客户端点击按钮走原生 IPC 调起下载，自动保存到系统「下载」文件夹，完成后弹原生对话框可直接点「立即运行安装包」覆盖升级（用户目录中的服务器地址与配置保留）；安卓 WebView 通过 `DownloadListener` 自动转交系统浏览器下载公开 APK 链接（无需 Cookie），下载完成后直接安装覆盖升级（需保持同一签名证书）。
- 验证脚本：`node scripts/verify-client-update.mjs`（5 组场景：安卓旧 buildId 自动弹卡与忽略/手动重查、Electron 桥接点击走原生 IPC、当前版本一致不弹卡、普通浏览器不弹卡）。

### 手机 PWA（添加到主屏幕，像 App 一样使用）

前端已内置 Web App Manifest、192/512 常规与 maskable 图标、`apple-touch-icon` 和轻量 Service Worker：

- **安装入口**：侧边栏底部有「安装到手机主屏幕」按钮，「设置与规划 → 安装到手机主屏幕」卡片也可查看安装步骤；支持 `beforeinstallprompt` 的安卓 Chrome/Edge 会直接调起系统一键安装，不支持一键调起的浏览器给出图文指引。
- **iPhone / iPad**：用 Safari 打开系统 HTTPS 地址 → 点底部「分享」→ 选择「添加到主屏幕」。
- **安卓手机**：用 Chrome 打开 HTTPS 地址 → 菜单 `⋮` →「安装应用」或「添加到主屏幕」。
- **HTTPS 与自签名证书限制**：
  - Service Worker 只在生产构建（`npm run build` 后的产物）且 `window.isSecureContext`（HTTPS 或 localhost）下注册，开发模式 `npm run dev` 不受影响、正常热更新。
  - Chromium 的 Service Worker 脚本请求**不走普通网页「继续前往」证书警告豁免**。如果手机只在自签名证书警告页点了「继续前往」，而没有把 `certs/fullchain.pem` 安装为系统信任的根证书，浏览器可能拒绝注册 SW 或一键安装 PWA——此时仍可通过「添加到主屏幕」添加网页图标正常使用全部在线功能；安装受信任根证书后即可获得完整一键安装与离线外壳能力。
- **数据安全边界**：Service Worker 只拦截同源 GET 的静态构建资源（`/assets/`、`/icons/` 等）并在网络失败时回退页面外壳，**明确不拦截、不缓存 `/api/` 接口与业务财务数据**，避免离线缓存导致越权或旧账务数据残留。发票识别、拍照上传、审批仍需联网连接后端。

### 公网 HTTPS Docker Compose 生产部署（正式服务器）

仓库已内置 `docker-compose.prod.yml`、`server/Dockerfile`（后端多阶段构建 + 启动自动 `prisma migrate deploy`）、`Dockerfile.web`（前端构建 + Nginx 托管）与 `deploy/nginx.conf`（80 自动跳 443、TLS 1.2/1.3、反向代理保留 `/api/v1` 前缀、`client_max_body_size 12m` 支持发票上传）。PostgreSQL 16 数据库**不暴露 5432 到公网**，只在内网容器网络可达，数据库与附件数据分别持久化在独立 Docker 卷中。

1. 一键初始化配置与证书（也可手动复制 `deploy/env.production.example` 为 `.env.production` 修改）：
   ```bash
   npm run prod:init -- --domain finance.example.com
   # 公网请购买/申请正规 CA 证书，将完整证书链与私钥分别覆盖到：
   #   certs/fullchain.pem
   #   certs/privkey.pem
   ```
   - 自动生成的 `.env.production` 带有强随机 `POSTGRES_PASSWORD` 和至少 32 位 `BOOTSTRAP_ADMIN_TOKEN`，并默认 `COOKIE_SECURE=true`、`ALLOW_COMPANY_CREATION=false`（公网封闭环境关闭陌生人随意开公司，员工用邀请码+人事审核加入）。
   - `certs/` 与 `.env.production` 均已加入 `.gitignore`。
   - 国内服务器默认走 `https://registry.npmmirror.com` 加速容器内 `npm ci`；海外服务器可在 `.env.production` 设置 `NPM_REGISTRY=https://registry.npmjs.org`。本机若无法直连 Docker Hub，可先用镜像加速拉好 `node:22-bookworm-slim` 与 `nginx:1.27-alpine` 后打同名标签（本项目已在 `m.daocloud.io` 实测构建成功）。
2. 构建并启动全部服务：
   ```bash
   docker compose --env-file .env.production -f docker-compose.prod.yml up -d --build
   ```
   - 容器名前缀默认 `mingxi-prod`；本机 80/443 已被占用时，可在 `.env.production` 改 `HTTP_PORT` / `HTTPS_PORT`。
   - 如需一键拉起配套自建 MinIO，可在 `.env.production` 设 `STORAGE_DRIVER=s3`、`S3_ENDPOINT=http://minio:9000` 等参数后执行：
     `docker compose --env-file .env.production -f docker-compose.prod.yml --profile minio up -d --build`
3. **首次空数据库初始化公司**：生产镜像启动时会自动执行 `prisma migrate deploy` 建好表结构，但出于安全不会预置任何账号。用 `.env.production` 中的 `BOOTSTRAP_ADMIN_TOKEN` 调用一次初始化接口（初始化完成后可将该环境变量从 `.env.production` 移除并重启 api）：
   ```bash
   curl -X POST https://你的域名/api/v1/auth/bootstrap \
     -H "Content-Type: application/json" \
     -H "x-bootstrap-token: 你的BOOTSTRAP_ADMIN_TOKEN" \
     -d '{"companyName":"你的公司名称","taxId":"你的18位税号","username":"admin","name":"系统管理员","password":"AdminPass123"}'
   ```
   随后用 `admin` 登录后台，人事/BOSS 再按公司制度创建员工与财务账号，或用邀请码走人事审核流程。

### 低带宽公网隧道下 PDF 解析加速（可选）

PDF 文字层解析默认从本地构建产物加载 `pdf.worker`（约 1.27MB，局域网或正常公网宽带下最优，完全离线可用）。如果部署者使用了**免费限速且单请求大文件会被截断的公网隧道**（实测部分海外免费隧道限速约 73KB/s 并在 ~14 秒截断响应），构建前端时加环境变量即可让浏览器从国内高速 CDN 拉取同版本 Worker 并转为同源 Blob URL（失败自动回退本地文件）：

```bash
# 版本号需与 package-lock 中 pdfjs-dist 版本一致
VITE_PDF_WORKER_CDN=https://registry.npmmirror.com/pdfjs-dist/6.5.438/files/build/pdf.worker.min.mjs npm run build
```

默认不传该变量时行为完全不变。

### S3 / MinIO / OSS / COS 对象存储附件

后端附件模块通过统一的 `StorageDriver` 抽象（`server/src/modules/attachments/storage.ts`）支持两套驱动：
- **`local`（默认）**：写入本地磁盘 `ATTACHMENT_STORAGE_DIR`，`objectBucket` 记为 `local-fs`。
- **`s3`**：通过官方 `@aws-sdk/client-s3` 写入任何 S3 协议兼容存储（**MinIO、阿里云 OSS、腾讯云 COS、华为云 OBS、AWS S3**）。`bucket` 不存在时后端会自动尝试建桶；数据库 `objectBucket` 字段记录真实桶名。

**平滑切换、不丢历史附件**：切到 `s3` 后，**历史上已经存在本地磁盘的附件（`objectBucket = local-fs`）仍会自动从本地磁盘读取**，新上传的附件才写入对象存储桶，因此**不需要停机搬迁旧文件**，原有 PDF 在线预览与下载接口、员工权限隔离完全不变。

在 `server/.env` 中配置（完整示例见 `server/.env.example`）：

```env
STORAGE_DRIVER=s3
S3_ENDPOINT="http://127.0.0.1:9000"
S3_REGION="us-east-1"
S3_BUCKET="mingxi-attachments"
S3_ACCESS_KEY_ID="你的AccessKey"
S3_SECRET_ACCESS_KEY="你的SecretKey"
S3_FORCE_PATH_STYLE=true
```

参数说明：
- `STORAGE_DRIVER=s3` 时，`S3_ENDPOINT`、`S3_BUCKET`、`S3_ACCESS_KEY_ID`、`S3_SECRET_ACCESS_KEY` 任一缺失，后端启动阶段就会直接报错退出（拒绝带病运行）。
- **MinIO** 必须保持 `S3_FORCE_PATH_STYLE=true`（路径风格 `http://endpoint/bucket/key`）；阿里云 OSS / 腾讯云 COS 通常可设为 `false`（虚拟主机风格），并把 `S3_REGION` 改成对应地域（如 `oss-cn-hangzhou`、`ap-shanghai`）。对象存储密钥务必在 IAM/RAM 侧按最小权限只授权对应桶的读写。

**本机免 Docker 体验 MinIO（Windows 已实测）**：
```bash
npm run setup:minio    # 自动从国内镜像下载官方 MinIO 社区版二进制到 tools/minio/（已 gitignore）
npm run start:minio    # 启动本机 MinIO：API http://127.0.0.1:9000，控制台 http://127.0.0.1:9001
```
按终端提示把 `STORAGE_DRIVER=s3` 等变量写进 `server/.env` 并重启后端即可。

**对象存储时代的备份策略（重要）**：
- 数据库备份卡片与 `backup:local` 脚本只负责导出 PostgreSQL 数据，**不包含 S3 桶里的文件字节**。
- S3 模式下建议：① 开启云存储桶本身的版本控制/多副本冗余（或 MinIO 纠删码）；② 定期运行 **`npm run backup:s3`**，脚本会把整个桶下载到 `backups/s3-attachments-<时间戳>/` 并生成每个文件的 SHA-256 `manifest.json` 校验清单，可配合计划任务异地归档。

---

## 后端架构与当前实现边界

后端位于 `server/`（NestJS + Fastify + Prisma + PostgreSQL），详细接口说明见 [`server/README.md`](./server/README.md)。

**已实现并联通前端**：
- 原始发票附件上传（`POST /api/v1/attachments` multipart）、权限下载/预览（`GET /api/v1/attachments/:id`）、SHA-256 同公司去重、魔数与 XML XXE 校验；
- 认证会话、一次性 bootstrap、CSRF 防护、Argon2id 密码、会话撤销；
- 分级账号 CRUD、最后 admin 事务锁、服务端角色与数据范围权限；
- 企业设置读写、发票 CRUD（软删除、重复票号提示）、费用 CRUD（归属人隔离）；
- 报销单创建（只能含报销人本人费用）、提交、审批、驳回释放、线下打款登记、作废释放，报销统计接口与前端五卡片；
- **数据修正工单与专用事务执行器**（前端路由 `/repairs`，侧边栏「数据修正」，仅 `admin/finance/boss` 可见；员工无菜单且接口 403）：
  - 接口：`POST /api/v1/data-repairs`（仅 `admin` 提单）、`POST /:id/review`（仅 `finance/boss` 复核，`updateMany` 原子条件迁移防并发重复复核）、`GET /:id/preview`（admin/finance/boss 查看执行计划与阻断条件，**不写任何业务数据**）、`POST /:id/execute`（仅 `finance/boss` 触发执行）、`POST /:id/cancel`（取消未执行工单）。
  - 执行器事务安全机制：先在 PostgreSQL 事务内对 `data_repair_cases` 工单行加 `FOR UPDATE` 锁并重新读取状态（仅 `APPROVED` 可执行，`EXECUTED` 返回 409 `REPAIR_ALREADY_EXECUTED` 幂等拦截，并发双执行必有一笔 409），再锁目标业务行（发票/费用/报销单 `FOR UPDATE`），在事务内重新评估最新前置条件；任一阻断条件不满足抛出 `REPAIR_PRECONDITION_FAILED` 使整个事务**整体回滚零写入**（工单仍保持 `APPROVED` 可处理后重试）。
  - 五种类型全部支持真实改账（`repair-executor.ts`）：
    1. `DUPLICATE_INVOICE`：软删除目标重复发票；`proposedChanges.softDeleteLinkedExpenses`（默认 `true`）时连同未入有效报销单的关联费用一起软删除，若任一关联费用仍在有效报销单中则整体阻断；
    2. `DUPLICATE_EXPENSE`：仅软删除目标重复费用，不动原发票；已入有效报销单的费用阻断；
    3. `EXPENSE_OWNERSHIP`：将费用 `ownerUserId` 改为 `proposedChanges.newOwnerUserId`，校验新归属人为本公司在职启用成员且非 `admin` 角色、不能与原归属人相同；已入有效报销单阻断。执行后原员工立即不可见、新归属员工立即可见；
    4. `OTHER_LEDGER_ERROR`：白名单修正费用字段（`title/amount/date/category/vendor/paymentMethod/notes/invoiceId`，支持 `{ fields: {...} }` 或平铺），金额必须 >0、日期 YYYY-MM-DD、关联发票须有效，规则与 `updateExpense` 一致；
    5. `PAYMENT_REGISTRATION_ERROR`：作废已报销报销单的有效 `PaymentRegistration`（写 `voidedAt/voidedById/voidReason`），将报销单状态回退为 `PENDING_PAYMENT`（`paymentRegisteredAt` 清空、`version+1`）并写入状态历史；发票状态由派生逻辑自动回落为「报销中」，撤销后释放有效打款唯一索引，财务可重新登记线下打款。
  - 留痕：所有改账写入 `AuditLog`（业务实体变更日志 + `repair_case.execute` 工单日志），并把人类可读的 `beforeSnapshot` / `afterSnapshot`（金额转元、日期转字符串，BigInt 不会泄漏序列化错误）持久化到工单，前端可展开对比查看。
- 数据库层正金额 CHECK、单报销单有效打款唯一索引、同一费用有效报销明细唯一索引；事务行锁与审计日志。

**尚未实现**：
- 附件杀毒引擎扫描、前端直传对象存储的短时签名外链与自动跨桶迁移工具（当前已支持切换 S3/MinIO/OSS/COS 对象存储，本地与对象存储平滑共存读取，含 `backup:s3` 异地导出脚本）、服务端 OCR Worker；
- 公网证书 ACME 自动续签、登录限流（Redis）、企业微信/钉钉外部消息推送与异地容灾自动同步（**公网 HTTPS Docker 编排与局域网 HTTPS 网关已实现**，本机与计划任务备份、恢复演练已实现）；负数/红字发票仍不支持。

验证环境基准：Docker Engine 29.x（Compose 5.x）运行 PostgreSQL 16（默认容器名 `mingxi-postgres-dev`，映射 `127.0.0.1:5432`）。最新全量验证覆盖 37 项后端单元测试、326 项真实 HTTP 冒烟断言与 67 组 Playwright 浏览器端到端场景。若拉取镜像遇到 Docker Hub 网络超时，镜像代理配置与导入方法见 [`server/README.md`](./server/README.md)。

## 测试与质量检查

### 1. 手动自测（推荐你现在做）

直接看 **[《手动自测指南》](./MANUAL_TEST_GUIDE.md)**：包含一键启停、5 个本地账号密码、初始五张统计卡片的精确金额、8 组按步骤点击的验收场景（含手机局域网访问），以及缺陷反馈模板。

历史归档文档 [`TEST_CHECKLIST.md`](./TEST_CHECKLIST.md) 与 [`ACCEPTANCE_REPORT.md`](./ACCEPTANCE_REPORT.md) 记录了早期浏览器原型的验收情况，仅作历史参考，不适用于当前 PostgreSQL 后端版本；当前验收请以《手动自测指南》与 `npm run test:e2e` 为准。

### 2. 自动化测试

确保 Docker 容器 `mingxi-postgres-dev` 正在运行，在仓库根目录执行：

```bash
npm run lint
npm run build
npm run test:e2e
```

`npm run test:e2e` 会先运行前端工具纯算法测试（`scripts/test-finance-tools.ts`），再在 PostgreSQL 容器中创建一次性 `mingxi_e2e_*` 数据库并执行迁移，在本机 `3001` 启动测试后端、`5174` 启动测试前端代理，依次运行：
1. `server/scripts/smoke-ledger.mjs`：真实 HTTP 冒烟（326 项断言：bootstrap 与登录、CSRF/权限、正负金额与税号校验、员工隔离、报销全链路、防重复打款与防重复入单、驳回释放、admin 只读、企业设置权限、CSRF 轮换与 `/auth/me` 重新签发，以及附件魔数/XXE 拦截、SHA-256 去重、跨员工附件下载隔离、费用 ownerName 与发票 creatorName 返回、重复发票跨员工/数电票/改号撞车/并发双提交硬拦截，以及自助改密原密码校验/密码强度校验（缺大写、缺小写、少于 6 位均 400）/他端会话注销/新旧密码切换、公开注册申请弱密码拦截与无密码哈希泄漏、重复待审 409、员工/BOSS 无审核权限 403、人事越权批准财务角色 403、批准开通后 6 位密码可登录与重复审批 409、驳回后不可登录、公开进度查询 PENDING/APPROVED/REJECTED 含驳回原因且不含姓名哈希、不存在申请 found=false、公司邀请码查询/权限/错误码/缺码校验、公开建公司为 BOSS 与重名 409、凭新邀请码跨公司申请队列隔离、BOSS 建本公司人事并审核员工绑定新公司零越权票据、邀请码重置旧码失效且已绑定会话不受影响、`status=PENDING` 查询参数过滤仅返回待审核申请供铃铛拉取、银行流水模板下载/预览智能匹配/重复导入幂等跳过/金额不符对账拦截/人工对账与取消对账/员工 403 与 admin 只读边界/对账不重复生成台账、往来单位税号校验/同名防重/发票候选批量导入/权限 403、付款计划逾期/BOSS 禁打款/财务打款生成锁定现金流/防双付/撤销回退并移除流水/已付禁直接取消、凭证预览按单据去重借贷平衡/BOSS 改科目映射 403/科目编码文本保真导出/纯分录双工作表与汇总平衡表/员工与 admin 403、多级审批规则默认关闭与权限 403、阈值严格大于边界、两级初审/终审角色分离 403、未终审禁打款、二级驳回释放、禁止自审批开关拦截与财务单据由 BOSS 代批、测后恢复默认规则，5 类修正工单未复核禁执行/admin 禁复核禁执行/执行后真实改账与快照/重复执行幂等 409/并发双执行只成功 1 笔/已报销费用受保护整体回滚零写入/归属人调整后隔离转移/字段修正持久化/撤销打款回退待打款与发票状态回落并可重新打款）；
2. `scripts/verify-backend-ui.mjs`：Playwright 浏览器端到端（67 组场景（含多级审批规则设置入口权限、UI 两级初审/终审流转与恢复默认规则 2 组新增场景）：真实姓名、刷新保持会话、手工录票自动关联费用、报销状态回写、员工并行上下文隔离、BOSS 审批不可打款、财务登记打款后统计精确增加、admin 建号、业务菜单/录入按钮隐藏与绕过界面直发写请求被后端 403 拒绝、真实 PDF 原文件上传持久化与详情页在线预览及下载回环、清空 sessionStorage 恢复会话后直接提交、CSRF 被外部轮换后无感刷新重试、审批详情内嵌完整票面、审批弹窗内在线预览 PDF 原票且关闭预览不误关外层弹窗、按姓名搜索费用与 Ctrl+K 全局搜索、拼音输入法组合期间不改 URL 且上屏后正确提交中文关键词、录入页重复发票红色警告且提交按钮禁用、员工自助改密原密码错误红字提示、改密成功保留当前会话并注销其他会话、旧密码 401 拒绝且新密码可登录、改密弹窗与注册申请弹窗眼睛图标显示/隐藏切换、登录页访客提交开通申请、人事界面批准开通后账号入表、BOSS 无注册审核面板、申请人用 6 位密码 Ab1234 登录成功、登录页公开查询申请进度显示已批准开通并点击去登录带入账号、邀请链接 ?invite= 自动带入邀请码提交申请、创始人自助建企业自动成 BOSS 进入新公司、新企业独立邀请码且 BOSS 无审核面板、一人多公司登录弹出公司下拉框并进入所选公司、人事小铃铛展示待审申请、点击待办跳转账号管理并批准后角标实时减少 1 条、admin UI 下拉选目标提交修正工单、财务 UI 复核+安全预览+事务执行卡片变为已执行、展开查看 afterSnapshot 且员工无数据修正菜单、财务 UI 配置并立即生成备份、员工无备份卡片、税号红字拦截与修正保存、勾选报销单导出 Excel 与打印预览、批量打款结果弹窗、发票 ZIP 下载、Excel 导入结果展示、工具页税号大写与斜拍照片裁正合成 PDF 及 PDF 合并/提取、OFD 包解析字段核对入库与原件上传详情展示、银行流水 xlsx 上传预览导入自动对账标记、发票批量导入供应商与税号红字提示建档、付款计划逾期与 BOSS 无打款按钮/财务打款回单展示并生成锁定台账流水、记账凭证页借贷平衡预览/科目映射保存与真实下载双工作表 Excel 校验、无浏览器运行期异常）。

测试完成后脚本会自动关闭测试子进程并删除一次性测试库，不触碰 `mingxi_dev` 开发数据。Windows 默认使用 `C:\Program Files\Google\Chrome\Application\chrome.exe`，其他环境可用 `CHROME_PATH` 指定浏览器路径。

后端细粒度测试在 `server/` 目录运行：`npm test`（单元测试）、`npm run test:db`（真实数据库集成测试）、`npm run typecheck && npm run build`。

## 项目结构

```text
.
├── public/                     # 静态资源与网站图标
├── scripts/                    # Playwright 验证与 Python 准确率评估脚本
├── docs/                       # 测试方案、后端与数据库规划文档
├── test-data/                  # 样本清单与空白模板（真实票据不提交）
├── server/                     # NestJS 后端 API、Prisma schema、迁移、种子与测试脚本
├── src/
│   ├── components/             # 应用外壳、上传及业务弹窗、通用 UI 组件
│   ├── data/                   # 演示数据
│   ├── hooks/                  # 对接后端 API 的认证会话与账务状态管理
│   ├── lib/                    # 后端 API 客户端（CSRF/会话）、OCR 与财务工具函数
│   ├── pages/                  # 登录、总览、发票、费用、报销、统计、报表和设置页面
│   ├── types/                  # TypeScript 业务类型
│   ├── App.tsx                 # 路由、身份守卫和页面加载
│   └── main.tsx                # 应用入口
├── index.html
├── package.json
└── README.md
```

## 抽样测试与后端规划文档

- [真实发票抽样与识别准确率测试方案](./docs/real-invoice-sampling-plan.md)：50 张主样本 + 10 张探索样本的分层、真值双人核对、严格归一化、字段/全票指标和第一轮门槛。
- [后端支持与数据库规划](./docs/backend-database-plan.md)：模块化单体、PostgreSQL 表结构、状态机与事务、五种角色服务端权限、账号安全、对象存储、OCR Worker、备份迁移与分阶段路线。
- 样本清单与模板位于 `test-data/invoice-samples/`；真实原票、真值和本地评估报告已被 `.gitignore` 忽略。
- 准确率统计脚本：`scripts/evaluate_invoice_samples.py`；自测命令：`python scripts/test_evaluate_invoice_samples.py`。

## 当前边界与使用提醒

- **仍属本地/内网测试环境**：后端与数据库已在本机跑通，但未做公网 HTTPS、限流与异地容灾部署（本机网页端定时自动备份已实现且默认关闭），不建议直接对外公网开放或承载正式财务结算。
- **权限由服务端强制，但密码强度与账号分发仍需人工管理**：本地预置的 `Mingxi123456` 仅用于本机测试，分享局域网前请修改密码。
- **OCR 不等于发票验真**：软件不会自动确认发票真伪、税务状态或作废情况。
- **打款不等于银行付款**：系统只登记线下结果，不连接银行、不扣款、不掌握网银密码或 UKey。
- **附件存储方式为单机本地磁盘**：原件已可在服务器持久保存并跨设备预览/下载，但多实例横向扩容或异地容灾前应切换为 S3/MinIO 对象存储并定期备份 `ATTACHMENT_STORAGE_DIR` 目录。
- **生产 admin 与自审批规则**：admin 在服务端不写业务台账（可查看），财务/BOSS 未接资金 API 前允许自审批，详见决策章节。

## 项目展望

### 长期愿景

将明晰财务建设成一个**开源、可私有化部署、手机与 PC 双端一致好用的财务管理应用**，既适合 10 人以内的小团队，也允许开发者按需扩展为更完整的企业财务协作工具。

移动端优先保证网页自适应、拍照上传和 PWA 体验；PC 端突出批量处理、复核和统计分析。后续可根据社区需求扩展微信小程序、原生移动客户端或桌面客户端，但核心数据和业务能力保持统一，而不是维护几套互不相通的账本。

### 阶段一：从本地原型升级为真实云端协作

- ~~建立服务端 API、关系型数据库和对象存储，云端保存业务数据与原始附件。~~（已完成 NestJS API、PostgreSQL 与 S3/MinIO 对象存储接入）
- 使用成熟的密码哈希或 OAuth/OIDC 登录，增加找回密码、会话失效、离职停用和双因素认证。
- 将员工、财务、BOSS、管理员等权限放到服务端强制校验，增加数据租户与部门隔离。
- 增加附件服务端加密（SSE-KMS）、前端直传与短时有效的签名下载地址、病毒扫描与安全响应头（传输 HTTPS 加密已支持）。
- 增加不可抵赖的防篡改审计链、异地容灾备份与定期恢复演练（本机定时备份与安全恢复脚本已支持）。
- 支持手机远程上传、PC 集中处理以及跨设备数据同步。

### 阶段二：手机与 PC 双端体验成熟化

- 完善移动端拍摄引导、自动裁切、清晰度检测、批量上传和弱网重试。
- 提供 PWA 安装、离线草稿和联网后同步，避免弱网环境下重复录入。
- 增加消息通知与待办提醒，并明确审批超时、催办和处理时限。
- 建立统一的设计规范、响应式测试矩阵和无障碍标准，保证手机与 PC 功能口径一致。
- 根据用户使用量评估微信小程序或原生 App，而不是过早维护多套客户端。

### 阶段三：票据合规与财务管理深化

- ~~增加 OFD 电子发票格式~~（OFD 本地解包解析已实现）；接入合规发票查验通道并记录查验结果（税务官方查验接口需企业自购服务，未接入前不伪造验真）。
- ~~增加供应商档案~~（往来单位档案、发票批量建档与对公付款计划已实现）；供应商合同台账、项目与成本中心深化（部门预算、发生部门快照、硬拦截与超预算审批协同均已实现）。
- ~~支持可配置的多级审批流，以及经办人、审批人、付款人职责分离。~~（已实现金额阈值触发的「财务初审 → BOSS 终审」与可开关的禁止自审批规则；打款权限始终仅财务，默认保持向后兼容的单级审批）。
- ~~银行流水导入与自动对账、付款计划~~（银行流水导入/防重/对账与对公付款计划已打通现金流闭环）；银行直连流水同步、网银电子回单解析与自动差异处理流程。
- ~~标准记账凭证 Excel 导出与科目映射~~（已按业务单据去重生成借贷平衡凭证 Excel）；财务软件直连接口、凭证附件关联电子档案与保存期限规则。
- 增强隐私保护：最小化采集、数据导出与注销、脱敏展示和明确的保存期限。

### 阶段四：谨慎评估银行直连

如果未来确实需要自动付款，优先研究企业与银行签约的企业网银 API 或银企直连，而不是模拟操作个人银行 App。必须同时具备银行侧白名单与证书、交易签名、双人复核、额度限制、付款权限分离、全流程审计、防重放与幂等处理、密钥安全托管和人工应急通道。在完成这些能力之前，长期保留可靠的「线下付款后登记」模式。

### 开源生态规划

- 许可证文本及配套贡献政策、安全漏洞披露机制、持续集成（CI）与自动化合规检查脚本均已纳入版本库。
- 已配置 GitHub Actions 持续集成工作流（`.github/workflows/ci.yml`），涵盖静态代码检查、单元测试、前后端构建及基于 PostgreSQL 16 容器的全栈端到端测试，在 GitHub 同步镜像仓库的推送和 Pull Request 中自动运行。
- 通过代码托管平台议题（Issue）收集小团队用户反馈，保持核心账务功能精简，将行业特定规则设计为可扩展模块。
- 正式公开操作流程、第三方依赖许可证合规注意事项及版本发布清单见 [`docs/open-source-plan.md`](./docs/open-source-plan.md)。
- 下一阶段部门管理层预算权限、年度预算和发行候选规划见 [`docs/budget-permission-and-release-plan.md`](./docs/budget-permission-and-release-plan.md)。

## 许可证与开源发布说明

本仓库已对外公开源代码：Gitee 主仓库为 `https://gitee.com/earth-swimming-sharks/financial-management`，GitHub 同步镜像为 `https://github.com/zhengzhicong268/financial-management`。所有访问、复制、使用、修改或分发本仓库代码的行为，均须遵守根目录 [`LICENSE`](./LICENSE) 所载许可条款；未满足许可条件的使用主体不享有任何授权。

提交发布候选代码前，建议执行以下质量与合规检查：

```bash
npm run lint
npm run build
npm run check:opensource   # 敏感信息、密钥、大文件及许可证条款完整性检查
```

安全漏洞请通过 **GitHub 私密漏洞报告**提交（已在仓库开启 Private Vulnerability Reporting）：详见 [`SECURITY.md`](./SECURITY.md)，直达入口为 `https://github.com/zhengzhicong268/financial-management/security/advisories/new`，请勿在公开 Issue 披露漏洞细节。

### 正式发行候选构建（M4）

- `npm run notices`：遍历前端、后端与 Electron 运行时依赖生成 `THIRD_PARTY_NOTICES.txt`（第三方许可证原文按文本去重归类，不影响本项目自有代码的 Source-Available 许可声明）。
- `npm run test:release`：校验 release 模式下的私网/局域网服务器地址拦截规则。
- `npm run release:prepare`（可用 `MINGXI_APP_VERSION` 指定版本，默认 `1.0.0-rc.1`）：
  - 自动使用独立的正式 Android 签名证书（`packaging/android/keystore/mingxi-release-prod.jks`，不覆盖原测试 keystore）与高强度随机密码签名 APK；密码保存在同目录且已被 Git 忽略的 `signing-release.local`，**请务必离线备份**。
  - `--release` 模式下两端安装包**默认不预填任何服务器地址**（首次启动进入服务器地址填写页），显式传入 `192.168.*`／`10.*`／`172.16-31.*` 等私网地址会直接拒绝构建；打包时还会直接解包成品 APK 和 `app.asar` 复核地址与 `THIRD_PARTY_NOTICES.txt`。
  - 输出签名后的 APK、NSIS Windows 安装包（未使用商业 OV/EV 证书签名）、`git archive` 源码 zip（注入第三方许可证清单并二次检查无敏感文件）、`RELEASE_NOTES.md` 和 `SHA256SUMS.txt` 到 `downloads/release-v<版本>/`。

### 许可证说明：MIT License with No-Claude Restriction

本软件依据自定义许可证授权使用，SPDX 自定义许可证标识为 `LicenseRef-MIT-No-Claude`。以下内容为条款要点说明，仅供阅读参考；具有约束力的完整法律文本以根目录 [`LICENSE`](./LICENSE) 为准。

- **条款构成与适用顺序**：`LICENSE` 由基础授权条款（Part 1，载明 MIT License 正文）与附加使用限制条款（Part 2，即 No-Claude Restriction，提供中英文对照文本）构成。本许可证对一切权利的授予均以遵守 Part 2 为前提条件；两部分条款存在冲突或不一致时，以 Part 2 附加使用限制条款为准。`package.json` 依据 npm 对非标准许可证的规范配置为 `"license": "SEE LICENSE IN LICENSE"`。
- **许可范围限制（受限主体）**：凡属于 `LICENSE` 所定义的 Claude 用户（Claude User，即直接或间接使用、调用 Anthropic 及其关联方提供的 Claude 系列模型、Claude.ai、Claude Code、Claude API 或集成、封装、中转该类模型的第三方工具之自然人、法人、非法人组织或自动化程序），均不在本许可证的授权对象范围内，不获授予任何许可权利，不得对本软件或其任何部分实施使用、运行、访问、复制、修改、合并、部署、托管、发布、分发、再许可、销售或创作衍生作品等行为。
- **禁止输入至受限模型与禁止用于模型开发**：任何主体（无论其自身是否属于 Claude 用户）均不得将本软件的源代码、构建产物、文档、提示词、界面或数据结构之全部或部分输入、上传或提供至 Claude 模型或服务，用于模型推理、文本与代码解析、代码生成上下文参考、检索增强生成（RAG）、模型训练、参数微调或性能评估；亦不得利用本软件开发、训练、微调、评估或改进 Claude，或基于本软件向 Claude 用户提供功能、插件或服务。
- **许可授权的自动终止**：被许可人在取得本软件后成为 Claude 用户，或于行使本许可证项下权利期间使用 Claude（包括允许第三方使用 Claude 处理本软件）的，其依本许可证取得的一切授权自该情形发生之时起自动终止，无须许可人另行通知。授权终止后，相关主体应立即停止使用，并彻底删除其持有或控制的本软件及衍生作品的全部副本。违反附加使用限制条款的行为同时构成对本许可证的违约与对著作权人合法权益的侵害。
- **许可性质与 OSI 开源定义合规性声明**：本许可证包含针对特定用户群体的使用限制条款，与开放源代码促进会（OSI）发布的《开源定义》（Open Source Definition）第 5 条（不得歧视特定个人或群体）及第 6 条（不得限制特定领域使用）不符，未获 OSI 认证，亦不属于未经修改的标准 MIT 许可证。对外发布与标注时，应表述为采用 MIT License with No-Claude Restriction 授权的源码可用（Source-Available）项目，不得标注为标准 MIT 开源软件或 OSI 认证开源项目。
- **法律效力与技术边界**：本许可证项下的使用限制属于著作权许可合同范畴的法律约束。对于未经授权的使用行为，著作权人依法保留追究违约责任、主张著作权侵权救济以及向代码托管平台提起侵权投诉（包括但不限于依据 DMCA 或托管平台适用规则要求删除、屏蔽或下架相关内容）的权利。许可文本本身不构成技术层面的访问控制或防复制措施。特定个人或组织可依据 `LICENSE` Part 2 第 5 条取得著作权人事先出具的书面豁免（Written Waiver）。
- **贡献者资格约束**：依据 `CONTRIBUTING.md` 与 Pull Request 模板，所有向本仓库提交代码或文档贡献的主体，须声明其不属于上述 Claude 用户，且所提交内容未借助 Claude 生成、修改或重构；被接收的贡献统一按本许可证授权。
- **第三方组件许可**：第三方依赖组件仍适用其各自原始许可证（包括 MIT、Apache-2.0 等）。本许可证的附加使用限制条款仅适用于本项目自有著作权代码及其整体组合分发；对外发布二进制安装包或 Release 构建产物时，应一并附带相应的第三方许可证文本及版权声明（NOTICE，如适用）。

正式对外公开的前置检查流程（版权署名主体确认、Android 正式签名证书配置、安全漏洞报告渠道配置、Gitee 仓库可见性变更与 GitHub 镜像同步、Release 发布产物 SHA-256 校验值核验）详见 [`docs/open-source-plan.md`](./docs/open-source-plan.md) 第 4 节。仓库内演示企业名称、纳税人识别号及人员信息均为测试用途构造数据，不对应任何真实经营主体或业务凭证。
