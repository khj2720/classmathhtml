# 수업 만들기 작업 흐름 (lessons/ · 집↔학교 · AI)

> 변환기 exe와 예전 지침은 [README.md](README.md)에 있다. 이 문서는 `tools/`의 명령줄 도구와 비공개 수업 저장소로 일하는 법이다.

정돈되지 않은 PPT·PDF·HWPX를 넣으면 전자칠판 수업용 HTML(하단 툴바, 판서, 늘어나는 장, 편집 모드)을 만든다.

- **편집용** `X.html`: 컴퓨터에서 열어 수업하고, 툴바 「편집」으로 PPT처럼 고친다(글자 서식, 도형·화살표, 표, 순서·묶기, 장 관리).
- **칠판용** `X-칠판용.html`: 수식을 미리 그려 두고 KaTeX를 뺀 가벼운 파일. 칠판(안드로이드)에서 연다. 인터넷이 없어도 열린다.

## 저장소 두 개

| 저장소 | 공개 | 담는 것 |
|---|---|---|
| `khj2720/classmathhtml` (이 저장소) | 공개 | `engine/` `tools/` `guide/` `app/` `skills/` `AGENTS.md` |
| `classhtml-lessons` (예시 이름) | **비공개** | `원본/`(PPT·PDF) `src/`(수업 원본) `out/`(결과) |

수업 저장소는 이 저장소 안의 `lessons/` 폴더에 clone한다(`.gitignore`가 `lessons/`를 뺀다).
교재 캡처는 저작권이 있으므로 공개 저장소에 올리지 않는다.

```bash
git clone https://github.com/khj2720/classmathhtml.git
cd classmathhtml
git clone https://github.com/khj2720/classhtml-lessons.git lessons
```

수업 원본(`lessons/src/X.html`)은 엔진을 CDN 두 줄로 부른다. 그래서 파일이 작고(약 10KB), 엔진을 고치면 모든 수업에 반영된다.
```html
<link rel="stylesheet" href="https://cdn.jsdelivr.net/gh/khj2720/classmathhtml@2/engine/exploragram.css">
<script defer src="https://cdn.jsdelivr.net/gh/khj2720/classmathhtml@2/engine/exploragram.js"></script>
```
`build.py`는 이 두 줄을 엔진·KaTeX·그림 내용으로 바꿔 넣어, 인터넷 없이 열리는 한 파일(`lessons/out/X.html`)을 만든다.

## 집 ↔ 학교

```bash
git pull && git -C lessons pull          # 작업 전
# … 작업 …
git -C lessons add -A && git -C lessons commit -m "지수 수업 손질" && git -C lessons push   # 작업 후
```
편집 모드에서 「저장」한 파일은 `lessons/src/`에 덮어쓰고 commit한다.
(칠판용 파일은 언제든 다시 만들 수 있으므로 수업 저장소의 `.gitignore`에 `out/*-칠판용.html`을 넣어도 된다.)

## AI로 수업 만들기

- **저장소를 읽는 AI**(Claude Code, Codex 등): 이 저장소를 연 채로 「`lessons/원본/1.지수.pptx`로 수업 만들어」라고 한다.
  AI는 `AGENTS.md` → `guide/AUTHORING.md`를 읽고 추출 → 작성 → 빌드 → 점검 → 칠판용 순서로 만든다.
  Claude Code에서는 `/make-lesson lessons/원본/1.지수.pptx`.
- **웹 채팅 AI**(ChatGPT, Claude.ai 웹 등): `guide/AUTHORING.md` 파일과 PPT(또는 PDF)를 함께 올리고 「이 규칙대로 수업 HTML을 만들어」라고 한다.
  받은 HTML을 `lessons/src/`에 넣고 `build.py` → `board.mjs`를 돌린다. 그래프 그림은 따로 `lessons/src/media/<수업>/`에 넣는다.
- **Claude API 프로그램**(사람 손 없이 한 번에):
  ```bash
  ant auth login        # 또는 ANTHROPIC_API_KEY 설정
  tools/.venv/bin/python tools/compose_api.py "lessons/원본/1.지수.pptx"
  ```
  요금이 나온다(쪽 4장씩 묶어 보냄). 결과는 반드시 `lessons/work/shots/`의 스크린샷으로 확인한다.

## 처음 준비 (컴퓨터마다 한 번)

필요한 것: Python 3.10+, Node 18+.

```bash
cd tools
npm i
npx playwright install chromium
python3 -m venv .venv            # 안 되면: python3 -m venv --without-pip .venv && pip --python .venv/bin/python install -r requirements.txt
.venv/bin/pip install -r requirements.txt
```
- Windows에서는 `.venv\Scripts\python`을 쓴다.
- **WSL·리눅스에서 Chromium이 `libnspr4.so`를 못 찾으면**(sudo 없이):
  ```bash
  mkdir -p ~/.local/share/chromium-libs && cd ~/.local/share/chromium-libs
  apt-get download libnspr4 libnss3 libasound2t64
  for f in *.deb; do dpkg-deb -x "$f" root; done
  ```
  `tools/browser.mjs`가 이 폴더를 자동으로 쓴다. sudo가 되면 `sudo npx playwright install-deps chromium`이 더 간단하다.

## 도구

| 명령 | 하는 일 |
|---|---|
| `tools/.venv/bin/python tools/extract.py <자료>` | pptx·pdf·hwpx·hwp·그림 → `lessons/work/<자료>/`(manifest.json, 쪽 미리보기, 원본 그림) |
| `python3 tools/build.py lessons/src/X.html` | → `lessons/out/X.html`(엔진·KaTeX·그림을 넣은 한 파일) |
| `python3 tools/build.py --strip X.html -o lessons/src` | 엔진이 들어 있는 옛 수업 파일 → CDN 두 줄짜리 원본 |
| `python3 tools/build.py --reengine X.html` | 옛 수업 파일의 엔진만 새것으로(원본은 `backup/`) |
| `node tools/check.mjs lessons/out/X.html` | 넘침·수식 오류 점검 + 장마다 스크린샷 |
| `node tools/board.mjs lessons/out/X.html` | → `X-칠판용.html` (툴바 「칠판용 저장」과 같은 결과) |
| `node tools/verify.mjs lessons/out/X.html` | 엔진 회귀 검사(1280×720×1.5, 1920×1080×2, 안드로이드) |
| `node tools/test-editor.mjs lessons/out/X.html` | 편집기 기능 검사 |

## 엔진 고쳐 내보내기
1. `engine/src/*.js`·`engine/css/*.css`를 고치고 `tools/build.mjs`의 `VERSION`을 올린 뒤 `node tools/build.mjs`.
2. `node --test tests/unit/`, `node tests/run-browser.mjs tests/browser/*.test.html`(크롬 경로는 `CHROME_PATH`), 그리고 아무 수업이나 빌드해 `verify.mjs`·`test-editor.mjs`·`test-undo.mjs`·`test-toolbar.mjs`.
3. commit → `git tag v2.10.1 && git push --tags`. jsDelivr `@2`는 2.x 최신 태그를 따른다(반영까지 최대 12시간 걸릴 수 있음. 급하면 `@2.10.1`처럼 정확한 판을 쓴다).

## 칠판 쪽 동작 (엔진 2.10)
- 하단바: 화면 폭 960px(4K 칠판의 흔한 보고값)부터 1920px까지 늘 한 줄.
- 펜 굵기: 가늘게 2·보통 4·굵게 8(예전 3·6·12), 형광펜 12·18·30. 예전 굵기로 저장된 칠판도 한 번 새 굵기로 옮긴다.
- 지우다가 칠판이 「뗌」 신호를 빠뜨려도 되돌리기가 지운 것만 정확히 되돌린다.
- 안드로이드 칠판에서는 `ch-lite`: 장 넘김 효과 끔, 형광펜 합성 단순화, 판서 해상도 상한 1920(흐려지지 않게 비율을 낮추지 않음).
- PPT 리모컨: PageDown·PageUp·방향키·미디어 키로 장 넘김, F5 = 전체 화면(새로고침 안 함), `.` = 검은 화면.
- 손바닥: 넓은 터치는 무시(지우개로 바뀌지 않음). 손바닥 지우개는 설정에서 켤 수 있다.
- 컴퓨터에서 열 때의 동작은 이전과 같다.
