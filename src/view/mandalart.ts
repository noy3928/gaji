import './mindmap.css'
import './mandalart.css'
import { dropEmptyComments, openComment, toggleHighlight } from '../core/annotate'
import { hasInline, parseInline, type Inline } from '../core/inline'
import { parseLinks, type Link } from '../core/links'
import { CLOCKWISE, cellAt, ensureNode, nodeAt, progress, trimEmpty, type Cell } from '../core/mandalart'
import { parseMarkdown, toMarkdown } from '../core/markdown'
import { splitTask, type MNode } from '../core/model'
import type { MenuItem } from './mindmap'

export interface MandalartStrings {
  goal: string
  area: string
  action: string
  menuComment: string
  menuEditComment: string
  menuHighlight: string
  menuUnhighlight: string
  menuTask: string
  menuClear: string
}

const DEFAULT_STRINGS: MandalartStrings = {
  goal: '핵심 목표',
  area: '세부 목표',
  action: '실천',
  menuComment: '코멘트 달기',
  menuEditComment: '코멘트 고치기',
  menuHighlight: '하이라이트',
  menuUnhighlight: '하이라이트 지우기',
  menuTask: '할 일로 바꾸기',
  menuClear: '비우기',
}

export interface MandalartOptions {
  markdown?: string
  /** Centre text for a note that has no `# Title`. */
  fallbackTitle?: string
  strings?: Partial<MandalartStrings>
  onChange?: (markdown: string) => void
  onOpenLink?: (link: Link) => void
  /** Draws the cell menu with the host's own UI (Obsidian does). Without it, right-click does nothing. */
  onNodeMenu?: (items: MenuItem[], event: MouseEvent) => void
}

/** Eight quiet hues for the eight areas: same lightness and chroma, only the hue turns. */
const AREA_HUES = [28, 75, 140, 190, 225, 262, 305, 350]
const areaColor = (area: number) => `oklch(0.68 0.13 ${AREA_HUES[area % AREA_HUES.length]})`
const oneLine = (s: string | null) => (s ?? '').replace(/\s*\n\s*/g, ' ').trim()
const SHORTCUT_KEYS: Record<string, string> = { KeyZ: 'z', KeyL: 'l', KeyJ: 'j', KeyH: 'h', Enter: 'enter', NumpadEnter: 'enter' }

interface CellView {
  row: number
  col: number
  cell: Cell
  el: HTMLDivElement
  label: HTMLSpanElement
  check: HTMLSpanElement
  meta: HTMLSpanElement
}

/**
 * The mandalart grid. Like the mind map, it reads and writes the whole note, keeps
 * everything it does not show, and edits in place: select a cell and type to
 * replace it, or press Space / double-click to continue it.
 */
export class MandalartView {
  readonly el: HTMLDivElement
  private grid: HTMLDivElement
  private doc: Document
  private strings: MandalartStrings
  private root: MNode = parseMarkdown('# \n')
  private cells: CellView[] = []
  private row = 4
  private col = 4
  private mode: 'armed' | 'editing' = 'armed'
  private editOriginal = ''
  private undoStack: string[] = []
  private redoStack: string[] = []
  private lastPress: { row: number; col: number; t: number } | null = null
  private resizeObserver: ResizeObserver

  constructor(
    container: HTMLElement,
    private opts: MandalartOptions = {},
  ) {
    this.doc = container.ownerDocument
    this.strings = { ...DEFAULT_STRINGS, ...opts.strings }
    this.el = this.make('div')
    this.el.className = 'gj gm'
    this.el.tabIndex = -1
    this.grid = this.make('div')
    this.grid.className = 'gm-grid'
    this.el.append(this.grid)
    container.append(this.el)
    this.build()

    this.el.addEventListener('pointerdown', this.onPointerDown)
    this.el.addEventListener('keydown', this.onKeyDown)
    this.el.addEventListener('beforeinput', this.onBeforeInput)
    this.el.addEventListener('compositionstart', this.onCompositionStart)
    this.el.addEventListener('focusout', this.onFocusOut)
    this.el.addEventListener('contextmenu', this.onContextMenu)
    this.resizeObserver = new ResizeObserver(() => this.resize())
    this.resizeObserver.observe(this.el)

    this.setMarkdown(opts.markdown ?? '# \n', opts.fallbackTitle)
  }

  // ───────────────────────── public API ─────────────────────────

  setMarkdown(markdown: string, fallbackTitle = this.opts.fallbackTitle) {
    this.mode = 'armed'
    this.root = parseMarkdown(markdown, fallbackTitle)
    this.undoStack = []
    this.redoStack = []
    this.render()
    this.select(this.row, this.col)
  }

  getMarkdown() {
    return toMarkdown(this.root)
  }

  focus() {
    this.select(this.row, this.col)
  }

  undo() {
    if (this.mode === 'editing') {
      this.doc.execCommand('undo')
      return
    }
    this.travel(this.undoStack, this.redoStack)
  }

  redo() {
    if (this.mode === 'editing') {
      this.doc.execCommand('redo')
      return
    }
    this.travel(this.redoStack, this.undoStack)
  }

  destroy() {
    this.resizeObserver.disconnect()
    this.el.remove()
  }

  // ───────────────────────── building and drawing ─────────────────────────

  private make<K extends keyof HTMLElementTagNameMap>(tag: K): HTMLElementTagNameMap[K] {
    return this.doc.createElement(tag)
  }

  private build() {
    const blocks: HTMLDivElement[] = []
    for (let b = 0; b < 9; b++) {
      const block = this.make('div')
      block.className = 'gm-block'
      blocks.push(block)
      this.grid.append(block)
    }
    for (let row = 0; row < 9; row++) {
      for (let col = 0; col < 9; col++) {
        const el = this.make('div')
        const cell = cellAt(row, col)
        el.className = `gm-cell ${cell.kind}`
        el.dataset.row = String(row)
        el.dataset.col = String(col)
        const check = this.make('span')
        check.className = 'gm-check'
        const label = this.make('span')
        label.className = 'gm-label'
        label.spellcheck = false
        label.dataset.placeholder = cell.kind === 'goal' ? this.strings.goal : cell.kind === 'area' ? this.strings.area : this.strings.action
        const meta = this.make('span')
        meta.className = 'gm-meta'
        el.append(check, label, meta)
        if (cell.kind !== 'goal') el.style.setProperty('--gm-hue', areaColor(cell.area))
        blocks[Math.floor(row / 3) * 3 + Math.floor(col / 3)].append(el)
        this.cells.push({ row, col, cell, el, label, check, meta })
      }
    }
  }

  private view(row: number, col: number) {
    return this.cells[row * 9 + col]
  }

  private resize() {
    const side = Math.max(240, Math.min(this.el.clientWidth, this.el.clientHeight) - 48)
    this.el.style.setProperty('--gm-size', `${side}px`)
    this.el.style.setProperty('--gm-font', `${Math.max(9, Math.min(14, (side / 9) * 0.125))}px`)
  }

  /** Draws every cell from the tree, except the one being edited. */
  private render() {
    const editing = this.mode === 'editing' ? this.view(this.row, this.col) : null
    for (const v of this.cells) {
      const node = nodeAt(this.root, v.cell)
      const text = node?.text ?? ''
      const selected = v.row === this.row && v.col === this.col
      v.el.classList.toggle('empty', !text.trim())
      v.el.classList.toggle('selected', selected)
      const task = node && v.cell.kind !== 'goal' ? node.task : undefined
      v.el.dataset.task = task === undefined ? '' : task === ' ' ? 'todo' : 'done'
      // An outer block whose area is still empty stays in the background.
      if (v.cell.kind !== 'goal') v.el.classList.toggle('idle', !nodeAt(this.root, { kind: 'area', area: v.cell.area })?.text.trim())
      if (v !== editing) this.drawLabel(v, node, selected)
      const isOuterArea = v.cell.kind === 'area' && !(v.row >= 3 && v.row < 6 && v.col >= 3 && v.col < 6)
      const p = isOuterArea && v.cell.kind === 'area' ? progress(nodeAt(this.root, v.cell)) : null
      v.meta.textContent = p && p.total ? `${p.done}/${p.total}` : ''
    }
  }

  /** The selected cell shows what was typed; the others show it formatted. */
  private drawLabel(v: CellView, node: MNode | null, raw: boolean) {
    const text = node?.text ?? ''
    if (raw || !text) {
      v.label.textContent = text
      return
    }
    const inline = parseInline(text)
    if (!hasInline(inline)) v.label.textContent = inline.map((n) => (n.kind === 'text' ? n.text : '')).join('')
    else v.label.replaceChildren(...inline.map((n) => this.inline(n)))
  }

  private inline(n: Inline): Node {
    switch (n.kind) {
      case 'text':
        return this.doc.createTextNode(n.text)
      case 'link':
      case 'ref': {
        if (!n.text) return this.doc.createTextNode('')
        const span = this.make('span')
        span.className = 'gj-link'
        span.dataset.kind = n.link.kind
        span.dataset.target = n.link.target
        span.textContent = n.text
        return span
      }
      case 'code': {
        const code = this.make('code')
        code.className = 'gj-code'
        code.textContent = n.text
        return code
      }
      case 'comment': {
        const note = this.make('span')
        note.className = 'gj-comment'
        note.textContent = n.text
        return note
      }
      default: {
        const tag = ({ strong: 'strong', em: 'em', strike: 's', mark: 'mark' } as const)[n.kind]
        const el = this.make(tag)
        el.className = `gj-${n.kind}`
        el.append(...n.children.map((c) => this.inline(c)))
        return el
      }
    }
  }

  // ───────────────────────── selection and editing ─────────────────────────

  private select(row: number, col: number) {
    this.commitEdit()
    const prev = this.view(this.row, this.col)
    prev.label.removeAttribute('contenteditable')
    this.row = Math.max(0, Math.min(8, row))
    this.col = Math.max(0, Math.min(8, col))
    this.render()
    this.arm()
  }

  /** The selected cell holds focus with its text selected: typing replaces it, arrows still move. */
  private arm() {
    const v = this.view(this.row, this.col)
    v.label.contentEditable = 'plaintext-only'
    if (v.label.contentEditable !== 'plaintext-only') v.label.contentEditable = 'true'
    v.label.focus({ preventScroll: true })
    this.selectLabel(v, 'all')
  }

  private selectLabel(v: CellView, how: 'all' | 'end') {
    const range = this.doc.createRange()
    range.selectNodeContents(v.label)
    if (how === 'end') range.collapse(false)
    const sel = this.doc.getSelection()
    sel?.removeAllRanges()
    sel?.addRange(range)
  }

  private beginEdit(caret: 'keep' | 'end') {
    if (this.mode === 'editing') return
    const v = this.view(this.row, this.col)
    this.editOriginal = nodeAt(this.root, v.cell)?.text ?? ''
    this.mode = 'editing'
    v.el.classList.add('editing')
    if (this.doc.activeElement !== v.label) v.label.focus({ preventScroll: true })
    if (caret === 'end') this.selectLabel(v, 'end')
  }

  /** Writes the edited cell back into the tree. */
  private commitEdit() {
    if (this.mode !== 'editing') return
    this.mode = 'armed'
    const v = this.view(this.row, this.col)
    v.el.classList.remove('editing')
    let text = dropEmptyComments(oneLine(v.label.textContent))
    const typed = v.cell.kind === 'goal' ? null : splitTask(text)
    if (typed?.task !== undefined) text = typed.text
    const existing = nodeAt(this.root, v.cell)
    if (text === this.editOriginal && (typed?.task === undefined || existing?.task === typed.task)) {
      this.render()
      return
    }
    if (!existing && !text) return this.render()
    this.change(() => {
      const node = ensureNode(this.root, v.cell)
      node.text = text
      if (typed?.task !== undefined) node.task = typed.task
    })
  }

  private onBeforeInput = (e: InputEvent) => {
    if (this.mode === 'editing') {
      if (e.inputType === 'insertParagraph' || e.inputType === 'insertLineBreak') e.preventDefault()
      return
    }
    if (e.inputType.startsWith('insert')) this.beginEdit('keep')
    else e.preventDefault()
  }

  private onCompositionStart = () => {
    if (this.mode !== 'editing') this.beginEdit('keep')
  }

  private onFocusOut = (e: FocusEvent) => {
    if (this.mode === 'editing' && e.target === this.view(this.row, this.col).label) this.commitEdit()
  }

  // ───────────────────────── changes ─────────────────────────

  private change(fn: () => void) {
    this.undoStack.push(JSON.stringify({ root: this.root, row: this.row, col: this.col }))
    if (this.undoStack.length > 200) this.undoStack.shift()
    this.redoStack = []
    fn()
    trimEmpty(this.root)
    this.render()
    this.arm()
    this.opts.onChange?.(this.getMarkdown())
  }

  private travel(from: string[], to: string[]) {
    const snap = from.pop()
    if (!snap) return
    to.push(JSON.stringify({ root: this.root, row: this.row, col: this.col }))
    const state = JSON.parse(snap) as { root: MNode; row: number; col: number }
    this.root = state.root
    this.row = state.row
    this.col = state.col
    this.render()
    this.arm()
    this.opts.onChange?.(this.getMarkdown())
  }

  private selectedNode() {
    return nodeAt(this.root, this.view(this.row, this.col).cell)
  }

  private toggleTask() {
    const v = this.view(this.row, this.col)
    if (v.cell.kind === 'goal') return
    const node = this.selectedNode()
    if (!node?.text.trim()) return
    this.change(() => {
      node.task = node.task === undefined ? ' ' : node.task === ' ' ? 'x' : ' '
    })
  }

  private toggleHighlight() {
    const node = this.selectedNode()
    if (!node?.text.trim()) return
    this.change(() => {
      node.text = toggleHighlight(node.text)
    })
  }

  private writeComment() {
    const v = this.view(this.row, this.col)
    const node = this.selectedNode()
    if (!node?.text.trim()) return
    this.beginEdit('end')
    const { text, caret } = openComment(node.text)
    v.label.textContent = text
    const t = v.label.firstChild
    if (t) {
      const range = this.doc.createRange()
      range.setStart(t, Math.min(caret, t.textContent?.length ?? 0))
      range.collapse(true)
      const sel = this.doc.getSelection()
      sel?.removeAllRanges()
      sel?.addRange(range)
    }
  }

  private clear() {
    const node = this.selectedNode()
    if (!node || (!node.text && node.task === undefined)) return
    this.change(() => {
      node.text = ''
      delete node.task
    })
  }

  /** The next cell of the same block, going clockwise (or back) around its centre. */
  private step(dir: 1 | -1) {
    const pos = (this.row % 3) * 3 + (this.col % 3)
    const ring = CLOCKWISE as readonly number[]
    const at = ring.indexOf(pos)
    const next = at === -1 ? (dir > 0 ? ring[0] : ring[7]) : ring[(at + dir + 8) % 8]
    const top = this.row - (this.row % 3)
    const left = this.col - (this.col % 3)
    return { row: top + Math.floor(next / 3), col: left + (next % 3) }
  }

  // ───────────────────────── input ─────────────────────────

  private onPointerDown = (e: PointerEvent) => {
    const target = e.target as HTMLElement
    const el = target.closest<HTMLElement>('.gm-cell')
    if (!el || e.button !== 0) return
    const row = Number(el.dataset.row)
    const col = Number(el.dataset.col)
    const here = row === this.row && col === this.col
    if (this.mode === 'editing' && here) return // let the caret follow the click
    e.preventDefault()
    if (target.closest('.gm-check')) {
      this.select(row, col)
      this.toggleTask()
      return
    }
    const link = !here ? target.closest<HTMLElement>('.gj-link') : null
    if (link) {
      this.opts.onOpenLink?.({ kind: link.dataset.kind, target: link.dataset.target } as Link)
      return
    }
    const prev = this.lastPress
    this.lastPress = { row, col, t: e.timeStamp }
    this.select(row, col)
    if (prev && prev.row === row && prev.col === col && e.timeStamp - prev.t < 450) {
      this.lastPress = null
      this.beginEdit('end')
    }
  }

  private onContextMenu = (e: MouseEvent) => {
    const el = (e.target as HTMLElement).closest<HTMLElement>('.gm-cell')
    if (!el || !this.opts.onNodeMenu) return
    e.preventDefault()
    this.select(Number(el.dataset.row), Number(el.dataset.col))
    const node = this.selectedNode()
    const t = this.strings
    const items: MenuItem[] = []
    if (node?.text.trim()) {
      const hasComment = /%%[\s\S]*?%%/.test(node.text)
      items.push({ title: hasComment ? t.menuEditComment : t.menuComment, icon: 'message-square', keys: '⌘J', run: () => this.writeComment() })
      const lit = toggleHighlight(node.text).length < node.text.length
      items.push({ title: lit ? t.menuUnhighlight : t.menuHighlight, icon: 'highlighter', keys: '⇧⌘H', run: () => this.toggleHighlight() })
      if (node !== this.root && node.task === undefined) items.push({ title: t.menuTask, icon: 'square-check', keys: '⌘L', run: () => this.toggleTask() })
      items.push({ title: t.menuClear, icon: 'eraser', keys: '⌫', danger: true, run: () => this.clear() })
    }
    if (items.length) this.opts.onNodeMenu(items, e)
  }

  private onKeyDown = (e: KeyboardEvent) => {
    if (e.isComposing || e.keyCode === 229) return
    const mod = e.metaKey || e.ctrlKey
    const key = SHORTCUT_KEYS[e.code] ?? e.key.toLowerCase()

    if (this.mode === 'editing') {
      if (e.key === 'Enter' || e.key === 'Escape') {
        e.preventDefault()
        this.commitEdit()
      } else if (e.key === 'Tab') {
        // Fill a block in one go: Tab writes this cell and moves on, clockwise.
        e.preventDefault()
        const next = this.step(e.shiftKey ? -1 : 1)
        this.select(next.row, next.col)
        this.beginEdit('end')
      } else if (mod && key === 'z') {
        e.preventDefault()
        if (e.shiftKey) this.redo()
        else this.undo()
      }
      return
    }

    if (mod) {
      const action: Record<string, () => void> = {
        z: () => (e.shiftKey ? this.redo() : this.undo()),
        l: () => this.toggleTask(),
        j: () => this.writeComment(),
        h: () => e.shiftKey && this.toggleHighlight(),
        enter: () => {
          const link = parseLinks(this.selectedNode()?.text ?? '').find((s) => s.link)?.link
          if (link) this.opts.onOpenLink?.(link)
        },
      }
      if (action[key]) {
        action[key]()
        e.preventDefault()
      }
      return
    }

    const moves: Record<string, [number, number]> = { ArrowUp: [-1, 0], ArrowDown: [1, 0], ArrowLeft: [0, -1], ArrowRight: [0, 1] }
    if (moves[e.key]) {
      e.preventDefault()
      this.select(this.row + moves[e.key][0], this.col + moves[e.key][1])
      return
    }
    switch (e.key) {
      case 'Tab': {
        e.preventDefault()
        const next = this.step(e.shiftKey ? -1 : 1)
        this.select(next.row, next.col)
        break
      }
      case 'Enter':
      case ' ':
      case 'F2':
        e.preventDefault()
        this.beginEdit('end')
        break
      case 'Backspace':
      case 'Delete':
        e.preventDefault()
        this.clear()
        break
      case 'Escape':
        e.preventDefault()
        break
    }
  }
}
