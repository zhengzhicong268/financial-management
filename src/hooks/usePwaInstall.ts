import { useSyncExternalStore } from 'react'

interface BeforeInstallPromptEvent extends Event {
  prompt: () => Promise<void>
  userChoice: Promise<{ outcome: 'accepted' | 'dismissed'; platform: string }>
}

export interface PwaInstallState {
  canPrompt: boolean
  installed: boolean
  isStandalone: boolean
  isIos: boolean
  isSecureContext: boolean
}

let deferredPrompt: BeforeInstallPromptEvent | null = null
let listenersBound = false
const subscribers = new Set<() => void>()

function isStandaloneMode(): boolean {
  if (typeof window === 'undefined') return false
  return window.matchMedia?.('(display-mode: standalone)').matches || (navigator as Navigator & { standalone?: boolean }).standalone === true
}

let snapshot: PwaInstallState | null = null

function getSnapshot(): PwaInstallState {
  if (!snapshot) {
    const ua = typeof navigator !== 'undefined' ? navigator.userAgent : ''
    const platform = typeof navigator !== 'undefined' ? navigator.platform : ''
    const maxTouchPoints = typeof navigator !== 'undefined' ? navigator.maxTouchPoints : 0
    const standalone = isStandaloneMode()
    snapshot = {
      canPrompt: Boolean(deferredPrompt),
      installed: standalone,
      isStandalone: standalone,
      isIos: /iphone|ipad|ipod/i.test(ua) || (platform === 'MacIntel' && maxTouchPoints > 1),
      isSecureContext: typeof window !== 'undefined' ? window.isSecureContext : true,
    }
  }
  return snapshot
}

function notify(): void {
  snapshot = null
  subscribers.forEach((listener) => listener())
}

function bindGlobalListeners(): void {
  if (listenersBound || typeof window === 'undefined') return
  listenersBound = true
  window.addEventListener('beforeinstallprompt', (event) => {
    event.preventDefault()
    deferredPrompt = event as BeforeInstallPromptEvent
    notify()
  })
  window.addEventListener('appinstalled', () => {
    deferredPrompt = null
    notify()
  })
  window.matchMedia?.('(display-mode: standalone)').addEventListener?.('change', notify)
}

function subscribe(listener: () => void): () => void {
  bindGlobalListeners()
  subscribers.add(listener)
  return () => {
    subscribers.delete(listener)
  }
}

export function usePwaInstall() {
  const state = useSyncExternalStore(subscribe, getSnapshot, getSnapshot)

  const promptNativeInstall = async (): Promise<'accepted' | 'dismissed' | 'unavailable'> => {
    if (!deferredPrompt) return 'unavailable'
    const current = deferredPrompt
    deferredPrompt = null
    notify()
    try {
      await current.prompt()
      const choice = await current.userChoice
      if (choice.outcome === 'accepted') deferredPrompt = null
      return choice.outcome
    } catch {
      return 'unavailable'
    }
  }

  return { ...state, promptNativeInstall }
}
