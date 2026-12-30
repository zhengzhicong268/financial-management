import { useState } from 'react'
import { CheckCircle2, Download, MoreVertical, Share, Smartphone } from 'lucide-react'
import { toast } from 'sonner'
import { Button } from '@/components/ui/button'
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { usePwaInstall } from '@/hooks/usePwaInstall'
import { cn } from '@/lib/utils'

function InstallGuideBody({ canPrompt, onNativeInstall, installing, isSecureContext }: {
  canPrompt: boolean
  onNativeInstall: () => void
  installing: boolean
  isSecureContext: boolean
}) {
  return (
    <div className="space-y-4 text-sm leading-6 text-ink">
      {!isSecureContext && (
        <div role="alert" className="rounded-xl border border-amber-200 bg-amber-50 px-4 py-3 text-xs leading-5 text-amber-900">
          当前地址不是安全 HTTPS 连接，浏览器不会提供安装应用与离线缓存能力。手机请改用局域网 HTTPS 地址（例如 https://电脑IP:3443）访问后再安装。
        </div>
      )}
      {canPrompt && (
        <Button type="button" onClick={onNativeInstall} disabled={installing} className="h-11 w-full">
          <Download />{installing ? '正在调起系统安装…' : '直接安装到当前设备'}
        </Button>
      )}
      <div className="rounded-xl border border-border bg-[#f7faf8] p-4">
        <div className="flex items-center gap-2 font-semibold text-ink"><Smartphone className="size-4 text-primary" />iPhone / iPad（Safari）</div>
        <ol className="mt-3 list-decimal space-y-2 pl-5 text-xs leading-5 text-muted-foreground">
          <li>使用 <span className="font-medium text-ink">Safari</span> 打开系统地址（局域网内推荐 https://电脑IP:3443）。自签名证书首次打开时，点「显示详细信息 → 访问此网站」。</li>
          <li className="flex flex-wrap items-center gap-1">点击浏览器底部工具栏的<span className="inline-flex items-center gap-1 rounded bg-white px-1.5 py-0.5 text-ink"><Share className="size-3.5" />分享</span>按钮（iPad 在右上角）。</li>
          <li>在分享菜单中向下滑，选择<span className="font-medium text-ink">「添加到主屏幕」</span>（部分系统折叠在「更多」里）。</li>
          <li>确认名称「明晰财务」，点右上角「添加」。之后点桌面图标即可像独立 App 一样打开。</li>
        </ol>
      </div>
      <div className="rounded-xl border border-border bg-[#f7faf8] p-4">
        <div className="flex items-center gap-2 font-semibold text-ink"><Smartphone className="size-4 text-primary" />安卓手机（Chrome / Edge）</div>
        <ol className="mt-3 list-decimal space-y-2 pl-5 text-xs leading-5 text-muted-foreground">
          <li>用 Chrome 打开系统地址（https://局域网地址:3443）。若提示证书风险，选择「高级 → 继续前往」。</li>
          <li className="flex flex-wrap items-center gap-1">点击浏览器右上角菜单 <span className="inline-flex items-center rounded bg-white px-1.5 py-0.5 text-ink"><MoreVertical className="size-3.5" /></span> 按钮。</li>
          <li>选择<span className="font-medium text-ink">「安装应用」</span>或<span className="font-medium text-ink">「添加到主屏幕」</span>，确认安装。</li>
          <li>桌面出现「明晰财务」图标后，点开即可拍照上传发票。</li>
        </ol>
      </div>
      <p className="text-xs leading-5 text-muted-foreground">安装后发票识别、拍照上传和审批仍需联网连接服务器；应用外壳可离线秒开，财务数据不会被离线缓存。</p>
      <p className="text-xs leading-5 text-muted-foreground">提示：使用自签名 HTTPS 证书时，若只在浏览器警告页点了「继续前往」而未把手机根证书（CA）安装为受信任证书，部分浏览器只允许添加桌面网页图标，不开放一键安装与离线缓存；按提示安装 CA 后即可完整使用 PWA 能力。</p>
    </div>
  )
}

export function PwaInstallCard() {
  const { canPrompt, installed, isIos, isSecureContext, promptNativeInstall } = usePwaInstall()
  const [guideOpen, setGuideOpen] = useState(false)
  const [installing, setInstalling] = useState(false)

  const handleNativeInstall = async () => {
    setInstalling(true)
    try {
      const outcome = await promptNativeInstall()
      if (outcome === 'accepted') {
        toast.success('已开始安装「明晰财务」，稍候即可在桌面找到图标')
        setGuideOpen(false)
      } else if (outcome === 'dismissed') {
        toast.info('已取消安装，你也可以按下方手动步骤添加到主屏幕')
        setGuideOpen(true)
      } else {
        setGuideOpen(true)
      }
    } finally {
      setInstalling(false)
    }
  }

  return (
    <section className="rounded-2xl border border-border bg-[#fcfdfc] p-5 md:p-6">
      <div className="flex items-center justify-between gap-3">
        <div className="flex items-center gap-3">
          <span className="flex size-10 items-center justify-center rounded-xl bg-[#e5efe8] text-primary"><Smartphone className="size-5" /></span>
          <div>
            <h2 className="font-display text-lg font-semibold text-ink">安装到手机主屏幕</h2>
            <p className="mt-1 text-xs text-muted-foreground">添加到桌面后全屏打开，拍照报销像原生 App 一样顺手</p>
          </div>
        </div>
        {installed && <span className="inline-flex items-center gap-1 rounded-full bg-[#eaf5ee] px-2.5 py-1 text-xs font-medium text-primary"><CheckCircle2 className="size-3.5" />已安装</span>}
      </div>
      <div className="mt-5 flex flex-col gap-3 rounded-xl bg-[#f5f7f6] p-4 text-xs leading-5 text-muted-foreground">
        <p>{isIos ? 'iPhone 上请用 Safari 打开本系统，通过「分享 → 添加到主屏幕」即可放到桌面。' : '支持安卓 Chrome 一键安装，iPhone 可通过 Safari 分享菜单添加；局域网使用请先连到与公司服务器同一个 Wi-Fi。'}</p>
        <div className="flex flex-wrap gap-2">
          {installed ? (
            <Button type="button" variant="outline" disabled className="h-10 bg-white"><CheckCircle2 />当前已是应用模式</Button>
          ) : canPrompt ? (
            <>
              <Button type="button" onClick={() => void handleNativeInstall()} disabled={installing} className="h-10"><Download />{installing ? '安装中…' : '一键安装到设备'}</Button>
              <Button type="button" variant="outline" onClick={() => setGuideOpen(true)} className="h-10 bg-white">手动安装说明</Button>
            </>
          ) : (
            <Button type="button" onClick={() => setGuideOpen(true)} className="h-10"><Smartphone />查看添加主屏幕步骤</Button>
          )}
        </div>
      </div>
      <Dialog open={guideOpen} onOpenChange={setGuideOpen}>
        <DialogContent className="max-h-[90dvh] overflow-y-auto sm:max-w-lg">
          <DialogHeader>
            <DialogTitle>把「明晰财务」装到手机桌面</DialogTitle>
            <DialogDescription>无需下载应用商店安装包，直接由当前系统网址生成桌面图标。</DialogDescription>
          </DialogHeader>
          <InstallGuideBody canPrompt={canPrompt} onNativeInstall={() => void handleNativeInstall()} installing={installing} isSecureContext={isSecureContext} />
        </DialogContent>
      </Dialog>
    </section>
  )
}

export function PwaInstallNavButton() {
  const { canPrompt, isStandalone, isSecureContext, promptNativeInstall } = usePwaInstall()
  const [guideOpen, setGuideOpen] = useState(false)
  const [installing, setInstalling] = useState(false)

  if (isStandalone) return null

  const handleClick = async () => {
    if (!canPrompt) {
      setGuideOpen(true)
      return
    }
    setInstalling(true)
    try {
      const outcome = await promptNativeInstall()
      if (outcome === 'accepted') toast.success('已开始安装「明晰财务」')
      else setGuideOpen(true)
    } finally {
      setInstalling(false)
    }
  }

  return (
    <div className="mb-3">
      <button type="button" onClick={() => void handleClick()} disabled={installing} className={cn('flex min-h-11 w-full cursor-pointer items-center justify-center gap-2 rounded-xl border border-white/10 bg-white/[0.06] px-3 text-xs font-medium text-[#d9e7de] transition-colors hover:bg-white/10 hover:text-white focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#b7dfc5] disabled:opacity-60')}>
        <Smartphone className="size-4 shrink-0" />{installing ? '正在安装…' : '安装到手机主屏幕'}
      </button>
      <Dialog open={guideOpen} onOpenChange={setGuideOpen}>
        <DialogContent className="max-h-[90dvh] overflow-y-auto sm:max-w-lg">
          <DialogHeader>
            <DialogTitle>把「明晰财务」装到手机桌面</DialogTitle>
            <DialogDescription>安装后在桌面点开即可全屏使用，适合日常拍发票报销。</DialogDescription>
          </DialogHeader>
          <InstallGuideBody canPrompt={canPrompt} onNativeInstall={() => void handleClick()} installing={installing} isSecureContext={isSecureContext} />
        </DialogContent>
      </Dialog>
    </div>
  )
}
