import { describe, expect, it } from 'vitest'
import { layout, splitIndex } from '../src/core/layout'
import { parseLinks } from '../src/core/links'
import { parseMarkdown, toMarkdown } from '../src/core/markdown'
import { createNode, findNode, moveNode, removeNode, type MNode } from '../src/core/model'
import { project, Spring } from '../src/core/spring'

const shape = (n: MNode): unknown => (n.children.length ? { [n.text]: n.children.map(shape) } : n.text)

describe('markdown', () => {
  const doc = '---\nmindmap: true\n---\n\n# 주제\n\n- A\n\t- A1\n\t- A2\n- B\n'

  it('parses an outline into a tree', () => {
    expect(shape(parseMarkdown(doc))).toEqual({ 주제: [{ A: ['A1', 'A2'] }, 'B'] })
  })

  it('round-trips', () => {
    expect(toMarkdown(parseMarkdown(doc))).toBe(doc)
  })

  it('accepts space indentation, other bullets and sub-headings', () => {
    const tree = parseMarkdown('# R\n\n## H\n* a\n    * b\n  + c\n## I\n- d\n')
    expect(shape(tree)).toEqual({ R: [{ H: [{ a: ['b', 'c'] }] }, { I: ['d'] }] })
  })

  it('keeps node text on one line', () => {
    const root = createNode('a\nb', [createNode('c\n d')])
    expect(toMarkdown(root)).toContain('# a b\n\n- c d\n')
  })

  it('survives an empty document', () => {
    expect(parseMarkdown('').text).toBe('')
  })
})

describe('model', () => {
  const tree = () => createNode('r', [createNode('a', [createNode('a1')]), createNode('b')])

  it('moves a node under another parent', () => {
    const r = tree()
    const [a, b] = r.children
    expect(moveNode(r, a.children[0].id, b.id)).toBe(true)
    expect(shape(r)).toEqual({ r: ['a', { b: ['a1'] }] })
  })

  it('refuses to move a node into its own subtree', () => {
    const r = tree()
    const a = r.children[0]
    expect(moveNode(r, a.id, a.children[0].id)).toBe(false)
    expect(shape(r)).toEqual({ r: [{ a: ['a1'] }, 'b'] })
  })

  it('reorders siblings', () => {
    const r = tree()
    expect(moveNode(r, r.children[1].id, r.id, 0)).toBe(true)
    expect(r.children.map((c) => c.text)).toEqual(['b', 'a'])
  })

  it('never removes the root', () => {
    const r = tree()
    expect(removeNode(r, r.id)).toBe(false)
    expect(removeNode(r, r.children[1].id)).toBe(true)
    expect(findNode(r, r.children[0].children[0].id)?.text).toBe('a1')
  })
})

describe('layout', () => {
  const size = () => ({ w: 100, h: 30 })

  it('keeps the root at the origin and children clear of it', () => {
    const r = createNode('r', [createNode('a'), createNode('b')])
    const placed = layout(r, size)
    expect(placed.get(r.id)).toMatchObject({ x: 0, y: 0, side: 0 })
    for (const c of r.children) expect(placed.get(c.id)!.x - 50).toBeGreaterThan(50)
  })

  it('balances many branches across both sides without overlap', () => {
    const r = createNode('r', Array.from({ length: 6 }, (_, i) => createNode(`c${i}`, [createNode('x'), createNode('y')])))
    const placed = [...layout(r, size).values()]
    expect(placed.filter((p) => p.depth === 1 && p.side === 1)).toHaveLength(3)
    expect(placed.filter((p) => p.depth === 1 && p.side === -1)).toHaveLength(3)
    for (const a of placed)
      for (const b of placed)
        if (a !== b) expect(Math.abs(a.x - b.x) >= 100 || Math.abs(a.y - b.y) >= 30).toBe(true)
  })

  it('hides children of collapsed nodes', () => {
    const child = createNode('a', [createNode('a1')])
    child.collapsed = true
    const placed = layout(createNode('r', [child]), size)
    expect(placed.size).toBe(2)
  })

  it('keeps small maps on one side', () => {
    expect(splitIndex([10, 10, 10])).toBe(3)
    expect(splitIndex([10, 10, 10, 10])).toBe(2)
  })
})

describe('spring', () => {
  it('settles on its target without overshoot when critically damped', () => {
    const s = new Spring(0)
    s.target = 100
    let max = 0
    for (let i = 0; i < 240 && s.step(1 / 60); i++) max = Math.max(max, s.value)
    expect(s.value).toBe(100)
    expect(max).toBeLessThanOrEqual(100)
  })

  it('keeps velocity when retargeted mid-flight', () => {
    const s = new Spring(0)
    s.target = 100
    for (let i = 0; i < 6; i++) s.step(1 / 60)
    const v = s.velocity
    s.target = -100
    expect(s.velocity).toBe(v)
  })

  it('projects a flick forward', () => {
    expect(project(1000)).toBeCloseTo(499, 0)
  })
})

describe('links', () => {
  it('leaves plain text alone', () => {
    expect(parseLinks('그냥 글')).toEqual([{ text: '그냥 글' }])
  })

  it('finds wiki links, aliases and web addresses', () => {
    expect(parseLinks('참고 [[노트 A]] 와 [[노트 B#제목|별칭]] https://www.example.com/x.')).toEqual([
      { text: '참고 ' },
      { text: '노트 A', link: { kind: 'wiki', target: '노트 A' } },
      { text: ' 와 ' },
      { text: '별칭', link: { kind: 'wiki', target: '노트 B#제목' } },
      { text: ' ' },
      { text: 'example.com/x', link: { kind: 'url', target: 'https://www.example.com/x' } },
      { text: '.' },
    ])
  })
})
