import { describe, expect, it } from 'vitest'
import { isMindmap, isOutlineOnly, toFile, toView } from '../src/obsidian/document'
import { layout, planRootDrop, splitIndex } from '../src/core/layout'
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

  it('reads task items as checkboxes and writes them back unchanged', () => {
    const tasks = '---\nmindmap: true\n---\n\n# 오늘\n\n- 일\n\t- [ ] 할 것\n\t- [x] 한 것\n\t- [X] 대문자\n\t- [ ] \n\t- [-] 그대로\n'
    const root = parseMarkdown(tasks)
    const items = root.children[0].children
    expect(items.map((n) => [n.task, n.text])).toEqual([
      [' ', '할 것'],
      ['x', '한 것'],
      ['X', '대문자'],
      [' ', ''],
      [undefined, '[-] 그대로'],
    ])
    expect(root.children[0].task).toBeUndefined()
    expect(toMarkdown(root)).toBe(tasks)
  })

  it('does not treat brackets inside the text as a task', () => {
    expect(parseMarkdown('# R\n\n- 메모 [ ] 중간\n- [링크](x)\n').children.map((n) => n.task)).toEqual([undefined, undefined])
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

describe('pinned sides', () => {
  const size = () => ({ w: 100, h: 30 })
  const tree = () => createNode('r', [createNode('a'), createNode('b'), createNode('c')])
  const sides = (r: MNode) => r.children.map((c) => layout(r, size).get(c.id)!.side)

  it('puts children past the split on the left', () => {
    const r = tree()
    r.split = 2
    expect(sides(r)).toEqual([1, 1, -1])
    r.split = 0
    expect(sides(r)).toEqual([-1, -1, -1])
  })

  it('keeps the split on the same branches when one is removed or moved away', () => {
    const r = tree()
    r.split = 2
    removeNode(r, r.children[0].id)
    expect(r.split).toBe(1)
    expect(sides(r)).toEqual([1, -1])
    moveNode(r, r.children[0].id, r.children[1].id)
    expect(r.split).toBe(0)
  })

  it('adds a branch dropped on the root to the right column', () => {
    const r = tree()
    r.split = 1
    const leaf = createNode('x')
    r.children[2].children.push(leaf)
    moveNode(r, leaf.id, r.id)
    expect(r.children.map((c) => c.text)).toEqual(['a', 'x', 'b', 'c'])
    expect(sides(r)).toEqual([1, 1, -1, -1])
  })

  it('round-trips through markdown', () => {
    const r = tree()
    r.split = 1
    const md = toMarkdown(r)
    expect(md).toContain('mindmap-split: 1')
    expect(parseMarkdown(md).split).toBe(1)
    expect(parseMarkdown(toMarkdown(tree())).split).toBeUndefined()
  })
})

describe('dropping a main branch beside the root', () => {
  // Mirrors the reported map: three main branches, all on the right, the third one dragged.
  const others = [
    { side: 1, y: -100 },
    { side: 1, y: 60 },
  ]

  it('moves it to the left when dropped left of the root', () => {
    expect(planRootDrop(others, { x: -200, y: 0 })).toEqual({ index: 2, split: 2 })
  })

  it('keeps it on the right, ordered by height, when dropped on the right', () => {
    expect(planRootDrop(others, { x: 200, y: 0 })).toEqual({ index: 1, split: 3 })
  })

  it('orders it among branches already on the left', () => {
    const mixed = [{ side: 1, y: 0 }, { side: -1, y: -50 }, { side: -1, y: 50 }]
    expect(planRootDrop(mixed, { x: -200, y: 0 })).toEqual({ index: 2, split: 1 })
    expect(planRootDrop(mixed, { x: 200, y: 80 })).toEqual({ index: 1, split: 2 })
  })

  it('applied to the tree, the dragged branch ends up on the left', () => {
    const size = () => ({ w: 100, h: 30 })
    const r = createNode('r', [createNode('a'), createNode('b'), createNode('c')])
    const c = r.children[2]
    const plan = planRootDrop(others, { x: -200, y: 0 })
    moveNode(r, c.id, r.id, plan.index)
    r.split = plan.split
    const placed = layout(r, size)
    expect(r.children.map((n) => placed.get(n.id)!.side)).toEqual([1, 1, -1])
    expect(parseMarkdown(toMarkdown(r)).split).toBe(2)
  })
})

describe('obsidian document glue', () => {
  const note = '---\ntags:\n  - 강의\nmindmap: true\ncreated: 2026-12-01\n---\n\n# 주제\n\n- A\n\t- A1\n'

  it('recognises mind map notes', () => {
    expect(isMindmap(note)).toBe(true)
    expect(isMindmap('# 그냥 노트\n\n- a\n')).toBe(false)
    expect(isMindmap('---\nmindmap: false\n---\n')).toBe(false)
  })

  it('only accepts notes that are pure outlines', () => {
    expect(isOutlineOnly(note)).toBe(true)
    expect(isOutlineOnly('# t\n\n## h\n* a\n  + b\n')).toBe(true)
    expect(isOutlineOnly('# t\n\n문단이 있다\n- a\n')).toBe(false)
    expect(isOutlineOnly('# t\n\n1. 번호 목록\n')).toBe(false)
    expect(isOutlineOnly('- a\n  이어지는 줄\n')).toBe(false)
  })

  it('keeps the other properties through an edit', () => {
    const tree = parseMarkdown(toView(note, '파일'))
    expect(tree.text).toBe('주제')
    tree.children[0].children.push(createNode('A2'))
    tree.split = 1
    const saved = toFile(toMarkdown(tree), note)
    expect(saved).toBe('---\nmindmap: true\nmindmap-split: 1\ntags:\n  - 강의\ncreated: 2026-12-01\n---\n\n# 주제\n\n- A\n\t- A1\n\t- A2\n')
    // Saving again changes nothing, so a save echoed back from disk is recognised.
    expect(toFile(toMarkdown(parseMarkdown(toView(saved, '파일'))), saved)).toBe(saved)
  })

  it('uses the file name as the root of an untitled note', () => {
    const tree = parseMarkdown(toView('- a\n- b\n', '내 노트'))
    expect(tree.text).toBe('내 노트')
    expect(tree.children.map((c) => c.text)).toEqual(['a', 'b'])
    expect(toFile(toMarkdown(tree), '- a\n- b\n')).toBe('---\nmindmap: true\n---\n\n# 내 노트\n\n- a\n- b\n')
  })
})
