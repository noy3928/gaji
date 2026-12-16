import type { MNode } from './model'

/**
 * Helpers for working on several nodes at once.
 *
 * A selection is just a set of ids. Most actions want its "tops": the selected
 * nodes that are not inside another selected node, in the order they appear in
 * the outline — moving or deleting a branch already takes everything under it.
 */

/** Selected ids in outline order (depth first, the order they read in the note). */
export function inOrder(root: MNode, ids: ReadonlySet<string>): string[] {
  const out: string[] = []
  const walk = (n: MNode) => {
    if (ids.has(n.id)) out.push(n.id)
    n.children.forEach(walk)
  }
  walk(root)
  return out
}

/** The selected nodes not inside another selected node, in outline order. */
export function tops(root: MNode, ids: ReadonlySet<string>): MNode[] {
  const out: MNode[] = []
  const walk = (n: MNode) => {
    if (ids.has(n.id)) {
      out.push(n)
      return // everything below goes along with it
    }
    n.children.forEach(walk)
  }
  walk(root)
  return out
}

/**
 * A node's text as it should read outside this map: on one line, without the block
 * ids (`^k3x9q2`) and links to them (`[[#^k3x9q2]]`) that only mean something here.
 */
function plain(text: string) {
  return text
    .replace(/\s*\[\[#\^[A-Za-z0-9-]+\]\]/g, '')
    .replace(/\s\^[A-Za-z0-9-]+\s*$/, '')
    .replace(/\s*\n\s*/g, ' ')
    .trim()
}

function line(n: MNode, depth: number, indent: string) {
  const task = n.task === undefined ? '' : `[${n.task}] `
  return `${indent.repeat(depth)}- ${task}${plain(n.text)}`
}

/** Branches as a Markdown list, each with everything under it, ready to paste into a note. */
export function outline(nodes: MNode[], indent = '\t'): string {
  const lines: string[] = []
  const walk = (n: MNode, depth: number) => {
    lines.push(line(n, depth, indent))
    n.children.forEach((c) => walk(c, depth + 1))
  }
  nodes.forEach((n) => walk(n, 0))
  return lines.length ? lines.join('\n') + '\n' : ''
}

/**
 * The selected nodes with the path that leads to them: every node from the centre
 * down to each selected one, then everything under it. Paths that share a start
 * share their lines, so several selections read as one small outline.
 */
export function flow(root: MNode, ids: ReadonlySet<string>, indent = '\t'): string {
  const lines: string[] = []
  const has = new Map<string, boolean>()
  const contains = (n: MNode): boolean => {
    const hit = ids.has(n.id) || n.children.map(contains).some(Boolean)
    has.set(n.id, hit)
    return hit
  }
  if (!contains(root)) return ''
  const walk = (n: MNode, depth: number, whole: boolean) => {
    lines.push(line(n, depth, indent))
    // Below a selected node, everything; above it, only the way down.
    const all = whole || ids.has(n.id)
    for (const c of n.children) if (all || has.get(c.id)) walk(c, depth + 1, all)
  }
  walk(root, 0, false)
  return lines.join('\n') + '\n'
}
