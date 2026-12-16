import { MarkdownView, Menu, Notice, Plugin, prepareFuzzySearch, TextFileView, TFile, type WorkspaceLeaf } from 'obsidian'
import { isMandalart, mandalartTemplate } from '../core/mandalart'
import { MandalartView } from '../view/mandalart'
import type { LayoutMode } from '../core/layout'
import { MindMapView, type MenuItem } from '../view/mindmap'
import './obsidian.css'
import { isMindmap } from './document'
import { strings } from './strings'

const t = strings()

const VIEW = 'gaji-mindmap'
const MANDALART = 'gaji-mandalart'
const MANDALART_ICON = 'layout-grid'

/** The map's menu items, drawn as Obsidian's own menu. */
function showMenu(items: MenuItem[], event: MouseEvent) {
  const menu = new Menu()
  for (const item of items) {
    menu.addItem((m) => {
      m.setTitle(item.title).setIcon(item.icon).onClick(item.run)
      if (item.danger) m.setWarning(true)
    })
  }
  menu.showAtMouseEvent(event)
}
/** Lucide icon for Gaji: a root with branches. (The fork icon is already taken by Mindmap NextGen.) */
const ICON = 'network'

class GajiView extends TextFileView {
  private map: MindMapView | null = null
  /** The map / tree / stem switch in the bottom-right corner. */
  private layoutButtons = new Map<LayoutMode, HTMLButtonElement>()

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
        onNodeMenu: showMenu,
        notify: (message) => new Notice(message, 2000),
        // "Show this note here": read the note a link points at, resolved as Obsidian resolves links.
        loadNote: async (target) => {
          const dest = this.app.metadataCache.getFirstLinkpathDest(target.split('#')[0], this.file?.path ?? '')
          if (!dest || dest.extension !== 'md') return null
          return { key: dest.path, self: dest.path === this.file?.path, markdown: await this.app.vault.cachedRead(dest) }
        },
        onNotice: (text) => void new Notice(text),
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
          // Undo can switch the layout back, so the switch follows every change.
          this.markLayout()
        },
        onOpenLink: (link, newTab) => {
          if (link.kind === 'url') window.open(link.target)
          else void this.app.workspace.openLinkText(link.target, this.file?.path ?? '', newTab ? 'tab' : false)
        },
      })
      this.buildSwitch()
      return
    }
    // Our own save coming back from disk must not reset the map (and its undo history).
    const unchanged = !clear && this.map.getMarkdown() === data
    this.data = data
    if (!unchanged) this.map.setMarkdown(data, title)
    this.markLayout()
  }

  private buildSwitch() {
    const group = this.contentEl.createDiv({ cls: 'gaji-switch', attr: { role: 'tablist' } })
    const modes: [LayoutMode, string, string][] = [
      ['map', t.switchMap, t.layoutMap],
      ['tree', t.switchTree, t.layoutTree],
      ['trunk', t.switchTrunk, t.layoutTrunk],
    ]
    for (const [mode, label, title] of modes) {
      const button = group.createEl('button', { cls: 'gaji-switch-item', text: label, attr: { role: 'tab', 'aria-label': title } })
      button.addEventListener('click', () => {
        this.setLayout(mode)
        this.map?.focus()
      })
      this.layoutButtons.set(mode, button)
    }
    this.markLayout()
  }

  private markLayout() {
    const current = this.map?.layout
    for (const [mode, button] of this.layoutButtons) button.setAttribute('aria-selected', String(mode === current))
  }

  clear() {}

  /** Lays the note out as a mind map, logic tree or vertical stem; saved in its properties. */
  setLayout(mode: LayoutMode) {
    this.map?.setLayout(mode)
    this.markLayout()
  }
}

/** A note marked `mandalart: true`, shown as the 9×9 grid. */
class MandalartFileView extends TextFileView {
  private grid: MandalartView | null = null

  constructor(
    leaf: WorkspaceLeaf,
    private plugin: GajiPlugin,
  ) {
    super(leaf)
  }

  getViewType() {
    return MANDALART
  }

  getDisplayText() {
    return this.file?.basename ?? t.mandalart
  }

  getIcon() {
    return MANDALART_ICON
  }

  async onOpen() {
    this.contentEl.addClass('gaji-view')
    this.addAction('file-text', t.openAsMarkdown, () => void this.plugin.showAsMarkdown(this.leaf))
    this.addAction('maximize-2', t.menuExpand, () => this.grid?.expand())
  }

  async onClose() {
    this.grid?.destroy()
    this.grid = null
  }

  getViewData() {
    return this.data
  }

  setViewData(data: string, clear: boolean) {
    const title = this.file?.basename ?? ''
    if (!this.grid) {
      this.data = data
      this.grid = new MandalartView(this.contentEl, {
        markdown: data,
        fallbackTitle: title,
        strings: t,
        onChange: (next) => {
          this.data = next
          this.requestSave()
        },
        onOpenLink: (link, newTab) => {
          if (link.kind === 'url') window.open(link.target)
          else void this.app.workspace.openLinkText(link.target, this.file?.path ?? '', newTab ? 'tab' : false)
        },
        onNodeMenu: showMenu,
      })
      return
    }
    const unchanged = !clear && this.grid.getMarkdown() === data
    this.data = data
    if (!unchanged) this.grid.setMarkdown(data, title)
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
    this.registerView(MANDALART, (leaf) => new MandalartFileView(leaf, this))

    this.addCommand({
      id: 'toggle',
      name: t.toggle,
      checkCallback: (checking) => {
        const leaf = this.app.workspace.getMostRecentLeaf()
        const view = leaf?.view
        const shown = view instanceof GajiView || view instanceof MandalartFileView
        if (!leaf || !(shown || (view instanceof MarkdownView && view.file))) return false
        if (!checking) void (shown ? this.showAsMarkdown(leaf) : this.showAsMap(leaf))
        return true
      },
    })

    // One command per layout, so each can get its own hotkey in Obsidian's settings.
    const layouts: [LayoutMode, string][] = [
      ['map', t.layoutMap],
      ['tree', t.layoutTree],
      ['trunk', t.layoutTrunk],
    ]
    for (const [mode, name] of layouts) {
      this.addCommand({
        id: `layout-${mode}`,
        name,
        checkCallback: (checking) => {
          const view = this.app.workspace.getActiveViewOfType(GajiView)
          if (!view) return false
          if (!checking) view.setLayout(mode)
          return true
        },
      })
    }

    this.addCommand({
      id: 'new',
      name: t.create,
      callback: () => void this.createMap(),
    })

    this.addCommand({
      id: 'new-mandalart',
      name: t.createMandalart,
      callback: () => void this.createMandalart(),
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
        const grid = view.addAction(MANDALART_ICON, t.openAsMandalart, () => void this.showAsMandalart(view.leaf))
        this.register(() => {
          button.remove()
          grid.remove()
        })
      })
    this.registerEvent(this.app.workspace.on('layout-change', addButtons))
    this.app.workspace.onLayoutReady(addButtons)

    // Notes marked `mindmap: true` open as a map by themselves.
    this.registerEvent(this.app.workspace.on('active-leaf-change', (leaf) => void this.autoOpen(leaf)))
    this.registerEvent(this.app.workspace.on('file-open', () => void this.autoOpen(this.app.workspace.getMostRecentLeaf())))
    this.app.workspace.onLayoutReady(() => void this.autoOpen(this.app.workspace.getMostRecentLeaf()))
  }

  async showAsMarkdown(leaf: WorkspaceLeaf) {
    const view = leaf.view
    const file = view instanceof GajiView || view instanceof MandalartFileView ? view.file : null
    if (!file) return
    this.asMarkdown.set(leaf, file.path)
    await leaf.setViewState({ type: 'markdown', state: { file: file.path }, active: true })
  }

  private async showAsMap(leaf: WorkspaceLeaf) {
    const file = leaf.view instanceof MarkdownView ? leaf.view.file : null
    if (!file) return
    // Asked for the mind map, so it is the mind map, even for a mandalart note. That note
    // stops being one (the mirror of "Open as mandalart" adding it), so it opens as a map from now on.
    if (isMandalart(await this.app.vault.read(file))) {
      await this.app.fileManager.processFrontMatter(file, (fm: Record<string, unknown>) => {
        delete fm.mandalart
      })
    }
    this.asMarkdown.delete(leaf)
    await leaf.setViewState({ type: VIEW, state: { file: file.path }, active: true })
  }


  private async autoOpen(leaf: WorkspaceLeaf | null) {
    if (!leaf || !(leaf.view instanceof MarkdownView)) return
    const file = leaf.view.file
    if (!file || file.extension !== 'md' || this.asMarkdown.get(leaf) === file.path) return
    const data = await this.app.vault.cachedRead(file)
    const type = isMandalart(data) ? MANDALART : isMindmap(data) ? VIEW : null
    if (!type) return
    // The leaf may have moved on while the file was being read.
    if (!(leaf.view instanceof MarkdownView) || leaf.view.file !== file) return
    await leaf.setViewState({ type, state: { file: file.path }, active: true })
  }

  /** Opens a note as a mandalart, marking it so it opens that way from then on. */
  private async showAsMandalart(leaf: WorkspaceLeaf) {
    const file = leaf.view instanceof MarkdownView ? leaf.view.file : null
    if (!file) return
    if (!isMandalart(await this.app.vault.read(file))) {
      await this.app.fileManager.processFrontMatter(file, (fm: Record<string, unknown>) => {
        fm.mandalart = true
      })
    }
    this.asMarkdown.delete(leaf)
    await leaf.setViewState({ type: MANDALART, state: { file: file.path }, active: true })
  }

  private async createMandalart() {
    const active = this.app.workspace.getActiveFile()
    const folder = this.app.fileManager.getNewFileParent(active?.path ?? '')
    const prefix = folder.isRoot() ? '' : `${folder.path}/`
    let name = t.mandalart
    for (let n = 2; this.app.vault.getAbstractFileByPath(`${prefix}${name}.md`); n++) name = `${t.mandalart} ${n}`
    const file = await this.app.vault.create(`${prefix}${name}.md`, mandalartTemplate(name))
    await this.app.workspace.getLeaf(false).setViewState({ type: MANDALART, state: { file: file.path }, active: true })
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
