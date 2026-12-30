export interface NativeClientInfo {
  platform: 'android' | 'windows'
  buildId: string
  version?: string
}

export function detectNativeClientInfo(input: { userAgent: string; desktopClientInfo?: unknown }): NativeClientInfo | null {
  const desktop = input.desktopClientInfo as { platform?: string; buildId?: string; version?: string } | undefined
  if (desktop && desktop.platform === 'windows' && typeof desktop.buildId === 'string' && desktop.buildId.trim()) {
    return { platform: 'windows', buildId: desktop.buildId, version: desktop.version }
  }
  const match = /MingxiClient-android\/([a-zA-Z0-9.]+)/.exec(input.userAgent || '')
  if (match) return { platform: 'android', buildId: match[1] }
  return null
}
