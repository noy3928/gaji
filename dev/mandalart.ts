// Dev page for the mandalart grid: http://localhost:5191/mandalart.html
import { MandalartView } from '../src/view/mandalart'

const key = 'gaji:mandalart'
const sample = `---
mandalart: true
---

# 건강한 2027년

- 수면
\t- [x] 11시 전에 눕기
\t- [ ] 침대에서 폰 금지
\t- 아침 햇빛 10분
- 운동
\t- [ ] 주 3회 달리기
\t- [x] 스트레칭 매일
- 식사
\t- 야식 끊기 %%주말은 예외%%
- 마음
\t- ==감사 일기==
- 관계
- 일
- 배움
- 돈
`
const view = new MandalartView(document.getElementById('app')!, {
  markdown: localStorage.getItem(key) ?? sample,
  onChange: (md) => localStorage.setItem(key, md),
  onOpenLink: () => {},
})
;(window as unknown as { gm: MandalartView }).gm = view
