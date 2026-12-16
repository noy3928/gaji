import { describe, expect, it } from 'vitest'
import { dropEmptyComments, openComment, splitTail, toggleHighlight } from '../src/core/annotate'
import { parseInline, type Inline } from '../src/core/inline'
import { autoLevel, depthOf, ensureNode, isHub, isMandalart, mandalartTemplate, pathAt, progress, trimEmpty } from '../src/core/mandalart'
import { findRefs, resolveRef, toggleRef } from '../src/core/refs'
import { isMindmap } from '../src/obsidian/document'
import { layout, planRootDrop, splitIndex, layoutTree, layoutTrunk } from '../src/core/layout'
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

describe('empty nodes', () => {
  it('keeps an emptied branch as a list item', () => {
    const root = parseMarkdown('# R\n\n- a\n- [ ] b\n')
    root.children[0].text = ''
    root.children[1].text = ''
    const again = parseMarkdown(toMarkdown(root))
    expect(again.children.map((c) => [c.text, c.task])).toEqual([
      ['', undefined],
      ['', ' '],
    ])
  })
})

describe('links', () => {
  it('leaves plain text alone', () => {
    expect(parseLinks('그냥 글')).toMatchObject([{ text: '그냥 글' }])
  })

  it('finds wiki links, aliases and web addresses', () => {
    expect(parseLinks('참고 [[노트 A]] 와 [[노트 B#제목|별칭]] https://www.example.com/x.')).toMatchObject([
      { text: '참고 ' },
      { text: '노트 A', link: { kind: 'wiki', target: '노트 A' } },
      { text: ' 와 ' },
      { text: '별칭', link: { kind: 'wiki', target: '노트 B#제목' } },
      { text: ' ' },
      { text: 'example.com/x', link: { kind: 'url', target: 'https://www.example.com/x' } },
      { text: '.' },
    ])
  })

  it('shows only the label of a Markdown link', () => {
    const url = 'https://trevari-team.slack.com/archives/C04P2S7V8MB/p1795827954467359'
    expect(parseLinks(`확인하기 — [맥락 스레드](${url})`)).toMatchObject([
      { text: '확인하기 — ' },
      { text: '맥락 스레드', link: { kind: 'url', target: url } },
    ])
  })

  it('opens a Markdown link to a note as a note', () => {
    expect(parseLinks('[회의록](2.work/%ED%9A%8C%EC%9D%98.md#안건)')).toMatchObject([
      { text: '회의록', link: { kind: 'wiki', target: '2.work/회의#안건' } },
    ])
  })

  it('shortens a long bare address to its site', () => {
    const url = 'https://trevari-team.slack.com/archives/C04P2S7V8MB/p1795827954467359'
    expect(parseLinks(url)).toMatchObject([{ text: 'trevari-team.slack.com/…', link: { kind: 'url', target: url } }])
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

describe('whole notes', () => {
  // The journal note this was built for: no title, sections, a table, empty sections.
  const journal = [
    '## 모닝 페이퍼',
    '',
    '- 선언하기',
    '\t- 나는 고통을 기꺼이 받아들이는 사람입니다. ',
    '\t- 업무',
    '\t\t- 관련한 정보를 꼼꼼히 파악하고 있는 것이 저의 일입니다.',
    '',
    '## 일기 ',
    '',
    '- (11:58) 오늘 아침에 일어나서는 좀 여러모로 게으름을 피웠다.',
    '- [[류디 기록프로그램]]도 다시 이어나가보고싶다.',
    '',
    '## 시간 기록',
    '',
    '| 시간 | 소요(분) | 활동 | 구분 | 분야 | 메모 |',
    '| --- | --- | --- | --- | --- | --- |',
    '',
    '## 잠들기 전 쏟아내기',
    '',
    '',
    '## 할 일 ',
    '',
    '',
    '',
    '',
  ].join('\n')

  it('reads sections as branches under the file name', () => {
    const root = parseMarkdown(journal, '2026-12-06-일')
    expect(root.text).toBe('2026-12-06-일')
    expect(root.children.map((c) => c.text)).toEqual(['모닝 페이퍼', '일기', '시간 기록', '잠들기 전 쏟아내기', '할 일'])
    expect(root.children[0].children[0].children.map((c) => c.text)).toEqual(['나는 고통을 기꺼이 받아들이는 사람입니다.', '업무'])
    expect(root.children[2].trail).toContain('| --- | --- | --- | --- | --- | --- |')
  })

  it('writes an untouched note back byte for byte', () => {
    expect(toMarkdown(parseMarkdown(journal, '2026-12-06-일'))).toBe(journal.replace(/\n*$/, '\n'))
  })

  it('changes only what was edited', () => {
    const root = parseMarkdown(journal, '2026-12-06-일')
    const todo = root.children[4]
    todo.children.push(Object.assign(createNode('장보기'), { task: ' ' as const }))
    root.children[1].children[0].text = '(11:58) 늦잠을 잤다.'
    const out = toMarkdown(root)
    expect(out).not.toContain('# 2026-12-06-일')
    expect(out).not.toContain('mindmap')
    expect(out).toContain('- (11:58) 늦잠을 잤다.\n')
    expect(out).toContain('\t- 나는 고통을 기꺼이 받아들이는 사람입니다. \n') // trailing space kept
    expect(out).toContain('| 시간 | 소요(분) | 활동 | 구분 | 분야 | 메모 |\n| --- |')
    expect(out).toMatch(/## 할 일 \n[\s\S]*- \[ \] 장보기\n$/)
    // …and it still reads back as the same map.
    const again = parseMarkdown(out, '2026-12-06-일')
    expect(again.children[4].children.map((c) => c.text)).toEqual(['장보기'])
    expect(toMarkdown(again)).toBe(out)
  })

  it('keeps paragraphs, numbered lists and code, even ones that look like list items', () => {
    const note = '# T\n\n문단 하나.\n\n1. 번호\n2. 목록\n\n- a\n  이어지는 줄\n\n```\n- 코드 안의 줄\n# 제목 아님\n```\n- b\n'
    const root = parseMarkdown(note)
    expect(root.children.map((c) => c.text)).toEqual(['a', 'b'])
    expect(toMarkdown(root)).toBe(note)
  })

  it('keeps properties and manages only its own keys', () => {
    const note = '---\ntags:\n  - 강의\nmindmap: true\n---\n\n# 주제\n\n- A\n'
    const root = parseMarkdown(note)
    root.split = 1
    expect(toMarkdown(root)).toBe('---\ntags:\n  - 강의\nmindmap: true\nmindmap-split: 1\n---\n\n# 주제\n\n- A\n')
    delete root.split
    expect(toMarkdown(root)).toBe(note)
  })

  it('adds the marker only when asked (the macOS app)', () => {
    expect(toMarkdown(parseMarkdown('# T\n\n- a\n'), { marker: true })).toBe('---\nmindmap: true\n---\n\n# T\n\n- a\n')
    expect(toMarkdown(parseMarkdown('# T\n\n- a\n'))).toBe('# T\n\n- a\n')
  })

  it('keeps the indentation and bullets the note uses', () => {
    const note = '* a\n    * b\n        + c\n'
    expect(toMarkdown(parseMarkdown(note, 'n'))).toBe(note)
    const root = parseMarkdown(note, 'n')
    root.children[0].children.push(createNode('new'))
    expect(toMarkdown(root)).toBe('* a\n    * b\n        + c\n    - new\n')
  })

  it('writes a heading moved into a list as a list item', () => {
    const root = parseMarkdown('## A\n\n- x\n\n## B\n\n- y\n', 'n')
    const [a, b] = root.children
    moveNode(root, b.id, a.children[0].id)
    const out = toMarkdown(root)
    expect(out).toBe('## A\n\n- x\n\n\t- B\n\n\t\t- y\n')
    expect(parseMarkdown(out, 'n').children[0].children[0].children[0].text).toBe('B')
  })

  it('puts a sub-heading after the items of its section', () => {
    const root = parseMarkdown('## A\n\n- x\n', 'n')
    const sub = createNode('Sub')
    sub.heading = 3
    root.children[0].children.unshift(sub)
    expect(toMarkdown(root)).toBe('## A\n\n- x\n\n### Sub\n')
  })

  it('titles an untitled note only once its centre is renamed', () => {
    const root = parseMarkdown('- a\n', '파일 이름')
    expect(toMarkdown(root)).toBe('- a\n')
    root.text = '새 제목'
    expect(toMarkdown(root)).toBe('# 새 제목\n\n- a\n')
  })

  it('recognises mind map notes', () => {
    expect(isMindmap('---\ntags: x\nmindmap: true\n---\n# t\n')).toBe(true)
    expect(isMindmap('# 그냥 노트\n\n- a\n')).toBe(false)
    expect(isMindmap('---\nmindmap: false\n---\n')).toBe(false)
  })
})

describe('inline formatting', () => {
  // A compact picture of the result: **x**, *x*, ~~x~~, ==x==, `x`, [x] for links.
  const show = (nodes: Inline[]): string =>
    nodes
      .map((n) => {
        switch (n.kind) {
          case 'text': return n.text
          case 'link': return `[${n.text}]`
          case 'code': return `\`${n.text}\``
          case 'strong': return `**${show(n.children)}**`
          case 'em': return `*${show(n.children)}*`
          case 'strike': return `~~${show(n.children)}~~`
          case 'mark': return `==${show(n.children)}==`
        }
      })
      .join('')

  it('reads the common marks', () => {
    const nodes = parseInline('**1단계 · 옵시디언에 익숙해지기** (1회) 어제 못 끝낸 세팅')
    expect(nodes[0]).toMatchObject({ kind: 'strong' })
    expect(show(nodes)).toBe('**1단계 · 옵시디언에 익숙해지기** (1회) 어제 못 끝낸 세팅')
    expect(show(parseInline('a *b* __c__ _d_ ~~e~~ ==f== `g`'))).toBe('a *b* **c** *d* ~~e~~ ==f== `g`')
    expect(parseInline('a *b*')[1]).toMatchObject({ kind: 'em' })
  })

  it('nests marks and keeps links inside them', () => {
    const nodes = parseInline('**굵게 [[노트]] 그리고 *기울임***')
    expect(show(nodes)).toBe('**굵게 [노트] 그리고 *기울임***')
    expect(nodes[0]).toMatchObject({ kind: 'strong' })
  })

  it('leaves unclosed or spaced marks, snake_case and escapes as typed', () => {
    expect(parseInline('2 * 3 * 4')).toEqual([{ kind: 'text', text: '2 * 3 * 4' }])
    expect(parseInline('**열리기만')).toEqual([{ kind: 'text', text: '**열리기만' }])
    expect(parseInline('snake_case_name')).toEqual([{ kind: 'text', text: 'snake_case_name' }])
    expect(parseInline('\\*별표\\*')).toEqual([{ kind: 'text', text: '*별표*' }])
  })

  it('does not read marks inside code or addresses', () => {
    expect(show(parseInline('`**x**` 와 https://a.com/x_y_z'))).toBe('`**x**` 와 [a.com/x_y_z]')
    expect(show(parseInline('`[[노트]]`'))).toBe('`[[노트]]`')
  })
})

const show = (nodes: Inline[]): string => nodes.map((n) => ('text' in n ? n.text : 'children' in n ? show(n.children) : '')).join('')

describe('connections between nodes', () => {
  const note = '# 계획\n\n## 건강\n\n- 잠 더 자기\n- 저녁 루틴\n\n## 일\n\n- 집중 시간 확보\n'
  const ids = (() => { let n = 0; return () => `id${++n}x` })

  it('connects two items with a block id and a link, and reads it back', () => {
    const root = parseMarkdown(note)
    const [health, work] = root.children
    const focus = work.children[0]
    const sleep = health.children[0]
    expect(toggleRef(root, focus, sleep, ids())).toBe(true)
    expect(focus.text).toBe('집중 시간 확보 [[#^id1x]]')
    expect(sleep.text).toBe('잠 더 자기 ^id1x')
    expect(findRefs(root)).toEqual([{ from: focus.id, to: sleep.id }])

    const out = toMarkdown(root)
    expect(out).toContain('- 잠 더 자기 ^id1x\n')
    expect(out).toContain('- 집중 시간 확보 [[#^id1x]]\n')
    const again = parseMarkdown(out)
    expect(findRefs(again)).toHaveLength(1)
  })

  it('points at a section by its heading', () => {
    const root = parseMarkdown(note)
    const [health, work] = root.children
    toggleRef(root, work.children[0], health, ids())
    expect(work.children[0].text).toBe('집중 시간 확보 [[#건강]]')
    expect(resolveRef(root, '#건강')).toBe(health)
  })

  it('removes the connection, and the block id with it, when toggled again', () => {
    const root = parseMarkdown(note)
    const [health, work] = root.children
    const next = ids()
    toggleRef(root, work.children[0], health.children[0], next)
    toggleRef(root, work.children[0], health.children[0], next)
    expect(work.children[0].text).toBe('집중 시간 확보')
    expect(health.children[0].text).toBe('잠 더 자기')
    expect(findRefs(root)).toEqual([])
  })

  it('reuses an existing block id and keeps it last', () => {
    const root = parseMarkdown('- a ^keep\n- b ^mine\n', 'n')
    const [a, b] = root.children
    toggleRef(root, b, a, ids())
    expect(b.text).toBe('b [[#^keep]] ^mine')
    expect(a.text).toBe('a ^keep')
  })

  it('will not connect from the centre or to an untitled centre', () => {
    const root = parseMarkdown('- a\n', 'n')
    expect(toggleRef(root, root, root.children[0], ids())).toBe(false)
    expect(toggleRef(root, root.children[0], root, ids())).toBe(false)
  })

  it('hides block ids and plain references in the map, but keeps labels', () => {
    expect(show(parseInline('잠 더 자기 ^id1x'))).toBe('잠 더 자기')
    const nodes = parseInline('집중 [[#^id1x]]')
    expect(nodes.map((n) => n.kind)).toEqual(['text', 'ref'])
    expect(nodes[1]).toMatchObject({ text: '' })
    expect(parseInline('[[#^id1x|잠 참고]]')[0]).toMatchObject({ kind: 'ref', text: '잠 참고' })
  })
})

describe('comments and highlights', () => {
  it('shows a comment after the text, wherever it is written', () => {
    const nodes = parseInline('잠 더 자기 %%정말 가능할까%% **매일**')
    expect(nodes.map((n) => n.kind)).toEqual(['text', 'strong', 'comment'])
    expect(nodes[2]).toEqual({ kind: 'comment', text: '정말 가능할까' })
    expect(parseInline('a %%  %%').map((n) => n.kind)).toEqual(['text'])
  })

  it('opens a new comment before the block id, or goes into the existing one', () => {
    const fresh = openComment('잠 더 자기 [[#^b]] ^a1')
    expect(fresh.text).toBe('잠 더 자기 [[#^b]] %%  %% ^a1')
    expect(fresh.text.slice(0, fresh.caret)).toBe('잠 더 자기 [[#^b]] %% ')
    const again = openComment('잠 %%메모%% ^a1')
    expect(again.text).toBe('잠 %%메모%% ^a1')
    expect(again.text.slice(0, again.caret)).toBe('잠 %%메모')
    expect(dropEmptyComments('잠 더 자기 %%  %% ^a1')).toBe('잠 더 자기 ^a1')
  })

  it('highlights the text only, leaving comments, links and the block id outside', () => {
    expect(splitTail('a b %%c%% [[#^x]] ^id')).toEqual({ main: 'a b', tail: ' %%c%% [[#^x]] ^id' })
    expect(toggleHighlight('a b %%c%% ^id')).toBe('==a b== %%c%% ^id')
    expect(toggleHighlight('==a b== %%c%% ^id')).toBe('a b %%c%% ^id')
    expect(toggleHighlight('[ ] 할 일')).toBe('==[ ] 할 일==')
    expect(toggleHighlight('')).toBe('')
  })

  it('round-trips through the note unchanged', () => {
    const note = '# T\n\n- ==잠 더 자기== %%정말?%% ^a1\n'
    expect(toMarkdown(parseMarkdown(note))).toBe(note)
  })
})

describe('mandalart', () => {
  const show = (p: number[]) => (p.length ? p.join('.') : 'G')

  it('lays the outline out clockwise from the top', () => {
    // centre block: ↖ ↑ ↗ / ← ● → / ↙ ↓ ↘  →  slots 7 0 1 / 6 goal 2 / 5 4 3
    const centre = [3, 4, 5].flatMap((r) => [3, 4, 5].map((c) => show(pathAt(r, c, 2))))
    expect(centre).toEqual(['7', '0', '1', '6', 'G', '2', '5', '4', '3'])
    // the block above the centre belongs to area 0; its middle cell is that area
    expect(pathAt(1, 4, 2)).toEqual([0])
    expect(pathAt(0, 4, 2)).toEqual([0, 0])
    expect(pathAt(0, 5, 2)).toEqual([0, 1])
    expect(pathAt(0, 0, 2)).toEqual([7, 7])
    expect(isHub(1, 4)).toBe(true)
    expect(isHub(0, 4)).toBe(false)
  })

  it('keeps the 9×9 in the middle when expanded, and adds each area as its own 9×9 around it', () => {
    // level 3 is 27×27; its middle 9×9 is exactly level 2
    for (let r = 0; r < 9; r++) for (let c = 0; c < 9; c++) expect(pathAt(r + 9, c + 9, 3)).toEqual(pathAt(r, c, 2))
    // the 9×9 above the middle is area 0's own mandalart
    expect(pathAt(4, 13, 3)).toEqual([0])
    expect(pathAt(1, 13, 3)).toEqual([0, 0])
    expect(pathAt(0, 13, 3)).toEqual([0, 0, 0])
  })

  it('creates empty slots up to a cell and trims them again', () => {
    const root = parseMarkdown(mandalartTemplate('목표'))
    ensureNode(root, [2, 3]).text = '달리기'
    expect(root.children).toHaveLength(3)
    expect(root.children[2].children).toHaveLength(4)
    const out = toMarkdown(root)
    expect(out).toBe('---\nmandalart: true\n---\n\n# 목표\n\n- \n- \n- \n\t- \n\t- \n\t- \n\t- 달리기\n')
    expect(depthOf(root)).toBe(2)
    root.children[2].children[3].text = ''
    trimEmpty(root)
    expect(toMarkdown(root)).toBe('---\nmandalart: true\n---\n\n# 목표\n')
    expect(depthOf(root)).toBe(0)
  })

  it('counts done to-dos and recognises mandalart notes', () => {
    const root = parseMarkdown('---\nmandalart: true\n---\n\n# G\n\n- 운동\n\t- [x] a\n\t- [ ] b\n\t- c\n')
    expect(progress(root.children[0])).toEqual({ done: 1, total: 2 })
    expect(isMandalart('---\nmandalart: true\n---\n# G\n')).toBe(true)
    expect(isMandalart('---\nmindmap: true\n---\n# G\n')).toBe(false)
  })
})

describe('logic tree and stem layouts', () => {
  const tree = () =>
    createNode('r', [createNode('a', [createNode('a1'), createNode('a2')]), createNode('b', [createNode('b1')]), createNode('c')])
  const size = (id: string) => ({ w: id.length * 10 + 60, h: 30 })
  const overlaps = (m: Map<string, { x: number; y: number; w: number; h: number }>) => {
    const boxes = [...m.values()]
    return boxes.some((a, i) =>
      boxes.slice(i + 1).some((b) => Math.abs(a.x - b.x) < (a.w + b.w) / 2 && Math.abs(a.y - b.y) < (a.h + b.h) / 2),
    )
  }

  it('puts each level of the tree below its parent, without overlaps', () => {
    const r = tree()
    const m = layoutTree(r, size)
    const a = r.children[0]
    expect(m.get(a.id)!.y).toBeGreaterThan(m.get(r.id)!.y)
    expect(m.get(a.children[0].id)!.y).toBeGreaterThan(m.get(a.id)!.y)
    expect(m.get(r.children[0].id)!.x).toBeLessThan(m.get(r.children[1].id)!.x)
    expect(overlaps(m)).toBe(false)
  })

  it('hangs the middle of three branches straight below the topic, even when widths differ', () => {
    const r = createNode('r', [createNode('a', [createNode('x'), createNode('y')]), createNode('b', [createNode('z')]), createNode('c', [createNode('w'), createNode('v')])])
    const m = layoutTree(r, (id) => ({ w: findNode(r, id)!.text === 'x' ? 220 : 100, h: 30 }))
    expect(m.get(r.children[1].id)!.x).toBeCloseTo(m.get(r.id)!.x)
    expect(overlaps(m)).toBe(false)
  })

  it('spaces each row evenly, however long the labels are', () => {
    const r = createNode('r', [createNode('a', [createNode('short'), createNode('a much longer label')]), createNode('b', [createNode('x'), createNode('y')])])
    const m = layoutTree(r, (id) => ({ w: findNode(r, id)!.text.length * 10 + 40, h: 30 }))
    const xs = r.children.flatMap((c) => c.children).map((c) => m.get(c.id)!.x)
    const gaps = xs.slice(1).map((x, i) => x - xs[i])
    gaps.forEach((g) => expect(g).toBeCloseTo(gaps[0]))
    expect(overlaps(m)).toBe(false)
  })

  it('stacks the stem top to bottom in outline order, indented by depth', () => {
    const r = tree()
    const m = layoutTrunk(r, size)
    const order = [r, r.children[0], r.children[0].children[0], r.children[0].children[1], r.children[1], r.children[1].children[0], r.children[2]]
    const ys = order.map((n) => m.get(n.id)!.y)
    expect([...ys].sort((p, q) => p - q)).toEqual(ys)
    const left = (n: MNode) => m.get(n.id)!.x - m.get(n.id)!.w / 2
    expect(left(r.children[0].children[0])).toBeGreaterThan(left(r.children[0]))
    expect(overlaps(m)).toBe(false)
  })
})

describe('layout property', () => {
  it('reads gaji-layout and writes it back where it was', () => {
    const doc = '---\nmindmap: true\ngaji-layout: tree\ntags: [a]\n---\n\n# R\n\n- a\n'
    const root = parseMarkdown(doc)
    expect(root.layout).toBe('tree')
    expect(toMarkdown(root)).toBe(doc)
  })

  it('adds the property when a layout is chosen, and removes it for the mind map', () => {
    const root = parseMarkdown('# R\n\n- a\n')
    root.layout = 'trunk'
    const withLayout = toMarkdown(root)
    expect(withLayout).toBe('---\ngaji-layout: trunk\n---\n\n# R\n\n- a\n')
    const again = parseMarkdown(withLayout)
    delete again.layout
    expect(toMarkdown(again)).toBe('# R\n\n- a\n')
  })

  it('leaves an unknown layout value alone', () => {
    const doc = '---\ngaji-layout: spiral\n---\n\n# R\n'
    const root = parseMarkdown(doc)
    expect(root.layout).toBeUndefined()
    expect(toMarkdown(root)).toBe(doc)
  })
})

describe('mandalart opening level', () => {
  const chain = (depth: number): MNode => (depth ? createNode('n', [chain(depth - 1)]) : createNode('leaf'))

  it('opens at 9×9 for a shallow note and grows with the note', () => {
    expect(autoLevel(createNode('g', [createNode('a')]))).toBe(2)
    expect(autoLevel(chain(3))).toBe(3)
  })

  it('never opens past 27×27 by itself, however deep one branch goes', () => {
    expect(autoLevel(chain(7))).toBe(3)
  })
})

describe('branches shown from another note', () => {
  it('are never written into the note', () => {
    const note = '# 지도\n\n- [[ux]]\n- 내 가지\n'
    const root = parseMarkdown(note)
    const sub = parseMarkdown('# ux\n\n- 원칙\n\t- 상태를 보여 준다\n').children
    const mark = (n: MNode) => {
      n.foreign = 'ux.md'
      n.children.forEach(mark)
    }
    sub.forEach(mark)
    root.children[0].children.push(...sub)
    root.children[0].embedded = true
    expect(toMarkdown(root)).toBe(note)
    // …while the note's own edits still are.
    root.children[1].text = '내 가지 고침'
    expect(toMarkdown(root)).toBe('# 지도\n\n- [[ux]]\n- 내 가지 고침\n')
  })
})

describe('several selected', () => {
  const tree = () => {
    const r = createNode('r', [createNode('a', [createNode('a1'), createNode('a2')]), createNode('b'), createNode('c', [createNode('c1')])])
    const [a, b, c] = r.children
    return { r, a, b, c, a1: a.children[0], c1: c.children[0] }
  }

  it('lists selected ids in outline order', async () => {
    const { inOrder } = await import('../src/core/selection')
    const t = tree()
    expect(inOrder(t.r, new Set([t.c1.id, t.a.id, t.b.id]))).toEqual([t.a.id, t.b.id, t.c1.id])
  })

  it('keeps only branches not inside another selected branch', async () => {
    const { tops } = await import('../src/core/selection')
    const t = tree()
    expect(tops(t.r, new Set([t.a1.id, t.a.id, t.c1.id])).map((n) => n.text)).toEqual(['a', 'c1'])
  })

  it('copies branches as a Markdown list with what is under them', async () => {
    const { outline, tops } = await import('../src/core/selection')
    const t = tree()
    t.b.task = 'x'
    expect(outline(tops(t.r, new Set([t.a.id, t.b.id])))).toBe('- a\n\t- a1\n\t- a2\n- [x] b\n')
  })
})

describe('copy with its path', () => {
  const tree = () => {
    const pick = createNode('(오 이거 좋다. 살펴봤던 클럽 모아서 추천) ^k3x9q2')
    const back = createNode('관심이 식기 전에 돌아오게 제안한다', [pick])
    const ways = createNode('아하모먼트로 가도록 돕는 네 가지 방법', [createNode('마찰을 줄인다'), back])
    const apply = createNode('ox에서 어떻게 적용해볼 수 있을까', [createNode('보조 아하모먼트'), ways])
    const r = createNode('아하모먼트찾기', [createNode('아하모먼트란 무엇인가'), apply])
    return { r, apply, ways, back, pick }
  }

  it('copies the way down from the centre, then the node and what is under it', async () => {
    const { flow } = await import('../src/core/selection')
    const t = tree()
    expect(flow(t.r, new Set([t.back.id]))).toBe(
      '- 아하모먼트찾기\n\t- ox에서 어떻게 적용해볼 수 있을까\n\t\t- 아하모먼트로 가도록 돕는 네 가지 방법\n\t\t\t- 관심이 식기 전에 돌아오게 제안한다\n\t\t\t\t- (오 이거 좋다. 살펴봤던 클럽 모아서 추천)\n',
    )
  })

  it('shares the common path between several selected nodes', async () => {
    const { flow } = await import('../src/core/selection')
    const t = tree()
    const friction = t.ways.children[0]
    expect(flow(t.r, new Set([friction.id, t.pick.id]))).toBe(
      '- 아하모먼트찾기\n\t- ox에서 어떻게 적용해볼 수 있을까\n\t\t- 아하모먼트로 가도록 돕는 네 가지 방법\n\t\t\t- 마찰을 줄인다\n\t\t\t- 관심이 식기 전에 돌아오게 제안한다\n\t\t\t\t- (오 이거 좋다. 살펴봤던 클럽 모아서 추천)\n',
    )
  })
})
