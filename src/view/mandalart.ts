import './mindmap.css'
import './mandalart.css'
import { dropEmptyComments, openComment, toggleHighlight } from '../core/annotate'
import { hasInline, parseInline, type Inline } from '../core/inline'
import { parseLinks, type Link } from '../core/links'
import { CLOCKWISE, MAX_LEVEL, autoLevel, ensureNode, isHub, nodeAt, pathAt, progress, trimEmpty, type Path } from '../core/mandalart'
import { parseMarkdown, toMarkdown } from '../core/markdown'
import { splitTask, type MNode } from '../core/model'
import { project, Spring } from '../core/spring'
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
  menuExpand: string
  menuShrink: string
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
  menuExpand: '한 단계 더 펼치기',
  menuShrink: '한 단계 접기',
}

export interface MandalartOptions {
  markdown?: string
  /** Centre text for a note that has no `# Title`. */
  fallbackTitle?: string
  strings?: Partial<MandalartStrings>
  onChange?: (markdown: string) => void
  onOpenLink?: (link: Link, newTab?: boolean) => void
  /** Draws the cell menu with the host's own UI (Obsidian does). Without it, right-click does nothing. */
  onNodeMenu?: (items: MenuItem[], event: MouseEvent) => void
}

/** Eight quiet hues for the eight areas: same lightness and chroma, only the hue turns. */
const AREA_HUES = [28, 75, 140, 190, 225, 262, 305, 350]
const areaColor = (area: number) => `oklch(0.68 0.13 ${AREA_HUES[area % AREA_HUES.length]})`
const oneLine = (s: string | null) => (s ?? '').replace(/\s*\n\s*/g, ' ').trim()
const SHORTCUT_KEYS: Record<string, string> = {
  KeyZ: 'z', KeyL: 'l', KeyJ: 'j', KeyH: 'h', Digit0: '0', Equal: '=', Minus: '-', Enter: 'enter', NumpadEnter: 'enter',
}

/** Cell size and the gaps that grow at each block boundary, so blocks read without lines. */
const CELL = 116
const GAP = 4
const BLOCK_GAPS = [12, 30, 56] // extra space every 3, 9 and 27 cells
const MIN_SCALE = 0.08
const MAX_SCALE = 2.5

const offset = (i: number) => i * (CELL + GAP) + BLOCK_GAPS.reduce((sum, g, k) => sum + g * Math.floor(i / 3 ** (k + 1)), 0)

interface CellView {
  row: number
  col: number
  path: Path
  el: HTMLDivElement
  label: HTMLSpanElement
  check: HTMLSpanElement
  meta: HTMLSpanElement
}

/**
 * The mandalart grid on a canvas you can drag, scroll and pinch, like the mind map.
 * It reads and writes the whole note, keeps everything it does not show, and edits
 * in place: select a cell and type to replace it, or press Space / double-click to
 * continue it. "Expand" adds a ring of grids outside without moving anything.
 */
export class MandalartView {
  readonly el: HTMLDivElement
  private world: HTMLDivElement
  private doc: Document
  private win: Window
  private strings: MandalartStrings
  private root: MNode = parseMarkdown('# \n')
  /**
   * Set when the note has no `# Title` and a single top-level item: that item is the
   * goal (as in "- New year's goals" with everything under it), not the file name.
   */
  private wrapped = false
  private cells: CellView[] = []
  private level = 2
  /** Levels opened by hand beyond what the note's content needs. */
  private extraLevels = 0
  private size = 9
  private row = 4
  private col = 4
  private mode: 'armed' | 'editing' = 'armed'
  private editOriginal = ''
  private undoStack: string[] = []
  private redoStack: string[] = []
  private lastPress: { row: number; col: number; t: number } | null = null
  private resizeObserver: ResizeObserver
  private width = 0
  private height = 0
  private fitted = false

  private vx = new Spring(0)
  private vy = new Spring(0)
  private vs = new Spring(1, 0.0005)
  private viewResponse = 0.45
  private raf = 0
  private lastFrame = 0
  private pan: { pointerId: number; x0: number; y0: number; vx0: number; vy0: number; moved: boolean; trail: { t: number; x: number; y: number }[] } | null = null
  private reduced: MediaQueryList

  constructor(
    container: HTMLElement,
    private opts: MandalartOptions = {},
  ) {
    this.doc = container.ownerDocument
    this.win = this.doc.defaultView ?? window
    this.reduced = this.win.matchMedia('(prefers-reduced-motion: reduce)')
    this.strings = { ...DEFAULT_STRINGS, ...opts.strings }
    this.el = this.make('div')
    this.el.className = 'gj gm'
    this.el.tabIndex = -1
    this.world = this.make('div')
    this.world.className = 'gm-world'
    this.el.append(this.world)
    container.append(this.el)

    this.el.addEventListener('pointerdown', this.onPointerDown)
    this.el.addEventListener('pointermove', this.onPointerMove)
    this.el.addEventListener('pointerup', this.onPointerUp)
    this.el.addEventListener('pointercancel', this.onPointerUp)
    this.el.addEventListener('wheel', this.onWheel, { passive: false })
    this.el.addEventListener('keydown', this.onKeyDown)
    this.el.addEventListener('beforeinput', this.onBeforeInput)
    this.el.addEventListener('compositionstart', this.onCompositionStart)
    this.el.addEventListener('focusout', this.onFocusOut)
    this.el.addEventListener('contextmenu', this.onContextMenu)
    this.resizeObserver = new ResizeObserver(() => this.onResize())
    this.resizeObserver.observe(this.el)
    this.width = this.el.clientWidth
    this.height = this.el.clientHeight

    this.setMarkdown(opts.markdown ?? '# \n', opts.fallbackTitle)
  }

  // ───────────────────────── public API ─────────────────────────

  setMarkdown(markdown: string, fallbackTitle = this.opts.fallbackTitle) {
    this.mode = 'armed'
    this.root = parseMarkdown(markdown, fallbackTitle)
    this.wrapped = !this.root.doc?.titled && this.root.children.length === 1 && this.root.children[0].heading === undefined
    this.undoStack = []
    this.redoStack = []
    this.relevel([])
    this.fit(false)
  }

  getMarkdown() {
    return toMarkdown(this.root)
  }

  focus() {
    this.arm()
  }

  /** Opens one more ring of grids outside, so the next level can be written. */
  expand() {
    if (!this.canExpand()) return
    this.commitEdit()
    this.extraLevels++
    this.relevel(this.currentPath(), true)
  }

  /** Closes the outer ring opened by hand. */
  shrink() {
    if (!this.canShrink()) return
    this.commitEdit()
    this.extraLevels--
    this.relevel(this.currentPath(), true)
  }

  canExpand() {
    return this.level < MAX_LEVEL
  }

  canShrink() {
    return this.extraLevels > 0
  }

  fit(animated = true) {
    if (!this.width || !this.height) return
    const span = offset(this.size - 1) + CELL
    const s = Math.max(MIN_SCALE, Math.min(1, (this.width - 96) / span, (this.height - 96) / span))
    this.moveView(this.width / 2 - (span / 2) * s, this.height / 2 - (span / 2) * s, s, animated)
  }

  zoomBy(factor: number) {
    const s = Math.max(MIN_SCALE, Math.min(MAX_SCALE, this.vs.target * factor))
    const k = s / this.vs.target
    const cx = this.width / 2
    const cy = this.height / 2
    this.moveView(cx - (cx - this.vx.target) * k, cy - (cy - this.vy.target) * k, s, true)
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
    this.win.cancelAnimationFrame(this.raf)
    this.resizeObserver.disconnect()
    this.el.remove()
  }

  /** The node in the centre of the grid. */
  private get goal(): MNode {
    return this.wrapped ? (this.root.children[0] ?? this.root) : this.root
  }

  // ───────────────────────── building and drawing ─────────────────────────

  private make<K extends keyof HTMLElementTagNameMap>(tag: K): HTMLElementTagNameMap[K] {
    return this.doc.createElement(tag)
  }

  /**
   * Picks the level the note needs (plus any opened by hand), rebuilds the grid if it
   * changed, and selects `keep` — at the centre of its own block when it has one.
   */
  private relevel(keep: Path, reveal = false) {
    const level = Math.min(MAX_LEVEL, autoLevel(this.goal) + this.extraLevels)
    if (level !== this.level || !this.cells.length) {
      this.level = level
      this.size = 3 ** level
      this.build()
    }
    const key = keep.join('.')
    const matches = this.cells.filter((v) => v.path.join('.') === key)
    const centre = Math.floor(this.size / 2)
    const target = matches.find((v) => isHub(v.row, v.col)) ?? matches[0] ?? this.view(centre, centre)
    this.row = target.row
    this.col = target.col
    this.render()
    this.arm()
    if (reveal) this.reveal()
  }

  private build() {
    this.world.replaceChildren()
    this.cells = []
    for (let row = 0; row < this.size; row++) {
      for (let col = 0; col < this.size; col++) {
        const path = pathAt(row, col, this.level)
        const el = this.make('div')
        const kind = path.length === 0 ? 'goal' : path.length === 1 ? 'area' : isHub(row, col) ? 'hub' : 'action'
        el.className = `gm-cell ${kind}`
        el.dataset.row = String(row)
        el.dataset.col = String(col)
        el.style.setProperty('--gm-x', `${offset(col)}px`)
        el.style.setProperty('--gm-y', `${offset(row)}px`)
        if (path.length) el.style.setProperty('--gm-hue', areaColor(path[0]))
        const check = this.make('span')
        check.className = 'gm-check'
        const label = this.make('span')
        label.className = 'gm-label'
        label.spellcheck = false
        label.dataset.placeholder = path.length === 0 ? this.strings.goal : path.length === 1 ? this.strings.area : this.strings.action
        const meta = this.make('span')
        meta.className = 'gm-meta'
        el.append(check, label, meta)
        this.world.append(el)
        this.cells.push({ row, col, path, el, label, check, meta })
      }
    }
  }

  private view(row: number, col: number) {
    return this.cells[row * this.size + col]
  }

  private currentPath() {
    return this.view(this.row, this.col).path
  }

  /** Draws every cell from the tree, except the one being edited. */
  private render() {
    const editing = this.mode === 'editing' ? this.view(this.row, this.col) : null
    for (const v of this.cells) {
      const node = nodeAt(this.goal, v.path)
      const text = node?.text ?? ''
      const selected = v.row === this.row && v.col === this.col
      v.el.classList.toggle('empty', !text.trim())
      v.el.classList.toggle('selected', selected)
      const task = node && v.path.length ? node.task : undefined
      v.el.dataset.task = task === undefined ? '' : task === ' ' ? 'todo' : 'done'
      // A block waits in the background until the node it is about has a name.
      const parent = v.path.length > 1 ? nodeAt(this.goal, v.path.slice(0, -1)) : null
      v.el.classList.toggle('idle', v.path.length > 1 && !isHub(v.row, v.col) && !parent?.text.trim())
      if (v !== editing) this.drawLabel(v, node, selected)
      // Progress sits under a node where its own block is about it.
      const p = v.path.length > 0 && isHub(v.row, v.col) ? progress(node) : null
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

  // ───────────────────────── view: pan and zoom ─────────────────────────

  private get animated() {
    return !this.reduced.matches
  }

  private moveView(x: number, y: number, s: number, animated: boolean) {
    if (animated && this.animated) {
      this.viewResponse = 0.45
      this.vx.target = x
      this.vy.target = y
      this.vs.target = s
    } else {
      this.vx.set(x)
      this.vy.set(y)
      this.vs.set(s)
    }
    this.kick()
  }

  private grabView() {
    this.vx.set(this.vx.value)
    this.vy.set(this.vy.value)
    this.vs.set(this.vs.value)
  }

  private kick() {
    this.markMoving(true)
    if (this.raf) return
    this.lastFrame = performance.now()
    this.raf = this.win.requestAnimationFrame(this.frame)
  }

  private frame = (now: number) => {
    const dt = Math.min(0.032, Math.max(0.001, (now - this.lastFrame) / 1000))
    this.lastFrame = now
    const a = this.vx.step(dt, this.viewResponse, 1)
    const b = this.vy.step(dt, this.viewResponse, 1)
    const c = this.vs.step(dt, this.viewResponse, 1)
    const moving = a || b || c
    // At rest, whole pixels: a fractional offset blurs text as much as a cached layer does.
    const x = moving ? this.vx.value : Math.round(this.vx.value)
    const y = moving ? this.vy.value : Math.round(this.vy.value)
    this.world.style.transform = `translate(${x}px, ${y}px) scale(${this.vs.value})`
    this.markMoving(moving)
    this.raf = moving ? this.win.requestAnimationFrame(this.frame) : 0
  }

  /** Holds the canvas as one layer while it moves, and lets go shortly after it stops (see CSS). */
  private settleTimer = 0
  private markMoving(moving: boolean) {
    if (moving) {
      this.win.clearTimeout(this.settleTimer)
      this.world.classList.add('moving')
      return
    }
    this.win.clearTimeout(this.settleTimer)
    this.settleTimer = this.win.setTimeout(() => {
      if (!this.raf) this.world.classList.remove('moving')
    }, 140)
  }


  private zoomAt(clientX: number, clientY: number, scale: number) {
    const box = this.el.getBoundingClientRect()
    const px = clientX - box.left
    const py = clientY - box.top
    const s = Math.max(MIN_SCALE, Math.min(MAX_SCALE, scale))
    const k = s / this.vs.value
    this.vx.set(px - (px - this.vx.value) * k)
    this.vy.set(py - (py - this.vy.value) * k)
    this.vs.set(s)
    this.kick()
  }

  /** Pans just enough to bring the selected cell into view. */
  private reveal() {
    const s = this.vs.target
    const margin = 48
    const l = this.vx.target + offset(this.col) * s
    const t = this.vy.target + offset(this.row) * s
    const r = l + CELL * s
    const b = t + CELL * s
    let dx = 0
    let dy = 0
    if (l < margin) dx = margin - l
    else if (r > this.width - margin) dx = this.width - margin - r
    if (t < margin) dy = margin - t
    else if (b > this.height - margin) dy = this.height - margin - b
    if (dx || dy) this.moveView(this.vx.target + dx, this.vy.target + dy, s, true)
  }

  private onResize() {
    const w = this.el.clientWidth
    const h = this.el.clientHeight
    if (!w || !h) return
    if (!this.fitted) {
      this.width = w
      this.height = h
      this.fitted = true
      this.fit(false)
      return
    }
    // Keep the grid anchored to the middle of the pane.
    const dx = (w - this.width) / 2
    const dy = (h - this.height) / 2
    this.width = w
    this.height = h
    this.vx.value += dx
    this.vx.target += dx
    this.vy.value += dy
    this.vy.target += dy
    this.kick()
  }

  private onWheel = (e: WheelEvent) => {
    e.preventDefault()
    this.grabView()
    if (e.ctrlKey || e.metaKey) {
      this.zoomAt(e.clientX, e.clientY, this.vs.value * Math.exp(-e.deltaY * 0.01))
    } else {
      this.vx.set(this.vx.value - e.deltaX)
      this.vy.set(this.vy.value - e.deltaY)
      this.kick()
    }
  }

  // ───────────────────────── selection and editing ─────────────────────────

  private select(row: number, col: number, reveal = true) {
    this.commitEdit()
    this.view(this.row, this.col).label.removeAttribute('contenteditable')
    this.row = Math.max(0, Math.min(this.size - 1, row))
    this.col = Math.max(0, Math.min(this.size - 1, col))
    this.render()
    this.arm()
    if (reveal) this.reveal()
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
    this.editOriginal = nodeAt(this.goal, v.path)?.text ?? ''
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
    const typed = v.path.length ? splitTask(text) : null
    if (typed?.task !== undefined) text = typed.text
    const existing = nodeAt(this.goal, v.path)
    if (text === this.editOriginal && (typed?.task === undefined || existing?.task === typed.task)) {
      this.render()
      return
    }
    if (!existing && !text) return this.render()
    this.change(() => {
      const node = ensureNode(this.goal, v.path)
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
    const here = this.currentPath()
    this.undoStack.push(JSON.stringify({ root: this.root, path: here, extra: this.extraLevels }))
    if (this.undoStack.length > 200) this.undoStack.shift()
    this.redoStack = []
    fn()
    trimEmpty(this.goal)
    // Once something is written in a ring opened by hand, the note itself needs that level.
    const needed = autoLevel(this.goal)
    this.extraLevels = Math.max(0, Math.min(this.extraLevels, this.level - needed))
    this.relevel(here)
    this.opts.onChange?.(this.getMarkdown())
  }

  private travel(from: string[], to: string[]) {
    const snap = from.pop()
    if (!snap) return
    to.push(JSON.stringify({ root: this.root, path: this.currentPath(), extra: this.extraLevels }))
    const state = JSON.parse(snap) as { root: MNode; path: Path; extra: number }
    this.root = state.root
    this.extraLevels = state.extra
    this.relevel(state.path, true)
    this.opts.onChange?.(this.getMarkdown())
  }

  private selectedNode() {
    return nodeAt(this.goal, this.currentPath())
  }

  private toggleTask() {
    if (!this.currentPath().length) return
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

  private cellFrom(target: EventTarget | null) {
    const el = (target as HTMLElement | null)?.closest<HTMLElement>('.gm-cell')
    return el ? { row: Number(el.dataset.row), col: Number(el.dataset.col) } : null
  }

  private onPointerDown = (e: PointerEvent) => {
    if (e.button !== 0) return
    const target = e.target as HTMLElement
    const at = this.cellFrom(target)
    const here = !!at && at.row === this.row && at.col === this.col
    if (this.mode === 'editing' && here) return // let the caret follow the click
    e.preventDefault()
    if (at && (e.metaKey || e.ctrlKey)) {
      // ⌘-click (Ctrl-click) a cell with a link: open it in a new tab.
      const on = target.closest<HTMLElement>('.gj-link')
      const link = on
        ? ({ kind: on.dataset.kind, target: on.dataset.target } as Link)
        : parseLinks(nodeAt(this.goal, this.view(at.row, at.col).path)?.text ?? '').find((s) => s.link)?.link
      if (link) {
        this.skipMenuUntil = e.timeStamp + 600
        this.opts.onOpenLink?.(link, true)
        return
      }
    }
    if (at) {
      if (target.closest('.gm-check')) {
        this.select(at.row, at.col, false)
        this.toggleTask()
        return
      }
      const link = !here ? target.closest<HTMLElement>('.gj-link') : null
      if (link) {
        this.opts.onOpenLink?.({ kind: link.dataset.kind, target: link.dataset.target } as Link)
        return
      }
      const prev = this.lastPress
      this.lastPress = { row: at.row, col: at.col, t: e.timeStamp }
      this.select(at.row, at.col, false)
      if (prev && prev.row === at.row && prev.col === at.col && e.timeStamp - prev.t < 450) {
        this.lastPress = null
        this.beginEdit('end')
        return
      }
    } else {
      this.commitEdit()
    }
    // Anywhere, a drag moves the canvas; a click on a cell has already selected it.
    this.grabView()
    this.pan = { pointerId: e.pointerId, x0: e.clientX, y0: e.clientY, vx0: this.vx.value, vy0: this.vy.value, moved: false, trail: [] }
    this.el.setPointerCapture(e.pointerId)
  }

  private onPointerMove = (e: PointerEvent) => {
    const p = this.pan
    if (!p || p.pointerId !== e.pointerId) return
    const dx = e.clientX - p.x0
    const dy = e.clientY - p.y0
    if (!p.moved && Math.hypot(dx, dy) < 4) return
    p.moved = true
    this.el.classList.add('panning')
    p.trail.push({ t: e.timeStamp, x: e.clientX, y: e.clientY })
    if (p.trail.length > 8) p.trail.shift()
    this.vx.set(p.vx0 + dx)
    this.vy.set(p.vy0 + dy)
    this.kick()
  }

  private onPointerUp = (e: PointerEvent) => {
    const p = this.pan
    if (!p || p.pointerId !== e.pointerId) return
    this.pan = null
    if (this.el.hasPointerCapture(e.pointerId)) this.el.releasePointerCapture(e.pointerId)
    this.el.classList.remove('panning')
    if (p.moved && this.animated) {
      // Throw the canvas: land where the flick was heading, at the hand's speed.
      const recent = p.trail.filter((q) => e.timeStamp - q.t < 100)
      if (recent.length > 1) {
        const a = recent[0]
        const b = recent[recent.length - 1]
        const dt = (b.t - a.t) / 1000
        const vx = dt > 0 ? (b.x - a.x) / dt : 0
        const vy = dt > 0 ? (b.y - a.y) / dt : 0
        if (Math.hypot(vx, vy) > 120) {
          this.viewResponse = 0.6
          this.vx.target = this.vx.value + project(vx)
          this.vy.target = this.vy.value + project(vy)
          this.vx.velocity = vx
          this.vy.velocity = vy
          this.kick()
        }
      }
    }
    this.arm()
  }

  private skipMenuUntil = 0

  private onContextMenu = (e: MouseEvent) => {
    const at = this.cellFrom(e.target)
    if (!at || !this.opts.onNodeMenu) return
    e.preventDefault()
    if (e.timeStamp < this.skipMenuUntil) return
    this.select(at.row, at.col, false)
    const node = this.selectedNode()
    const t = this.strings
    const items: MenuItem[] = []
    if (node?.text.trim()) {
      const hasComment = /%%[\s\S]*?%%/.test(node.text)
      items.push({ title: hasComment ? t.menuEditComment : t.menuComment, icon: 'message-square', keys: '⌘J', run: () => this.writeComment() })
      const lit = toggleHighlight(node.text).length < node.text.length
      items.push({ title: lit ? t.menuUnhighlight : t.menuHighlight, icon: 'highlighter', keys: '⇧⌘H', run: () => this.toggleHighlight() })
      if (node !== this.goal && node.task === undefined) items.push({ title: t.menuTask, icon: 'square-check', keys: '⌘L', run: () => this.toggleTask() })
    }
    if (this.canExpand()) items.push({ title: t.menuExpand, icon: 'maximize-2', keys: '⇧⌘=', run: () => this.expand() })
    if (this.canShrink()) items.push({ title: t.menuShrink, icon: 'minimize-2', keys: '⇧⌘-', run: () => this.shrink() })
    if (node?.text.trim()) items.push({ title: t.menuClear, icon: 'eraser', keys: '⌫', danger: true, run: () => this.clear() })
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
        '0': () => this.fit(),
        '=': () => (e.shiftKey ? this.expand() : this.zoomBy(1.25)),
        '-': () => (e.shiftKey ? this.shrink() : this.zoomBy(0.8)),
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
