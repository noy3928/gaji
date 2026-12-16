import './app.css'
import { MindMapView } from '../view/mindmap'
import type { Link } from '../core/links'
import type { LayoutMode } from '../core/layout'
import type { DocMeta, Host } from './host'

const WELCOME = `---
mindmap: true
---

# 가지

- 생각을 꺼내기
	- Tab — 하위 가지
	- Enter — 옆 가지
	- 그냥 타이핑하면 바로 고쳐 쓰기
- 옮기기
	- 방향키로 이동
	- 가지를 끌어 다른 가지에 놓기
	- ⌥↑ ⌥↓ 순서 바꾸기
- 정리하기
	- ⌘/ 접기와 펼치기
	- [ ] ⌘L 할 일 체크
	- ⌫ 지우기
	- ⌘Z 되돌리기
- 보기
	- 두 손가락으로 이동, 꼬집어 확대
	- ⌘0 전체 보기
- 어디서나 열리는 파일
	- 마크다운 개요로 저장
	- 옵시디언에서 그대로 읽힘
`

const SHORTCUTS: [string, string][] = [
  ['Tab', '하위 가지'],
  ['Enter', '옆 가지'],
  ['Space', '고쳐 쓰기'],
  ['← ↑ ↓ →', '이동'],
  ['⌥ ↑ ↓', '순서 바꾸기'],
  ['⌘ /', '접기 · 펼치기'],
  ['⌘ K', '다른 노드와 잇기'],
  ['⌘ J', '코멘트'],
  ['⇧ ⌘ H', '하이라이트'],
  ['⌘ L', '할 일 체크'],
  ['[[이름]]', '링크'],
  ['⌘ Enter', '링크 열기'],
  ['⌫', '지우기'],
  ['⇧ 클릭 · ⇧ 드래그', '여러 개 선택'],
  ['⇧ ⌘ C', '흐름째 복사'],
  ['⌘ Z', '되돌리기'],
  ['⌘ 0', '전체 보기'],
]

const h = <K extends keyof HTMLElementTagNameMap>(tag: K, className = '', text = '') => {
  const el = document.createElement(tag)
  if (className) el.className = className
  if (text) el.textContent = text
  return el
}

export class App {
  private view: MindMapView
  private docId: string | null = null
  private pending: { markdown: string; title: string } | null = null
  private saveTimer = 0
  private saving: Promise<void> = Promise.resolve()

  private titleButton = h('button', 'ga-title')
  private titleText = h('span', 'ga-title-text')
  private library = h('div', 'ga-panel ga-library')
  private help = h('div', 'ga-panel ga-help')
  private zoomButton = h('button', 'ga-chip')
  /** Switches the note between the mind map, a top-down logic tree and a vertical stem. */
  private layoutButtons = new Map<LayoutMode, HTMLButtonElement>()

  constructor(
    private mount: HTMLElement,
    private host: Host,
  ) {
    mount.classList.add('ga')
    this.view = new MindMapView(mount, {
      // The app lists a folder's mind maps by this property.
      marker: true,
      onChange: (markdown, title) => this.changed(markdown, title),
      onOpenLink: (link) => void this.follow(link),
      // "이어 보기": another mind map of the folder, shown under its link.
      loadNote: async (target) => {
        const name = target.split('#')[0].trim()
        const docs = await this.host.list()
        const doc = docs.find((d) => d.id === name) ?? docs.find((d) => d.title === name)
        return doc ? { key: doc.id, self: doc.id === this.docId, markdown: await this.host.read(doc.id) } : null
      },
      // `[[` offers the other mind maps in the folder.
      suggestLinks: async (query) => {
        const q = query.trim().toLowerCase()
        const docs = await this.host.list()
        return docs
          .filter((d) => d.id !== this.docId && (d.title || d.id).toLowerCase().includes(q))
          .sort((a, b) => b.modified - a.modified)
          .map((d) => ({ title: d.title || d.id, link: d.id }))
      },
    })
    this.buildChrome()

    window.addEventListener('pagehide', () => void this.flush())
    document.addEventListener('visibilitychange', () => document.hidden && void this.flush())
    document.addEventListener('keydown', (e) => {
      if (e.key === 'Escape') this.closePanels()
    })
    document.addEventListener('pointerdown', (e) => {
      if (!(e.target as HTMLElement).closest('.ga-panel, .ga-title, .ga-chip')) this.closePanels(false)
    })
  }

  async start() {
    const wanted = await this.host.launchDoc()
    const docs = await this.host.list()
    if (wanted && docs.some((d) => d.id === wanted)) {
      await this.open(wanted)
    } else if (docs.length) {
      await this.open(docs.sort((a, b) => b.modified - a.modified)[0].id)
    } else {
      this.docId = await this.host.write(null, WELCOME, '가지')
      this.show(WELCOME)
    }
  }

  // ── documents ──

  async open(id: string) {
    await this.flush()
    this.docId = id
    this.show(await this.host.read(id))
  }

  /** A wiki link to another mind map opens here; any other note opens in Obsidian. */
  private async follow(link: Link) {
    if (link.kind === 'url') return this.host.openExternal(link.target)
    await this.flush()
    const name = link.target.split('#')[0].trim()
    const docs = await this.host.list()
    const doc = docs.find((d) => d.id === name) ?? docs.find((d) => d.title === name)
    if (doc) {
      if (doc.id !== this.docId) await this.open(doc.id)
      return
    }
    this.host.openExternal(`obsidian://open?file=${encodeURIComponent(link.target)}`)
  }

  async newDoc() {
    await this.flush()
    this.closePanels(false)
    this.docId = null
    this.show('# \n')
    this.view.editRoot()
  }

  /** Shows a document the native app just pointed its folder at (File → Open, Finder, the Dock). */
  async openDoc(id: string) {
    window.clearTimeout(this.saveTimer)
    this.pending = null
    this.closePanels(false)
    this.docId = id
    this.show(await this.host.read(id))
    this.view.focus()
  }

  /** Re-read storage, e.g. after the native app switched folders. */
  async reload() {
    this.pending = null
    this.docId = null
    await this.start()
  }

  undo() {
    this.view.undo()
  }

  redo() {
    this.view.redo()
  }

  flush(): Promise<void> {
    window.clearTimeout(this.saveTimer)
    const job = this.pending
    if (!job) return this.saving
    this.pending = null
    this.saving = this.saving
      .then(async () => {
        this.docId = await this.host.write(this.docId, job.markdown, job.title)
      })
      .catch((err) => console.error('save failed', err))
    return this.saving
  }

  private show(markdown: string) {
    // A note without a `# Title` shows its file name in the centre.
    this.view.setMarkdown(markdown, this.docId ?? '')
    this.setTitle(this.view.title)
    this.markLayout()
    this.updateZoom()
  }

  private changed(markdown: string, title: string) {
    this.setTitle(title)
    // Undo can switch the layout back, so the buttons follow every change.
    this.markLayout()
    this.pending = { markdown, title }
    window.clearTimeout(this.saveTimer)
    this.saveTimer = window.setTimeout(() => void this.flush(), 350)
  }

  private setTitle(title: string) {
    this.titleText.textContent = title || '제목 없음'
    document.title = title || '가지'
  }

  // ── chrome ──

  private markLayout() {
    for (const [mode, button] of this.layoutButtons) button.setAttribute('aria-pressed', String(mode === this.view.layout))
  }

  private buildChrome() {
    this.titleButton.append(this.titleText, h('span', 'ga-chevron'))
    this.titleButton.addEventListener('click', () => void this.toggleLibrary())

    const corner = h('div', 'ga-corner')
    this.zoomButton.title = '전체 보기 (⌘0)'
    this.zoomButton.addEventListener('click', () => {
      this.view.fit()
      this.updateZoom()
      this.view.focus()
    })
    const helpButton = h('button', 'ga-chip ga-chip-square', '?')
    helpButton.title = '단축키'
    helpButton.addEventListener('click', () => {
      const open = !this.help.classList.contains('open')
      this.closePanels(false)
      this.help.classList.toggle('open', open)
    })
    const layouts: [LayoutMode, string][] = [['map', '맵'], ['tree', '트리'], ['trunk', '줄기']]
    const group = h('div', 'ga-segment')
    for (const [mode, label] of layouts) {
      const button = h('button', 'ga-chip', label)
      button.addEventListener('click', () => {
        this.view.setLayout(mode)
        this.markLayout()
        this.updateZoom()
        this.view.focus()
      })
      this.layoutButtons.set(mode, button)
      group.append(button)
    }
    this.markLayout()
    corner.append(group, this.zoomButton, helpButton)

    for (const [keys, label] of SHORTCUTS) {
      const row = h('div', 'ga-help-row')
      row.append(h('span', 'ga-help-label', label), h('kbd', '', keys))
      this.help.append(row)
    }

    this.mount.append(this.titleButton, this.library, corner, this.help)
    this.mount.addEventListener('wheel', () => this.updateZoom(), { passive: true })
    this.mount.addEventListener('keyup', () => this.updateZoom())
    this.mount.addEventListener('gesturechange', () => this.updateZoom())
  }

  private updateZoom() {
    this.zoomButton.textContent = `${Math.round(this.view.scale * 100)}%`
  }

  private closePanels(refocus = true) {
    const wasOpen = this.library.classList.contains('open') || this.help.classList.contains('open')
    this.library.classList.remove('open')
    this.help.classList.remove('open')
    this.titleButton.classList.remove('open')
    if (wasOpen && refocus) this.view.focus()
  }

  private async toggleLibrary() {
    if (this.library.classList.contains('open')) return this.closePanels()
    this.closePanels(false)
    await this.flush()
    this.renderLibrary(await this.host.list())
    this.library.classList.add('open')
    this.titleButton.classList.add('open')
  }

  private async removeDoc(id: string) {
    const wasCurrent = id === this.docId
    if (wasCurrent) {
      window.clearTimeout(this.saveTimer)
      this.pending = null
    }
    await this.host.remove(id)
    if (wasCurrent) {
      this.docId = null
      await this.start()
    }
    this.renderLibrary(await this.host.list())
  }

  private renderLibrary(docs: DocMeta[]) {
    this.library.replaceChildren()
    const list = h('div', 'ga-list')
    for (const doc of docs.sort((a, b) => b.modified - a.modified)) {
      const row = h('div', 'ga-row')
      if (doc.id === this.docId) row.classList.add('current')
      const name = h('button', 'ga-row-name', doc.title || '제목 없음')
      name.addEventListener('click', () => {
        this.closePanels(false)
        void (doc.id !== this.docId ? this.open(doc.id) : Promise.resolve()).then(() => this.view.focus())
      })
      const remove = h('button', 'ga-row-remove', '삭제')
      remove.addEventListener('click', () => {
        // Two-step: the first press only arms the button.
        if (!remove.classList.contains('armed')) {
          remove.classList.add('armed')
          remove.textContent = this.host.native ? '휴지통으로' : '정말 삭제'
          return
        }
        void this.removeDoc(doc.id)
      })
      row.append(name, remove)
      list.append(row)
    }
    const create = h('button', 'ga-new', '새 마인드맵')
    create.addEventListener('click', () => void this.newDoc())
    this.library.append(list, create)
  }
}
