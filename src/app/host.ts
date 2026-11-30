export interface DocMeta {
  id: string
  title: string
  modified: number
}

/**
 * Where documents live. The mind map view never touches storage directly, so
 * the same view can sit on top of localStorage, the macOS app's folder of
 * Markdown files, or an Obsidian vault.
 */
export interface Host {
  readonly native: boolean
  list(): Promise<DocMeta[]>
  read(id: string): Promise<string>
  /** Saves a document and returns its id, which may change when the title does. */
  write(id: string | null, markdown: string, title: string): Promise<string>
  remove(id: string): Promise<void>
  /** Opens a web address or an `obsidian://` link outside the app. */
  openExternal(url: string): void
}

interface NativeBridge {
  postMessage(message: unknown): Promise<unknown>
}

declare global {
  interface Window {
    webkit?: { messageHandlers?: { gaji?: NativeBridge } }
  }
}

class NativeHost implements Host {
  readonly native = true
  constructor(private bridge: NativeBridge) {}
  list() {
    return this.bridge.postMessage({ op: 'list' }) as Promise<DocMeta[]>
  }
  read(id: string) {
    return this.bridge.postMessage({ op: 'read', id }) as Promise<string>
  }
  write(id: string | null, markdown: string, title: string) {
    return this.bridge.postMessage({ op: 'write', id: id ?? '', markdown, title }) as Promise<string>
  }
  async remove(id: string) {
    await this.bridge.postMessage({ op: 'remove', id })
  }
  openExternal(url: string) {
    void this.bridge.postMessage({ op: 'openURL', url })
  }
}

const DOC = 'gaji:doc:'
const MOD = 'gaji:mod:'

class BrowserHost implements Host {
  readonly native = false
  async list() {
    const out: DocMeta[] = []
    for (let i = 0; i < localStorage.length; i++) {
      const key = localStorage.key(i)
      if (!key?.startsWith(DOC)) continue
      const id = key.slice(DOC.length)
      const title = /^# (.*)$/m.exec(localStorage.getItem(key) ?? '')?.[1]?.trim() ?? ''
      out.push({ id, title, modified: Number(localStorage.getItem(MOD + id)) || 0 })
    }
    return out
  }
  async read(id: string) {
    return localStorage.getItem(DOC + id) ?? ''
  }
  async write(id: string | null, markdown: string) {
    const key = id ?? `m${Date.now().toString(36)}`
    localStorage.setItem(DOC + key, markdown)
    localStorage.setItem(MOD + key, String(Date.now()))
    return key
  }
  async remove(id: string) {
    localStorage.removeItem(DOC + id)
    localStorage.removeItem(MOD + id)
  }
  openExternal(url: string) {
    window.open(url, '_blank', 'noopener')
  }
}

export function createHost(): Host {
  const bridge = window.webkit?.messageHandlers?.gaji
  return bridge ? new NativeHost(bridge) : new BrowserHost()
}
