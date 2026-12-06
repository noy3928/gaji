/**
 * Glue between a note on disk and the mind map engine. The engine only knows
 * `mindmap: true`, a title and an outline; these helpers make sure everything
 * else a note may carry in Obsidian (tags and other properties) survives.
 */

const OWN_KEY = /^mindmap(-split)?:/

export function splitFrontmatter(data: string): { yaml: string[]; body: string } {
  const text = data.replace(/\r\n?/g, '\n')
  if (text.startsWith('---\n')) {
    const end = text.indexOf('\n---', 3)
    if (end !== -1) {
      const after = text.indexOf('\n', end + 1)
      return { yaml: text.slice(4, end).split('\n'), body: after === -1 ? '' : text.slice(after + 1) }
    }
  }
  return { yaml: [], body: text }
}

export function isMindmap(data: string): boolean {
  return splitFrontmatter(data).yaml.some((line) => /^mindmap:\s*true\s*$/.test(line))
}

/**
 * True when the note's body is nothing but headings and list items — the only
 * things the engine keeps. Anything else (paragraphs, numbered lists, code)
 * would be lost on the first save, so such notes must not be opened as a map.
 */
export function isOutlineOnly(data: string): boolean {
  return splitFrontmatter(data)
    .body.split('\n')
    .every((line) => !line.trim() || /^#{1,6}\s+/.test(line) || /^[ \t]*[-*+]\s+/.test(line))
}

/** What the engine should load. A note without a title uses its file name as the root. */
export function toView(data: string, basename: string): string {
  const { yaml, body } = splitFrontmatter(data)
  const titled = /^#\s+/m.test(body) ? body : `# ${basename}\n\n${body}`
  return `---\n${yaml.join('\n')}\n---\n\n${titled}`
}

/** What goes back to disk: the engine's output, plus every property the note already had. */
export function toFile(engineMarkdown: string, previous: string): string {
  const next = splitFrontmatter(engineMarkdown)
  const kept = splitFrontmatter(previous).yaml.filter((line) => !OWN_KEY.test(line))
  while (kept.length && !kept[kept.length - 1].trim()) kept.pop()
  return `---\n${[...next.yaml, ...kept].join('\n')}\n---\n${next.body}`
}
