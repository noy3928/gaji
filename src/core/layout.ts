import type { MNode } from './model'

export interface Size {
  w: number
  h: number
}

export interface Placed {
  id: string
  /** Centre of the node in world coordinates. The root sits at 0,0. */
  x: number
  y: number
  w: number
  h: number
  /** 1 = grows to the right, -1 = to the left, 0 = root. */
  side: 1 | -1 | 0
  depth: number
  /** Index of the first-level branch this node belongs to (-1 for the root). */
  branch: number
  parent: string | null
}

const ROOT_GAP_X = 64
const GAP_X = 40
const ROOT_GAP_Y = 22
const GAP_Y = 8

/**
 * Splits the root's children into a right and a left column of similar height.
 * Order is preserved: the first `k` children go right, the rest go left.
 */
export function splitIndex(heights: number[]): number {
  if (heights.length < 4) return heights.length
  const total = heights.reduce((a, b) => a + b, 0)
  let best = heights.length
  let bestDiff = Infinity
  let right = 0
  for (let k = 1; k < heights.length; k++) {
    right += heights[k - 1]
    const diff = Math.abs(right - (total - right))
    if (diff < bestDiff) {
      bestDiff = diff
      best = k
    }
  }
  return best
}

export function layout(root: MNode, sizeOf: (id: string) => Size): Map<string, Placed> {
  const out = new Map<string, Placed>()
  const heights = new Map<string, number>()

  const visibleChildren = (n: MNode) => (n.collapsed ? [] : n.children)

  const measure = (n: MNode, gap: number): number => {
    const kids = visibleChildren(n)
    const own = sizeOf(n.id).h
    const block = kids.reduce((sum, c) => sum + measure(c, GAP_Y), 0) + gap * Math.max(0, kids.length - 1)
    const h = Math.max(own, block)
    heights.set(n.id, h)
    return h
  }

  const place = (n: MNode, edge: number, y: number, side: 1 | -1, depth: number, branch: number, parent: string) => {
    const { w, h } = sizeOf(n.id)
    const x = edge + (side * w) / 2
    out.set(n.id, { id: n.id, x, y, w, h, side, depth, branch, parent })
    column(visibleChildren(n), x + side * (w / 2 + GAP_X), y, side, depth + 1, GAP_Y, n.id, () => branch)
  }

  const column = (
    kids: MNode[],
    edge: number,
    centre: number,
    side: 1 | -1,
    depth: number,
    gap: number,
    parent: string,
    branchOf: (index: number) => number,
  ) => {
    const total = kids.reduce((sum, c) => sum + heights.get(c.id)!, 0) + gap * Math.max(0, kids.length - 1)
    let top = centre - total / 2
    kids.forEach((c, i) => {
      const h = heights.get(c.id)!
      place(c, edge, top + h / 2, side, depth, branchOf(i), parent)
      top += h + gap
    })
  }

  measure(root, ROOT_GAP_Y)
  const size = sizeOf(root.id)
  out.set(root.id, { id: root.id, x: 0, y: 0, w: size.w, h: size.h, side: 0, depth: 0, branch: -1, parent: null })

  const kids = visibleChildren(root)
  const k = splitIndex(kids.map((c) => heights.get(c.id)! + ROOT_GAP_Y))
  const edge = size.w / 2 + ROOT_GAP_X
  column(kids.slice(0, k), edge, 0, 1, 1, ROOT_GAP_Y, root.id, (i) => i)
  column(kids.slice(k), -edge, 0, -1, 1, ROOT_GAP_Y, root.id, (i) => k + i)
  return out
}
