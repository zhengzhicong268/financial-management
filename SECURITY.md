# 安全政策（SECURITY）

## 支持范围

安全支持覆盖仓库主分支（`master`）最新代码；正式发布标签（tag）版本的支持策略为仅对最新正式版本提供安全修复。

## 如何报告安全漏洞

**请不要在公开 Issue、公开评论区或群聊中披露未修复的安全漏洞细节**（如越权读取发票、CSRF 绕过、SQL 注入、会话伪造、附件路径穿越等）。

- 请优先使用代码托管平台提供的**私密漏洞报告**入口：
  - GitHub 仓库（已启用 Private Vulnerability Reporting）：进入仓库 `Security` → `Advisories` → `Report a vulnerability`，或直接打开 `https://github.com/zhengzhicong268/financial-management/security/advisories/new` 私密提交。
  - Gitee 主仓库：通过 Gitee 私信联系仓库所有者（`earth-swimming-sharks`），或在 Issue 中仅留言「有安全漏洞需私下沟通」，不要在公开 Issue 里写复现步骤。
- 报告内容建议包含：受影响版本/commit、受影响接口或页面、前置角色权限、最小复现步骤、可能造成的账务或数据泄露影响。
- 维护者收到报告后会先确认与复现，完成修复并在发布后视情况公开致谢（如报告者愿意）。

## 自部署安全基线（部署者必做）

1. **改掉所有演示密码**：预置账号（`admin`/`finance`/`boss`/`hruser`/`employee`）默认密码仅用于本地开发测试，任何共享环境上线前必须删除或改密。
2. **更换初始化令牌与数据库密码**：`BOOTSTRAP_ADMIN_TOKEN` 使用至少 32 位随机字符串，初始化完成后从环境变量移除；PostgreSQL 不使用默认弱密码并仅监听内网地址。
3. **强制 HTTPS**：生产环境设置 `COOKIE_SECURE=true` 并使用有效 TLS 证书，通过 Nginx/Caddy 或 `docker-compose.prod.yml` 暴露服务。
4. **公网关闭自由开企业（按需）**：公网部署若不打算让陌生人自助创建企业，将 `ALLOW_COMPANY_CREATION=false`，新员工统一走公司邀请码申请 + 人事/BOSS 审核。
5. **职责分离**：生产环境 `admin` 只负责系统维护与账号，不处理报销审批与打款；开启「禁止审批本人提交的报销单」可进一步落实经办人与审批人分离；打款仅为线下银行付款后登记，务必核对银行流水与对账结果。
6. **备份与对象存储**：定期执行数据库与附件备份（系统内提供本地备份与 S3/MinIO 备份脚本）；使用 MinIO/OSS 时密钥只放在服务器环境变量中，禁止写入前端代码或提交进 Git。
7. **客户端签名密钥**：自行构建 Android APK 时，请用 `ANDROID_KEYSTORE_PASS` 更换默认测试签名密码并离线保管 keystore；丢失 keystore 会导致已安装用户无法覆盖升级。
