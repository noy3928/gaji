import { BLOCK_ID } from './refs'

/**
 * Node-level marks, written in Obsidian's own syntax so they read the same there:
 *
 *   - Sleep more ==every night== %%is this realistic?%%
 *
 * A comment is an Obsidian comment (`%%…%%`, hidden in Obsidian's reading view);
 * a highlight is `==…==` around the node's text.
 */

export const COMMENT = /%%([\s\S]*?)%%/g

/**
 * Splits a node's text into what it says and what trails it: comments, links to
 * other nodes (`[[#…]]`) and a block id, which stay at the end in that order.
 */
export function splitTail(text: string): { main: string; tail: string } {
  const m = /((?:\s*(?:%%[\s\S]*?%%|\[\[#[^\]]*\]\]))*(?:\s\^[A-Za-z0-9-]+)?\s*)$/.exec(text)
  const at = m ? m.index : text.length
  return { main: text.slice(0, at), tail: text.slice(at) }
}

/** Wraps the node's text in `==…==`, or unwraps it if it already is. */
export function toggleHighlight(text: string): string {
  const { main, tail } = splitTail(text)
  const body = main.trim()
  if (!body) return text
  const lead = main.slice(0, main.length - main.trimStart().length)
  const wrapped = /^==[\s\S]*==$/.test(body) && body.length > 4
  return `${lead}${wrapped ? body.slice(2, -2) : `==${body}==`}${tail}`
}

/**
 * The text with room for a comment, and where the caret goes to write it: inside
 * the node's existing comment, or in a new empty one placed before any block id.
 */
export function openComment(text: string): { text: string; caret: number } {
  COMMENT.lastIndex = 0
  const existing = COMMENT.exec(text)
  if (existing) return { text, caret: existing.index + existing[0].length - 2 }
  const id = BLOCK_ID.exec(text)
  const at = id ? id.index : text.trimEnd().length
  const before = text.slice(0, at).trimEnd()
  const opened = `${before}${before ? ' ' : ''}%%  %%`
  return { text: opened + text.slice(at), caret: opened.length - 3 }
}

/** Drops comments left empty, so opening one and typing nothing leaves no trace. */
export const dropEmptyComments = (text: string) => text.replace(/\s*%%\s*%%/g, '').trim()
