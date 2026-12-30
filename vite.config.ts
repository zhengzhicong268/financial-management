import path from "path"
import { cpSync, existsSync, readFileSync, statSync } from "node:fs"
import react from "@vitejs/plugin-react"
import { defineConfig, type Plugin } from "vite"
import { inspectAttr } from 'kimi-plugin-inspect-react'

// 本地提供 pdfjs 官方 CMap 与标准字体（来自 node_modules，不提交二进制文件到仓库）。
// 缺少 CMap 时，使用嵌入式 CID 中文字体的电子发票（如打车/酒店/航司票）会解码丢失中文和数字值。
function pdfjsLocalAssetsPlugin(): Plugin {
  const cmapsDir = path.resolve(__dirname, "node_modules/pdfjs-dist/cmaps")
  const fontsDir = path.resolve(__dirname, "node_modules/pdfjs-dist/standard_fonts")
  const roots: [string, string][] = [
    ["/pdfjs-cmaps/", cmapsDir],
    ["/pdfjs-standard-fonts/", fontsDir],
  ]

  const middleware = (req: { url?: string }, res: { setHeader: (k: string, v: string) => void; end: (buf: Buffer) => void; statusCode: number }, next: () => void) => {
    const url = (req.url || "").split("?")[0]
    for (const [prefix, dir] of roots) {
      if (url.startsWith(prefix)) {
        const name = path.basename(url.slice(prefix.length))
        const file = path.join(dir, name)
        if (name && existsSync(file) && statSync(file).isFile()) {
          res.setHeader("Content-Type", "application/octet-stream")
          res.end(readFileSync(file))
          return
        }
        res.statusCode = 404
        res.end(Buffer.from("not found"))
        return
      }
    }
    next()
  }

  return {
    name: "pdfjs-local-assets",
    configureServer(server) {
      server.middlewares.use(middleware)
    },
    configurePreviewServer(server) {
      server.middlewares.use(middleware)
    },
    writeBundle(options) {
      const outDir = path.resolve(__dirname, options.dir || "dist")
      for (const [prefix, srcDir] of roots) {
        cpSync(srcDir, path.join(outDir, prefix.slice(1, -1)), { recursive: true })
      }
    },
  }
}

// https://vite.dev/config/
export default defineConfig({
  base: './',
  plugins: [inspectAttr(), react(), pdfjsLocalAssetsPlugin()],
  server: {
    port: 5173,
    watch: {
      ignored: ['**/verification/**', '**/backups/**'],
    },
    proxy: {
      '/api': {
        target: process.env.API_PROXY_TARGET || 'http://127.0.0.1:3000',
        changeOrigin: false,
      },
    },
  },
  resolve: {
    alias: {
      "@": path.resolve(__dirname, "./src"),
    },
  },
});
