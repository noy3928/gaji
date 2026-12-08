export interface Link {
  kind: 'wiki' | 'url'
  /** Note name for wiki links (without any `#heading`), full address for URLs. */
  target: string
}

/** `raw` is the link as typed in the note. */
export type Segment = { text: string; link?: Link; raw?: string }

const PATTERN = /\[\[([^[\]|]+)(?:\|([^[\]]+))?\]\]|\[([^[\]]+)\]\(([^()\s]+)\)|https?:\/\/[^\s<>]+/g
const SCHEME = /^[a-z][a-z0-9+.-]*:/i
/** Longest address shown in full; longer ones show only their site. */
const SHORT_URL = 32

/** How a bare address reads in a node: no scheme or `www.`, and just the site when it is long. */
function shortUrl(url: string) {
  const bare = url.replace(/^https?:\/\/(www\.)?/, '').replace(/\/$/, '')
  if (bare.length <= SHORT_URL) return bare
  const slash = bare.indexOf('/')
  return slash === -1 ? bare : `${bare.slice(0, slash)}/…`
}

/** The note a Markdown link like `[label](Folder/Note.md)` points at. */
function notePath(target: string) {
  let path = target
  try {
    path = decodeURIComponent(target)
  } catch {
    // A stray `%` is just part of the name.
  }
  return path.replace(/\.md(?=#|$)/, '')
}

/**
 * Splits node text into plain runs and links. `[[Note]]` and `[[Note|label]]`
 * are Obsidian-style wiki links, `[label](address)` is a Markdown link that
 * shows only its label, and bare http(s) addresses are web links.
 */
export function parseLinks(text: string): Segment[] {
  const out: Segment[] = []
  let last = 0
  for (const m of text.matchAll(PATTERN)) {
    if (m.index > last) out.push({ text: text.slice(last, m.index) })
    if (m[1]) {
      const target = m[1].trim()
      out.push({ text: (m[2] ?? target).trim(), link: { kind: 'wiki', target }, raw: m[0] })
    } else if (m[3]) {
      const target = m[4]
      const link: Link = SCHEME.test(target) ? { kind: 'url', target } : { kind: 'wiki', target: notePath(target) }
      out.push({ text: m[3].trim(), link, raw: m[0] })
    } else {
      // Sentence punctuation right after an address is not part of it.
      const url = m[0].replace(/[.,;:!?)\]]+$/, '')
      out.push({ text: shortUrl(url), link: { kind: 'url', target: url }, raw: url })
      if (url.length < m[0].length) out.push({ text: m[0].slice(url.length) })
    }
    last = m.index + m[0].length
  }
  if (last < text.length) out.push({ text: text.slice(last) })
  return out
}
