import { getLanguage } from 'obsidian'

const en = {
  name: 'Gaji',
  openAsMap: 'Open as mind map',
  openAsMarkdown: 'Open as Markdown',
  toggle: 'Toggle between mind map and Markdown',
  create: 'Create new mind map',
  newFileName: 'Mind map',
  notOutline:
    'This note has content other than headings and lists, so it was not opened as a mind map. Saving it as a map would remove that content.',
  topic: 'Topic',
  idea: 'Idea',
  addBranch: 'Add branch (Tab)',
  toggleTask: 'Mark done (⌘L)',
}

const ko: typeof en = {
  name: '가지',
  openAsMap: '가지로 보기',
  openAsMarkdown: '마크다운으로 보기',
  toggle: '마인드맵과 마크다운 사이 전환',
  create: '새 마인드맵 만들기',
  newFileName: '마인드맵',
  notOutline: '이 노트에는 제목·목록 말고 다른 내용이 있어 가지로 열지 않았습니다. 마인드맵으로 저장하면 그 내용이 사라집니다.',
  topic: '주제',
  idea: '아이디어',
  addBranch: '가지 추가 (Tab)',
  toggleTask: '완료 표시 (⌘L)',
}

/** Interface text in Obsidian's language: Korean when Obsidian is set to Korean, English otherwise. */
export function strings() {
  return getLanguage().startsWith('ko') ? ko : en
}
