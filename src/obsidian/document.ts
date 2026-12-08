/** Note helpers for the Obsidian plugin. */

export function isMindmap(data: string): boolean {
  const text = data.replace(/\r\n?/g, '\n')
  if (!text.startsWith('---\n')) return false
  const end = text.indexOf('\n---', 3)
  return end !== -1 && /^mindmap:\s*true\s*$/m.test(text.slice(4, end))
}
