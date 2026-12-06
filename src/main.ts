import { App } from './app/app'
import { createHost } from './app/host'

declare global {
  interface Window {
    /** Hooks the macOS shell calls from its menu bar. */
    gaji?: { newDoc(): Promise<void>; reload(): Promise<void>; openDoc(id: string): Promise<void>; flush(): Promise<void>; undo(): void; redo(): void }
  }
}

const host = createHost()
document.documentElement.classList.toggle('native', host.native)
const app = new App(document.getElementById('app')!, host)
window.gaji = {
  newDoc: () => app.newDoc(),
  reload: () => app.reload(),
  openDoc: (id) => app.openDoc(id),
  flush: () => app.flush(),
  undo: () => app.undo(),
  redo: () => app.redo(),
}
void app.start()
