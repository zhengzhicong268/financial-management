# 明晰财务：一键把当前电脑作为服务器启动（Docker 生产栈：PostgreSQL + API + Nginx HTTPS）
# 用法：
#   右键 start-mingxi-server.bat 或直接执行：
#   powershell -ExecutionPolicy Bypass -File scripts/start-mingxi-server.ps1
#   指定环境文件：powershell -ExecutionPolicy Bypass -File scripts/start-mingxi-server.ps1 -EnvFile .env.production

param(
  [string]$EnvFile = ".env.production"
)

$ErrorActionPreference = "Stop"
$Root = Split-Path -Parent $PSScriptRoot
Set-Location $Root

Write-Host "== 1. 检查 Docker Desktop ==" -ForegroundColor Cyan
$dockerCmd = Get-Command docker.exe -ErrorAction SilentlyContinue
if (-not $dockerCmd) {
  $candidates = @("E:\Docker\Docker\resources\bin\docker.exe", "C:\Program Files\Docker\Docker\resources\bin\docker.exe")
  $found = $candidates | Where-Object { Test-Path $_ } | Select-Object -First 1
  if ($found) {
    $env:PATH = (Split-Path -Parent $found) + ";" + $env:PATH
    $dockerCmd = Get-Command docker.exe -ErrorAction SilentlyContinue
  }
}
if (-not $dockerCmd) { throw "未找到 docker 命令，请先安装 Docker Desktop。" }

& docker info *> $null
if ($LASTEXITCODE -ne 0) {
  Write-Host "Docker 未运行，正在尝试启动 Docker Desktop..." -ForegroundColor Yellow
  $ddCandidates = @("E:\Docker\Docker\Docker Desktop.exe", "C:\Program Files\Docker\Docker\Docker Desktop.exe")
  $dd = $ddCandidates | Where-Object { Test-Path $_ } | Select-Object -First 1
  if ($dd) { Start-Process -FilePath $dd }
  $ok = $false
  for ($i = 0; $i -lt 30; $i++) {
    Start-Sleep -Seconds 3
    & docker info *> $null
    if ($LASTEXITCODE -eq 0) { $ok = $true; break }
  }
  if (-not $ok) { throw "Docker Desktop 在 90 秒内未就绪，请手动打开 Docker Desktop 后重试。" }
}
Write-Host "Docker 已就绪。"

Write-Host "== 2. 准备证书与生产配置（均不入库） ==" -ForegroundColor Cyan
$nodeCmd = Get-Command node.exe -ErrorAction SilentlyContinue
if (-not $nodeCmd) { throw "未找到 node.exe（用于生成 HTTPS 证书与生产配置），请安装 Node.js 22。" }

if (-not (Test-Path "node_modules\selfsigned")) {
  Write-Host "安装生成证书所需的根目录依赖..."
  & npm install --registry=https://registry.npmmirror.com
}
if (-not (Test-Path $EnvFile)) {
  Write-Host "未找到 $EnvFile，正在生成强随机密码与默认证书..."
  & node scripts/init-production.mjs
}
if (-not (Test-Path "certs\fullchain.pem") -or -not (Test-Path "certs\privkey.pem")) {
  & node scripts/generate-https-cert.mjs
}

# 如需追加本机当前局域网 IP 到证书 SAN，执行：node scripts/generate-https-cert.mjs --force
Write-Host "证书与 $EnvFile 已就绪。"

Write-Host "== 3. 构建并启动生产容器（postgres + api + web Nginx HTTPS） ==" -ForegroundColor Cyan
& docker compose --env-file $EnvFile -f docker-compose.prod.yml up -d --build
if ($LASTEXITCODE -ne 0) { throw "docker compose 启动失败，请查看上方日志。" }

# 读取 HTTPS_PORT
$httpsPort = "443"
foreach ($line in Get-Content $EnvFile) {
  if ($line -match '^\s*HTTPS_PORT\s*=\s*(\d+)') { $httpsPort = $Matches[1] }
}
$suffix = if ($httpsPort -eq "443") { "" } else { ":$httpsPort" }

Write-Host ""
Write-Host "明晰财务服务器已启动！" -ForegroundColor Green
Write-Host "  本机访问：https://localhost$suffix"
$ips = Get-NetIPAddress -AddressFamily IPv4 -ErrorAction SilentlyContinue | Where-Object {
  $_.IPAddress -notlike '127.*' -and $_.IPAddress -notlike '169.254.*' -and
  $_.InterfaceAlias -notmatch 'VMware|vEthernet|Loopback'
} | Select-Object -ExpandProperty IPAddress
foreach ($ip in $ips) {
  Write-Host "  同一局域网设备访问：https://$ip$suffix"
}
Write-Host ""
Write-Host "提示："
Write-Host "  1. 若打不开，请在 Windows 防火墙允许 TCP 80/443 入站（Docker Desktop 首次启动弹窗请允许）。"
Write-Host "  2. 生产容器默认 restart=unless-stopped；在 Docker Desktop 设置勾选 'Start Docker Desktop when you sign in' 后，电脑重启也会自动恢复服务。"
Write-Host "  3. 自签名证书在浏览器首次打开需点「高级 -> 继续前往」；正式使用请把正规 CA 证书覆盖到 certs/fullchain.pem 与 certs/privkey.pem 后执行 docker compose restart web。"
