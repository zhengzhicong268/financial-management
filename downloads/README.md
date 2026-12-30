# 客户端安装包存放目录

在仓库根目录执行 `npm run build:android`、`npm run build:windows`（或 `npm run build:packages`）后，编译好的 `.apk`、`.exe` 安装包及 `manifest.json` 会输出到本目录。

后端 `/api/v1/downloads/*` 接口从这里读取并流式提供下载，前端「下载中心」（`/download`）直接链接到这些接口。安装包二进制已加入 `.gitignore`，不会提交进 Git 仓库。
