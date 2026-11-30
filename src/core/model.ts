export interface MNode {
  id: string
  text: string
  children: MNode[]
  collapsed?: boolean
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

/** Detach a node from the tree. Returns false for the root or an unknown id. */
export function removeNode(root: MNode, id: string): boolean {
  const parent = findParent(root, id)
  if (!parent) return false
  parent.children = parent.children.filter((c) => c.id !== id)
  return true
}

/** Move a node under a new parent. Refuses to move a node into its own subtree. */
export function moveNode(root: MNode, id: string, parentId: string, index?: number): boolean {
  const node = findNode(root, id)
  const target = findNode(root, parentId)
  const oldParent = findParent(root, id)
  if (!node || !target || !oldParent) return false
  if (id === parentId || isDescendant(node, parentId)) return false
  oldParent.children = oldParent.children.filter((c) => c.id !== id)
  const at = index === undefined ? target.children.length : Math.max(0, Math.min(index, target.children.length))
  target.children.splice(at, 0, node)
  return true
}
