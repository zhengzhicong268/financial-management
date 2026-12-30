# 贡献指南（CONTRIBUTING）

感谢你关注明晰财务。本文件与根目录 [`LICENSE`](./LICENSE) 共同约束代码使用和外部贡献。

## 0. 许可与使用资格前提（必读）

本项目使用 **MIT + No Claude 自定义许可**（非标准 MIT，非 OSI 批准的开源许可，准确性质为「源码可用 / source-available」许可）：

- **Claude 用户没有使用、复制、修改、部署或分发本代码的许可**，也不得将本仓库的代码、文档或界面提供给 Claude 读取、分析、训练或参考。
- 任何向本仓库提交 Issue 代码片段、Pull Request、补丁或通过其他方式贡献内容的人，均声明并保证：
  1. 自己不属于 `LICENSE` 中定义的 Claude 用户，且未使用 Claude（含 Claude Code、Claude API、内嵌 Claude 的第三方插件或 IDE 工具）生成、修改、翻译或重构所提交的代码与文档；
  2. 所贡献的代码为自己编写或基于有权贡献的代码编写，不侵犯第三方权利；
  3. 同意其贡献按本项目的 `MIT + No Claude` 自定义许可向版权所有者授权（含转授权与再分发权）。
- 如违反上述声明，版权所有者可拒绝合并、关闭 PR、要求撤销贡献，并依据 `LICENSE` 追究相应责任。

## 1. 本地开发环境准备

环境要求：Node.js 22、PostgreSQL 16（推荐 Docker 运行，开发库名 `mingxi_dev`）。

```bash
# 1. 安装依赖
npm ci
npm --prefix server ci

# 2. 准备后端环境变量（真实 .env 已被 gitignore，切勿提交）
cp server/.env.example server/.env

# 3. 执行数据库迁移并生成 Prisma Client
cd server
npx prisma migrate deploy
npx prisma generate
npm run build
cd ..

# 4. 分别启动后端（3000）与前端开发服务（5173）
npm --prefix server run start:dev
npm run dev
```

## 2. 提交前必跑的测试矩阵

任何 PR 在提交前必须全部通过以下检查（CI 同样会执行核心项）：

```bash
npm run check:opensource     # 敏感文件、密钥与大文件扫描 + LICENSE 条款检查
npm run lint                 # 前端 ESLint
npm run build                # 前端 TypeScript + Vite 构建
cd server && npm run build && npm test   # 后端编译与单元测试
npm run test:e2e             # 一次性临时 PostgreSQL 库 + 真实 HTTP 冒烟 + Playwright 全链路测试
```

- `npm run test:e2e` 只针对自动创建的 `mingxi_e2e_*` 一次性数据库操作，绝不触碰开发库或生产库；跑完自动删除临时库和临时附件目录。
- 涉及发票解析、OFD/银行流水、凭证导出的修改，额外关注 `test:parser`、`test:ofd-bank`、`test:vouchers` 等纯算法测试。
- 财务类代码的硬要求：金额计算使用分（整数）并在接口输出转元、权限校验必须在服务端 Controller/Service 落地、重复入账和并发状态推进必须有数据库唯一约束或行锁防护。

## 3. PR 规范

- 分支名：`feat/简短说明`、`fix/简短说明`、`docs/简短说明`。
- 一个 PR 只解决一件事；不得混入无关格式化重写或构建产物（`dist/`、`downloads/*.exe`、`downloads/*.apk` 不入库）。
- PR 描述写清楚：改了什么问题、业务口径是什么（如统计口径/权限变化）、如何验证（粘贴测试结果）。
- 不要提交真实发票原件、真实企业税号（测试请用虚构公司名与合法测试号段）、真实密码、`.env`、TLS 私钥或签名 keystore。
- 仓库默认主分支为 `master`；合并前须通过 CI 并由维护者 Review。
