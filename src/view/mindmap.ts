import './mindmap.css'
import { layoutFor, planRootDrop, TRUNK_INSET, type LayoutMode, type Placed } from '../core/layout'
import { dropEmptyComments, openComment, splitTail, toggleHighlight } from '../core/annotate'
import { hasInline, parseInline, type Inline } from '../core/inline'
import { parseLinks, type Link } from '../core/links'
import { findRefs, randomBlockId, resolveRef, toggleRef, type Ref } from '../core/refs'
import { parseMarkdown, toMarkdown } from '../core/markdown'
import { flow, inOrder, outline, tops } from '../core/selection'
import {
  countDescendants,
  createNode,
  findNode,
  findParent,
  isDone,
  moveNode,
  removeNode,
  splitTask,
  subtreeIds,
  type MNode,
} from '../core/model'
import { project, Spring } from '../core/spring'

/** Interface text the engine shows itself. Defaults are Korean; hosts may pass their own. */
export interface MindMapStrings {
  /** Placeholder in an empty root. */
  topic: string
  /** Placeholder in an empty branch. */
  idea: string
  /** Tooltip of the "+" handle. */
  addBranch: string
  /** Tooltip of a task's checkbox. */
  toggleTask: string
  /** Marks for content the map keeps but cannot show: a table, other text, code. */
  table: string
  text: string
  code: string
  /** Tooltip of those marks. */
  hiddenContent: string
  /** The node menu (right-click or two-finger click). */
  menuComment: string
  menuEditComment: string
  menuHighlight: string
  menuUnhighlight: string
  menuConnect: string
  menuTask: string
  menuDelete: string
  /** Copies the selection with the path from the centre down to it. */
  menuCopyFlow: string
  /** Told after a copy, when the host shows messages. */
  copiedFlow: string
  /** Showing a linked note's branches under its link ("이어 보기"). */
  menuEmbed: string
  menuUnembed: string
  menuOpenNote: string
  embedEmpty: string
  embedMissing: string
  embedLoop: string
}

/** A note fetched to be shown under a link. `key` identifies it and opens it; `self` marks the note being shown. */
export interface LoadedNote {
  key: string
  markdown: string
  self?: boolean
}

/** One entry of the node menu. A host may draw it with its own menu (Obsidian does). */
export interface MenuItem {
  title: string
  /** A Lucide icon name, for hosts that show icons. */
  icon: string
  /** The shortcut that does the same, shown beside the title. */
  keys?: string
  /** Set for an action that removes something. */
  danger?: boolean
  run: () => void
}

/** A note to offer after `[[`. `link` is what goes between the brackets. */
export interface LinkSuggestion {
  title: string
  detail?: string
  link: string
}

const DEFAULT_STRINGS: MindMapStrings = {
  topic: '주제',
  idea: '아이디어',
  addBranch: '가지 추가 (Tab)',
  toggleTask: '완료 표시 (⌘L)',
  table: '표',
  text: '글',
  code: '코드',
  hiddenContent: '마크다운에서 볼 수 있는 내용',
  menuComment: '코멘트 달기',
  menuEditComment: '코멘트 고치기',
  menuHighlight: '하이라이트',
  menuUnhighlight: '하이라이트 지우기',
  menuConnect: '다른 노드와 잇기',
  menuTask: '할 일로 바꾸기',
  menuDelete: '지우기',
  menuCopyFlow: '흐름째 복사',
  copiedFlow: '흐름을 복사했습니다',
  menuEmbed: '이 노트 이어 보기',
  menuUnembed: '이어 보기 닫기',
  menuOpenNote: '노트 열기',
  embedEmpty: '이 노트에는 이어 볼 가지가 없습니다.',
  embedMissing: '노트를 찾지 못했습니다.',
  embedLoop: '이미 위에서 펼쳐진 노트입니다.',
}

export interface MindMapOptions {
  markdown?: string
  /** Centre text for a note that has no `# Title` (usually the file name). */
  fallbackTitle?: string
  /** When saving, make sure the note says `mindmap: true`. */
  marker?: boolean
  strings?: Partial<MindMapStrings>
  /** Draws the node menu with the host's own UI. Without it the map draws its own. */
  onNodeMenu?: (items: MenuItem[], event: MouseEvent) => void
  /** Shows a short message, such as "copied". Without it the map stays quiet. */
  notify?: (message: string) => void
  /** Notes to offer while typing `[[query`. Links to this map's sections (`[[#`) are offered by the map itself. */
  suggestLinks?: (query: string) => LinkSuggestion[] | Promise<LinkSuggestion[]>
  /** Fetches the note a link points at, to show its branches under the link. */
  loadNote?: (target: string) => Promise<LoadedNote | null>
  /** Shows a short message (Obsidian's Notice). */
  onNotice?: (text: string) => void
  /** Called when a link inside a node is followed. */
  onOpenLink?: (link: Link, newTab?: boolean) => void
  /** Called after every committed change with the serialized document. */
  onChange?: (markdown: string, title: string) => void
  /** How a note without its own `gaji-layout` property is laid out. Defaults to the mind map. */
  layout?: LayoutMode
}

interface Item {
  node: MNode
  el: HTMLDivElement
  label: HTMLSpanElement
  check: HTMLElement
  badge: HTMLElement
  extra: HTMLElement
  path: SVGPathElement
  sig: string
  /** What the label currently shows: 'r' + raw text, or 'p' + text rendered with links. */
  shown: string
  w: number
  h: number
  x: Spring
  y: Spring
  o: Spring
  placed: Placed
  fresh: boolean
  leaving: boolean
  held: boolean
  damping: number
}

interface Snapshot {
  tree: string
  selected: string | null
}

interface Box {
  x: number
  y: number
  w: number
  h: number
}

type Gesture =
  | { kind: 'pan'; pointerId: number; x0: number; y0: number; vx0: number; vy0: number; moved: boolean }
  /** Dragging out of a node's "+" handle: a click adds a branch, a drag onto another node connects them. */
  | { kind: 'connect'; pointerId: number; id: string; x0: number; y0: number; moved: boolean; drop: string | null; at: { x: number; y: number } }
  | {
      kind: 'node'
      pointerId: number
      id: string
      x0: number
      y0: number
      started: boolean
      ids: string[]
      drop: string | null
      /** Set when the press landed on a link: a click follows it, a drag still drags. */
      link: Link | null
      /** Pressed on a node of a multi-selection: a drag moves them all, a click selects just this one. */
      group: boolean
    }
  /** ⇧-drag on empty canvas: a rectangle that selects every node it touches. */
  | { kind: 'marquee'; pointerId: number; x0: number; y0: number; base: Set<string>; hits: Set<string>; box: HTMLDivElement }

const SVG_NS = 'http://www.w3.org/2000/svg'
/** One quiet hue per first-level branch: same lightness and chroma, only the hue turns. */
const BRANCH_HUES = [28, 75, 150, 215, 262, 305, 350]
const branchColor = (branch: number) => `oklch(0.68 0.13 ${BRANCH_HUES[branch % BRANCH_HUES.length]})`
const SHORTCUT_KEYS: Record<string, string> = {
  KeyZ: 'z', KeyA: 'a', KeyC: 'c', KeyL: 'l', KeyK: 'k', KeyJ: 'j', KeyH: 'h', Slash: '/', Digit0: '0', Equal: '=', Minus: '-', Enter: 'enter', NumpadEnter: 'enter',
}
const MIN_SCALE = 0.25
const MAX_SCALE = 2.5
const DRAG_THRESHOLD = 6
const oneLine = (s: string | null) => (s ?? '').replace(/\s*\n\s*/g, ' ').trim()

export class MindMapView {
  readonly el: HTMLDivElement
  private world: HTMLDivElement
  private edges: SVGSVGElement
  private nodes: HTMLDivElement

  private root: MNode = createNode('')
  private items = new Map<string, Item>()
  private placed = new Map<string, Placed>()
  private selectedId: string | null = null
  /**
   * Other nodes selected along with the selection (⇧-click, ⇧-drag, ⇧-arrows, ⌘A).
   * The selection itself stays the one that has focus and can be typed into.
   */
  private picked = new Set<string>()
  /** Mind map, top-down logic tree or vertical stem. */
  private layoutMode: LayoutMode = 'map'

  private mode: 'armed' | 'editing' = 'armed'
  private editOriginal = ''
  private editIsNew = false

  private undoStack: Snapshot[] = []
  private redoStack: Snapshot[] = []

  private vx = new Spring(0)
  private vy = new Spring(0)
  private vs = new Spring(1, 0.0005)
  private viewResponse = 0.45

  private gesture: Gesture | null = null
  private trail: { t: number; x: number; y: number }[] = []
  private pinchStart = 1
  private lastPress: { id: string; t: number; x: number; y: number } | null = null
  /** Connections between distant nodes, and the lines that draw them. */
  private refs: (Ref & { a: string; b: string })[] = []
  private refPaths = new Map<string, SVGPathElement>()
  private refLayer: SVGGElement
  private draft: SVGPathElement
  /** Set while choosing, with the keyboard, which node the selected one connects to (⌘K). */
  private linkFrom: string | null = null
  /** The map's own node menu, when the host does not draw one. */
  private menu: HTMLDivElement | null = null
  /** Suggestions after `[[` while editing: where the `[[` starts, what is offered, which is chosen. */
  private suggest: { el: HTMLDivElement; start: number; items: LinkSuggestion[]; index: number; query: string } | null = null

  private raf = 0
  private lastFrame = 0
  private width = 0
  private height = 0
  private fitted = false
  /**
   * Set when nodes were measured while the map was hidden (an Obsidian tab in the
   * background is `display: none`): every size read as 0, so the layout stacked
   * them all in one spot. The first resize into view measures them again.
   */
  private unmeasured = false
  private reduced: MediaQueryList
  private resizeObserver: ResizeObserver
  /** The document and window the map lives in — not necessarily the main ones (Obsidian popouts). */
  private doc: Document
  private win: Window
  private strings: MindMapStrings

  constructor(
    container: HTMLElement,
    private opts: MindMapOptions = {},
  ) {
    this.doc = container.ownerDocument
    this.win = this.doc.defaultView ?? window
    this.reduced = this.win.matchMedia('(prefers-reduced-motion: reduce)')
    this.strings = { ...DEFAULT_STRINGS, ...opts.strings }
    this.el = this.make('div')
    this.el.className = 'gj'
    this.el.dataset.layout = this.layoutMode
    this.el.tabIndex = -1
    this.world = this.make('div')
    this.world.className = 'gj-world'
    this.edges = this.doc.createElementNS(SVG_NS, 'svg')
    this.edges.classList.add('gj-edges')
    this.refLayer = this.doc.createElementNS(SVG_NS, 'g')
    this.refLayer.classList.add('gj-refs')
    this.draft = this.doc.createElementNS(SVG_NS, 'path')
    this.draft.classList.add('gj-ref', 'gj-draft')
    this.refLayer.append(this.draft)
    this.edges.append(this.refLayer)
    this.nodes = this.make('div')
    this.nodes.className = 'gj-nodes'
    this.world.append(this.edges, this.nodes)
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
    this.el.addEventListener('input', this.onInput)
    this.el.addEventListener('contextmenu', this.onContextMenu)
    this.el.addEventListener('copy', this.onCopy)
    this.el.addEventListener('focusout', this.onFocusOut)
    // Typing near the edge must never scroll the canvas itself.
    this.el.addEventListener('scroll', () => this.el.scrollTo(0, 0))
    // Safari / WKWebView report trackpad pinches as gesture events.
    this.el.addEventListener('gesturestart', this.onGestureStart)
    this.el.addEventListener('gesturechange', this.onGestureChange as EventListener)

    this.resizeObserver = new ResizeObserver(() => this.onResize())
    this.resizeObserver.observe(this.el)
    this.width = this.el.clientWidth
    this.height = this.el.clientHeight

    this.setMarkdown(opts.markdown ?? '# \n', opts.fallbackTitle)
  }

  // ───────────────────────── public API ─────────────────────────

  setMarkdown(markdown: string, fallbackTitle = this.opts.fallbackTitle) {
    this.mode = 'armed'
    this.editIsNew = false
    this.root = parseMarkdown(markdown, fallbackTitle)
    for (const it of this.items.values()) this.dispose(it)
    this.items.clear()
    this.undoStack = []
    this.redoStack = []
    this.selectedId = null
    this.sync(true)
    this.fitted = this.width > 0
    this.fit(false)
    this.select(this.root.id)
  }

  get layout(): LayoutMode {
    return this.layoutMode
  }

  /**
   * Switches between the mind map, the logic tree and the vertical stem, keeping the
   * selection. The choice is saved in the note (`gaji-layout`) and can be undone.
   */
  setLayout(mode: LayoutMode) {
    if (mode === this.layoutMode) return
    const changed = this.mutate(() => {
      if (mode === 'map') delete this.root.layout
      else this.root.layout = mode
    })
    if (changed) this.fit()
  }

  /** Follows the layout the tree asks for; returns true when it changed. */
  private followLayout() {
    const mode = this.root.layout ?? this.opts.layout ?? 'map'
    if (mode === this.layoutMode) return false
    this.layoutMode = mode
    this.el.dataset.layout = mode
    // Node widths depend on the layout (a tree keeps labels narrower), so measure again.
    for (const it of this.items.values()) it.sig = ''
    return true
  }

  getMarkdown() {
    return toMarkdown(this.root, { marker: this.opts.marker })
  }

  get title() {
    return this.root.text
  }

  focus() {
    this.select(this.selectedId ?? this.root.id)
  }

  /** Select the root and put the caret in it — used for brand-new maps. */
  editRoot() {
    this.select(this.root.id)
    this.beginEdit('end')
  }

  fit(animated = true) {
    if (!this.width || !this.height) return
    let l = Infinity, t = Infinity, r = -Infinity, b = -Infinity
    for (const p of this.placed.values()) {
      l = Math.min(l, p.x - p.w / 2)
      r = Math.max(r, p.x + p.w / 2)
      t = Math.min(t, p.y - p.h / 2)
      b = Math.max(b, p.y + p.h / 2)
    }
    if (!isFinite(l)) return
    const pad = 96
    const s = Math.max(
      MIN_SCALE,
      Math.min(1, (this.width - pad * 2) / Math.max(1, r - l), (this.height - pad * 2) / Math.max(1, b - t)),
    )
    this.moveView(this.width / 2 - ((l + r) / 2) * s, this.height / 2 - ((t + b) / 2) * s, s, animated)
  }

  zoomBy(factor: number) {
    const s = clamp(this.vs.target * factor, MIN_SCALE, MAX_SCALE)
    const cx = this.width / 2
    const cy = this.height / 2
    const k = s / this.vs.target
    this.moveView(cx - (cx - this.vx.target) * k, cy - (cy - this.vy.target) * k, s, true)
  }

  get scale() {
    return this.vs.target
  }

  /** While text is being typed, undo belongs to the text; otherwise it steps the map back. */
  undo() {
    // execCommand is deprecated, but it is still the only way to undo typing inside a contenteditable.
    if (this.mode === 'editing') this.doc.execCommand('undo')
    else this.timeTravel(this.undoStack, this.redoStack)
  }

  redo() {
    if (this.mode === 'editing') this.doc.execCommand('redo')
    else this.timeTravel(this.redoStack, this.undoStack)
  }

  destroy() {
    this.win.cancelAnimationFrame(this.raf)
    this.resizeObserver.disconnect()
    this.el.remove()
  }

  // ───────────────────────── tree → screen ─────────────────────────

  /** Creates elements in the map's own document (an Obsidian popout window has its own). */
  private make<K extends keyof HTMLElementTagNameMap>(tag: K): HTMLElementTagNameMap[K] {
    return this.doc.createElement(tag)
  }

  private get animated() {
    return !this.reduced.matches
  }

  private createItem(node: MNode): Item {
    const el = this.make('div')
    el.className = 'gj-node'
    el.dataset.id = node.id
    const dot = this.make('i')
    dot.className = 'gj-dot'
    const check = this.make('span')
    check.className = 'gj-check'
    check.title = this.strings.toggleTask
    const label = this.make('span')
    label.className = 'gj-label'
    label.spellcheck = false
    label.textContent = node.text
    const badge = this.make('b')
    badge.className = 'gj-badge'
    const extra = this.make('span')
    extra.className = 'gj-extra'
    extra.title = this.strings.hiddenContent
    const add = this.make('span')
    add.className = 'gj-add'
    add.title = this.strings.addBranch
    el.append(dot, check, label, extra, badge, add)
    this.nodes.append(el)
    const path = this.doc.createElementNS(SVG_NS, 'path')
    this.edges.append(path)
    const item: Item = {
      node, el, label, check, badge, extra, path,
      sig: '', shown: 'r' + node.text, w: 0, h: 0,
      x: new Spring(0), y: new Spring(0), o: new Spring(0, 0.005),
      placed: { id: node.id, x: 0, y: 0, w: 0, h: 0, side: 0, depth: 0, branch: -1, parent: null },
      fresh: true, leaving: false, held: false, damping: 1,
    }
    this.items.set(node.id, item)
    return item
  }

  /** A short mark for what this node carries that the map cannot show, such as a table. */
  private extraMark(node: MNode) {
    const lines = (node.trail ?? []).filter((l) => l.trim())
    if (!lines.length) return ''
    if (lines.some((l) => /^\s*(```|~~~)/.test(l))) return this.strings.code
    if (lines.every((l) => /^\s*\|/.test(l))) return this.strings.table
    return this.strings.text
  }

  private renderLabel(it: Item, raw: boolean) {
    const shown = (raw ? 'r' : 'p') + it.node.text
    if (shown === it.shown && (raw || it.label.childNodes.length)) return
    it.shown = shown
    // The selected node shows what was typed (`**bold**`, `[[Note]]`); the rest show it formatted.
    if (raw) {
      // As typed, but with comments and the bookkeeping of connections (`^id`, `[[#^id]]`) set back.
      const parts = it.node.text.split(/(%%[\s\S]*?%%|\[\[#[^\]]*\]\]|\s\^[A-Za-z0-9-]+\s*$)/)
      if (parts.length === 1) it.label.textContent = it.node.text
      else
        it.label.replaceChildren(
          ...parts.filter(Boolean).map((part) => {
            if (!/^(%%|\[\[#|\s\^)/.test(part)) return this.doc.createTextNode(part)
            const span = this.make('span')
            span.className = part.startsWith('%%') ? 'gj-raw-comment' : 'gj-raw-ref'
            span.textContent = part
            return span
          }),
        )
      return
    }
    const inline = parseInline(it.node.text)
    if (!hasInline(inline)) {
      // Plain text, minus anything that is not shown (a block id, escapes).
      it.label.textContent = inline.map((n) => (n.kind === 'text' ? n.text : '')).join('')
      return
    }
    it.label.replaceChildren(...inline.map((n) => this.renderInline(n)))
  }

  private renderInline(n: Inline): Node {
    switch (n.kind) {
      case 'text':
        return this.doc.createTextNode(n.text)
      case 'link': {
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
      case 'ref': {
        // A plain reference shows as a line between the nodes; one with a label shows its label.
        if (!n.text) return this.doc.createTextNode('')
        const span = this.make('span')
        span.className = 'gj-link'
        span.dataset.kind = n.link.kind
        span.dataset.target = n.link.target
        span.textContent = n.text
        return span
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
        el.append(...n.children.map((c) => this.renderInline(c)))
        return el
      }
    }
  }

  private dispose(it: Item) {
    it.el.remove()
    it.path.remove()
  }

  /** Reconciles DOM items with the tree and retargets every spring. */
  private sync(immediate = false) {
    this.followLayout()
    const visible = new Set<string>()
    const walk = (node: MNode, depth: number) => {
      visible.add(node.id)
      const it = this.items.get(node.id) ?? this.createItem(node)
      it.node = node
      if (it.leaving) {
        it.leaving = false
        it.el.classList.remove('leaving')
      }
      it.el.classList.toggle('foreign', node.foreign !== undefined)
      it.path.classList.toggle('foreign', node.foreign !== undefined)
      const editingThis = this.mode === 'editing' && node.id === this.selectedId
      // The selected node shows its source text (`[[Note]]`); every other node shows links rendered.
      if (!editingThis) this.renderLabel(it, node.id === this.selectedId)
      const hidden = node.collapsed ? countDescendants(node) : 0
      const level = String(Math.min(depth, 2))
      const task = node.task === undefined ? '' : isDone(node) ? 'done' : 'todo'
      const extra = this.extraMark(node)
      const sig = `${level}|${hidden}|${task}|${extra}|${editingThis ? 'e' + it.label.textContent : it.shown}`
      if (sig !== it.sig) {
        it.sig = sig
        it.el.dataset.depth = level
        if (task) it.el.dataset.task = task
        else delete it.el.dataset.task
        it.label.dataset.placeholder = depth === 0 ? this.strings.topic : this.strings.idea
        it.badge.textContent = hidden ? String(hidden) : ''
        it.extra.textContent = extra
        it.w = it.el.offsetWidth
        it.h = it.el.offsetHeight
        // Even an empty node has padding, so zero means nothing is being laid out.
        if (!it.w) this.unmeasured = true
      }
      if (!node.collapsed) node.children.forEach((c) => walk(c, depth + 1))
    }
    walk(this.root, 0)
    // Nodes deleted or folded away drop out of a multi-selection.
    for (const id of this.picked) if (!visible.has(id) || id === this.selectedId) this.picked.delete(id)
    for (const [id, it] of this.items) it.el.classList.toggle('picked', this.picked.has(id))

    this.placed = layoutFor(this.layoutMode, this.root, (id) => this.items.get(id)!)
    const jump = immediate || !this.animated

    for (const p of this.placed.values()) {
      const it = this.items.get(p.id)!
      it.placed = p
      it.el.dataset.side = String(p.side)
      const color = p.branch < 0 ? '' : branchColor(p.branch)
      it.el.style.setProperty('--gj-branch', color)
      it.path.style.setProperty('--gj-branch', color)
      if (it.fresh) {
        // New nodes grow out of the parent's outer edge — the exact point their line
        // leaves from — so the line starts at zero length and simply extends.
        const from = (p.parent && this.items.get(p.parent)) || null
        const start = from ? this.growPoint({ x: from.x.value, y: from.y.value, w: from.w, h: from.h }, p, p.side) : p
        it.x.set(start.x)
        it.y.set(start.y)
        it.o.set(0)
        it.fresh = false
      }
      it.x.target = p.x
      it.y.target = p.y
      it.o.target = 1
      if (jump) {
        it.x.set(p.x)
        it.y.set(p.y)
        if (immediate) it.o.set(1)
      }
    }

    for (const [id, it] of this.items) {
      if (visible.has(id)) continue
      if (immediate) {
        this.dispose(it)
        this.items.delete(id)
        continue
      }
      if (it.leaving) continue
      // …and leave the way they arrived: back into the nearest surviving ancestor.
      it.leaving = true
      it.el.classList.remove('selected', 'editing')
      it.el.classList.add('leaving')
      it.label.removeAttribute('contenteditable')
      let pid = it.placed.parent
      while (pid && !visible.has(pid)) pid = this.items.get(pid)?.placed.parent ?? null
      const home = pid ? this.placed.get(pid) : null
      if (home && !jump) {
        // …retracting into the same edge point they grew from.
        const side = it.placed.side || (it.placed.x >= home.x ? 1 : -1)
        const end = this.growPoint(home, it, side)
        it.x.target = end.x
        it.y.target = end.y
      }
      it.o.target = 0
    }
    this.markTrail()
    this.syncRefs()
    // Paint the starting state now: a new node must never show for a frame at the
    // world origin (on top of the root) before the animation loop first runs.
    this.draw()
    this.kick()
  }

  /**
   * Works out which connections to draw. An end hidden in a collapsed branch is drawn
   * to the nearest visible node above it, so the connection does not silently vanish.
   */
  private syncRefs() {
    const visible = (id: string): string | null => {
      for (let n = findNode(this.root, id); n; n = findParent(this.root, n.id)) {
        const it = this.items.get(n.id)
        if (it && !it.leaving && this.placed.has(n.id)) return n.id
      }
      return null
    }
    const next: (Ref & { a: string; b: string })[] = []
    for (const r of findRefs(this.root)) {
      const a = visible(r.from)
      const b = visible(r.to)
      if (a && b && a !== b) next.push({ ...r, a, b })
    }
    this.refs = next
    const keep = new Set(next.map((r) => `${r.from}>${r.to}`))
    for (const [key, path] of this.refPaths) {
      if (!keep.has(key)) {
        path.remove()
        this.refPaths.delete(key)
      }
    }
    for (const key of keep) {
      if (this.refPaths.has(key)) continue
      const path = this.doc.createElementNS(SVG_NS, 'path')
      path.classList.add('gj-ref')
      this.refLayer.insertBefore(path, this.draft)
      this.refPaths.set(key, path)
    }
    this.markRefs()
  }

  /** Connections touching the selection are drawn clearly; the rest stay faint. */
  private markRefs() {
    const sel = this.selectedId
    for (const r of this.refs) {
      this.refPaths.get(`${r.from}>${r.to}`)?.classList.toggle('active', !!sel && (r.from === sel || r.to === sel))
    }
  }

  /**
   * A curve between two nodes. Side by side, it leaves each from the side facing the
   * other. Stacked in a column, it bows out on the column's outer side, so it never
   * runs through the nodes in between.
   */
  private refPath(a: Box, b: Box, side: number) {
    const dx = b.x - a.x
    if (Math.abs(dx) > (a.w + b.w) / 2) {
      const sx = Math.sign(dx)
      const x1 = a.x + (sx * a.w) / 2
      const x2 = b.x - (sx * b.w) / 2
      const bend = Math.max(36, Math.abs(x2 - x1) * 0.45)
      return `M${x1},${a.y}C${x1 + sx * bend},${a.y} ${x2 - sx * bend},${b.y} ${x2},${b.y}`
    }
    const sx = side || 1
    const x1 = a.x + (sx * a.w) / 2
    const x2 = b.x + (sx * b.w) / 2
    const outer = sx > 0 ? Math.max(x1, x2) : Math.min(x1, x2)
    const xc = outer + sx * (28 + Math.abs(b.y - a.y) * 0.22)
    return `M${x1},${a.y}C${xc},${a.y} ${xc},${b.y} ${x2},${b.y}`
  }

  private box(it: Item): Box {
    return { x: it.x.value, y: it.y.value, w: it.w, h: it.h }
  }

  /** Colour appears on the lines only along the path from the root to the selection. */
  private markTrail() {
    const trail = new Set<string>()
    for (let id = this.selectedId; id; id = this.placed.get(id)?.parent ?? null) trail.add(id)
    for (const [id, it] of this.items) it.path.classList.toggle('trail', trail.has(id) && !it.leaving)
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
    let moving = false

    for (const [id, it] of this.items) {
      if (it.held) continue
      const a = it.x.step(dt, 0.4, it.damping)
      const b = it.y.step(dt, 0.4, it.damping)
      const c = it.o.step(dt, 0.28, 1)
      if (!a && !b) it.damping = 1
      if (a || b || c) moving = true
      else if (it.leaving) {
        this.dispose(it)
        this.items.delete(id)
      }
    }
    const v1 = this.vx.step(dt, this.viewResponse, 1)
    const v2 = this.vy.step(dt, this.viewResponse, 1)
    const v3 = this.vs.step(dt, this.viewResponse, 1)
    moving ||= v1 || v2 || v3

    this.draw()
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


  private draw() {
    const still = this.vx.resting && this.vy.resting && this.vs.resting
    // At rest, whole pixels: a fractional offset blurs text as much as a cached layer does.
    const x = still ? Math.round(this.vx.value) : this.vx.value
    const y = still ? Math.round(this.vy.value) : this.vy.value
    this.world.style.transform = `translate(${x}px, ${y}px) scale(${this.vs.value})`
    for (const it of this.items.values()) {
      const settle = it.x.resting && it.y.resting && !it.held
      const left = it.x.value - it.w / 2
      const top = it.y.value - it.h / 2
      it.el.style.transform = `translate(${settle ? Math.round(left) : left}px, ${settle ? Math.round(top) : top}px)`
      it.el.style.opacity = String(it.o.value)
      const parent = it.placed.parent ? this.items.get(it.placed.parent) : null
      if (!parent) {
        it.path.removeAttribute('d')
        continue
      }
      it.path.setAttribute('d', this.linkPath(it, parent))
      it.path.style.opacity = String(it.o.value * Math.min(1, parent.o.value))
    }
    for (const r of this.refs) {
      const a = this.items.get(r.a)
      const b = this.items.get(r.b)
      const path = this.refPaths.get(`${r.from}>${r.to}`)
      if (!a || !b || !path) continue
      path.setAttribute('d', this.refPath(this.box(a), this.box(b), a.placed.side || b.placed.side))
      path.style.opacity = String(Math.min(a.o.value, b.o.value))
    }
    this.drawDraft()
  }

  /** The line being drawn while connecting: to the pointer, or to the node chosen with the keyboard. */
  private drawDraft() {
    const g = this.gesture
    let from: Item | undefined
    let to: Box | null = null
    if (g?.kind === 'connect' && g.moved) {
      from = this.items.get(g.id)
      const drop = g.drop ? this.items.get(g.drop) : null
      to = drop ? this.box(drop) : { x: g.at.x, y: g.at.y, w: 0, h: 0 }
    } else if (this.linkFrom && this.selectedId && this.selectedId !== this.linkFrom) {
      from = this.items.get(this.linkFrom)
      const sel = this.items.get(this.selectedId)
      to = sel ? this.box(sel) : null
    }
    if (from && to) this.draft.setAttribute('d', this.refPath(this.box(from), to, from.placed.side))
    else this.draft.removeAttribute('d')
  }

  /**
   * Where a child's centre sits when it has just grown out of its parent (or is about
   * to retract into it): the point its line leaves from, so the line starts at zero length.
   */
  private growPoint(parent: Box, child: { w: number; h: number }, side: number) {
    if (this.layoutMode === 'tree') return { x: parent.x, y: parent.y + parent.h / 2 + child.h / 2 }
    if (this.layoutMode === 'trunk') {
      return { x: parent.x - parent.w / 2 + TRUNK_INSET + child.w / 2, y: parent.y + parent.h / 2 + child.h / 2 }
    }
    return { x: parent.x + (side || 1) * (parent.w / 2 + child.w / 2), y: parent.y }
  }

  private linkPath(it: Item, parent: Item) {
    if (this.layoutMode === 'tree') {
      // Down from the parent, along a shared bar, down into the child: siblings'
      // lines overlap on the bar, so a level reads as one bracket.
      const x1 = parent.x.value
      const y1 = parent.y.value + parent.h / 2
      const x2 = it.x.value
      const y2 = it.y.value - it.h / 2
      const my = (y1 + y2) / 2
      const dx = x2 - x1
      const r = Math.max(0, Math.min(8, Math.abs(dx) / 2, (y2 - y1) / 2))
      if (r < 0.5) return `M${x1},${y1}V${my}H${x2}V${y2}`
      const s = Math.sign(dx)
      return `M${x1},${y1}V${my - r}Q${x1},${my} ${x1 + s * r},${my}H${x2 - s * r}Q${x2},${my} ${x2},${my + r}V${y2}`
    }
    if (this.layoutMode === 'trunk') {
      // Down the parent's stem, then a rounded turn into the child's left edge.
      // Siblings share the stem, so together they draw one line.
      const tx = parent.x.value - parent.w / 2 + TRUNK_INSET
      const y1 = parent.y.value + parent.h / 2
      const x2 = it.x.value - it.w / 2
      const y2 = it.y.value
      const r = Math.max(0, Math.min(8, y2 - y1, x2 - tx))
      return `M${tx},${y1}V${y2 - r}Q${tx},${y2} ${tx + r},${y2}H${x2}`
    }
    const side = it.placed.side || 1
    const x1 = parent.x.value + (side * parent.w) / 2
    const y1 = parent.y.value
    const x2 = it.x.value - (side * it.w) / 2
    const y2 = it.y.value
    const mx = (x1 + x2) / 2
    return `M${x1},${y1}C${mx},${y1} ${mx},${y2} ${x2},${y2}`
  }

  // ───────────────────────── view (pan / zoom) ─────────────────────────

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

  /** Stop any view animation where it is, so a new gesture starts from the live value. */
  private grabView() {
    this.vx.set(this.vx.value)
    this.vy.set(this.vy.value)
    this.vs.set(this.vs.value)
  }

  private zoomAt(clientX: number, clientY: number, scale: number) {
    const rect = this.el.getBoundingClientRect()
    const px = clientX - rect.left
    const py = clientY - rect.top
    const s = clamp(scale, MIN_SCALE, MAX_SCALE)
    const k = s / this.vs.value
    this.vx.set(px - (px - this.vx.value) * k)
    this.vy.set(py - (py - this.vy.value) * k)
    this.vs.set(s)
    this.kick()
  }

  /** Pan just enough to bring a node into view. */
  private reveal(id: string) {
    const p = this.placed.get(id)
    if (!p || !this.width) return
    const s = this.vs.target
    const margin = 72
    const l = this.vx.target + (p.x - p.w / 2) * s
    const r = this.vx.target + (p.x + p.w / 2) * s
    const t = this.vy.target + (p.y - p.h / 2) * s
    const b = this.vy.target + (p.y + p.h / 2) * s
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
    if (this.unmeasured) {
      this.unmeasured = false
      this.width = w
      this.height = h
      for (const it of this.items.values()) it.sig = ''
      this.sync(true)
      this.fitted = true
      this.fit(false)
      return
    }
    if (!this.fitted) {
      this.width = w
      this.height = h
      this.fitted = true
      this.fit(false)
      return
    }
    // Keep the map anchored to the centre of the window.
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
    this.closeMenu()
    this.grabView()
    if (e.ctrlKey || e.metaKey) {
      this.zoomAt(e.clientX, e.clientY, this.vs.value * Math.exp(-e.deltaY * 0.01))
    } else {
      this.vx.set(this.vx.value - e.deltaX)
      this.vy.set(this.vy.value - e.deltaY)
      this.kick()
    }
  }

  private onGestureStart = (e: Event) => {
    e.preventDefault()
    this.grabView()
    this.pinchStart = this.vs.value
  }

  private onGestureChange = (e: Event & { scale: number; clientX: number; clientY: number }) => {
    e.preventDefault()
    this.zoomAt(e.clientX, e.clientY, this.pinchStart * e.scale)
  }

  // ───────────────────────── pointer ─────────────────────────

  private toWorld(clientX: number, clientY: number) {
    const rect = this.el.getBoundingClientRect()
    return {
      x: (clientX - rect.left - this.vx.value) / this.vs.value,
      y: (clientY - rect.top - this.vy.value) / this.vs.value,
    }
  }

  private onPointerDown = (e: PointerEvent) => {
    const target = e.target as HTMLElement
    if (target.closest('.gj-menu, .gj-suggest')) return
    this.closeMenu()
    if (e.button !== 0 || this.gesture) return
    const nodeEl = target.closest<HTMLElement>('.gj-node')
    const id = nodeEl?.dataset.id
    this.trail = [{ t: e.timeStamp, x: e.clientX, y: e.clientY }]

    if (id && this.items.has(id) && !this.items.get(id)!.leaving) {
      if (target.closest('.gj-add') && !this.isForeign(id)) {
        // Click: grow a branch, as Tab does. Drag onto another node: connect the two.
        e.preventDefault()
        this.select(id)
        this.gesture = { kind: 'connect', pointerId: e.pointerId, id, x0: e.clientX, y0: e.clientY, moved: false, drop: null, at: this.toWorld(e.clientX, e.clientY) }
        this.el.setPointerCapture(e.pointerId)
        return
      }
      if (this.linkFrom) {
        // Choosing a node to connect to (⌘K): a click picks it.
        e.preventDefault()
        this.finishLinking(id)
        return
      }
      if (target.closest('.gj-check')) {
        // Ticking a box leaves the selection where it was, so a list can be checked off in a row.
        e.preventDefault()
        this.toggleTask(id)
        return
      }
      if (this.mode === 'editing' && id === this.selectedId) return // let the caret follow the click
      e.preventDefault()
      if (e.metaKey || e.ctrlKey) {
        // ⌘-click (Ctrl-click) a node with a link: open it in a new tab, wherever the node was clicked.
        const on = target.closest<HTMLElement>('.gj-link')
        const node = findNode(this.root, id)
        const link = on
          ? ({ kind: on.dataset.kind, target: on.dataset.target } as Link)
          : (parseLinks(node?.text ?? '').find((seg) => seg.link)?.link ?? (node?.foreign !== undefined ? ({ kind: 'wiki', target: node.foreign }) : undefined))
        if (link) {
          this.skipMenuUntil = e.timeStamp + 600 // on macOS a Ctrl-click also asks for the menu
          this.followLink(link, true)
          return
        }
      }
      if (e.shiftKey) {
        // ⇧-click adds the node to the selection, or takes it out again.
        this.lastPress = null
        this.togglePick(id)
        return
      }
      if (target.closest('.gj-badge') || e.altKey) {
        this.select(id)
        this.toggleCollapse(id)
        return
      }
      // A second press on the same node within a moment is a double-click: put the
      // caret in it. (Detected here because a captured pointer retargets `dblclick`
      // to the canvas, so that event never names the node.)
      const prev = this.lastPress
      this.lastPress = { id, t: e.timeStamp, x: e.clientX, y: e.clientY }
      if (prev && prev.id === id && e.timeStamp - prev.t < 450 && Math.hypot(e.clientX - prev.x, e.clientY - prev.y) < 6) {
        this.lastPress = null
        this.select(id)
        // A branch from another note is edited in that note: go there.
        const from = findNode(this.root, id)?.foreign
        if (from !== undefined) this.opts.onOpenLink?.({ kind: 'wiki', target: from })
        else this.beginEdit('end')
        return
      }
      const linkEl = id === this.selectedId ? null : target.closest<HTMLElement>('.gj-link')
      const link = linkEl ? ({ kind: linkEl.dataset.kind, target: linkEl.dataset.target } as Link) : null
      // Pressing one of several selected nodes keeps them all, so they can be dragged together;
      // letting go without dragging selects just that one.
      const group = !link && this.picked.size > 0 && this.isSelected(id)
      if (!link && !group) this.select(id)
      if (link || group || id !== this.root.id) {
        this.gesture = { kind: 'node', pointerId: e.pointerId, id, x0: e.clientX, y0: e.clientY, started: false, ids: [], drop: null, link, group }
        this.el.setPointerCapture(e.pointerId)
      }
      return
    }

    e.preventDefault()
    this.lastPress = null
    this.commitEdit()
    if (e.shiftKey) {
      // ⇧-drag on empty canvas draws a selection rectangle instead of moving the view.
      const box = this.make('div')
      box.className = 'gj-marquee'
      this.el.append(box)
      const base = new Set(this.picked)
      if (this.selectedId) base.add(this.selectedId)
      this.gesture = { kind: 'marquee', pointerId: e.pointerId, x0: e.clientX, y0: e.clientY, base, hits: new Set(), box }
      this.el.setPointerCapture(e.pointerId)
      return
    }
    this.grabView()
    this.gesture = { kind: 'pan', pointerId: e.pointerId, x0: e.clientX, y0: e.clientY, vx0: this.vx.value, vy0: this.vy.value, moved: false }
    this.el.setPointerCapture(e.pointerId)
  }

  private onPointerMove = (e: PointerEvent) => {
    const g = this.gesture
    if (!g || g.pointerId !== e.pointerId) return
    this.trail.push({ t: e.timeStamp, x: e.clientX, y: e.clientY })
    if (this.trail.length > 8) this.trail.shift()
    const dx = e.clientX - g.x0
    const dy = e.clientY - g.y0

    if (g.kind === 'connect') {
      if (!g.moved && Math.hypot(dx, dy) < DRAG_THRESHOLD) return
      g.moved = true
      this.el.classList.add('connecting')
      g.at = this.toWorld(e.clientX, e.clientY)
      const over = this.nodeAt(g.at, [g.id])
      if (over !== g.drop) {
        if (g.drop) this.items.get(g.drop)?.el.classList.remove('drop')
        g.drop = over
        if (over) this.items.get(over)?.el.classList.add('drop')
      }
      this.drawDraft()
      return
    }

    if (g.kind === 'marquee') {
      this.drawMarquee(g, e.clientX, e.clientY)
      return
    }

    if (g.kind === 'pan') {
      if (!g.moved && Math.hypot(dx, dy) < 3) return
      g.moved = true
      this.el.classList.add('panning')
      this.vx.set(g.vx0 + dx)
      this.vy.set(g.vy0 + dy)
      this.kick()
      return
    }

    if (!g.started) {
      if (g.id === this.root.id || this.isForeign(g.id) || Math.hypot(dx, dy) < DRAG_THRESHOLD) return
      g.started = true
      if (g.link) this.select(g.id)
      // A multi-selection travels together: every selected branch, with what is under it.
      const moving = g.group ? this.movableTops().map((n) => n.id) : [g.id]
      if (!moving.length) return
      g.ids = moving.flatMap((id) => subtreeIds(findNode(this.root, id)!)).filter((id) => this.items.has(id))
      for (const id of g.ids) {
        const it = this.items.get(id)!
        it.held = true
        it.el.classList.add('dragging')
      }
      this.el.classList.add('dragging-node')
    }
    // The whole branch stays glued to the pointer, offset from where it was grabbed.
    const s = this.vs.value
    for (const id of g.ids) {
      const it = this.items.get(id)!
      it.x.value = it.x.target + dx / s
      it.y.value = it.y.target + dy / s
      it.x.velocity = it.y.velocity = 0
    }
    this.setDrop(g, this.dropTarget(g, e.clientX, e.clientY))
    this.kick()
  }

  private onPointerUp = (e: PointerEvent) => {
    const g = this.gesture
    if (!g || g.pointerId !== e.pointerId) return
    this.gesture = null
    if (this.el.hasPointerCapture(e.pointerId)) this.el.releasePointerCapture(e.pointerId)
    const v = this.releaseVelocity(e.timeStamp)

    if (g.kind === 'connect') {
      this.el.classList.remove('connecting')
      if (g.drop) this.items.get(g.drop)?.el.classList.remove('drop')
      this.drawDraft()
      if (e.type === 'pointercancel') return
      if (!g.moved) this.addChild()
      else if (g.drop) this.connect(g.id, g.drop)
      return
    }

    if (g.kind === 'marquee') {
      g.box.remove()
      this.finishMarquee(g)
      return
    }

    if (g.kind === 'pan') {
      this.el.classList.remove('panning')
      if (!g.moved) {
        this.select(null)
        return
      }
      if (this.animated && Math.hypot(v.x, v.y) > 120) {
        // Throw the canvas: land where the flick was heading, at the hand's speed.
        this.viewResponse = 0.6
        this.vx.target = this.vx.value + project(v.x)
        this.vy.target = this.vy.value + project(v.y)
        this.vx.velocity = v.x
        this.vy.velocity = v.y
        this.kick()
      }
      return
    }

    if (!g.started) {
      if (g.link && e.type === 'pointerup') this.followLink(g.link)
      else if (g.group && e.type === 'pointerup') this.select(g.id)
      return
    }
    const s = this.vs.value
    for (const id of g.ids) {
      const it = this.items.get(id)
      if (!it) continue
      it.held = false
      it.el.classList.remove('dragging')
      if (this.animated) {
        it.x.velocity = v.x / s
        it.y.velocity = v.y / s
        it.damping = 0.8
      } else {
        it.x.value = it.x.target
        it.y.value = it.y.target
      }
    }
    this.el.classList.remove('dragging-node')
    const drop = g.drop
    this.setDrop(g, null)

    if (e.type === 'pointercancel') {
      this.kick()
      return
    }
    if (drop && g.group) {
      // Several branches dropped on a node: each moves under it, in outline order.
      const moving = this.movableTops().map((n) => n.id)
      this.mutate(() => {
        const parent = findNode(this.root, drop)!
        parent.collapsed = false
        return moving.map((id) => moveNode(this.root, id, drop)).some(Boolean)
      })
    } else if (drop) {
      this.mutate(() => {
        const parent = findNode(this.root, drop)!
        parent.collapsed = false
        return moveNode(this.root, g.id, drop)
      })
    } else if (!g.group) {
      this.reorder(g.id, this.toWorld(e.clientX, e.clientY))
    }
    this.kick()
  }

  /** A link to another node of this map selects that node; any other link goes to the host. */
  private skipMenuUntil = 0

  private followLink(link: Link, newTab = false) {
    const target = link.kind === 'wiki' && link.target.startsWith('#') ? resolveRef(this.root, link.target) : null
    if (target) {
      for (let n = findParent(this.root, target.id); n; n = findParent(this.root, n.id)) n.collapsed = false
      this.sync()
      this.select(target.id)
      this.reveal(target.id)
      return
    }
    this.opts.onOpenLink?.(link, newTab)
  }

  private nodeAt(p: { x: number; y: number }, except: string[] = []): string | null {
    const slop = 8
    for (const [id, it] of this.items) {
      if (it.leaving || except.includes(id)) continue
      if (Math.abs(p.x - it.x.value) <= it.w / 2 + slop && Math.abs(p.y - it.y.value) <= it.h / 2 + slop) return id
    }
    return null
  }

  /** Connects two nodes, or disconnects them if they already are. */
  private connect(fromId: string, toId: string) {
    this.mutate(() => {
      const from = findNode(this.root, fromId)
      const to = findNode(this.root, toId)
      if (!from || !to || from.foreign !== undefined || to.foreign !== undefined) return false
      return toggleRef(this.root, from, to, randomBlockId)
    })
    // The texts changed under the labels: draw them again.
    for (const it of this.items.values()) it.shown = ''
    this.sync()
    this.select(fromId)
  }

  // ───────────────────────── showing a linked note under its link ─────────────────────────

  private isForeign(id: string) {
    return findNode(this.root, id)?.foreign !== undefined
  }

  /** The note a node points at, when the node is nothing but one link to a note. */
  private embedTarget(node: MNode): string | null {
    if (node === this.root) return null
    const parts = parseLinks(splitTail(node.text).main).filter((seg) => seg.link || seg.text.trim())
    const link = parts.length === 1 ? parts[0].link : undefined
    return link?.kind === 'wiki' && !link.target.startsWith('#') ? link.target : null
  }

  /**
   * Shows the linked note's branches under the link, or takes them away again. They
   * live only on screen: nothing is written to either note, and reopening the map
   * shows it as it is in the file.
   */
  private async toggleEmbed(id: string) {
    const node = findNode(this.root, id)
    if (!node) return
    this.commitEdit()
    if (node.embedded) {
      node.children = node.children.filter((c) => c.foreign === undefined)
      delete node.embedded
      this.sync()
      this.select(id)
      return
    }
    const target = this.embedTarget(node)
    if (!target || !this.opts.loadNote) return
    const note = await this.opts.loadNote(target)
    const here = findNode(this.root, id) // the map may have changed while the note was read
    if (!here || here.embedded) return
    if (!note) return this.opts.onNotice?.(this.strings.embedMissing)
    // A note already open above this link (or the map itself) would unfold for ever.
    const above = new Set<string>()
    for (let n: MNode | null = here; n; n = findParent(this.root, n.id)) if (n.foreign !== undefined) above.add(n.foreign)
    if (note.self || above.has(note.key)) return this.opts.onNotice?.(this.strings.embedLoop)
    const branches = parseMarkdown(note.markdown).children
    if (!branches.length) return this.opts.onNotice?.(this.strings.embedEmpty)
    const mark = (n: MNode) => {
      n.foreign = note.key
      n.children.forEach(mark)
    }
    branches.forEach(mark)
    here.children.push(...branches)
    here.embedded = true
    here.collapsed = false
    this.sync()
    this.select(id)
    this.reveal(id)
  }

  // ───────────────────────── node menu ─────────────────────────

  private onContextMenu = (e: MouseEvent) => {
    const id = (e.target as HTMLElement).closest<HTMLElement>('.gj-node')?.dataset.id
    if (!id || !this.items.has(id) || (e.target as HTMLElement).closest('.gj-menu, .gj-suggest')) return
    e.preventDefault()
    if (e.timeStamp < this.skipMenuUntil) return
    if (this.mode === 'editing' && id === this.selectedId) this.commitEdit()
    this.closeMenu()
    // Right-clicking one of several selected nodes keeps them all: the menu acts on every one.
    if (!this.isSelected(id)) this.select(id)
    const items = this.menuItems(id)
    if (this.opts.onNodeMenu) this.opts.onNodeMenu(items, e)
    else this.openMenu(items, e.clientX, e.clientY)
  }

  private menuItems(id: string): MenuItem[] {
    const node = findNode(this.root, id)
    if (!node) return []
    const t = this.strings
    if (this.picked.size) {
      // Several selected: only what makes sense for all of them, applied to every one.
      const count = this.selectedIds().size
      return [
        { title: `${t.menuHighlight} · ${count}`, icon: 'highlighter', keys: '⇧⌘H', run: () => this.toggleHighlights() },
        { title: `${t.menuTask} · ${count}`, icon: 'square-check', keys: '⌘L', run: () => this.toggleTasks() },
        { title: `${t.menuCopyFlow} · ${count}`, icon: 'copy', keys: '⇧⌘C', run: () => this.copyFlow() },
        { title: `${t.menuDelete} · ${count}`, icon: 'trash-2', keys: '⌫', danger: true, run: () => this.deleteSelected() },
      ]
    }
    const isRoot = node === this.root
    const items: MenuItem[] = []
    if (this.opts.loadNote && (node.embedded || this.embedTarget(node))) {
      items.push({ title: node.embedded ? t.menuUnembed : t.menuEmbed, icon: node.embedded ? 'fold-vertical' : 'unfold-vertical', run: () => void this.toggleEmbed(id) })
    }
    if (node.foreign !== undefined) {
      // Shown from another note: it can be looked at and opened, nothing more.
      const from = node.foreign
      items.push({ title: t.menuOpenNote, icon: 'file-text', run: () => this.opts.onOpenLink?.({ kind: 'wiki', target: from }) })
      return items
    }
    if (!isRoot) {
      const hasComment = /%%[\s\S]*?%%/.test(node.text)
      items.push({ title: hasComment ? t.menuEditComment : t.menuComment, icon: 'message-square', keys: '⌘J', run: () => this.writeComment() })
    }
    const lit = toggleHighlight(node.text).length < node.text.length
    items.push({ title: lit ? t.menuUnhighlight : t.menuHighlight, icon: 'highlighter', keys: '⇧⌘H', run: () => this.toggleNodeHighlight() })
    if (!isRoot) {
      items.push({ title: t.menuConnect, icon: 'spline', keys: '⌘K', run: () => this.startLinking() })
      if (node.task === undefined && node.heading === undefined)
        items.push({ title: t.menuTask, icon: 'square-check', keys: '⌘L', run: () => this.toggleTask(id) })
      items.push({ title: t.menuCopyFlow, icon: 'copy', keys: '⇧⌘C', run: () => this.copyFlow() })
      items.push({ title: t.menuDelete, icon: 'trash-2', keys: '⌫', danger: true, run: () => this.deleteSelected() })
    }
    return items
  }

  private openMenu(items: MenuItem[], clientX: number, clientY: number) {
    const menu = this.make('div')
    menu.className = 'gj-menu'
    for (const item of items) {
      const row = this.make('button')
      row.className = item.danger ? 'gj-menu-item danger' : 'gj-menu-item'
      const title = this.make('span')
      title.textContent = item.title
      row.append(title)
      if (item.keys) {
        const keys = this.make('span')
        keys.className = 'gj-menu-keys'
        keys.textContent = item.keys
        row.append(keys)
      }
      row.addEventListener('click', () => {
        this.closeMenu()
        item.run()
      })
      menu.append(row)
    }
    this.el.append(menu)
    // Open where the click was, kept inside the map.
    const box = this.el.getBoundingClientRect()
    const x = Math.min(clientX - box.left, box.width - menu.offsetWidth - 8)
    const y = Math.min(clientY - box.top, box.height - menu.offsetHeight - 8)
    menu.style.left = `${Math.max(8, x)}px`
    menu.style.top = `${Math.max(8, y)}px`
    menu.style.transformOrigin = `${clientX - box.left - x}px ${clientY - box.top - y}px`
    this.menu = menu
  }

  private closeMenu() {
    this.menu?.remove()
    this.menu = null
  }

  // ───────────────────────── [[ link suggestions ─────────────────────────

  /** Text of the label up to the caret, or null when the caret is not in the label being edited. */
  private textBeforeCaret(it: Item) {
    const sel = this.doc.getSelection()
    if (!sel || !sel.rangeCount || !sel.isCollapsed) return null
    const caret = sel.getRangeAt(0)
    if (!it.label.contains(caret.startContainer)) return null
    const before = this.doc.createRange()
    before.selectNodeContents(it.label)
    before.setEnd(caret.startContainer, caret.startOffset)
    return before.toString()
  }

  private updateSuggest() {
    const it = this.selectedId ? this.items.get(this.selectedId) : null
    const before = it && this.mode === 'editing' ? this.textBeforeCaret(it) : null
    const open = before === null ? null : /\[\[([^[\]|]*)$/.exec(before)
    if (!it || !open || before === null) return this.closeSuggest()
    const query = open[1]
    const start = before.length - open[0].length
    if (this.suggest && this.suggest.query === query && this.suggest.start === start) return
    if (!this.suggest) {
      const el = this.make('div')
      el.className = 'gj-suggest'
      this.el.append(el)
      this.suggest = { el, start, items: [], index: 0, query }
    }
    this.suggest.start = start
    this.suggest.query = query
    const asked = query
    void Promise.resolve(this.findSuggestions(query)).then((items) => {
      if (!this.suggest || this.suggest.query !== asked) return
      this.suggest.items = items.slice(0, 8)
      this.suggest.index = 0
      this.drawSuggest()
    })
  }

  /** `[[#…` offers this map's sections; anything else is asked of the host. */
  private findSuggestions(query: string): LinkSuggestion[] | Promise<LinkSuggestion[]> {
    if (query.startsWith('#')) {
      const q = query.slice(1).trim().toLowerCase()
      const out: LinkSuggestion[] = []
      const walk = (n: MNode) => {
        if (n.heading !== undefined && n.text.toLowerCase().includes(q)) out.push({ title: n.text, detail: '#'.repeat(n.heading), link: `#${n.text.trim()}` })
        n.children.forEach(walk)
      }
      walk(this.root)
      return out
    }
    return this.opts.suggestLinks?.(query) ?? []
  }

  private drawSuggest() {
    const sg = this.suggest
    const it = this.selectedId ? this.items.get(this.selectedId) : null
    if (!sg || !it) return
    sg.el.classList.toggle('empty', !sg.items.length)
    if (!sg.items.length) return
    sg.el.replaceChildren(
      ...sg.items.map((item, i) => {
        const row = this.make('div')
        row.className = i === sg.index ? 'gj-suggest-item chosen' : 'gj-suggest-item'
        const title = this.make('span')
        title.className = 'gj-suggest-title'
        title.textContent = item.title
        row.append(title)
        if (item.detail) {
          const detail = this.make('span')
          detail.className = 'gj-suggest-detail'
          detail.textContent = item.detail
          row.append(detail)
        }
        row.addEventListener('pointerdown', (e) => {
          e.preventDefault() // keep the caret in the node
          this.acceptSuggest(item)
        })
        return row
      }),
    )
    // Just under the node being edited, kept inside the map.
    const box = this.el.getBoundingClientRect()
    const r = it.el.getBoundingClientRect()
    const x = Math.min(r.left - box.left, box.width - sg.el.offsetWidth - 8)
    const below = r.bottom - box.top + 6
    const y = below + sg.el.offsetHeight > box.height - 8 ? r.top - box.top - sg.el.offsetHeight - 6 : below
    sg.el.style.left = `${Math.max(8, x)}px`
    sg.el.style.top = `${Math.max(8, y)}px`
  }

  /** Replaces `[[query` with the full link and puts the caret after it. */
  private acceptSuggest(item: LinkSuggestion) {
    const sg = this.suggest
    const it = this.selectedId ? this.items.get(this.selectedId) : null
    if (!sg || !it) return
    const before = this.textBeforeCaret(it) ?? ''
    const all = it.label.textContent ?? ''
    // Brackets the writer already closed are not doubled.
    const after = all.slice(before.length).replace(/^[^[\]]*\]\]/, '')
    const link = `[[${item.link}]]`
    it.label.textContent = all.slice(0, sg.start) + link + after
    this.closeSuggest()
    this.placeCaret(it, sg.start + link.length)
    it.node.text = oneLine(it.label.textContent)
    this.sync()
  }

  private closeSuggest() {
    this.suggest?.el.remove()
    this.suggest = null
  }

  /** Opens the selected node for editing with the caret in its comment (a new one if it has none). */
  private writeComment() {
    const id = this.selectedId
    const it = id ? this.items.get(id) : null
    if (!id || !it || id === this.root.id || this.isForeign(id)) return
    this.beginEdit('end')
    const { text, caret } = openComment(it.node.text)
    it.label.textContent = text
    this.placeCaret(it, caret)
    this.sync()
    this.reveal(id)
  }

  private toggleNodeHighlight() {
    const id = this.selectedId
    if (!id) return
    if (this.isForeign(id)) return
    this.mutate(() => {
      const node = findNode(this.root, id)
      if (!node) return false
      const next = toggleHighlight(node.text)
      if (next === node.text) return false
      node.text = next
    })
  }

  /** Puts a collapsed caret at a character offset in the label's text. */
  private placeCaret(it: Item, offset: number) {
    const walker = this.doc.createTreeWalker(it.label, NodeFilter.SHOW_TEXT)
    let left = offset
    for (let t = walker.nextNode(); t; t = walker.nextNode()) {
      const len = t.textContent?.length ?? 0
      if (left <= len) {
        const range = this.doc.createRange()
        range.setStart(t, left)
        range.collapse(true)
        const sel = this.doc.getSelection()
        sel?.removeAllRanges()
        sel?.addRange(range)
        return
      }
      left -= len
    }
    this.selectLabel(it, 'end')
  }

  private startLinking() {
    if (!this.selectedId || this.selectedId === this.root.id || this.isForeign(this.selectedId)) return
    this.linkFrom = this.selectedId
    this.items.get(this.linkFrom)?.el.classList.add('link-source')
    this.el.classList.add('linking')
  }

  /** Ends choosing a node to connect to: connects to `to`, or just stops when it is null. */
  private finishLinking(to: string | null) {
    const from = this.linkFrom
    if (!from) return
    this.linkFrom = null
    this.items.get(from)?.el.classList.remove('link-source')
    this.el.classList.remove('linking')
    this.drawDraft()
    if (to && to !== from) this.connect(from, to)
    else this.select(from)
  }

  private releaseVelocity(now: number) {
    const recent = this.trail.filter((p) => now - p.t < 100)
    if (recent.length < 2) return { x: 0, y: 0 }
    const a = recent[0]
    const b = recent[recent.length - 1]
    const dt = (b.t - a.t) / 1000
    return dt > 0 ? { x: (b.x - a.x) / dt, y: (b.y - a.y) / dt } : { x: 0, y: 0 }
  }

  private dropTarget(g: Extract<Gesture, { kind: 'node' }>, clientX: number, clientY: number): string | null {
    const p = this.toWorld(clientX, clientY)
    const slop = 12
    for (const [id, it] of this.items) {
      if (it.leaving || it.held || g.ids.includes(id) || it.node.foreign !== undefined) continue
      if (Math.abs(p.x - it.x.value) <= it.w / 2 + slop && Math.abs(p.y - it.y.value) <= it.h / 2 + slop) return id
    }
    return null
  }

  private setDrop(g: Extract<Gesture, { kind: 'node' }>, id: string | null) {
    if (g.drop === id) return
    if (g.drop) this.items.get(g.drop)?.el.classList.remove('drop')
    g.drop = id
    if (id) this.items.get(id)?.el.classList.add('drop')
  }

  /** Dropped on empty canvas: slot the node among its siblings by where it landed. */
  private reorder(id: string, at: { x: number; y: number }) {
    const parent = findParent(this.root, id)
    if (!parent) return
    const from = parent.children.findIndex((c) => c.id === id)
    const others = parent.children.filter((c) => c.id !== id)
    const sideOf = (c: MNode) => this.placed.get(c.id)?.side ?? 1
    // In a logic tree siblings stand in a row, so their order runs left to right.
    const above =
      this.layoutMode === 'tree'
        ? (c: MNode) => (this.placed.get(c.id)?.x ?? 0) < at.x
        : (c: MNode) => (this.placed.get(c.id)?.y ?? 0) < at.y
    if (parent === this.root && this.layoutMode === 'map') {
      // A main branch lands on whichever side of the root it was dropped, and from
      // then on the sides stay where they were put instead of rebalancing.
      const { index, split } = planRootDrop(
        others.map((c) => ({ side: sideOf(c), y: this.placed.get(c.id)?.y ?? 0 })),
        at,
      )
      const current = parent.children.filter((c) => sideOf(c) === 1).length
      if (index === from && split === current) return
      this.mutate(() => {
        moveNode(this.root, id, parent.id, index)
        this.root.split = split
      })
      return
    }
    const index = others.filter(above).length
    if (index === from) return
    this.mutate(() => moveNode(this.root, id, parent.id, index))
  }

  // ───────────────────────── selection & editing ─────────────────────────

  /** Selects one node. Any other selected nodes are let go, unless `keepPicked`. */
  private select(id: string | null, keepPicked = false) {
    if (!keepPicked) this.picked.clear()
    if (id !== this.selectedId) this.commitEdit()
    if (id && !findNode(this.root, id)) id = this.root.id
    if (this.selectedId && this.selectedId !== id) {
      const prev = this.items.get(this.selectedId)
      if (prev) {
        prev.el.classList.remove('selected', 'editing')
        prev.label.removeAttribute('contenteditable')
      }
    }
    this.selectedId = id
    this.sync() // labels switch between rendered links and source text
    if (!id) {
      ;(this.doc.activeElement as HTMLElement | null)?.blur?.()
      this.el.focus({ preventScroll: true })
      return
    }
    const it = this.items.get(id)
    if (!it) return
    it.el.classList.add('selected')
    this.arm(it)
  }

  /**
   * "Armed": the selected label holds focus with its text fully selected but
   * shows no caret. Typing — including through an IME — replaces the text and
   * flips the node into editing, while arrows/Tab/Enter stay navigation keys.
   */
  private arm(it: Item) {
    if (it.node.foreign !== undefined) {
      // Branches from another note are for looking: no caret, but the keys still move.
      it.label.removeAttribute('contenteditable')
      this.doc.getSelection()?.removeAllRanges()
      this.el.focus({ preventScroll: true })
      return
    }
    it.label.contentEditable = 'plaintext-only'
    if (it.label.contentEditable !== 'plaintext-only') it.label.contentEditable = 'true'
    it.label.focus({ preventScroll: true })
    this.selectLabel(it, 'all')
  }

  private selectLabel(it: Item, how: 'all' | 'start' | 'end') {
    const range = this.doc.createRange()
    range.selectNodeContents(it.label)
    if (how !== 'all') range.collapse(how === 'start')
    const sel = this.doc.getSelection()
    sel?.removeAllRanges()
    sel?.addRange(range)
  }

  private beginEdit(caret: 'keep' | 'start' | 'end') {
    const it = this.selectedId ? this.items.get(this.selectedId) : null
    if (!it || this.mode === 'editing' || it.node.foreign !== undefined) return
    // Typing is about one node: the others let go.
    if (this.picked.size) {
      this.picked.clear()
      for (const other of this.items.values()) other.el.classList.remove('picked')
    }
    if (!this.editIsNew) this.snapshot()
    this.editOriginal = it.node.text
    this.mode = 'editing'
    it.el.classList.add('editing')
    if (this.doc.activeElement !== it.label) it.label.focus({ preventScroll: true })
    if (caret !== 'keep') this.selectLabel(it, caret)
  }

  /** Whether the caret sits, collapsed, at the very start or end of the label being edited. */
  private caretAt(edge: 'start' | 'end') {
    const it = this.selectedId ? this.items.get(this.selectedId) : null
    const sel = this.doc.getSelection()
    if (!it || !sel || !sel.rangeCount || !sel.isCollapsed) return false
    const caret = sel.getRangeAt(0)
    if (!it.label.contains(caret.startContainer)) return false
    const rest = this.doc.createRange()
    rest.selectNodeContents(it.label)
    if (edge === 'start') rest.setEnd(caret.startContainer, caret.startOffset)
    else rest.setStart(caret.startContainer, caret.startOffset)
    return rest.toString().length === 0
  }

  /**
   * Whether the caret is on the first or last visual line of the label being edited,
   * so ↑/↓ move through a long node's lines before leaving it.
   */
  private caretOnLine(edge: 'first' | 'last') {
    const it = this.selectedId ? this.items.get(this.selectedId) : null
    const sel = this.doc.getSelection()
    if (!it || !sel || !sel.rangeCount) return true
    const range = sel.getRangeAt(0).cloneRange()
    if (!it.label.contains(range.startContainer)) return true
    range.collapse(edge === 'first')
    const lines = this.doc.createRange()
    lines.selectNodeContents(it.label)
    const all = lines.getClientRects()
    if (all.length < 2 && it.label.getClientRects().length) {
      const box = it.label.getBoundingClientRect()
      const line = parseFloat(this.win.getComputedStyle(it.label).lineHeight) || 20
      if (box.height < line * 1.5) return true // a single line
    }
    const caret = range.getClientRects()[0] ?? range.getBoundingClientRect()
    // At a line break the caret may have no box; then only the very edge of the text counts.
    if (!caret || !caret.height) return this.caretAt(edge === 'first' ? 'start' : 'end')
    const box = it.label.getBoundingClientRect()
    const half = caret.height / 2
    return edge === 'first' ? caret.top - box.top < half : box.bottom - caret.bottom < half
  }

  /** Ends editing. A brand-new node left empty simply disappears again. */
  private commitEdit() {
    this.closeSuggest()
    if (this.mode !== 'editing') return
    this.mode = 'armed'
    const id = this.selectedId
    const it = id ? this.items.get(id) : null
    const wasNew = this.editIsNew
    this.editIsNew = false
    if (!it || !id) return
    it.el.classList.remove('editing')
    let text = dropEmptyComments(oneLine(it.label.textContent))
    // Typing `[ ] ` in front of a branch turns it into a task, as it would in the note.
    const typed = id === this.root.id ? null : splitTask(text)
    if (typed?.task !== undefined) {
      text = typed.text
      it.node.task = typed.task
    }

    if (wasNew && !text && id !== this.root.id) {
      const parent = findParent(this.root, id)
      removeNode(this.root, id)
      this.undoStack.pop()
      this.selectedId = null
      this.sync()
      this.select(parent?.id ?? this.root.id)
      return
    }
    it.node.text = text
    it.label.textContent = text
    if (!wasNew && text === this.editOriginal) this.undoStack.pop()
    else this.emit()
    this.sync()
    if (this.doc.activeElement === it.label) this.selectLabel(it, 'all')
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

  private onInput = () => {
    if (this.mode !== 'editing' || !this.selectedId) return
    const it = this.items.get(this.selectedId)
    if (!it) return
    it.node.text = oneLine(it.label.textContent)
    this.sync() // the map breathes as you type
    this.reveal(this.selectedId)
    this.updateSuggest()
  }

  private onFocusOut = (e: FocusEvent) => {
    if (this.mode !== 'editing') return
    const it = this.selectedId ? this.items.get(this.selectedId) : null
    if (it && e.target === it.label) this.commitEdit()
  }

  // ───────────────────────── mutations ─────────────────────────

  private snapshot() {
    this.undoStack.push({ tree: JSON.stringify(this.root), selected: this.selectedId })
    if (this.undoStack.length > 200) this.undoStack.shift()
    this.redoStack = []
  }

  private emit() {
    this.opts.onChange?.(this.getMarkdown(), this.root.text)
  }

  /** Runs a structural change with undo, re-layout and change notification. */
  private mutate(change: () => boolean | void) {
    this.commitEdit()
    this.snapshot()
    if (change() === false) {
      this.undoStack.pop()
      return false
    }
    this.sync()
    this.emit()
    return true
  }

  private timeTravel(from: Snapshot[], to: Snapshot[]) {
    this.commitEdit()
    const snap = from.pop()
    if (!snap) return
    to.push({ tree: JSON.stringify(this.root), selected: this.selectedId })
    this.root = JSON.parse(snap.tree) as MNode
    this.sync()
    const id = snap.selected && findNode(this.root, snap.selected) ? snap.selected : this.root.id
    this.selectedId = null
    for (const it of this.items.values()) it.el.classList.remove('selected', 'editing')
    this.select(id)
    this.reveal(id)
    this.emit()
  }

  private insert(parentId: string, index?: number, side?: 1 | -1, like?: MNode) {
    this.commitEdit()
    const parent = findNode(this.root, parentId)
    if (!parent || parent.foreign !== undefined || like?.foreign !== undefined) return
    this.snapshot()
    parent.collapsed = false
    const node = createNode('')
    // The next item of a to-do list is a to-do, the next section a section.
    if (like?.task !== undefined) node.task = ' '
    if (like?.heading !== undefined) node.heading = like.heading
    else if (like?.bullet) node.bullet = like.bullet
    let at = index ?? parent.children.length
    const split = this.root.split
    if (parent === this.root && split !== undefined) {
      // Sides are pinned: a new main branch joins the side it was asked for (right by default).
      const onRight = side !== undefined ? side === 1 : index === undefined || at < split
      if (index === undefined) at = onRight ? split : parent.children.length
      if (onRight) this.root.split = split + 1
    }
    parent.children.splice(at, 0, node)
    this.sync()
    this.select(node.id)
    this.editIsNew = true
    this.beginEdit('end')
    this.reveal(node.id)
  }

  private addChild() {
    this.commitEdit()
    this.insert(this.selectedId ?? this.root.id)
  }

  private addSibling(before: boolean) {
    this.commitEdit()
    const id = this.selectedId ?? this.root.id
    const parent = findParent(this.root, id)
    if (!parent) return this.insert(this.root.id)
    const at = parent.children.findIndex((c) => c.id === id)
    const side = this.placed.get(id)?.side === -1 ? -1 : 1
    this.insert(parent.id, before ? at : at + 1, side, findNode(this.root, id) ?? undefined)
  }

  // ───────────────────────── several at once ─────────────────────────

  private isSelected(id: string) {
    return id === this.selectedId || this.picked.has(id)
  }

  /** Every selected id: the selection and the nodes picked along with it. */
  private selectedIds() {
    const ids = new Set(this.picked)
    if (this.selectedId) ids.add(this.selectedId)
    return ids
  }

  /** Selected nodes that can be moved or deleted: not the centre, not shown from another note. */
  private movableTops() {
    return tops(this.root, this.selectedIds()).filter((n) => n !== this.root && n.foreign === undefined)
  }

  /** Selected nodes that can be changed, in outline order. */
  private editableSelection() {
    return inOrder(this.root, this.selectedIds())
      .map((id) => findNode(this.root, id)!)
      .filter((n) => n && n.foreign === undefined)
  }

  /** ⇧-click: add a node to the selection, or take it out. */
  private togglePick(id: string) {
    if (id === this.selectedId) {
      // Taking out the focused one hands the focus to the next selected node.
      const next = inOrder(this.root, this.picked)[0]
      if (!next) return
      this.picked.delete(next)
      this.select(next, true)
      return
    }
    if (this.picked.has(id)) {
      this.picked.delete(id)
      this.sync()
      return
    }
    if (this.selectedId) this.picked.add(this.selectedId)
    this.select(id, true)
  }

  /** ⇧-arrow: the selection grows to the next node, which takes the focus. */
  private extendSelection(key: string) {
    if (!this.selectedId) return this.select(this.root.id)
    const { next, expand } = this.neighbor(key)
    if (!next) return
    if (expand) this.toggleCollapse(expand)
    this.picked.add(this.selectedId)
    this.picked.delete(next)
    this.select(next, true)
    this.reveal(next)
  }

  /** ⌘A: every node on screen. */
  private selectAll() {
    if (!this.selectedId) this.select(this.root.id)
    for (const id of this.placed.keys()) if (id !== this.selectedId) this.picked.add(id)
    this.sync()
  }

  private clearPicked() {
    if (!this.picked.size) return
    this.picked.clear()
    this.sync()
  }

  private drawMarquee(g: Extract<Gesture, { kind: 'marquee' }>, clientX: number, clientY: number) {
    const rect = this.el.getBoundingClientRect()
    const l = Math.min(g.x0, clientX), r = Math.max(g.x0, clientX)
    const t = Math.min(g.y0, clientY), b = Math.max(g.y0, clientY)
    g.box.style.transform = `translate(${l - rect.left}px, ${t - rect.top}px)`
    g.box.style.width = `${r - l}px`
    g.box.style.height = `${b - t}px`
    // Every node the rectangle touches, compared in map coordinates.
    const a = this.toWorld(l, t)
    const z = this.toWorld(r, b)
    g.hits.clear()
    for (const [id, it] of this.items) {
      if (it.leaving || it.node.foreign !== undefined) continue
      const hit = it.x.value + it.w / 2 >= a.x && it.x.value - it.w / 2 <= z.x && it.y.value + it.h / 2 >= a.y && it.y.value - it.h / 2 <= z.y
      if (hit) g.hits.add(id)
      it.el.classList.toggle('picked', hit || g.base.has(id))
    }
  }

  private finishMarquee(g: Extract<Gesture, { kind: 'marquee' }>) {
    const all = new Set([...g.base, ...g.hits])
    if (!all.size) return this.select(null)
    const focus = this.selectedId && all.has(this.selectedId) ? this.selectedId : inOrder(this.root, all)[0]
    all.delete(focus)
    this.picked = all
    this.select(focus, true)
  }

  /** ⌘C with several nodes selected: their branches as a Markdown list. */
  private onCopy = (e: ClipboardEvent) => {
    if (!this.picked.size || this.mode === 'editing' || !e.clipboardData) return
    e.preventDefault()
    e.clipboardData.setData('text/plain', outline(tops(this.root, this.selectedIds())))
  }

  /**
   * ⇧⌘C: the selected nodes with the way down to them from the centre, as a Markdown
   * list, so a thought keeps its context when pasted elsewhere.
   */
  private copyFlow() {
    this.commitEdit()
    const text = flow(this.root, this.selectedIds())
    if (!text) return
    void this.win.navigator.clipboard.writeText(text).then(
      () => this.opts.notify?.(this.strings.copiedFlow),
      (err) => console.error('copy failed', err),
    )
  }

  private deleteSelected() {
    if (this.picked.size) return this.deleteMany()
    const id = this.selectedId
    if (!id || id === this.root.id || this.isForeign(id)) return
    const parent = findParent(this.root, id)!
    const at = parent.children.findIndex((c) => c.id === id)
    const next = parent.children[at + 1] ?? parent.children[at - 1] ?? parent
    this.mutate(() => removeNode(this.root, id))
    this.selectedId = null
    this.select(next.id)
    this.reveal(next.id)
  }

  private toggleCollapse(id: string) {
    const node = findNode(this.root, id)
    // On a bare link, "unfold" means showing the note it points at.
    if (node && !node.children.length && this.embedTarget(node)) return void this.toggleEmbed(id)
    if (!node || !node.children.length || node === this.root) return
    this.commitEdit()
    this.snapshot()
    node.collapsed = !node.collapsed
    this.sync()
  }

  /** Plain → open task, open ⇄ done. With `remove`, a task goes back to a plain branch. */
  private toggleTask(id: string, remove = false) {
    if (this.isForeign(id)) return
    this.mutate(() => {
      // Looked up inside: committing an edit first may have changed the tree.
      const node = findNode(this.root, id)
      if (!node || node === this.root || node.heading !== undefined || (remove && node.task === undefined)) return false
      if (remove) delete node.task
      else node.task = node.task === ' ' ? 'x' : ' '
    })
  }

  private deleteMany() {
    const gone = this.movableTops()
    if (!gone.length) return
    // Land on the parent of the first deleted branch: it always survives.
    const next = findParent(this.root, gone[0].id) ?? this.root
    this.mutate(() => gone.forEach((n) => removeNode(this.root, n.id)))
    this.selectedId = null
    this.select(next.id)
    this.reveal(next.id)
  }

  /**
   * ⌘L on the selection. With several nodes: plain ones become to-dos first; once all
   * are to-dos, they are all ticked, or all unticked when every one was done.
   * With `remove` (⇧⌘L) they go back to plain branches.
   */
  private toggleTasks(remove = false) {
    if (!this.picked.size) return this.selectedId ? this.toggleTask(this.selectedId, remove) : undefined
    this.mutate(() => {
      const nodes = this.editableSelection().filter((n) => n !== this.root && n.heading === undefined)
      if (remove) {
        const tasks = nodes.filter((n) => n.task !== undefined)
        if (!tasks.length) return false
        tasks.forEach((n) => delete n.task)
        return
      }
      if (!nodes.length) return false
      const plain = nodes.filter((n) => n.task === undefined)
      if (plain.length) plain.forEach((n) => (n.task = ' '))
      else {
        const allDone = nodes.every(isDone)
        nodes.forEach((n) => (n.task = allDone ? ' ' : 'x'))
      }
    })
  }

  /** ⇧⌘H on the selection: highlight them all, or clear them all when every one is lit. */
  private toggleHighlights() {
    if (!this.picked.size) return this.toggleNodeHighlight()
    this.mutate(() => {
      const nodes = this.editableSelection()
      const lit = (n: MNode) => toggleHighlight(n.text).length < n.text.length
      const turnOn = nodes.some((n) => !lit(n))
      const change = nodes.filter((n) => lit(n) !== turnOn)
      if (!change.length) return false
      change.forEach((n) => (n.text = toggleHighlight(n.text)))
    })
  }

  /** ⌘/ on the selection: fold them all, or unfold them all when every one is folded. */
  private toggleCollapses() {
    if (!this.picked.size) return this.selectedId ? this.toggleCollapse(this.selectedId) : undefined
    const nodes = this.editableSelection().filter((n) => n !== this.root && n.children.length)
    if (!nodes.length) return
    this.commitEdit()
    this.snapshot()
    const fold = nodes.some((n) => !n.collapsed)
    nodes.forEach((n) => (n.collapsed = fold))
    this.sync()
  }

  private nudge(delta: number) {
    const id = this.selectedId
    const parent = id ? findParent(this.root, id) : null
    if (!id || !parent || this.isForeign(id)) return
    const at = parent.children.findIndex((c) => c.id === id)
    const to = at + delta
    if (to < 0 || to >= parent.children.length) return
    this.mutate(() => moveNode(this.root, id, parent.id, to))
    this.reveal(id)
  }

  // ───────────────────────── keyboard ─────────────────────────

  /** The node an arrow key leads to from the selection, and a collapsed branch that must open first. */
  private neighbor(key: string): { next: string | null; expand: string | null } {
    const id = this.selectedId
    const here = id ? this.placed.get(id) : null
    const node = id ? findNode(this.root, id) : null
    if (!id || !here || !node) return { next: null, expand: null }
    const firstChild = () => {
      const first = node.children[0]?.id ?? null
      return { next: first, expand: first && node.collapsed ? id : null }
    }

    if (this.layoutMode === 'tree') {
      // Down into the children, up to the parent, left and right along the row.
      if (key === 'ArrowDown') return firstChild()
      if (key === 'ArrowUp') return { next: here.parent, expand: null }
      const row = [...this.placed.values()].filter((p) => p.depth === here.depth).sort((a, b) => a.x - b.x)
      const at = row.findIndex((p) => p.id === id)
      return { next: row[at + (key === 'ArrowRight' ? 1 : -1)]?.id ?? null, expand: null }
    }
    if (this.layoutMode === 'trunk') {
      // Like an outline: up and down through every line, left to the parent, right into the children.
      if (key === 'ArrowRight') return firstChild()
      if (key === 'ArrowLeft') return { next: here.parent, expand: null }
      const lines = [...this.placed.values()].sort((a, b) => a.y - b.y)
      const at = lines.findIndex((p) => p.id === id)
      return { next: lines[at + (key === 'ArrowDown' ? 1 : -1)]?.id ?? null, expand: null }
    }

    if (key === 'ArrowLeft' || key === 'ArrowRight') {
      const dir = key === 'ArrowRight' ? 1 : -1
      if (here.side === 0) {
        return { next: node.children.find((c) => this.placed.get(c.id)?.side === dir)?.id ?? null, expand: null }
      }
      if (dir === here.side) {
        const first = node.children[0]?.id ?? null
        return { next: first, expand: first && node.collapsed ? id : null }
      }
      return { next: here.parent, expand: null }
    }
    const column = [...this.placed.values()]
      .filter((p) => p.side === here.side && p.depth === here.depth)
      .sort((a, b) => a.y - b.y)
    const at = column.findIndex((p) => p.id === id)
    return { next: column[at + (key === 'ArrowDown' ? 1 : -1)]?.id ?? null, expand: null }
  }

  /**
   * Moves the selection with an arrow key. From editing, the caret travels along:
   * it lands on the side of the next label it arrived from, so typing just goes on.
   */
  private navigate(key: string, editing = false) {
    if (!this.selectedId) return this.select(this.root.id)
    const { next, expand } = this.neighbor(key)
    if (!next) return
    this.commitEdit()
    if (expand) this.toggleCollapse(expand)
    if (!findNode(this.root, next)) return
    this.select(next)
    this.reveal(next)
    // Entering a node going right or down puts the caret at its start, going left or up at its end,
    // so a long node is walked through line by line in the direction of travel.
    if (editing) this.beginEdit(key === 'ArrowRight' || key === 'ArrowDown' ? 'start' : 'end')
  }

  private leavesLabel(key: string) {
    if (key === 'ArrowUp') return this.caretOnLine('first') && this.neighbor(key).next !== null
    if (key === 'ArrowDown') return this.caretOnLine('last') && this.neighbor(key).next !== null
    if (key === 'ArrowLeft') return this.caretAt('start') && this.neighbor(key).next !== null
    if (key === 'ArrowRight') return this.caretAt('end') && this.neighbor(key).next !== null
    return false
  }

  private onKeyDown = (e: KeyboardEvent) => {
    if (e.isComposing || e.keyCode === 229) return
    const mod = e.metaKey || e.ctrlKey

    if (this.suggest && this.mode === 'editing') {
      const sg = this.suggest
      if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
        e.preventDefault()
        if (sg.items.length) sg.index = (sg.index + (e.key === 'ArrowDown' ? 1 : -1) + sg.items.length) % sg.items.length
        this.drawSuggest()
        return
      }
      if ((e.key === 'Enter' || e.key === 'Tab') && sg.items.length) {
        e.preventDefault()
        this.acceptSuggest(sg.items[sg.index])
        return
      }
      if (e.key === 'Escape') {
        e.preventDefault()
        this.closeSuggest()
        return
      }
    }
    if (this.menu && e.key === 'Escape') {
      e.preventDefault()
      this.closeMenu()
      return
    }

    if (this.mode === 'editing') {
      if (e.key === 'Enter') {
        e.preventDefault()
        this.commitEdit()
      } else if (e.key === 'Escape') {
        // Leaves the text as typed, like Enter; ⌘Z takes it back.
        e.preventDefault()
        this.commitEdit()
      } else if (e.key === 'Tab') {
        e.preventDefault()
        this.addChild()
      } else if (mod && SHORTCUT_KEYS[e.code] === 'j') {
        e.preventDefault()
        this.commitEdit()
        this.writeComment()
      } else if (mod && e.shiftKey && SHORTCUT_KEYS[e.code] === 'c') {
        e.preventDefault()
        this.copyFlow()
      } else if (mod && SHORTCUT_KEYS[e.code] === 'l') {
        e.preventDefault()
        this.toggleTasks(e.shiftKey)
      } else if (!mod && !e.altKey && !e.shiftKey && this.leavesLabel(e.key)) {
        // Up/Down leave the label from its first/last line; Left/Right from its first/last character.
        e.preventDefault()
        this.navigate(e.key, true)
      }
      return
    }

    if (this.linkFrom) {
      // Choosing what to connect to: arrows move, Enter connects, Esc stops.
      if (e.key.startsWith('Arrow')) {
        e.preventDefault()
        this.navigate(e.key)
        this.drawDraft()
      } else if (e.key === 'Enter') {
        e.preventDefault()
        this.finishLinking(this.selectedId)
      } else if (e.key === 'Escape' || (mod && SHORTCUT_KEYS[e.code] === 'k')) {
        e.preventDefault()
        this.finishLinking(null)
      } else {
        e.preventDefault()
      }
      return
    }

    if (mod) {
      // Match the physical key, not the character: under a Korean input source
      // ⌘Z arrives as "ㅋ", which is how undo used to silently do nothing.
      const key = SHORTCUT_KEYS[e.code] ?? e.key.toLowerCase()
      if (key === 'enter') {
        // ⌘Enter follows the first link in the selected node.
        const node = this.selectedId ? findNode(this.root, this.selectedId) : null
        const link = node && parseLinks(node.text).find((seg) => seg.link)?.link
        if (link) this.followLink(link)
        e.preventDefault()
        return
      }
      if (key === 'c') {
        // Plain ⌘C stays a copy (several selected: their branches); with Shift it brings the path along.
        if (e.shiftKey) {
          e.preventDefault()
          this.copyFlow()
        }
        return
      }
      const action: Record<string, () => void> = {
        z: () => (e.shiftKey ? this.redo() : this.undo()),
        l: () => this.toggleTasks(e.shiftKey),
        a: () => this.selectAll(),
        k: () => this.startLinking(),
        j: () => this.writeComment(),
        // Plain ⌘H stays the system's "hide"; with Shift it highlights.
        h: () => e.shiftKey && this.toggleHighlights(),
        '/': () => this.toggleCollapses(),
        '0': () => this.fit(),
        '=': () => this.zoomBy(1.25),
        '+': () => this.zoomBy(1.25),
        '-': () => this.zoomBy(0.8),
      }
      if (action[key]) {
        action[key]()
        e.preventDefault()
      }
      return
    }

    switch (e.key) {
      case 'Tab':
        e.preventDefault()
        if (!e.shiftKey) this.addChild()
        break
      case 'Enter':
        e.preventDefault()
        this.addSibling(e.shiftKey)
        break
      case 'Backspace':
      case 'Delete':
        e.preventDefault()
        this.deleteSelected()
        break
      case 'ArrowUp':
      case 'ArrowDown':
        e.preventDefault()
        if (e.altKey) this.nudge(e.key === 'ArrowUp' ? -1 : 1)
        else if (e.shiftKey) this.extendSelection(e.key)
        else this.navigate(e.key)
        break
      case 'ArrowLeft':
      case 'ArrowRight':
        e.preventDefault()
        if (e.shiftKey) this.extendSelection(e.key)
        else this.navigate(e.key)
        break
      case ' ':
      case 'F2':
        e.preventDefault()
        if (this.selectedId) this.beginEdit('end')
        break
      case 'Escape':
        e.preventDefault()
        this.clearPicked()
        break
    }
  }
}

function clamp(v: number, min: number, max: number) {
  return Math.max(min, Math.min(max, v))
}
