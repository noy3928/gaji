import { parseLinks } from './links'
import type { MNode } from './model'

/**
 * Connections between nodes that are far apart in the tree. They are written the way
 * Obsidian links within a note, so they work in Obsidian too:
 *
 *   - Sleep better [[#^k3x9q2]]        ← the node that points
 *   - Evening routine ^k3x9q2          ← the node it points at (a block id)
 *
 * A section is pointed at by its heading instead: `[[#Evening]]`.
 */

/** A block id at the end of a node's text: ` ^abc123`. */
export const BLOCK_ID = /\s\^([A-Za-z0-9-]+)\s*$/

export interface Ref {
  from: string
  to: string
}

const walk = (node: MNode, visit: (n: MNode) => void) => {
  visit(node)
  node.children.forEach((c) => walk(c, visit))
}

const headingKey = (s: string) => s.trim().toLowerCase()

/** Finds the node a same-note link target (`#^id` or `#Heading`) points at. */
export function resolveRef(root: MNode, target: string): MNode | null {
  if (!target.startsWith('#')) return null
  const anchor = target.slice(1)
  let found: MNode | null = null
  if (anchor.startsWith('^')) {
    const id = anchor.slice(1)
    walk(root, (n) => {
      if (!found && BLOCK_ID.exec(n.text)?.[1] === id) found = n
    })
  } else {
    const key = headingKey(anchor)
    walk(root, (n) => {
      if (!found && (n.heading !== undefined || (n === root && root.doc?.titled)) && headingKey(n.text) === key) found = n
    })
  }
  return found
}

/** Every connection in the map, from the node holding the link to the node it points at. */
export function findRefs(root: MNode): Ref[] {
  const out: Ref[] = []
  const seen = new Set<string>()
  walk(root, (n) => {
    for (const seg of parseLinks(n.text)) {
      if (seg.link?.kind !== 'wiki') continue
      const to = resolveRef(root, seg.link.target)
      const key = `${n.id}>${to?.id}`
      if (to && to !== n && !seen.has(key)) {
        seen.add(key)
        out.push({ from: n.id, to: to.id })
      }
    }
  })
  return out
}

/** Text with something added before a trailing block id, so the id stays last. */
function append(text: string, addition: string) {
  const id = BLOCK_ID.exec(text)
  if (!id) return `${text.trimEnd()} ${addition}`
  return `${text.slice(0, id.index).trimEnd()} ${addition}${text.slice(id.index)}`
}

/**
 * Connects `from` to `to`, or removes the connection if there already is one.
 * Returns false when the two cannot be connected (the centre of an untitled note
 * has no line to point at, and the centre's title should not carry links).
 */
export function toggleRef(root: MNode, from: MNode, to: MNode, newId: () => string): boolean {
  if (from === to || from === root) return false
  if (to === root && !root.doc?.titled && root.doc) return false

  // Already connected: take the link out again.
  const existing = parseLinks(from.text).filter((s) => s.link?.kind === 'wiki' && resolveRef(root, s.link.target) === to)
  if (existing.length) {
    for (const seg of existing) from.text = from.text.replace(seg.raw ?? '', '').replace(/\s{2,}/g, ' ').trim()
    // The block id goes too, once nothing points at it any more.
    const id = BLOCK_ID.exec(to.text)
    if (id && !findRefs(root).some((r) => r.to === to.id)) to.text = to.text.slice(0, id.index).trimEnd()
    return true
  }

  let anchor: string
  if (to.heading !== undefined || to === root) {
    anchor = to.text.trim()
  } else {
    let id = BLOCK_ID.exec(to.text)?.[1]
    if (!id) {
      const taken = new Set<string>()
      walk(root, (n) => {
        const m = BLOCK_ID.exec(n.text)
        if (m) taken.add(m[1])
      })
      do id = newId()
      while (taken.has(id))
      to.text = `${to.text.trimEnd()} ^${id}`
    }
    anchor = `^${id}`
  }
  from.text = append(from.text, `[[#${anchor}]]`)
  return true
}

/** A short random block id, like the ones Obsidian makes. */
export const randomBlockId = () => Math.random().toString(36).slice(2, 8).padEnd(6, '0')
