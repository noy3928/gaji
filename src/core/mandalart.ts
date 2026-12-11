import { createNode, type MNode } from './model'

/**
 * A mandalart is an outline shown as a grid of 3×3 blocks:
 *
 *   # Goal                 ← the centre cell
 *   - Area                 ← up to 8 around it
 *   	- Action             ← up to 8 around each area
 *   		- Step            ← a level further out, when the grid is expanded
 *
 * At level 2 the grid is the classic 9×9: the goal's block in the middle, each
 * area's block around it. Each further level keeps the whole grid as its centre
 * and puts, around it, the full grid of each area — so expanding never moves
 * what is already written, it only adds a ring outside.
 *
 * Positions in a 3×3 block are numbered in reading order (0–8, 4 is the centre).
 * The outline's order runs clockwise from the top: ↑ ↗ → ↘ ↓ ↙ ← ↖.
 */
export const CLOCKWISE = [1, 2, 5, 8, 7, 6, 3, 0] as const
export const MAX_LEVEL = 4
/**
 * The most levels a note opens with by itself. Each level triples the grid's side,
 * so level 4 is 81×81 = 6,561 cells: one deep branch must not open that on its own
 * (it froze Obsidian). Deeper levels open only when asked for, with "expand".
 */
export const AUTO_LEVEL = 3

/** Which of the 8 slots (0–7) a position (0–8) holds, or -1 for the centre. */
export const slotAt = (position: number) => (CLOCKWISE as readonly number[]).indexOf(position)

/** Path from the goal to a node: the slot taken at each level. `[]` is the goal. */
export type Path = number[]

/** The node shown at grid row and column (0 … 3^level − 1). */
export function pathAt(row: number, col: number, level: number): Path {
  if (level <= 1) {
    const pos = row * 3 + col
    return pos === 4 ? [] : [slotAt(pos)]
  }
  const sub = 3 ** (level - 1)
  const pos = Math.floor(row / sub) * 3 + Math.floor(col / sub)
  const inner = pathAt(row % sub, col % sub, level - 1)
  return pos === 4 ? inner : [slotAt(pos), ...inner]
}

/** Whether the cell is the centre of its own 3×3 block, i.e. the node its block is about. */
export const isHub = (row: number, col: number) => row % 3 === 1 && col % 3 === 1

export function nodeAt(root: MNode, path: Path): MNode | null {
  let node: MNode | null = root
  for (const slot of path) node = node?.children[slot] ?? null
  return node
}

/** The node at a path, creating empty ones in the slots before it so the order holds. */
export function ensureNode(root: MNode, path: Path): MNode {
  let node = root
  for (const slot of path) {
    while (node.children.length <= slot) node.children.push(createNode(''))
    node = node.children[slot]
  }
  return node
}

const isBlank = (n: MNode) => !n.text.trim() && !n.children.length && n.task === undefined && !n.trail?.some((l) => l.trim())

/** Drops empty slots at the end of each list, so an unfilled grid leaves no empty bullets behind. */
export function trimEmpty(node: MNode) {
  for (const child of node.children) trimEmpty(child)
  while (node.children.length && isBlank(node.children[node.children.length - 1])) node.children.pop()
}

/** How many levels of the outline the grid needs to show everything in the first 8 slots. */
export function depthOf(node: MNode): number {
  const kids = node.children.slice(0, 8)
  return kids.length ? 1 + Math.max(...kids.map(depthOf)) : 0
}

/** The level a note opens at: the classic 9×9 at least, deeper as the note needs, up to AUTO_LEVEL. */
export function autoLevel(goal: MNode): number {
  return Math.min(AUTO_LEVEL, Math.max(2, depthOf(goal)))
}

/** Done and total to-dos among a node's (first 8) children. */
export function progress(node: MNode | null): { done: number; total: number } {
  const tasks = (node?.children ?? []).slice(0, 8).filter((a) => a.task !== undefined)
  return { done: tasks.filter((a) => a.task !== ' ').length, total: tasks.length }
}

export function isMandalart(data: string): boolean {
  const text = data.replace(/\r\n?/g, '\n')
  if (!text.startsWith('---\n')) return false
  const end = text.indexOf('\n---', 3)
  return end !== -1 && /^mandalart:\s*true\s*$/m.test(text.slice(4, end))
}

/** A new, empty mandalart note. */
export const mandalartTemplate = (title: string) => `---\nmandalart: true\n---\n\n# ${title}\n\n`
