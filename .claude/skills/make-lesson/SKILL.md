---
name: make-lesson
description: 정돈되지 않은 PPT·PDF·HWPX·캡처 그림을 전자칠판 수업 HTML로 바꾼다(추출 → 원본 HTML 쓰기 → 빌드 → 점검 → 칠판용 내보내기). "수업 만들어", "html로 바꿔", "/make-lesson 1.지수.pptx" 같은 요청에 쓴다.
---

# 수업 만들기

자료 하나(또는 그림 폴더)를 받아 `lessons/src/<이름>.html`(원본) → `lessons/out/<이름>.html`(편집용) → `lessons/out/<이름>-칠판용.html`을 만든다.
작성 규칙은 **`guide/AUTHORING.md`를 먼저 끝까지 읽고** 따른다. 잘 만든 예시: `lessons/src/1._지수.html`, `lessons/src/2._로그.html`. 원본 자료는 보통 `lessons/원본/`에 있다.

## 순서

1. **추출**
   ```bash
   tools/.venv/bin/python tools/extract.py "<자료 경로>"
   ```
   결과: `lessons/work/<파일 이름>/manifest.json`, `pages/pNN.png`(미리보기), `media/S-K.*`(원본 그림).
   `.venv`가 없으면 WORKFLOW.md의 「처음 준비」를 먼저 한다.

2. **읽기**: `manifest.json`을 읽고, `pages/`의 미리보기 그림을 **한 장씩 모두 눈으로 본다**(Read 도구로 PNG 열기).
   글이 없는 캡처 장은 그림 속 글·수식을 직접 읽어 옮긴다. 작은 글자가 안 보이면 `media/`의 원본 그림을 연다.

3. **쓰기**: `lessons/src/<이름>.html`을 AUTHORING.md 뼈대로 쓴다.
   - 글·수식은 다시 쓰고(`$…$`), 그래프·도형만 원본 그림을 `lessons/src/media/<이름>/`에 복사해 `src="media/<이름>/S-K.png"`로 쓴다.
   - 판서 자리는 `.space`, 문제는 `.prob`, 두 단은 `.cols`. 답은 쓰지 않는다.
   - 제목(`<title>`), `data-deck`(영문 하이픈)은 자료에서 정한다. 사용자에게 묻지 않아도 된다.

4. **빌드·점검**
   ```bash
   python3 tools/build.py lessons/src/<이름>.html
   node tools/check.mjs lessons/out/<이름>.html
   ```
   `check.mjs`가 낸 `lessons/work/shots/<이름>/sNN.png`를 **모두 열어 원본 미리보기와 나란히 비교**한다:
   빠진 내용, 틀린 수식, 넘친 장(고칠 곳 목록), 판서 공간이 모자란 장을 찾아 `lessons/src/`를 고치고 4를 다시 한다. 점검 통과 + 눈으로 확인할 때까지.

5. **칠판용**
   ```bash
   node tools/board.mjs lessons/out/<이름>.html
   ```

6. **보고**: 만든 파일 세 개, 장 수, 원본 그림을 그대로 쓴 곳, 확신이 없는 곳(읽기 어려웠던 수식 등)을 짧게 알린다.
   편집용 파일은 브라우저로 열어 툴바의 「편집」으로 마무리 손질을 한다는 것도 알린다.

## 주의

- 엔진(`engine/`)은 고치지 않는다(엔진 고치기는 따로 요청받았을 때만, 고친 뒤 `node tools/verify.mjs`와 `node tools/test-editor.mjs`).
- 원본 자료의 글을 지어내거나 답·해설을 더하지 않는다.
- 이미 있는 `lessons/src/<이름>.html`을 덮어쓰기 전에 사용자에게 확인한다.
