# AGENTS.md — 전자칠판 수업 HTML 만들기

이 저장소는 **엔진 + 도구 + 작성 규칙**이다. 수업 파일은 `lessons/`(비공개 저장소)에 둔다.
어떤 AI든 수업을 만들 때는 아래 순서와 `guide/AUTHORING.md`를 따른다.

## 폴더
| 곳 | 무엇 |
|---|---|
| `engine/src/*.js`, `engine/css/*.css` | 엔진 원본(모듈). `node tools/build.mjs`가 `engine/exploragram.js/.css`로 합친다. 수업 파일에 복사하지 않는다 — CDN 두 줄로 부른다 |
| `engine/katex.*` | 칠판용·오프라인 빌드에 넣는 KaTeX(글꼴 포함) |
| `guide/AUTHORING.md` | 수업 HTML 작성 규칙과 부품 목록 (**반드시 먼저 읽기**) |
| `tools/` | extract.py(추출) · build.py(수업 합치기) · check.mjs(점검·스크린샷) · board.mjs(칠판용) · verify.mjs · test-editor.mjs · test-undo.mjs · test-toolbar.mjs · compose_api.py · build.mjs(엔진 합치기) |
| `app/`, `skills/`, `guide/plain-guide.md` | 변환기 exe와 기존 지침(README.md 참고) |
| `lessons/원본/` | PPT·PDF·HWPX 원본 |
| `lessons/src/` | 수업 원본 HTML(내용만, ~10KB) + `media/<수업>/` 그림 ← **AI가 쓰는 곳** |
| `lessons/out/` | 빌드 결과: `<수업>.html`(편집용), `<수업>-칠판용.html` |
| `lessons/work/` | 추출 중간 결과·스크린샷 (지워도 됨) |

## 수업 만들기
```bash
tools/.venv/bin/python tools/extract.py "lessons/원본/X.pptx"   # → lessons/work/X.pptx/ (manifest.json, pages/*.png, media/)
# pages/*.png를 모두 보고 lessons/src/X.html 작성 (AUTHORING.md 형식)
python3 tools/build.py lessons/src/X.html                       # → lessons/out/X.html
node tools/check.mjs lessons/out/X.html                         # 오류 0이어야 함 + lessons/work/shots/X/*.png 확인
node tools/board.mjs lessons/out/X.html                         # → lessons/out/X-칠판용.html
```
Claude Code는 `/make-lesson <파일>` 스킬이 같은 순서를 따른다.

## 규칙
- 원본에 없는 글·답·해설을 지어내지 않는다. 글·수식은 다시 쓰고 그래프·도형만 그림으로 남긴다.
- 한 장은 1280×720 안에 들어가야 한다(`check.mjs`가 넘침을 잡는다). 판서 자리(`.space`)를 남긴다.
- 엔진은 `engine/src`·`engine/css`를 고치고 `node tools/build.mjs`로 합친다(`engine/exploragram.*`를 직접 고치지 않는다). 그 뒤 모두 통과해야 한다:
  `node --test tests/unit/` · `node tests/run-browser.mjs tests/browser/*.test.html` · 수업 하나를 빌드해 `node tools/verify.mjs`, `node tools/test-editor.mjs`, `node tools/test-undo.mjs`, `node tools/test-toolbar.mjs`.
  엔진 코드는 오래된 칠판 브라우저를 위해 `?.`·`??`·`innerHTML =`을 쓰지 않는다.
  컴퓨터에서 열 때의 동작은 바뀌면 안 된다. 칠판(안드로이드) 전용 동작은 `LITE`로만 가른다.
- 엔진을 고쳐 내보낼 때: `tools/build.mjs`의 `VERSION`을 올리고 git 태그(`v2.x.y`)를 붙인다. CDN 주소는 `@2`(2.x 최신). 예전 `@1`(v1.0.x 태그)은 그대로 둔다.
- 이미 있는 `lessons/src/*.html`을 덮어쓰기 전에 사람에게 묻는다.
