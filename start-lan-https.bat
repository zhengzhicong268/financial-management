@echo off
chcp 65001 >nul
cd /d "%~dp0"
if not exist certs\fullchain.pem (
  echo [1/3] 正在生成局域网 HTTPS 证书...
  node scripts\generate-https-cert.mjs
) else (
  echo [1/3] 检测到已有证书，跳过生成（如需重签可删除 certs 目录）
)
if not exist dist\index.html (
  echo [2/3] 正在构建前端生产资源...
  call npm run build
) else (
  echo [2/3] 前端构建产物已存在
)
echo [3/3] 启动局域网 HTTPS 网关（默认 https://局域网IP:3443）...
node scripts\lan-https-server.mjs
pause
