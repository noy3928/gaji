import { parseLinks, type Link } from './links'
import { BLOCK_ID } from './refs'

/** A piece of a node's text as it should be shown. */
export type Inline =
  | { kind: 'text'; text: string }
  | { kind: 'link'; text: string; link: Link }
  /** A link to another node of the same map (`[[#^id]]`). Shown as a line, not as text, unless it has a label. */
  | { kind: 'ref'; text: string; link: Link }
  | { kind: 'code'; text: string }
  /** An Obsidian comment (`%%…%%`): shown quietly under the node's text. */
  | { kind: 'comment'; text: string }
  | { kind: 'strong' | 'em' | 'strike' | 'mark'; children: Inline[] }

const MARKS: [string, 'strong' | 'em' | 'strike' | 'mark'][] = [
  ['**', 'strong'],
  ['__', 'strong'],
  ['~~', 'strike'],
  ['==', 'mark'],
  ['*', 'em'],
  ['_', 'em'],
]

// Links are swapped for private-use characters while formatting is parsed, so an
// address like `a_b_c` is never read as italics and `**[[Note]]**` still works.
const SLOT = 0xe000
const ESCAPABLE = /[\\`*_~=[\]()#|]/

const isSpace = (ch: string | undefined) => ch === undefined || /\s/.test(ch)
const isWord = (ch: string | undefined) => ch !== undefined && /[\p{L}\p{N}]/u.test(ch)

/**
 * Reads Obsidian's inline Markdown in a node: `**bold**`, `*italic*`, `~~strike~~`,
 * `==highlight==`, `` `code` ``, backslash escapes, and the links `parseLinks` knows.
 * Anything that does not close stays as typed.
 */
export function parseInline(text: string): Inline[] {
  const links: { raw: string; seg: { text: string; link: Link }; ref: boolean }[] = []
  let source = ''
  // Comments are taken out first and shown after the text, whatever their place in it.
  const comments: string[] = []
  const body = text.replace(/%%([\s\S]*?)%%/g, (_, c: string) => {
    if (c.trim()) comments.push(c.trim())
    return ''
  })
  // A block id (` ^abc123`) only names the node for links; it is not shown.
  for (const seg of parseLinks(body.replace(BLOCK_ID, '').trimEnd())) {
    if (seg.link) {
      source += String.fromCharCode(SLOT + links.length)
      const ref = seg.link.kind === 'wiki' && seg.link.target.startsWith('#')
      links.push({ raw: seg.raw ?? seg.text, seg: { text: ref && !seg.raw?.includes('|') ? '' : seg.text, link: seg.link }, ref })
    } else source += seg.text
  }
  const raw = (s: string) => s.replace(/[-]/g, (c) => links[c.charCodeAt(0) - SLOT]?.raw ?? c)

  const parse = (from: number, close: string | null, depth: number): { nodes: Inline[]; at: number; closed: boolean } => {
    const nodes: Inline[] = []
    let plain = ''
    const flush = () => {
      if (plain) nodes.push({ kind: 'text', text: plain })
      plain = ''
    }
    let i = from
    while (i < source.length) {
      const ch = source[i]
      if (close && source.startsWith(close, i) && !isSpace(source[i - 1]) && i > from) {
        // `_` closes only at the end of a word, so snake_case stays as it is.
        if (!(close === '_' && isWord(source[i + 1]))) {
          flush()
          return { nodes, at: i + close.length, closed: true }
        }
      }
      const code = ch.charCodeAt(0)
      if (code >= SLOT && code < SLOT + links.length) {
        flush()
        const { seg, ref } = links[code - SLOT]
        nodes.push({ kind: ref ? 'ref' : 'link', ...seg })
        i++
        continue
      }
      if (ch === '\\' && ESCAPABLE.test(source[i + 1] ?? '')) {
        plain += source[i + 1]
        i += 2
        continue
      }
      if (ch === '`') {
        const end = source.indexOf('`', i + 1)
        if (end > i + 1) {
          flush()
          nodes.push({ kind: 'code', text: raw(source.slice(i + 1, end)) })
          i = end + 1
          continue
        }
      }
      const mark = depth < 4 && MARKS.find(([d]) => source.startsWith(d, i) && d !== close)
      if (mark && !isSpace(source[i + mark[0].length]) && !(mark[0] === '_' && isWord(source[i - 1]))) {
        const inner = parse(i + mark[0].length, mark[0], depth + 1)
        if (inner.closed && inner.nodes.length) {
          flush()
          nodes.push({ kind: mark[1], children: inner.nodes })
          i = inner.at
          continue
        }
      }
      plain += ch
      i++
    }
    flush()
    return { nodes, at: i, closed: false }
  }

  return [...parse(0, null, 0).nodes, ...comments.map((c): Inline => ({ kind: 'comment', text: c }))]
}

/** Whether a node's text shows any differently from how it is typed. */
export function hasInline(nodes: Inline[]) {
  return nodes.some((n) => n.kind !== 'text')
}
