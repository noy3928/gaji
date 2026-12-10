import { getLanguage } from 'obsidian'

const en = {
  name: 'Gaji',
  openAsMap: 'Open as mind map',
  openAsMarkdown: 'Open as Markdown',
  toggle: 'Toggle between mind map and Markdown',
  create: 'Create new mind map',
  newFileName: 'Mind map',
  topic: 'Topic',
  idea: 'Idea',
  addBranch: 'Add branch (Tab)',
  table: 'Table',
  text: 'Text',
  code: 'Code',
  hiddenContent: 'Shown in the Markdown view',
  toggleTask: 'Mark done (⌘L)',
  menuComment: 'Add comment',
  menuEditComment: 'Edit comment',
  menuHighlight: 'Highlight',
  menuUnhighlight: 'Remove highlight',
  menuConnect: 'Connect to another node',
  menuTask: 'Turn into a task',
  menuDelete: 'Delete',
}

const ko: typeof en = {
  name: '가지',
  openAsMap: '가지로 보기',
  openAsMarkdown: '마크다운으로 보기',
  toggle: '마인드맵과 마크다운 사이 전환',
  create: '새 마인드맵 만들기',
  newFileName: '마인드맵',
  topic: '주제',
  idea: '아이디어',
  addBranch: '가지 추가 (Tab)',
  table: '표',
  text: '글',
  code: '코드',
  hiddenContent: '마크다운에서 볼 수 있는 내용',
  toggleTask: '완료 표시 (⌘L)',
  menuComment: '코멘트 달기',
  menuEditComment: '코멘트 고치기',
  menuHighlight: '하이라이트',
  menuUnhighlight: '하이라이트 지우기',
  menuConnect: '다른 노드와 잇기',
  menuTask: '할 일로 바꾸기',
  menuDelete: '지우기',
}

/** Interface text in Obsidian's language: Korean when Obsidian is set to Korean, English otherwise. */
export function strings() {
  return getLanguage().startsWith('ko') ? ko : en
}
