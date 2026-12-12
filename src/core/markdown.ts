import { createNode, splitTask, type DocInfo, type MNode } from './model'

/**
 * A mind map is a Markdown note: the first `# Heading` is the centre, lower
 * headings and list items are the branches.
 *
 *   ---
 *   mindmap: true
 *   ---
 *
 *   # Root
 *
 *   ## Section
 *
 *   - Branch
 *   	- Leaf
 *
 * Everything else in the note — properties, tables, paragraphs, code — is kept
 * verbatim and written back where it was, so opening a note as a map and
 * saving it changes only what was edited in the map.
 */

export interface WriteOptions {
  /** Make sure the frontmatter says `mindmap: true` (the macOS app lists files by it). */
  marker?: boolean
}

const oneLine = (s: string) => s.replace(/\s*\n\s*/g, ' ').trim()
const HEADING = /^(#{1,6})\s+(.*?)\s*$/
const ITEM = /^([ \t]*)([-*+])\s+(.*)$/
const FENCE = /^\s*(```|~~~)/
/** The note's layout property. Other values are left in the note untouched. */
const LAYOUT = /^gaji-layout:\s*(map|tree|trunk)\s*$/

export function parseMarkdown(markdown: string, fallbackTitle = ''): MNode {
  const lines = markdown.replace(/\r\n?/g, '\n').split('\n')
  if (lines.length && lines[lines.length - 1] === '') lines.pop()

  let at = 0
  let frontmatter: string[] | null = null
  if (lines[0] === '---') {
    const end = lines.indexOf('---', 1)
    if (end !== -1) {
      frontmatter = lines.slice(1, end)
      at = end + 1
    }
  }

  const root = createNode('')
  const found = frontmatter?.map((l) => /^mindmap-split:\s*(\d+)\s*$/.exec(l)).find(Boolean)
  if (found) root.split = Number(found[1])
  const layout = frontmatter?.map((l) => LAYOUT.exec(l)).find(Boolean)
  if (layout && layout[1] !== 'map') root.layout = layout[1] as 'tree' | 'trunk'

  // Where the title is: the first `# ` line before any other heading or list item.
  let titleLine = -1
  for (let i = at, fence = false; i < lines.length; i++) {
    if (FENCE.test(lines[i])) fence = !fence
    if (fence) continue
    if (/^#\s+/.test(lines[i])) titleLine = i
    if (HEADING.test(lines[i]) || ITEM.test(lines[i])) break
  }

  const doc: DocInfo = { frontmatter, lead: [], titled: titleLine !== -1, readTitle: '', indent: '\t' }
  if (titleLine !== -1) {
    doc.lead = lines.slice(at, titleLine)
    root.text = HEADING.exec(lines[titleLine])![2]
    doc.titleLine = lines[titleLine]
    at = titleLine + 1
  } else {
    root.text = fallbackTitle
  }
  doc.readTitle = root.text
  root.doc = doc
  root.trail = []

  let headings: { level: number; node: MNode }[] = []
  let list: { indent: number; node: MNode }[] = []
  let last: MNode = root
  let fence = false
  let indentSeen = false
  const base = () => (headings.length ? headings[headings.length - 1].node : root)

  for (let i = at; i < lines.length; i++) {
    const line = lines[i]
    if (FENCE.test(line)) fence = !fence
    const heading = fence ? null : HEADING.exec(line)
    const item = fence || heading ? null : ITEM.exec(line)
    if (heading) {
      const level = heading[1].length
      headings = headings.filter((h) => h.level < level)
      const node = createNode(heading[2])
      node.heading = level
      node.trail = []
      node.source = { text: node.text, line }
      base().children.push(node)
      headings.push({ level, node })
      list = []
      last = node
    } else if (item) {
      const width = [...item[1]].reduce((n, ch) => n + (ch === '\t' ? 4 : 1), 0)
      // The first indented item shows how this note indents its lists.
      if (width && !indentSeen) {
        indentSeen = true
        if (!item[1].includes('\t')) doc.indent = item[1]
      }
      while (list.length && list[list.length - 1].indent >= width) list.pop()
      const { task, text } = splitTask(item[3])
      const node = createNode(text.trim())
      if (task !== undefined) node.task = task
      node.bullet = item[2]
      node.trail = []
      node.source = { text: node.text, line, depth: list.length, task }
      ;(list.length ? list[list.length - 1].node : base()).children.push(node)
      list.push({ indent: width, node })
      last = node
    } else {
      last.trail!.push(line)
    }
  }
  return root
}

export function toMarkdown(root: MNode, options: WriteOptions = {}): string {
  const doc: DocInfo = root.doc ?? { frontmatter: null, lead: [], titled: true, readTitle: root.text, indent: '\t' }
  const out: string[] = []

  // Properties: kept as written, apart from the keys Gaji owns.
  let fm = doc.frontmatter ? [...doc.frontmatter] : null
  const needMarker = options.marker && !fm?.some((l) => /^mindmap:\s*true\s*$/.test(l))
  if (needMarker || root.split !== undefined || root.layout) fm ??= []
  if (fm) {
    fm = fm.filter((l) => !/^mindmap-split:/.test(l) && !LAYOUT.test(l))
    if (needMarker) fm = ['mindmap: true', ...fm.filter((l) => !/^mindmap:/.test(l))]
    if (root.split !== undefined) {
      const after = fm.findIndex((l) => /^mindmap:/.test(l))
      fm.splice(after + 1, 0, `mindmap-split: ${root.split}`)
    }
    if (root.layout) {
      const after = fm.reduce((at, l, i) => (/^mindmap(-split)?:/.test(l) ? i : at), -1)
      fm.splice(after + 1, 0, `gaji-layout: ${root.layout}`)
    }
  }
  // Properties that held only Gaji's own keys go away with the last of them,
  // together with the blank line that followed.
  const emptied = fm && !fm.length && !!doc.frontmatter?.length
  if (fm && !emptied) {
    out.push('---', ...fm, '---')
    if (!doc.frontmatter) out.push('')
  }
  out.push(...(emptied && doc.lead[0] === '' ? doc.lead.slice(1) : doc.lead))

  // A note without a title gets one only when the user renamed the centre.
  const title = oneLine(root.text)
  if (doc.titled || title !== oneLine(doc.readTitle)) {
    out.push(doc.titleLine && title === oneLine(doc.readTitle) ? doc.titleLine : `# ${title}`)
    // A title made in the map is kept apart from the first branch; a note's own title keeps its spacing.
    if (!doc.titleLine && !root.trail?.length && root.children.length) out.push('')
  }
  out.push(...(root.trail ?? []))

  // `level` is the heading level the children sit under (1 below a titled root, 0 below an
  // untitled one). `inList` means the parent is a list item, where headings cannot exist.
  const walk = (node: MNode, level: number, inList: boolean, depth: number) => {
    if (node.heading !== undefined && !inList && level < 6) {
      const own = Math.max(node.heading, level + 1)
      // A heading made in the map is set apart by blank lines, as headings usually are.
      if (!node.trail && out.length && out[out.length - 1] !== '') out.push('')
      const same = node.source?.text === oneLine(node.text) && node.heading === own
      out.push(same ? node.source!.line : `${'#'.repeat(own)} ${oneLine(node.text)}`)
      if (!node.trail) out.push('')
      out.push(...(node.trail ?? []))
      children(node, own)
      return
    }
    const src = node.source
    if (src?.depth === depth && src.text === oneLine(node.text) && src.task === node.task) {
      out.push(src.line)
    } else {
      const task = node.task === undefined ? '' : `[${node.task}] `
      const line = `${doc.indent.repeat(depth)}${node.bullet ?? '-'} ${task}${oneLine(node.text)}`
      // An empty task may lose its trailing space (`- [ ]` still reads back as a task),
      // but an empty item must keep it: a bare `-` is not a list item, and the node would vanish.
      out.push(node.task === undefined ? line : line.trimEnd())
    }
    out.push(...(node.trail ?? []))
    own(node).forEach((c) => walk(c, level, true, depth + 1))
  }

  // Branches shown from another note are not this note's to write.
  const own = (node: MNode) => node.children.filter((c) => c.foreign === undefined)

  // Below a heading, list items come before sub-headings: in Markdown, whatever
  // follows a heading belongs to it. Keeping that order makes the note read back
  // as the same tree.
  const children = (node: MNode, level: number) => {
    const isHeading = (c: MNode) => c.heading !== undefined && level < 6
    own(node).filter((c) => !isHeading(c)).forEach((c) => walk(c, level, false, 0))
    own(node).filter(isHeading).forEach((c) => walk(c, level, false, 0))
  }

  // The parser never counts the title as an open heading, so a second `# ` stays a level-1 heading.
  children(root, 0)

  return out.join('\n').replace(/\n*$/, '') + '\n'
}
