export interface MNode {
  id: string
  text: string
  children: MNode[]
  collapsed?: boolean
  /** A Markdown task item (`- [ ] …` / `- [x] …`): the mark between the brackets. Unset for plain items. */
  task?: TaskMark
  /**
   * Root only. How many of the root's children sit on the right; the rest sit
   * on the left. Unset means the layout balances the two sides by itself.
   */
  split?: number
  /**
   * Set on nodes shown from another note ("이어 보기"): where they came from. They are
   * only looked at here — never edited, and never written into this note.
   */
  foreign?: string
  /** Set on a link node while the note it links to is shown under it. */
  embedded?: boolean
  /**
   * Root only. How the note asks to be laid out (`gaji-layout:` in its properties):
   * a top-down logic tree or a vertical stem. Unset means the mind map.
   */
  layout?: 'tree' | 'trunk'
  /** Set when the node is a Markdown heading (`## …`): its level. Unset for list items. */
  heading?: number
  /**
   * Lines from the note that are not headings or list items — tables, paragraphs,
   * code, blank lines — kept verbatim and written back right after this node's line.
   * Unset for nodes created in the map.
   */
  trail?: string[]
  /**
   * The note's original line, written back verbatim while the node still reads the
   * same: same text, task mark and list depth (or heading level).
   */
  source?: { text: string; line: string; depth?: number; task?: TaskMark }
  /** List items: the bullet the note used (`-`, `*` or `+`). */
  bullet?: string
  /** Root only: everything about the document that is not the outline. */
  doc?: DocInfo
}

export interface DocInfo {
  /** Frontmatter lines between the `---` fences, or null when the note has none. */
  frontmatter: string[] | null
  /** Lines between the frontmatter and the `# Title`. */
  lead: string[]
  /** False when the note has no `# Title` line and the root shows a fallback (the file name). */
  titled: boolean
  /** The root's text when the note was read, to tell whether a fallback title was edited. */
  readTitle: string
  /** The `# Title` line as written. */
  titleLine?: string
  /** One level of list indentation, as the note writes it. */
  indent: string
}

export type TaskMark = ' ' | 'x' | 'X'

export const isDone = (node: MNode) => node.task !== undefined && node.task !== ' '

/** Splits a leading `[ ]` / `[x]` off a list item's text. */
export function splitTask(text: string): { task?: TaskMark; text: string } {
  const m = /^\[([ xX])\](?:\s+|$)(.*)$/.exec(text)
  return m ? { task: m[1] as TaskMark, text: m[2] } : { text }
}

let seq = 0
export const newId = () => `n${Date.now().toString(36)}${(++seq).toString(36)}`

export function createNode(text = '', children: MNode[] = []): MNode {
  return { id: newId(), text, children }
}

export function findNode(root: MNode, id: string): MNode | null {
  if (root.id === id) return root
  for (const c of root.children) {
    const hit = findNode(c, id)
    if (hit) return hit
  }
  return null
}

export function findParent(root: MNode, id: string): MNode | null {
  for (const c of root.children) {
    if (c.id === id) return root
    const hit = findParent(c, id)
    if (hit) return hit
  }
  return null
}

export function isDescendant(ancestor: MNode, id: string): boolean {
  return ancestor.children.some((c) => c.id === id || isDescendant(c, id))
}

export function countDescendants(node: MNode): number {
  return node.children.reduce((sum, c) => sum + 1 + countDescendants(c), 0)
}

export function subtreeIds(node: MNode, out: string[] = []): string[] {
  out.push(node.id)
  node.children.forEach((c) => subtreeIds(c, out))
  return out
}

/** Removes a child, keeping the root's left/right split pointing at the same branches. */
function detach(root: MNode, parent: MNode, id: string) {
  const at = parent.children.findIndex((c) => c.id === id)
  if (parent === root && root.split !== undefined && at < root.split) root.split--
  parent.children.splice(at, 1)
}

/** Detach a node from the tree. Returns false for the root or an unknown id. */
export function removeNode(root: MNode, id: string): boolean {
  const parent = findParent(root, id)
  if (!parent) return false
  detach(root, parent, id)
  return true
}

/** Move a node under a new parent. Refuses to move a node into its own subtree. */
export function moveNode(root: MNode, id: string, parentId: string, index?: number): boolean {
  const node = findNode(root, id)
  const target = findNode(root, parentId)
  const oldParent = findParent(root, id)
  if (!node || !target || !oldParent) return false
  if (id === parentId || isDescendant(node, parentId)) return false
  detach(root, oldParent, id)
  let at = index === undefined ? target.children.length : Math.max(0, Math.min(index, target.children.length))
  if (target === root && root.split !== undefined) {
    // With pinned sides, a branch dropped onto the root joins the right column.
    if (index === undefined) at = root.split
    if (index === undefined || at < root.split) root.split++
  }
  target.children.splice(at, 0, node)
  return true
}
