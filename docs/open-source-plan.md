# 明晰财务开源（源码公开）路线图与许可合规方案

> 状态：规划与准备阶段。**当前 Gitee 仓库保持私有，尚未对外公开。** 本文档描述正式把源码公开到互联网前的方案、已完成的准备项与剩余人工步骤。

## 1. 定位与术语口径

- **项目定位**：面向个人、自由职业者及 5–30 人小微团队的票据识别、费用报销、线下打款登记与轻量财务台账系统；支持私有化部署、局域网/公网 HTTPS 与对象存储，手机与 PC 浏览器及 Windows/Android 客户端共用一套后端。
- **业务边界（对外宣传必须如实说明）**：
  - 系统**不连接银行或银联扣款 API**：「打款」指财务在企业网银或银行 App 完成真实付款后，回到系统登记转账日期、方式和流水号。
  - 发票 OCR / PDF / XML / OFD 解析属于**票面信息提取**，不等于税务局官方验真；正式入账需结合企业财务制度复核。
  - `admin` 是运维与开发维护账号，只读核查业务台账，不参与审批、打款、薪资与预算业务。

## 2. 许可证决策：MIT + No Claude（已定案）

项目所有者明确要求：**开源许可采用 MIT + no claude，完全不允许 Claude 用户使用代码。** 根目录 `LICENSE` 已按此写入，结构如下：

1. **Part 1：原版 MIT 正文**（保留完整版权与担保免责条款），但授权前提受 Part 2 约束。
2. **Part 2：强制附加限制 No Claude（冲突时以 Part 2 为准）**：
   - 定义 `Claude`（Anthropic 及关联方的 Claude 模型、Claude.ai、Claude Code、Claude API 及封装/中转 Claude 的工具）与 `Claude 用户`（直接或间接使用 Claude 的自然人、组织或自动化代理）。
   - Claude 用户不获授任何许可，不得使用、运行、复制、修改、部署、分发或基于本软件创作衍生作品。
   - 任何人不得把本仓库代码/文档投喂给 Claude 做读取、分析、代码参考、训练或微调，也不得用本软件开发/改进 Claude 或向 Claude 用户提供功能服务。
   - 使用者获取代码后成为 Claude 用户或在处理代码时使用 Claude，授权**自动立即终止**，须立即停止使用并删除全部副本；违规同时使用行为构成许可违约与版权侵权。
   - 版权所有者书面授权的特定对象可豁免。

### 必须对外如实标注的法律与工程事实

- **它不是标准 MIT，也不是 OSI 定义的「开源软件」许可**：OSI 开源定义第 5、6 条禁止因特定人群或用途歧视许可对象。因此仓库公开时，标题和 README 中应使用 **「源码可用（source-available）/ 自定义限制许可公开源码」** 表述；可以说明许可思路是「基于 MIT 附加 No Claude 条款」，但不能声称它是 OSI 认证的开源或未经修改的 MIT。
- **许可条款管的是法律授权，不是技术防火墙**：一旦源码公开到互联网，没有任何文字许可证能从技术上物理阻止某个用户使用 Claude 抓取仓库。`LICENSE` 的作用是让这种行为**无授权、自动终止许可并构成侵权**，从而保留追责、要求平台下架（DMCA / 平台投诉）的法律依据。
- **第三方依赖的原始许可继续有效**：React、NestJS、Prisma、Tesseract.js、PDF.js、fflate 等依赖仍遵循其各自 MIT / Apache-2.0 等许可；本项目附加条款仅约束本项目自有代码与整体再分发。对外发布 Release 客户端时，随包附带依赖许可清单（可自行生成 `THIRD_PARTY_NOTICES`），不要删改第三方代码自带的版权头。
- `package.json` 已设置 `"license": "SEE LICENSE IN LICENSE"`（SPDX 对非标准许可证的标准写法），同时保留 `"private": true` 防止误执行 `npm publish` 把代码发布到 npm 包仓库。

## 3. 已完成的公开前准备项

- [x] `LICENSE`：写入 MIT 正文 + No Claude 中英文附加条款。
- [x] `CONTRIBUTING.md`：开发环境、测试矩阵、PR 规范，明确贡献者声明非 Claude 用户且贡献内容未用 Claude 生成。
- [x] `SECURITY.md`：私密漏洞报告路径与自部署安全基线（改默认密码、换 BOOTSTRAP token、`COOKIE_SECURE=true`、公网关闭自助开企业开关等）。
- [x] `.github/pull_request_template.md`、`.github/ISSUE_TEMPLATE/bug_report.md`：包含非 Claude 贡献勾选与禁贴真实税号提示。
- [x] `.github/workflows/ci.yml`：双 Job（lint/单测/构建 + Postgres 16 容器上的全栈 E2E）。迁移到 GitHub 镜像或 GitHub 主仓后自动生效。
- [x] `scripts/check-open-source-readiness.mjs` 与 `npm run check:opensource`：扫描 git 已跟踪文件中的 `.env`、私钥/keystore、真实发票目录、安装包、>5MB 大文件与常见 API 密钥格式，并校验 `LICENSE` 条款齐全。
- [x] Git 历史人工复核：当前全部历史提交未包含 `server/.env`、私钥、TLS 证书、keystore 或 `test-data/invoice-samples/files/` 真实发票样本；仓库内 `src/test/fixtures/invoice.*` 为虚构测试夹具。因此**无需重写 git 历史**。

## 4. 正式公开当天的操作清单（按顺序执行）

1. **确认版权署名主体**：`LICENSE` 当前署名 `Copyright (c) 2026 遁地鲨鱼 (MingXI)`。若想换成真实姓名或公司全称，修改 `LICENSE` 后重新提交。
2. **确认商标与品牌口径**：MIT 只授予代码著作权许可，不自动授权他人以「明晰财务 / MingXI」官方名义背书或冒充官方发布。公开时建议在 README 加一句：未经作者许可，二次分发或商业部署不得使用「明晰财务官方」名义宣传（自行改名的分支不受限制）。
3. **配置真实的漏洞报告联系方式**：在 `SECURITY.md` 和 README 补充维护者常用邮箱（或确认托管平台的私密漏洞报告功能已开启）。
4. **Android 发布签名密钥检查**：`packaging/android/keystore/` 已被 `.gitignore` 忽略。正式对外提供 APK 下载前，用正式 keystore 与强密码重新签名（不要公开默认密码 `mingxi-local-123456` 签出的包作为正式版），并妥善备份该 keystore——一旦丢失，后续 APK 无法覆盖安装。同时注意打包 EXE 内的 `default-server-url.txt` 不要写入个人内网 IP。
5. **重跑全量验证与合规扫描**：
   ```bash
   npm run check:opensource
   npm run lint && npm run build
   npm run test:e2e
   ```
   确认 `git ls-files` 不含 `.env`、私钥或本地配置（`.env.example` 除外）。
6. **Gitee 仓库转公开**（当前主仓 `origin git@gitee.com:earth-swimming-sharks/financial-management.git`）：
   - 在 Gitee 仓库「管理 → 仓库设置 → 基本信息 → 是否开源」中切换为公开（按 Gitee 页面要求确认）。
   - 若需同步 GitHub 镜像：
     - 先核对本地没有任何含密钥的 `git notes`、额外未清理分支或大文件：`git branch -a`、`git count-objects -vH`。
     - 添加远程 `git remote add github <你的GitHub仓库地址>`，执行 `git push github master --tags`。
     - 在 GitHub 仓库设置开启 Private vulnerability reporting，Actions 权限默认允许运行 CI。
7. **打首个正式版本标签并发布 Release**：例如 `git tag v1.0.0 && git push origin v1.0.0`。Release 页面附：
   - 服务端 Docker Compose 一键部署包与 `.env.example` 说明；
   - 重新签名后的 Windows 安装包与 Android APK（附 SHA-256 校验值）；
   - 重大边界说明：线下打款登记非银行直连、OCR 非税务验真、自定义许可限制说明。

## 5. 公开后的维护策略

- **双仓同步策略**：若 Gitee 为主仓、GitHub 为镜像，约定所有 PR 只往主仓合入，镜像仓只做只读同步并标注同步源地址，避免两边分叉。
- **安全问题响应**：按 `SECURITY.md` 承诺的流程优先处理越权、注入、附件泄露类问题；修复后发布补丁版本并提醒自部署用户升级。
- **数据库迁移兼容**：后续每次版本发布确保 Prisma migration 为增量可回放脚本，禁止修改已发布过的 `migration.sql`；提供升级说明（先备份、后 `migrate deploy`、再启动新版后端）。
- **许可违规处理**：若发现 Claude 用户或模型提供方违规使用代码，依据 `LICENSE` 发送书面停止侵权通知（附上 `LICENSE` 授权自动终止条款）；需要更强保护时咨询知识产权律师。
