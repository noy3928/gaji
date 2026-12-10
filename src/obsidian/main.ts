import { MarkdownView, Menu, Plugin, prepareFuzzySearch, TextFileView, TFile, type WorkspaceLeaf } from 'obsidian'
import { MindMapView } from '../view/mindmap'
import './obsidian.css'
import { isMindmap } from './document'
import { strings } from './strings'

const t = strings()

const VIEW = 'gaji-mindmap'
/** Lucide icon for Gaji: a root with branches. (The fork icon is already taken by Mindmap NextGen.) */
const ICON = 'network'

class GajiView extends TextFileView {
  private map: MindMapView | null = null

  constructor(
    leaf: WorkspaceLeaf,
    private plugin: GajiPlugin,
  ) {
    super(leaf)
  }

  getViewType() {
    return VIEW
  }

  getDisplayText() {
    return this.file?.basename ?? t.name
  }

  getIcon() {
    return ICON
  }

  async onOpen() {
    this.contentEl.addClass('gaji-view')
    this.addAction('file-text', t.openAsMarkdown, () => void this.plugin.showAsMarkdown(this.leaf))
  }

  async onClose() {
    this.map?.destroy()
    this.map = null
  }

  getViewData() {
    return this.data
  }

  setViewData(data: string, clear: boolean) {
    const title = this.file?.basename ?? ''
    if (!this.map) {
      this.data = data
      this.map = new MindMapView(this.contentEl, {
        markdown: data,
        // A note without a `# Title` shows its file name in the centre; nothing is added to the note.
        fallbackTitle: title,
        strings: t,
        // Right-click and two-finger click open Obsidian's own menu.
        onNodeMenu: (items, event) => {
          const menu = new Menu()
          for (const item of items) {
            menu.addItem((m) => {
              m.setTitle(item.title).setIcon(item.icon).onClick(item.run)
              if (item.danger) m.setWarning(true)
            })
          }
          menu.showAtMouseEvent(event)
        },
        // `[[` offers the vault's notes, best matches first, linked the way Obsidian would link them.
        suggestLinks: (query) => {
          const source = this.file?.path ?? ''
          const match = prepareFuzzySearch(query.trim())
          const files = this.app.vault.getFiles().filter((f) => f.extension === 'md' || query.includes('.'))
          const scored = query.trim()
            ? files.map((f) => ({ f, r: match(f.path) })).filter((x) => x.r).sort((a, b) => b.r!.score - a.r!.score)
            : files.sort((a, b) => b.stat.mtime - a.stat.mtime).map((f) => ({ f, r: null }))
          return scored.slice(0, 8).map(({ f }) => ({
            title: f.extension === 'md' ? f.basename : f.name,
            detail: f.parent && !f.parent.isRoot() ? f.parent.path : undefined,
            link: this.app.metadataCache.fileToLinktext(f, source, true),
          }))
        },
        onChange: (next) => {
          this.data = next
          this.requestSave()
        },
        onOpenLink: (link) => {
          if (link.kind === 'url') window.open(link.target)
          else void this.app.workspace.openLinkText(link.target, this.file?.path ?? '', false)
        },
      })
      return
    }
    // Our own save coming back from disk must not reset the map (and its undo history).
    const unchanged = !clear && this.map.getMarkdown() === data
    this.data = data
    if (!unchanged) this.map.setMarkdown(data, title)
  }

  clear() {}
}

export default class GajiPlugin extends Plugin {
  /** Leaves where the user asked to see a mind map note as plain Markdown, by file path. */
  private asMarkdown = new WeakMap<WorkspaceLeaf, string>()
  /** Markdown views that already carry the "Open as mind map" header button. */
  private withButton = new WeakSet<MarkdownView>()

  async onload() {
    this.registerView(VIEW, (leaf) => new GajiView(leaf, this))

    this.addCommand({
      id: 'toggle',
      name: t.toggle,
      checkCallback: (checking) => {
        const leaf = this.app.workspace.getMostRecentLeaf()
        const view = leaf?.view
        if (!leaf || !(view instanceof GajiView || (view instanceof MarkdownView && view.file))) return false
        if (!checking) void (view instanceof GajiView ? this.showAsMarkdown(leaf) : this.showAsMap(leaf))
        return true
      },
    })

    this.addCommand({
      id: 'new',
      name: t.create,
      callback: () => void this.createMap(),
    })

    this.registerEvent(
      this.app.workspace.on('file-menu', (menu, file, _source, leaf) => {
        if (!(file instanceof TFile) || file.extension !== 'md') return
        menu.addItem((item) =>
          item
            .setTitle(t.openAsMap)
            .setIcon(ICON)
            .onClick(async () => {
              const target = leaf ?? this.app.workspace.getLeaf(false)
              this.asMarkdown.delete(target)
              await target.setViewState({ type: VIEW, state: { file: file.path }, active: true })
            }),
        )
      }),
    )

    // An "Open as mind map" button in the header of every Markdown note.
    const addButtons = () =>
      this.app.workspace.iterateAllLeaves((leaf) => {
        const view = leaf.view
        if (!(view instanceof MarkdownView) || this.withButton.has(view)) return
        this.withButton.add(view)
        const button = view.addAction(ICON, t.openAsMap, () => void this.showAsMap(view.leaf))
        this.register(() => button.remove())
      })
    this.registerEvent(this.app.workspace.on('layout-change', addButtons))
    this.app.workspace.onLayoutReady(addButtons)

    // Notes marked `mindmap: true` open as a map by themselves.
    this.registerEvent(this.app.workspace.on('active-leaf-change', (leaf) => void this.autoOpen(leaf)))
    this.registerEvent(this.app.workspace.on('file-open', () => void this.autoOpen(this.app.workspace.getMostRecentLeaf())))
    this.app.workspace.onLayoutReady(() => void this.autoOpen(this.app.workspace.getMostRecentLeaf()))
  }

  async showAsMarkdown(leaf: WorkspaceLeaf) {
    const file = leaf.view instanceof GajiView ? leaf.view.file : null
    if (!file) return
    this.asMarkdown.set(leaf, file.path)
    await leaf.setViewState({ type: 'markdown', state: { file: file.path }, active: true })
  }

  private async showAsMap(leaf: WorkspaceLeaf) {
    const file = leaf.view instanceof MarkdownView ? leaf.view.file : null
    if (!file) return
    this.asMarkdown.delete(leaf)
    await leaf.setViewState({ type: VIEW, state: { file: file.path }, active: true })
  }


  private async autoOpen(leaf: WorkspaceLeaf | null) {
    if (!leaf || !(leaf.view instanceof MarkdownView)) return
    const file = leaf.view.file
    if (!file || file.extension !== 'md' || this.asMarkdown.get(leaf) === file.path) return
    const data = await this.app.vault.cachedRead(file)
    if (!isMindmap(data)) return
    // The leaf may have moved on while the file was being read.
    if (!(leaf.view instanceof MarkdownView) || leaf.view.file !== file) return
    await leaf.setViewState({ type: VIEW, state: { file: file.path }, active: true })
  }

  private async createMap() {
    const active = this.app.workspace.getActiveFile()
    const folder = this.app.fileManager.getNewFileParent(active?.path ?? '')
    const prefix = folder.isRoot() ? '' : `${folder.path}/`
    let name = t.newFileName
    for (let n = 2; this.app.vault.getAbstractFileByPath(`${prefix}${name}.md`); n++) name = `${t.newFileName} ${n}`
    const file = await this.app.vault.create(`${prefix}${name}.md`, `---\nmindmap: true\n---\n\n# ${name}\n`)
    await this.app.workspace.getLeaf(false).setViewState({ type: VIEW, state: { file: file.path }, active: true })
  }
}
