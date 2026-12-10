import { createNode, type MNode } from './model'

/**
 * A mandalart is a two-level outline shown as a 9×9 grid:
 *
 *   # Goal                 ← the centre cell
 *   - Area                 ← up to 8 areas around it
 *   	- Action             ← up to 8 actions around each area
 *
 * Positions in a 3×3 block are numbered in reading order (0–8, 4 is the centre).
 * The outline's order runs clockwise from the top: ↑ ↗ → ↘ ↓ ↙ ← ↖.
 */
export const CLOCKWISE = [1, 2, 5, 8, 7, 6, 3, 0] as const

/** Which of the 8 slots (0–7) a position (0–8) holds, or -1 for the centre. */
export const slotAt = (position: number) => (CLOCKWISE as readonly number[]).indexOf(position)

/** What a cell of the 9×9 grid shows. */
export type Cell =
  | { kind: 'goal' }
  | { kind: 'area'; area: number }
  | { kind: 'action'; area: number; action: number }

/** The cell at grid row and column (0–8). */
export function cellAt(row: number, col: number): Cell {
  const block = Math.floor(row / 3) * 3 + Math.floor(col / 3)
  const pos = (row % 3) * 3 + (col % 3)
  if (block === 4) return pos === 4 ? { kind: 'goal' } : { kind: 'area', area: slotAt(pos) }
  const area = slotAt(block)
  return pos === 4 ? { kind: 'area', area } : { kind: 'action', area, action: slotAt(pos) }
}

/** The node a cell shows, if it exists yet. */
export function nodeAt(root: MNode, cell: Cell): MNode | null {
  if (cell.kind === 'goal') return root
  const area = root.children[cell.area] ?? null
  if (cell.kind === 'area' || !area) return area
  return area.children[cell.action] ?? null
}

/** The node for a cell, creating empty ones in the slots before it so the order holds. */
export function ensureNode(root: MNode, cell: Cell): MNode {
  if (cell.kind === 'goal') return root
  while (root.children.length <= cell.area) root.children.push(createNode(''))
  const area = root.children[cell.area]
  if (cell.kind === 'area') return area
  while (area.children.length <= cell.action) area.children.push(createNode(''))
  return area.children[cell.action]
}

const isBlank = (n: MNode) => !n.text.trim() && !n.children.length && n.task === undefined && !n.trail?.some((l) => l.trim())

/** Drops empty slots at the end of each list, so an unfilled grid leaves no empty bullets behind. */
export function trimEmpty(root: MNode) {
  for (const area of root.children) {
    while (area.children.length && isBlank(area.children[area.children.length - 1])) area.children.pop()
  }
  while (root.children.length && isBlank(root.children[root.children.length - 1])) root.children.pop()
}

/** Done and total actions of an area, counting only its to-dos. */
export function progress(area: MNode | null): { done: number; total: number } {
  const tasks = (area?.children ?? []).slice(0, 8).filter((a) => a.task !== undefined)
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
