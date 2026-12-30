import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { Download, Sparkles, X } from 'lucide-react'
import { toast } from 'sonner'
import { apiRequest } from '@/lib/api'
import { detectNativeClientInfo } from '@/lib/client-runtime'

interface RemotePackage {
  version: string
  buildId?: string
  downloadName: string
  size: number
  builtAt: string
}

interface PackagesPayload {
  packages: Record<'android' | 'windows', RemotePackage | null>
}

const DISMISS_KEY = 'mingxi-dismissed-client-build'

function readDismissed(): string {
  try {
    return localStorage.getItem(DISMISS_KEY) || ''
  } catch {
    return ''
  }
}

export default function ClientUpdateBanner() {
  const client = useMemo(() => detectNativeClientInfo({
    userAgent: navigator.userAgent,
    desktopClientInfo: (window as unknown as { mingxiDesktop?: { clientInfo?: unknown } }).mingxiDesktop?.clientInfo,
  }), [])
  const [available, setAvailable] = useState<RemotePackage | null>(null)
  const [dismissedKey, setDismissedKey] = useState(readDismissed)
  const lastCheckRef = useRef(0)

  const checkNow = useCallback((manual: boolean, minIntervalMs = 0) => {
    const now = Date.now()
    if (now - lastCheckRef.current < minIntervalMs) return
    lastCheckRef.current = now
    apiRequest<PackagesPayload>('/downloads/packages')
      .then((data) => {
        if (!client) {
          if (manual) toast.info('浏览器网页版刷新后自动使用最新代码；原生 App 或电脑安装包支持安装包更新检测')
          return
        }
        const entry = data.packages[client.platform]
        if (!entry) {
          if (manual) toast.warning('服务器暂未提供该平台的安装包')
          return
        }
        const remoteId = entry.buildId || entry.version
        const hasUpdate = remoteId !== client.buildId
        setAvailable(hasUpdate ? entry : null)
        if (manual && hasUpdate) {
          setDismissedKey('')
          try { localStorage.removeItem(DISMISS_KEY) } catch { /* ignore */ }
        }
        if (manual && !hasUpdate) toast.success(`当前客户端已是最新版本（构建 ${client.buildId}）`)
      })
      .catch(() => {
        if (manual) toast.error('检查更新失败，请确认已连接公司服务器')
      })
  }, [client])

  useEffect(() => {
    const onManualCheck = () => checkNow(true)
    window.addEventListener('mingxi:check-client-update', onManualCheck)
    if (!client) return () => window.removeEventListener('mingxi:check-client-update', onManualCheck)

    const timer = setTimeout(() => checkNow(false), 2500)
    const interval = setInterval(() => checkNow(false, 4 * 60 * 1000), 5 * 60 * 1000)
    const onFocus = () => checkNow(false, 60 * 1000)
    window.addEventListener('focus', onFocus)
    return () => {
      clearTimeout(timer)
      clearInterval(interval)
      window.removeEventListener('mingxi:check-client-update', onManualCheck)
      window.removeEventListener('focus', onFocus)
    }
  }, [client, checkNow])

  if (!client || !available) return null

  const remoteId = available.buildId || available.version
  const itemKey = `${client.platform}:${remoteId}`
  if (dismissedKey === itemKey) return null

  const dismiss = () => {
    try {
      localStorage.setItem(DISMISS_KEY, itemKey)
    } catch {
      // ignore storage restrictions
    }
    setDismissedKey(itemKey)
  }

  const downloadUrl = `/api/v1/downloads/${client.platform}`
  const downloadViaDesktop = (event: React.MouseEvent) => {
    const bridge = (window as unknown as { mingxiDesktop?: { downloadInstaller?: () => Promise<{ ok: boolean }> } }).mingxiDesktop
    if (client.platform === 'windows' && bridge?.downloadInstaller) {
      event.preventDefault()
      bridge.downloadInstaller().then((res) => {
        if (res?.ok) toast.success('已开始下载新版安装包，完成后会弹出安装提示')
        else toast.error('调起下载失败，请前往下载中心手动下载')
      }).catch(() => toast.error('调起下载失败，请前往下载中心手动下载'))
    } else {
      toast.success('正在下载新版安装包，下载完成后请运行安装')
    }
  }

  return (
    <aside role="status" aria-label="客户端更新提示" className="fixed right-4 top-24 z-30 w-[min(92vw,370px)] rounded-2xl border border-[#b8d8c2] bg-white p-4 shadow-xl">
      <div className="flex items-center justify-between gap-3">
        <div className="flex items-center gap-2 text-sm font-semibold text-primary"><Sparkles className="size-4" />发现新版客户端安装包</div>
        <button type="button" onClick={dismiss} aria-label="关闭更新提醒" className="flex size-8 cursor-pointer items-center justify-center rounded-lg text-muted-foreground hover:bg-accent hover:text-ink"><X className="size-4" /></button>
      </div>
      <p className="mt-2 text-xs leading-6 text-muted-foreground">
        服务器最新安装包为 <span className="font-semibold text-ink">v{available.version}</span>（构建 <span className="font-mono">{remoteId}</span>），你当前客户端构建为 <span className="font-mono">{client.buildId}</span>。
      </p>
      <p className="mt-1 text-xs leading-5 text-muted-foreground">下载后覆盖安装即可升级，服务器地址与账号配置都会保留。</p>
      <div className="mt-3 flex flex-wrap items-center gap-2">
        <a href={downloadUrl} download={available.downloadName} onClick={downloadViaDesktop} className="inline-flex min-h-10 flex-1 items-center justify-center gap-1.5 rounded-lg bg-primary px-3 text-xs font-semibold text-white transition-colors hover:bg-[#125336]"><Download className="size-3.5" />下载新版安装包</a>
        <button type="button" onClick={dismiss} className="min-h-10 cursor-pointer rounded-lg px-2.5 text-xs font-medium text-muted-foreground hover:bg-accent hover:text-ink">忽略此版本</button>
      </div>
    </aside>
  )
}
