export interface Link {
  kind: 'wiki' | 'url'
  /** Note name for wiki links (without any `#heading`), full address for URLs. */
  target: string
}

export type Segment = { text: string; link?: Link }

const PATTERN = /\[\[([^[\]|]+)(?:\|([^[\]]+))?\]\]|https?:\/\/[^\s<>]+/g

/**
 * Splits node text into plain runs and links. `[[Note]]` and `[[Note|label]]`
 * are Obsidian-style wiki links; bare http(s) addresses are web links.
 */
export function parseLinks(text: string): Segment[] {
  const out: Segment[] = []
  let last = 0
  for (const m of text.matchAll(PATTERN)) {
    if (m.index > last) out.push({ text: text.slice(last, m.index) })
    if (m[1]) {
      const target = m[1].trim()
      out.push({ text: (m[2] ?? target).trim(), link: { kind: 'wiki', target } })
    } else {
      // Sentence punctuation right after an address is not part of it.
      const url = m[0].replace(/[.,;:!?)\]]+$/, '')
      out.push({ text: url.replace(/^https?:\/\/(www\.)?/, '').replace(/\/$/, ''), link: { kind: 'url', target: url } })
      if (url.length < m[0].length) out.push({ text: m[0].slice(url.length) })
    }
    last = m.index + m[0].length
  }
  if (last < text.length) out.push({ text: text.slice(last) })
  return out
}
