# 수학 수업 HTML 변환기 (칠판용)

> **AI에게**: 선생님이 이 저장소 주소와 수업 자료(PPT·PDF·한글·그림)를 주면 아래 지침 하나를 읽고 그대로 따라 수업 HTML 파일을 만든다.
> 지침: https://raw.githubusercontent.com/khj2720/classmathhtml/main/guide/plain-guide.md
> 익스플로라그램(움직이는 그림·슬라이더·퀴즈)은 선생님이 이름을 대서 요청할 때만 넣는다.

> **명령줄 도구로 만들기(2.10)**: `tools/`의 추출·빌드·점검·칠판용 내보내기 도구와 비공개 수업 저장소(`lessons/`)로 집·학교를 오가며 일하는 법은 [`WORKFLOW.md`](WORKFLOW.md), AI 작성 규칙은 [`guide/AUTHORING.md`](guide/AUTHORING.md), 저장소를 읽는 AI용 규칙은 [`AGENTS.md`](AGENTS.md).
> 엔진 2.10은 CDN `@2`(`…/classmathhtml@2/engine/exploragram.js`). 예전 `@1` 주소는 그대로 v1.0.x를 가리킨다.

**ChatGPT·Gemini·Claude 웹에서 쓰기**: 수업 자료를 올리고 이렇게 쓴다.

```
https://github.com/khj2720/classmathhtml 지침대로 이 자료를 칠판용 수업 HTML로 바꿔줘
```

주소를 못 읽는 AI에는 [`guide/plain-guide.md`](guide/plain-guide.md) 파일을 받아 자료와 함께 올린다. 받은 HTML은 더블클릭해서 바로 쓴다.
인터넷 없는 교실에서 쓰려면 `칠판용\칠판용으로 만들기.bat`에 끌어다 놓아 엔진을 파일 안에 넣는다.

**변환기 프로그램(exe) 받기**: [Releases](https://github.com/khj2720/classmathhtml/releases/latest)에서 `ClassMathHTML.exe`(수업HTML변환기)를 받아 실행한다. 윈도가 '알 수 없는 게시자' 경고를 띄우면 「추가 정보 → 실행」.

수업 자료(PPT·PDF·한글·학습지 그림)를 **전자칠판 판서용 수학 수업 HTML 한 파일**로 바꾼다.
원본의 글·수식·표·그림·빈칸을 그대로 옮기되, 캡처해 붙인 글·수식은 그림이 아니라 **깔끔하게 다시 타이핑**한다.
판서·넘기기·반별 저장·편집은 HTML 안에 들어가는 엔진이 맡는다.

익스플로라그램(움직이는 그림·슬라이더·퀴즈)은 **따로 요청할 때만** 넣는다.

## 1. 변환기 프로그램 (exe)

`dist\수업HTML변환기.exe` 파일 하나만 다른 컴퓨터에 복사하면 된다(파이썬 설치 필요 없음, 윈도 64비트).

1. 실행 → **AI 연결**에서 서비스를 고르고 API 키를 넣는다.
   - **Claude API (Anthropic)**: platform.claude.com의 API Keys에서 만든 키(`sk-ant-…`).
   - **베이즈 (BAZE)**: 팩트챗 API 게이트웨이 키. `claude-*` 모델은 Anthropic 형식(`https://api.baze.co/v1/gateway/claude`), 그 밖의 GPT·Gemini 등은 OpenAI 호환 형식(`https://api.baze.co/v1/gateway/chat/completions/`)으로 자동 연결한다.
   - 「모델 목록 불러오기」로 그 키에서 쓸 수 있는 모델을 받아 고른다. 기본은 `claude-opus-5-5`, 생각 깊이 `medium`.
2. **원본 파일**을 추가한다(여러 개 가능). 파일을 exe 아이콘 위에 끌어다 놓아도 된다.
   - `.pptx` — 기본은 **원본 배치 그대로**(글상자·그림 자리와 크기, 빈 상자·밑줄 빈칸 유지). 「판서용으로 다시 배치」를 고르면 문제마다 풀이 공간을 두고 새로 배치한다.
   - `.pdf` — 쪽마다 쪽 그림을 AI가 보고 옮긴다. 그래프·도형은 쪽 그림에서 잘라 넣는다. **원본 모양을 가장 잘 살리는 형식이다.**
   - `.hwp`·`.hwpx` — 글·수식(한글 수식 → LaTeX)·표·그림을 꺼내 옮긴다. 배치 정보가 없으므로 모양을 그대로 살려야 하면 한글에서 PDF로 저장해 넣는다. 배포용·암호 문서는 읽지 못한다.
   - 그림(`.png`·`.jpg` 등) — 찍거나 캡처한 학습지.
   - `.ppt`(옛 형식)는 PowerPoint에서 `.pptx`로 다시 저장한다.
3. 「▶ 변환 시작」. 결과는 원본 옆(또는 고른 저장 폴더)에 `원본이름-칠판용.html`로 저장된다. 「결과 열기」로 바로 본다.
4. 기록 창의 **점검**(장·문제·빈칸 수)과 **확인할 곳**(흐린 수식, 옮기지 못한 차트 등)을 보고, 필요하면 HTML 툴바의 「편집」으로 고친다.

- **추가 요청** 칸에 "3장은 글자를 조금 키워 줘", "5쪽 그래프는 슬라이더로"처럼 적는다. 익스플로라그램을 넣으려면 체크 상자도 켠다.
- 설정과 API 키는 `%APPDATA%\수업HTML변환기\config.json`에 저장된다. 키는 윈도 DPAPI로 암호화되어 같은 윈도 계정에서만 풀린다.
- 수식 도구(KaTeX)는 처음 한 번 인터넷에서 받아 같은 폴더에 두고, 다음부터 결과 파일 안에 넣는다(인터넷 없는 교실에서도 수식이 보인다).
- 엔진을 고쳐서 쓰려면 exe 옆에 `engine\exploragram.css`·`exploragram.js`를 두면 그것을 넣는다.
- 장(쪽)마다 AI를 한 번씩 부르므로 API 사용료는 장 수에 비례한다. 지침은 캐시해 비용을 줄인다.

### exe 다시 만들기

`app\exe 만들기.bat`를 더블클릭한다(파이썬 3.11 이상 필요). 결과는 `dist\수업HTML변환기.exe`.
엔진 소스(`engine/src`, `engine/css`)를 고쳤으면 먼저 `node tools/build.mjs`.
오류를 보려면 `py -3 app\build_exe.py --console`.

## 2. Claude Code(채팅)에서 만들기

Claude Code에 원본을 주고 "칠판용으로 바꿔줘"라고 하면 `board-plain` 스킬이 `guide/plain-guide.md` 지침대로 만든다.
만든 HTML을 `칠판용\칠판용으로 만들기.bat`에 끌어다 놓으면 엔진이 들어간 한 파일이 된다.

## 폴더 구성

| 경로 | 내용 |
|---|---|
| `app/` | 변환기 프로그램 소스: `main.py`(화면), `pipeline.py`(변환 순서), `llm.py`(Claude·베이즈 연결), `hwp5.py`(옛 한글 파일 읽기), `settings.py`, `build_exe.py` |
| `dist/` | 만든 exe |
| `guide/plain-guide.md` | 기본 변환 지침(변환기와 스킬이 함께 쓴다) |
| `guide/exploragram-guide.md` | 익스플로라그램 합본 지침(요청할 때만, `node tools/build.mjs`가 만든다) |
| `engine/` | 판서 엔진(`exploragram.js`·`.css`, 빌드 결과). 소스는 `engine/src`, `engine/css` |
| `tools/` | `pptx_layout.py`(PPT 배치 그대로), `extract_doc.py`(PDF·HWP·HWPX 읽기), `check_plain.py`(점검), `build.mjs`(엔진·지침 빌드), `shots.mjs`(화면 점검) |
| `skills/exploragram/` | 익스플로라그램 지침 원본과 `bundle.py`(한 파일로 묶기), 수학 예시 `mid-linear.html` |
| `skills/lecture-script/`, `script-viewer/` | 수업 대본 지침과 뷰어 |
| `칠판용/` | `칠판용으로 만들기.bat`(HTML → 엔진 넣은 한 파일) |
| `examples/` | 엔진 예시(`m1-demo`, `m2-parts`, `long-paper`, `v3/v3-mid-math`) |
| `tests/` | 엔진 시험: `node --test tests/unit/*.test.mjs && node tests/run-browser.mjs tests/browser/*.test.html` |

## 저작권과 개인정보

- 교과서·출판사 그림이 들어간 수업 HTML은 **수업용으로만** 쓰고 인터넷에 공개하지 않는다.
- 변환할 때 원본 내용(글·그림)은 고른 AI 서비스(Anthropic 또는 베이즈)로 보내진다. 학생 개인정보가 든 자료는 넣지 않는다.
- 엔진은 학생 정보를 받거나 보내지 않는다. 판서는 그 PC의 브라우저 안에만 남는다.

모든 권리 보유. 수업에 쓰는 것은 자유롭게 허용하고 코드를 복제·수정해 다시 배포하려면 허락이 필요하다(`LICENSE`).
