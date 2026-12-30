import { useEffect, useState } from 'react'
import { Link } from 'react-router'
import QRCode from 'qrcode'
import { ArrowLeft, Check, CheckCircle2, Copy, Download, Laptop, QrCode, RefreshCw, ShieldCheck, Smartphone } from 'lucide-react'
import { toast } from 'sonner'
import { BrandMark } from '@/components/shared'
import { Button } from '@/components/ui/button'
import { PwaInstallCard } from '@/components/PwaInstallCard'
import { useAuth } from '@/hooks/useAuth'
import { apiRequest } from '@/lib/api'
import { cn } from '@/lib/utils'

interface PackageEntry {
  platform: 'android' | 'windows'
  fileName: string
  downloadName: string
  version: string
  size: number
  sha256: string
  builtAt: string
  available: boolean
}

interface PackagesResponse {
  updatedAt: string | null
  packages: Record<'android' | 'windows', PackageEntry | null>
}

function formatBytes(bytes: number): string {
  if (bytes >= 1048576) return `${(bytes / 1048576).toFixed(2)} MB`
  return `${Math.max(1, Math.round(bytes / 1024))} KB`
}

function CopyButton({ text, label = '复制' }: { text: string; label?: string }) {
  const [copied, setCopied] = useState(false)
  return (
    <button
      type="button"
      onClick={() => {
        navigator.clipboard.writeText(text).then(() => {
          setCopied(true)
          toast.success('已复制到剪贴板')
          setTimeout(() => setCopied(false), 1800)
        }).catch(() => toast.error('浏览器限制了剪贴板权限，请手动复制'))
      }}
      className="inline-flex min-h-9 shrink-0 cursor-pointer items-center gap-1 rounded-lg border border-border bg-white px-2.5 text-xs font-medium text-primary transition-colors hover:bg-accent"
    >
      {copied ? <Check className="size-3.5" /> : <Copy className="size-3.5" />}{copied ? '已复制' : label}
    </button>
  )
}

export default function DownloadCenter() {
  const { user } = useAuth()
  const [data, setData] = useState<PackagesResponse | null>(null)
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState('')
  const [qrDataUrl, setQrDataUrl] = useState('')
  const serverOrigin = window.location.origin

  const loadPackages = () => {
    setLoading(true)
    apiRequest<PackagesResponse>('/downloads/packages')
      .then((res) => {
        setData(res)
        setError('')
      })
      .catch((reason: unknown) => setError(reason instanceof Error ? reason.message : '获取安装包信息失败'))
      .finally(() => setLoading(false))
  }

  useEffect(() => {
    let cancelled = false
    apiRequest<PackagesResponse>('/downloads/packages')
      .then((res) => { if (!cancelled) setData(res) })
      .catch((reason: unknown) => { if (!cancelled) setError(reason instanceof Error ? reason.message : '获取安装包信息失败') })
      .finally(() => { if (!cancelled) setLoading(false) })
    return () => { cancelled = true }
  }, [])

  useEffect(() => {
    let cancelled = false
    QRCode.toDataURL(`${serverOrigin}/download`, { width: 200, margin: 1, color: { dark: '#173f31', light: '#ffffff' } })
      .then((url) => { if (!cancelled) setQrDataUrl(url) })
      .catch(() => {})
    return () => { cancelled = true }
  }, [serverOrigin])

  const android = data?.packages.android || null
  const windowsPkg = data?.packages.windows || null

  return (
    <div className="min-h-[100dvh] bg-[#f5f7f6] text-ink">
      <header className="border-b border-border bg-white/90 backdrop-blur">
        <div className="mx-auto flex h-20 max-w-6xl items-center justify-between px-4 sm:px-6">
          <div className="flex items-center gap-3">
            <BrandMark className="size-9 text-primary" />
            <div>
              <div className="font-display text-lg font-semibold text-ink">明晰财务</div>
              <div className="text-xs text-muted-foreground">官方客户端下载中心</div>
            </div>
          </div>
          <Link to={user ? '/' : '/login'} className="inline-flex min-h-11 items-center gap-2 rounded-lg border border-border bg-white px-4 text-sm font-medium text-primary transition-colors hover:bg-accent">
            <ArrowLeft className="size-4" />{user ? '返回工作台' : '去登录'}
          </Link>
        </div>
      </header>

      <main className="mx-auto max-w-6xl space-y-6 px-4 py-8 sm:px-6">
        <section className="overflow-hidden rounded-3xl bg-[#173f31] text-white shadow-sm">
          <div className="grid items-center gap-8 p-6 md:grid-cols-[1fr_auto] md:p-10">
            <div>
              <div className="inline-flex items-center gap-2 rounded-full bg-white/10 px-3 py-1 text-xs font-medium text-[#b7dfc5]"><Download className="size-3.5" />原生安装包下载</div>
              <h1 className="mt-4 font-display text-2xl font-bold leading-tight sm:text-3xl">下载明晰财务手机 App 与电脑客户端</h1>
              <p className="mt-3 max-w-2xl text-sm leading-7 text-[#d2e2d9]">安装包直接由你当前访问的这台服务器提供下载。安装后连接公司服务器，即可拍照上传发票、查报销进度或使用完整网页工作台，数据与浏览器完全同步。</p>
              <div className="mt-5 rounded-2xl bg-white/[0.08] p-4">
                <div className="text-xs text-[#b7dfc5]">当前服务器地址（App / 客户端连接时使用）</div>
                <div className="mt-2 flex flex-wrap items-center gap-2">
                  <code className="break-all rounded-lg bg-black/20 px-3 py-2 font-mono text-sm text-white">{serverOrigin}</code>
                  <CopyButton text={serverOrigin} label="复制地址" />
                </div>
              </div>
            </div>
            <div className="mx-auto flex flex-col items-center rounded-2xl bg-white p-4 text-center text-ink">
              {qrDataUrl ? <img src={qrDataUrl} alt="手机扫码打开客户端下载页" className="size-40 rounded-lg" /> : <div className="flex size-40 items-center justify-center rounded-lg bg-accent"><QrCode className="size-8 text-primary" /></div>}
              <p className="mt-3 text-xs font-medium text-ink">手机扫一扫打开本下载页</p>
              <p className="mt-1 text-[11px] text-muted-foreground">手机需与电脑处于同一局域网 Wi-Fi</p>
            </div>
          </div>
        </section>

        {error && <div role="alert" className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-rose-200 bg-rose-50 px-5 py-4 text-sm text-rose-800"><span>{error}</span><Button type="button" variant="outline" onClick={loadPackages} className="h-10 bg-white">重新查询</Button></div>}

        <div className="grid gap-6 lg:grid-cols-2">
          <section className="flex flex-col rounded-3xl border border-border bg-white p-6 shadow-sm">
            <div className="flex items-start justify-between gap-4">
              <div className="flex items-center gap-3">
                <span className="flex size-12 items-center justify-center rounded-2xl bg-[#e5efe8] text-primary"><Smartphone className="size-6" /></span>
                <div>
                  <h2 className="font-display text-xl font-semibold text-ink">安卓手机 App（APK）</h2>
                  <p className="mt-1 text-xs text-muted-foreground">原生安装包 · 支持直接拍照上传与相册多选</p>
                </div>
              </div>
              {android && <span className="shrink-0 rounded-full bg-[#edf5ef] px-2.5 py-1 font-mono text-xs font-medium text-primary">v{android.version}</span>}
            </div>

            {android ? (
              <>
                <div className="mt-5 grid grid-cols-2 gap-3 text-xs">
                  <div className="rounded-xl bg-[#f5f7f6] p-3"><div className="text-muted-foreground">文件大小</div><div className="mt-1 font-mono text-sm font-semibold text-ink">{formatBytes(android.size)}</div></div>
                  <div className="rounded-xl bg-[#f5f7f6] p-3"><div className="text-muted-foreground">构建时间</div><div className="mt-1 text-sm font-semibold text-ink">{new Date(android.builtAt).toLocaleDateString('zh-CN')}</div></div>
                </div>
                <a href="/api/v1/downloads/android" download={android.downloadName} className="mt-5 flex h-13 items-center justify-center gap-2 rounded-xl bg-primary px-5 py-3.5 text-base font-semibold text-white transition-colors hover:bg-[#125336] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary focus-visible:ring-offset-2">
                  <Download className="size-5" />下载安卓安装包（APK）
                </a>
              </>
            ) : (
              <div role="status" className="mt-5 rounded-xl border border-amber-200 bg-amber-50 p-4 text-xs leading-6 text-amber-900">安卓安装包尚未在服务器生成。请联系管理员在服务器项目目录执行 <code className="font-mono">npm run build:android</code>。{loading ? '正在查询…' : ''}</div>
            )}

            <div className="mt-5 space-y-2.5 text-xs leading-6 text-muted-foreground">
              <p className="font-semibold text-ink">安装与连接步骤</p>
              <p>1. 点击上方按钮下载 APK，下载完成后点击文件开始安装；若提示「禁止安装未知来源应用」，按系统提示允许本次安装即可。</p>
              <p>2. 首次打开 App 会预填构建时的默认局域网地址（通常是 <code className="font-mono">{serverOrigin}</code>），核对后点「连接服务器」。</p>
              <p>3. 若弹出「服务器证书确认」提示，确认为公司局域网自签名证书后点「信任并继续」；之后正常使用账号登录。</p>
            </div>

            {android && (
              <div className="mt-auto pt-5">
                <div className="flex items-start justify-between gap-2 rounded-xl border border-border bg-[#fafbfa] p-3">
                  <div className="min-w-0 text-[11px] leading-5 text-muted-foreground"><span className="font-semibold text-ink">SHA-256 校验值：</span><span className="block break-all font-mono">{android.sha256}</span></div>
                  <CopyButton text={android.sha256} label="复制" />
                </div>
              </div>
            )}
          </section>

          <section className="flex flex-col rounded-3xl border border-border bg-white p-6 shadow-sm">
            <div className="flex items-start justify-between gap-4">
              <div className="flex items-center gap-3">
                <span className="flex size-12 items-center justify-center rounded-2xl bg-[#e5efe8] text-primary"><Laptop className="size-6" /></span>
                <div>
                  <h2 className="font-display text-xl font-semibold text-ink">Windows 电脑客户端（EXE）</h2>
                  <p className="mt-1 text-xs text-muted-foreground">标准安装向导 · 自动创建桌面图标与开始菜单</p>
                </div>
              </div>
              {windowsPkg && <span className="shrink-0 rounded-full bg-[#edf5ef] px-2.5 py-1 font-mono text-xs font-medium text-primary">v{windowsPkg.version}</span>}
            </div>

            {windowsPkg ? (
              <>
                <div className="mt-5 grid grid-cols-2 gap-3 text-xs">
                  <div className="rounded-xl bg-[#f5f7f6] p-3"><div className="text-muted-foreground">安装包大小</div><div className="mt-1 font-mono text-sm font-semibold text-ink">{formatBytes(windowsPkg.size)}</div></div>
                  <div className="rounded-xl bg-[#f5f7f6] p-3"><div className="text-muted-foreground">构建时间</div><div className="mt-1 text-sm font-semibold text-ink">{new Date(windowsPkg.builtAt).toLocaleDateString('zh-CN')}</div></div>
                </div>
                <a href="/api/v1/downloads/windows" download={windowsPkg.downloadName} className="mt-5 flex h-13 items-center justify-center gap-2 rounded-xl bg-primary px-5 py-3.5 text-base font-semibold text-white transition-colors hover:bg-[#125336] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary focus-visible:ring-offset-2">
                  <Download className="size-5" />下载 Windows 安装包（EXE）
                </a>
              </>
            ) : (
              <div role="status" className="mt-5 rounded-xl border border-amber-200 bg-amber-50 p-4 text-xs leading-6 text-amber-900">Windows 安装包尚未在服务器生成。请联系管理员在服务器项目目录执行 <code className="font-mono">npm run build:windows</code>。{loading ? '正在查询…' : ''}</div>
            )}

            <div className="mt-5 space-y-2.5 text-xs leading-6 text-muted-foreground">
              <p className="font-semibold text-ink">安装与连接步骤</p>
              <p>1. 下载完成后双击 EXE 运行安装向导，可自由选择安装位置，安装结束桌面会出现「明晰财务」图标。</p>
              <p>2. 客户端未购买商业代码签名证书，若弹出 Windows 蓝色 SmartScreen 提示，点击「更多信息」→「仍要运行」即可继续。</p>
              <p>3. 首次打开会预填服务器地址，确认后点「连接并进入系统」；菜单栏「系统 → 更改服务器地址」（Ctrl+Shift+S）可随时切换。</p>
            </div>

            {windowsPkg && (
              <div className="mt-auto pt-5">
                <div className="flex items-start justify-between gap-2 rounded-xl border border-border bg-[#fafbfa] p-3">
                  <div className="min-w-0 text-[11px] leading-5 text-muted-foreground"><span className="font-semibold text-ink">SHA-256 校验值：</span><span className="block break-all font-mono">{windowsPkg.sha256}</span></div>
                  <CopyButton text={windowsPkg.sha256} label="复制" />
                </div>
              </div>
            )}
          </section>
        </div>

        <div className="flex flex-col gap-3 rounded-2xl border border-border bg-white/80 px-5 py-4 text-xs leading-6 text-muted-foreground sm:flex-row sm:items-center sm:justify-between">
          <p className="flex items-start gap-2"><ShieldCheck className="mt-0.5 size-4 shrink-0 text-primary" />安全提示：安装包仅在你自己的服务器与员工浏览器之间传输，请确认下载地址是你信任的局域网或公司域名地址。App 内登录同样受服务端角色权限与防重复发票校验约束。</p>
          <Button type="button" variant="outline" onClick={loadPackages} disabled={loading} className={cn('h-10 shrink-0 bg-white')}><RefreshCw className={cn('size-4', loading && 'animate-spin')} />刷新版本</Button>
        </div>

        <PwaInstallCard />

        <p className="flex items-center justify-center gap-1.5 pb-4 text-center text-xs text-muted-foreground"><CheckCircle2 className="size-3.5 text-primary" />安装包版本更新后，下载页会自动显示最新构建大小与校验值</p>
      </main>
    </div>
  )
}
