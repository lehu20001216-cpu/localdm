import type { PcContext, PcEnvelope, PcTransport } from './webview2-adapter'

const LOOPBACK_HOSTS = new Set(['127.0.0.1', 'localhost', '[::1]'])

export interface DevBridgeSession {
  readonly transport: PcTransport
  readonly context: PcContext
  readonly mode: 'shell' | 'library'
  dispose(): void
}

function isLoopbackUrl(raw: string, allowedProtocols: readonly string[]): URL | null {
  try {
    const parsed = new URL(raw)
    if (!allowedProtocols.includes(parsed.protocol)) return null
    if (!LOOPBACK_HOSTS.has(parsed.hostname.toLowerCase())) return null
    if (parsed.username || parsed.password) return null
    return parsed
  } catch {
    return null
  }
}

export function isWebView2DevHost(): boolean {
  if (!import.meta.env.DEV || typeof window === 'undefined') return false
  const win = window as unknown as {
    chrome?: { webview?: unknown }
    __paletaleContext?: unknown
  }
  return Boolean(win.chrome?.webview && win.__paletaleContext)
}

export function resolveDevBridgeUrl(): string | null {
  if (!import.meta.env.DEV || typeof window === 'undefined') return null
  if (!LOOPBACK_HOSTS.has(window.location.hostname.toLowerCase())) return null
  const params = new URLSearchParams(window.location.search)
  const fromQuery = params.get('pcBridge')?.trim()
  const fromEnv = (import.meta.env.VITE_PC_WS_BRIDGE as string | undefined)?.trim()
  const candidate = fromQuery || fromEnv
  if (!candidate) return null
  const parsed = isLoopbackUrl(candidate, ['ws:'])
  return parsed ? parsed.toString() : null
}

export function connectDevWebSocketBridge(wsUrl: string): Promise<DevBridgeSession> {
  const validated = isLoopbackUrl(wsUrl, ['ws:'])
  if (!validated) {
    return Promise.reject(new Error('invalid-loopback-ws-url'))
  }

  return new Promise((resolve, reject) => {
    const ws = new WebSocket(validated.toString())
    const listeners = new Set<(data: unknown) => void>()
    let settled = false
    let closed = false

    const timeout = setTimeout(() => {
      if (settled) return
      settled = true
      try {
        ws.close()
      } catch {
        // ignore
      }
      reject(new Error('bridge-hello-timeout'))
    }, 8000)

    const transport: PcTransport = {
      send(message: PcEnvelope) {
        if (closed || ws.readyState !== WebSocket.OPEN) {
          throw new Error('ws-bridge-not-open')
        }
        ws.send(JSON.stringify(message))
      },
      subscribe(listener: (data: unknown) => void) {
        listeners.add(listener)
        return () => {
          listeners.delete(listener)
        }
      },
    }

    ws.addEventListener('message', (event) => {
      let parsed: unknown
      try {
        parsed = JSON.parse(String(event.data))
      } catch {
        return
      }
      if (!settled && typeof parsed === 'object' && parsed !== null) {
        const msg = parsed as Record<string, unknown>
        if (msg.kind === 'bridge-hello' && typeof msg.epoch === 'string' && typeof msg.revision === 'number') {
          settled = true
          clearTimeout(timeout)
          const mode = msg.mode === 'library' ? 'library' : 'shell'
          resolve({
            transport,
            context: { epoch: msg.epoch, revision: msg.revision },
            mode,
            dispose() {
              closed = true
              listeners.clear()
              if (ws.readyState === WebSocket.OPEN || ws.readyState === WebSocket.CONNECTING) {
                ws.close()
              }
            },
          })
          return
        }
      }
      listeners.forEach((listener) => listener(parsed))
    })

    ws.addEventListener('error', () => {
      if (!settled) {
        settled = true
        clearTimeout(timeout)
        reject(new Error('ws-bridge-connection-error'))
      }
    })

    ws.addEventListener('close', () => {
      closed = true
      if (!settled) {
        settled = true
        clearTimeout(timeout)
        reject(new Error('ws-bridge-closed'))
      }
    })
  })
}
