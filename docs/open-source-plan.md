# 明晰财务开源（源码公开）路线图与许可合规方案

> 文档说明：本文档载明本软件的许可证方案、源码公开前的安全与合规审查结果、首次公开发布流程记录及公开后的维护策略。Gitee 主仓库：`https://gitee.com/earth-swimming-sharks/financial-management`；GitHub 同步镜像：`https://github.com/zhengzhicong268/financial-management`。

## 1. 项目定位与业务边界声明

- **项目定位**：面向个人、自由职业者及 5–30 人小微团队的票据识别、费用报销、线下打款登记与轻量财务台账系统；支持私有化部署、局域网/公网 HTTPS 与对象存储，手机与 PC 浏览器及 Windows/Android 客户端共用一套后端。
- **业务边界（对外发布材料须如实载明）**：
  - 系统**不连接银行或银联扣款 API**：「打款」指财务在企业网银或银行 App 完成真实付款后，回到系统登记转账日期、方式和流水号。
  - 发票 OCR / PDF / XML / OFD 解析属于**票面信息提取**，不等于税务局官方验真；正式入账需结合企业财务制度复核。
  - `admin` 为系统运维与开发维护角色，只读核查业务台账，不参与审批、打款、薪资与预算业务。

## 2. 许可证方案：MIT License with No-Claude Restriction

本项目正式采用的许可证为 **MIT License with No-Claude Restriction**（SPDX 自定义许可证标识：`LicenseRef-MIT-No-Claude`）。许可全文载于根目录 `LICENSE`，结构如下：

1. **Part 1：基础授权条款（MIT License 正文）**：保留 MIT License 的授权、版权声明保留及免责声明条款，但其授权范围受 Part 2 约束。
2. **Part 2：附加使用限制条款（No-Claude Restriction，中英文对照，冲突时优先适用）**：
   - 界定受限客体 `Claude`（Anthropic PBC 及其关联方开发、训练、托管或提供的 Claude 系列模型、产品、服务与 API，含集成、封装或中转该模型的第三方工具）与受限主体 `Claude 用户`（Claude User，即直接或间接使用、调用或访问 Claude 的自然人、组织或自动化代理）。
   - **不授予受限主体许可**：任何 Claude 用户均不在授权对象范围内，不得对本软件行使使用、运行、访问、复制、修改、合并、部署、托管、分发、再许可、销售或创作衍生作品等权利。
   - **禁止输入模型与限制用途**：任何主体均不得将本软件全部或部分内容输入或提供至 Claude 用于推理、解析、索引、代码生成上下文参考、模型训练或微调；不得利用本软件开发、训练或改进 Claude，或基于本软件向 Claude 用户提供服务。
   - **许可自动终止（Automatic Termination）**：被许可人取得本软件后成为 Claude 用户，或于行使许可权利期间使用 Claude 的，全部许可授权自该事实发生时自动终止，须立即停止使用并彻底删除全部持有或控制的副本；违反 Part 2 的行为同时构成许可违约与著作权侵权。
   - **书面豁免（Written Waiver）**：著作权人可通过事先出具的书面授权，对特定个人或组织在指定范围内豁免上述限制。

### 许可合规性与法律效力声明

- **许可证分类（非 OSI 认证开源许可）**：本许可证包含针对特定用户群体的使用限制条款，与 OSI《开源定义》第 5 条（不得歧视特定个人或群体）及第 6 条（不得限制特定领域使用）不符，不属于标准 MIT 许可证，亦非 OSI 认证的开源许可证。对外发布材料及仓库描述应统一使用“采用 MIT License with No-Claude Restriction 授权的源码可用（Source-Available）项目”之规范表述。
- **法律效力与技术措施的区分**：本许可证的使用限制属于著作权许可合同与著作权法层面的法律约束，使受限主体的使用行为处于无授权状态并导致授权自动终止，著作权人据此享有追究违约责任、主张侵权救济及向托管平台提出侵权下架投诉（含 DMCA 投诉渠道）的法律依据。许可文本不构成技术层面的访问控制或防复制机制。
- **第三方依赖许可证兼容说明**：React、NestJS、Prisma、Tesseract.js、PDF.js、fflate 等第三方依赖仍遵循其原始 MIT、Apache-2.0 等许可证。本项目附加使用限制条款仅约束本项目自有著作权代码及整体组合分发，不影响第三方组件原有许可证对其自身代码的效力。对外发布 Release 客户端或安装包时，须随包附带第三方许可证清单（建议生成 `THIRD_PARTY_NOTICES` 文件），并完整保留第三方源代码中的版权与许可声明。
- **包管理器元数据约定**：`package.json` 按 npm 非标准许可证规范配置 `"license": "SEE LICENSE IN LICENSE"`，并保留 `"private": true` 以防止误执行 `npm publish` 将源码包发布至 npm 公共注册中心（npm 包发布与源码托管仓库公开互不影响）。

## 3. 已完成的公开前合规准备项

- [x] `LICENSE`：载明许可证正式名称、SPDX 自定义标识 `LicenseRef-MIT-No-Claude`、MIT 基础条款与 No-Claude Restriction 中英文附加条款。
- [x] `CONTRIBUTING.md`：开发环境、测试矩阵、PR 规范，明确贡献者声明非 Claude 用户且贡献内容未用 Claude 生成。
- [x] `SECURITY.md`：私密漏洞报告路径与自部署安全基线（改默认密码、换 BOOTSTRAP token、`COOKIE_SECURE=true`、公网关闭自助开企业开关等）。
- [x] `.github/pull_request_template.md`、`.github/ISSUE_TEMPLATE/bug_report.md`：包含非 Claude 贡献勾选与禁贴真实税号提示。
- [x] `.github/workflows/ci.yml`：双 Job（lint/单测/构建 + Postgres 16 容器上的全栈 E2E）。迁移到 GitHub 镜像或 GitHub 主仓后自动生效。
- [x] `scripts/check-open-source-readiness.mjs` 与 `npm run check:opensource`：扫描 git 已跟踪文件中的 `.env`、私钥/keystore、真实发票目录、安装包、>5MB 大文件与常见 API 密钥格式，并校验 `LICENSE` 条款齐全。
- [x] Git 提交历史安全审计：当前全部历史提交未包含 `server/.env`、私钥、TLS 证书、keystore 或 `test-data/invoice-samples/files/` 真实发票样本；仓库内 `src/test/fixtures/invoice.*` 为虚构测试夹具。因此当前版本历史无需执行重写（History Rewrite）操作。

## 4. 对外发布与版本分发标准程序（按序执行）

1. **确认著作权人署名主体**：`LICENSE` 当前版权署名为 `Copyright (c) 2026 遁地鲨鱼 (MingXI)`。如需变更为真实姓名或法人主体全称，应在公开前修改 `LICENSE` 并提交至主分支。
2. **明确商标与品牌使用边界**：许可证仅授予代码著作权许可，不包含商标权授权。建议在 README 载明：未经著作权人许可，二次分发版本或商业部署不得以「明晰财务官方」名义进行宣传或暗示官方背书（经重命名的衍生分支不在此限）。
3. **配置正式的安全漏洞报告渠道**：**已落实**——GitHub 仓库 Private Vulnerability Reporting 已开启（`enabled: true`），`SECURITY.md` 已写明直达私密提交入口（`https://github.com/zhengzhicong268/financial-management/security/advisories/new`）与 Gitee 私信渠道。
4. **Android 发布签名证书与包内地址检查**：
   - 签名目录 `packaging/android/keystore/` 已加入 `.gitignore`。项目已支持 `npm run release:prepare`（`scripts/prepare-release.mjs`）一键生成独立正式签名证书 `mingxi-release-prod.jks`（RSA 3072、有效期 30 年）并签发 `--release` 模式包，**不会覆盖原有测试 keystore**；高强度密码保存在同目录已被 Git 忽略的 `signing-release.local`，构建前还会读取并自检密码长度与非默认值。**密码文件与证书务必离线备份**（如存入密码管理器），丢失后无法覆盖升级已安装用户。
   - `--release` 模式强制校验：`ANDROID_KEYSTORE_PASS` 不得为默认测试密码 `mingxi-local-123456` 且长度不少于 16 位；`default-server-url.txt` **默认为空**（客户端首次启动进入服务器地址填写页，回环地址 `127.0.0.1` 不写入预填），显式 `--server-url` / `DEFAULT_SERVER_URL` 传入 `192.168.*`、`10.*`、`172.16-31.*` 等私有地址会直接报错拒绝构建（`npm run test:release` 覆盖）。
   - 两个打包脚本都会在成品内部解包复核 `default-server-url.txt` 无私网 IP 且附带 `THIRD_PARTY_NOTICES.txt`（`npm run notices` 生成，按许可证文本去重归类）；发行目录 `downloads/release-<tag>/` 还会生成源码 zip、`SHA256SUMS.txt` 和 `RELEASE_NOTES.md`。
   - Windows NSIS 安装包当前未使用商业 OV/EV 代码签名证书（SmartScreen 可能提示未知发布者），对外发布时应在 Release 说明中如实注明并提供 SHA-256 校验。
5. **重跑全量验证与合规扫描**：
   ```bash
   npm run check:opensource
   npm run lint && npm run build
   npm run test:e2e
   ```
   确认 `git ls-files` 输出不包含 `.env`、私钥或本地环境配置（`.env.example` 模板除外）。
6. **变更代码托管仓库可见性为公开**（当前主仓 `origin git@gitee.com:earth-swimming-sharks/financial-management.git`）：
   - 在 Gitee 仓库「管理 → 仓库设置 → 基本信息 → 是否开源」选项中变更为公开（按平台页面提示完成安全确认）。
   - 若需同步 GitHub 镜像：
     - 检查本地是否存在含敏感信息的 `git notes`、未清理临时分支或大体积文件：`git branch -a`、`git count-objects -vH`。
     - 添加远程 `git remote add github <你的GitHub仓库地址>`，执行 `git push github master --tags`。
     - 在 GitHub 仓库设置开启 Private vulnerability reporting，Actions 权限默认允许运行 CI。
7. **创建首个正式发布标签并发布 Release**：例如 `git tag v1.0.0 && git push origin v1.0.0`。Release 页面附：
   - 服务端 Docker Compose 一键部署包与 `.env.example` 说明；
   - 重新签名后的 Windows 安装包与 Android APK（附 SHA-256 校验值）；
   - 业务与许可边界声明：线下打款登记非银行直连扣款、OCR 解析非税务官方验真、自定义许可证受限主体使用限制说明。

## 5. 公开后的维护与合规策略

- **双仓同步策略**：Gitee 为主仓（`https://gitee.com/earth-swimming-sharks/financial-management`），GitHub 为同步镜像（`https://github.com/zhengzhicong268/financial-management`）。代码与标签先推送至 Gitee 主仓，再同步到 GitHub 的 `master`；如收到 GitHub Pull Request，优先移植并合入 Gitee 主仓后再同步，避免双仓分支分叉（Divergence）。
- **安全问题响应**：依据 `SECURITY.md` 披露流程优先处置越权访问、注入及附件泄露等高危漏洞；修复后及时发布补丁版本（Patch Release）并通知自部署用户升级。
- **数据库迁移兼容**：各正式版本发布须确保 Prisma 迁移文件为增量可重放（Incremental & Reproducible）脚本，禁止修改已对外发布的 `migration.sql`；同步提供升级操作指引（先执行数据库备份，再运行 `migrate deploy`，最后启动新版本后端）。
- **许可违规处理**：如发现 Claude 用户或模型服务提供方存在超出许可范围的使用行为，依据 `LICENSE` 授权终止与违约条款发出书面停止侵权通知（Cease and Desist Notice），必要时委托知识产权专业律师采取进一步法律救济措施。
