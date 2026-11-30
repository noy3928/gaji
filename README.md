# 가지 (Gaji)

미니멀한 마인드맵 앱. 맥 앱은 `/Applications/Gaji.app`, 문서는 `~/Documents/Gaji/*.md`에 저장된다.

## 명령

```bash
npm run dev            # 브라우저에서 개발 (localhost:5191, 저장은 localStorage)
npm test               # 코어 단위 테스트
npm run app            # build/Gaji.app 빌드
npm run app -- --install   # 빌드 후 /Applications에 설치
```

## 구조

| 경로 | 역할 |
| --- | --- |
| `src/core/` | 트리 모델, 마크다운 직렬화, 레이아웃, 스프링. DOM을 모른다. |
| `src/view/mindmap.ts` | `MindMapView` — 캔버스, 제스처, 키보드, 편집. 저장소를 모른다. |
| `src/app/` | 문서 목록·저장을 맡는 셸과 `Host`(브라우저 / 맥 앱) |
| `macos/` | WKWebView 창, 메뉴, 파일 저장을 맡는 Swift 셸과 아이콘 |

## 파일 형식

마인드맵은 마크다운 개요 한 장이다. 옵시디언에서 그대로 열리고 고칠 수 있다.

```markdown
---
mindmap: true
---

# 주제

- 가지
	- 잎
```

접힘 상태는 파일에 남기지 않는다.

## 옵시디언으로 옮기기

지금도 **파일 → 저장 폴더 바꾸기…** 로 볼트 안의 폴더를 고르면 같은 파일을 양쪽에서 쓴다.

플러그인으로 만들 때는 `src/core`와 `src/view`를 그대로 가져가고 `src/app`만 바꾼다.

1. `mindmap: true` frontmatter가 있는 파일을 여는 `TextFileView`를 등록한다.
2. `setViewData(data)`에서 `view.setMarkdown(data)`를 부른다.
3. `new MindMapView(contentEl, { onChange })`의 `onChange`에서 `requestSave()`를 부르고, `getViewData()`는 `view.getMarkdown()`을 돌려준다.
4. `mindmap.css`의 `--gj-*` 변수를 옵시디언 테마 변수(`--background-primary`, `--text-normal` 등)에 연결한다.
