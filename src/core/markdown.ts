import { createNode, splitTask, type MNode } from './model'

/**
 * A mind map is stored as a plain Markdown outline, so the file stays readable
 * (and editable) in Obsidian or any other Markdown tool:
 *
 *   ---
 *   mindmap: true
 *   ---
 *
 *   # Root
 *
 *   - Branch
 *   	- Leaf
 */

const oneLine = (s: string) => s.replace(/\s*\n\s*/g, ' ').trim()

export function toMarkdown(root: MNode): string {
  const lines = ['---', 'mindmap: true']
  // Number of main branches on the right side; only written once sides were chosen by hand.
  if (root.split !== undefined) lines.push(`mindmap-split: ${root.split}`)
  lines.push('---', '', `# ${oneLine(root.text)}`, '')
  const walk = (node: MNode, depth: number) => {
    const task = node.task === undefined ? '' : `[${node.task}] `
    lines.push(`${'\t'.repeat(depth)}- ${task}${oneLine(node.text)}`)
    node.children.forEach((c) => walk(c, depth + 1))
  }
  root.children.forEach((c) => walk(c, 0))
  return lines.join('\n').trimEnd() + '\n'
}

export function parseMarkdown(markdown: string): MNode {
  let body = markdown.replace(/\r\n?/g, '\n')
  let split: number | undefined
  if (body.startsWith('---\n')) {
    const end = body.indexOf('\n---', 3)
    if (end !== -1) {
      const found = /^mindmap-split:\s*(\d+)\s*$/m.exec(body.slice(0, end))
      if (found) split = Number(found[1])
      body = body.slice(body.indexOf('\n', end + 1) + 1 || body.length)
    }
  }

  const root = createNode('')
  if (split !== undefined) root.split = split
  let hasRoot = false
  // Headings below H1 become branches; list items nest under the latest heading.
  let headings: { level: number; node: MNode }[] = []
  let list: { indent: number; node: MNode }[] = []
  const base = () => (headings.length ? headings[headings.length - 1].node : root)

  for (const line of body.split('\n')) {
    const heading = /^(#{1,6})\s+(.*)$/.exec(line)
    if (heading) {
      const level = heading[1].length
      const text = heading[2].trim()
      list = []
      if (level === 1 && !hasRoot) {
        root.text = text
        hasRoot = true
        continue
      }
      headings = headings.filter((h) => h.level < level)
      const node = createNode(text)
      base().children.push(node)
      headings.push({ level, node })
      continue
    }
    const item = /^([ \t]*)[-*+]\s+(.*)$/.exec(line)
    if (item) {
      const indent = [...item[1]].reduce((n, ch) => n + (ch === '\t' ? 4 : 1), 0)
      while (list.length && list[list.length - 1].indent >= indent) list.pop()
      const { task, text } = splitTask(item[2].trim())
      const node = createNode(text)
      if (task !== undefined) node.task = task
      ;(list.length ? list[list.length - 1].node : base()).children.push(node)
      list.push({ indent, node })
    }
  }
  return root
}
