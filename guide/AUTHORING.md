# 전자칠판 수업 HTML 작성 규칙 (AI용)

이 문서 하나와 원본 자료(PPT·PDF·HWPX·캡처 그림)를 함께 받은 AI는 **수업 원본 HTML 한 파일**을 만든다.
엔진(툴바, 판서, 장 넘기기, 편집 모드, 칠판용 내보내기)은 CDN에서 불러오므로 **엔진 코드는 절대 쓰지 않는다.**
결과 파일은 보통 5~20KB다. 수식은 `$…$`로 쓰고, 판서할 자리는 비워 둔다.

---

## 1. 파일 뼈대 (그대로 복사해서 시작)

```html
<!doctype html>
<html lang="ko" data-deck="과목-단원-차시" data-mode="plain" data-toolbar="bottom" data-live="off" data-tool="pen">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>소단원 · 단원</title>
<link rel="stylesheet" href="https://cdn.jsdelivr.net/gh/khj2720/classmathhtml@2/engine/exploragram.css">
<script defer src="https://cdn.jsdelivr.net/gh/khj2720/classmathhtml@2/engine/exploragram.js"></script>
<style>
  :root, body { --accent: #1F3A6E; }
  .cols { display: grid; grid-template-columns: 1fr 1fr; gap: 0 48px; align-items: start; }
  .frame { border: 2px solid #B8C4DE; border-radius: 14px; padding: 10px 24px 4px; margin: 0 0 10px; }
  .key { font-weight: 800; }
  .center { text-align: center; }
  /* 이 수업에만 쓰는 모양은 여기에 짧게 */
</style>
</head>
<body data-theme="ppt">

<section class="slide" id="p1" data-sec="1. 소단원" data-title="장 제목">
  <h2>1 &nbsp;소단원 제목</h2>
  …
</section>

</body>
</html>
```

- `data-deck`: 영문·숫자·하이픈. 판서 저장 열쇠이므로 수업마다 달라야 한다(예: `math-exp-root-2`).
- `data-mode="plain"`: 원본을 옮긴 판서 보조 수업(글자 22px, 풀이 공간 넉넉히). 수학 수업은 거의 늘 이것.
- `body data-theme="ppt"`: 흰 바탕. 장의 `data-sec`이 왼쪽 위 색 띠로 보인다. 다른 테마: `paper`(기본, 미색), `grid`(모눈), `chalk`(초록 칠판).
- **엔진 두 줄(link, script)은 고치지 않는다.** 빌드 도구가 이 두 줄을 찾아 엔진을 넣는다.

## 2. 장(슬라이드)

```html
<section class="slide" id="p3" data-sec="2. 거듭제곱근" data-title="실수인 n제곱근" data-size="w3" data-grow="off">
```

| 속성 | 뜻 |
|---|---|
| `id` | `p1`, `p2` … 장마다 다르게 |
| `data-sec` | 묶음(소단원) 이름. 같은 묶음은 같은 글자. 목차·왼쪽 위 띠에 쓰인다 |
| `data-title` | 장 제목(목차·장 목록에 보임) |
| `data-size` | 긴 종이: `w2`·`w3`(가로 2·3화면), `h2`·`h3`(세로), `w2h2`. 판서할 내용이 한 화면에 안 들어갈 때 |
| `data-grow="off"` | 판서로 끝까지 써도 종이가 늘어나지 않게(표가 꽉 찬 장 등) |

- 장 하나는 **1280×720 px**(긴 종이는 그 배수). 안쪽 여백을 빼면 쓸 수 있는 곳은 약 **1170×580**(ppt 테마 위쪽 띠 112px).
- **넘치면 안 된다.** 넘칠 것 같으면 두 장으로 나누거나 `data-size`로 늘린다. 글자를 20px 밑으로 줄이지 않는다.
- 원본 한 쪽 = 수업 한 장이 기본이다. 원본이 빽빽하면 나누고, 판서할 공간이 없으면 `.space`를 넣는다.

## 3. 부품(수학·판서 수업에서 자주 쓰는 것)

| 쓰임 | 작성 |
|---|---|
| 소단원 제목 | `<h2>1 &nbsp;거듭제곱과 지수법칙</h2>` (ppt 테마에서 밑줄 띠) |
| 작은 제목 | `<h3>(1) 거듭제곱근의 정의</h3>` |
| 두 칸 | `<div class="cols"><div>…</div><div>…</div></div>` (비율은 `style="grid-template-columns: 1.25fr 1fr"`) |
| 문제 | `<div class="prob" data-n="1"><p>발문</p><div class="space" style="--h:220px"></div></div>` (`data-n="예제 1"`처럼 글도 됨) |
| 문제 둘 나란히 | `<div class="probs"><div class="prob" …>…</div><div class="prob" …>…</div></div>` |
| 오지선다 | `<ol class="choices"><li>① $2$</li><li>② $3$</li>…</ol>` |
| 판서 공간 | `<div class="space" style="--h:300px"></div>` (기본 160px, 문제 안 220px) |
| 빈칸(밑줄·상자) | `<span class="gap" style="--w:6em"></span>`, `<span class="gap is-box" style="--w:3em"></span>` |
| 눌러 여는 빈칸 | `<span class="blank">정답 글자</span>` (누르면 드러난다) |
| 단계(다음 키로 하나씩) | `<p class="step">결론</p>` |
| 정답 상자 | `<div class="answer"><p class="step">$x=2$</p></div>` |
| 표 | 그냥 `<table>`. `<th>`는 머리칸. 판서할 빈칸은 비운 `<td></td>`(칸 높이는 수업 `<style>`에서) |
| 상자·강조 | `<div class="frame">`(둥근 테두리 상자), `<span class="key">`(굵게), `.center`(가운데) — 뼈대 `<style>`에 정의되어 있다 |
| 그림 | `<figure class="fig"><img src="media/3-1.png" alt="그림 설명" width="420"><figcaption>설명</figcaption></figure>` |
| 문항 번호 | `<p class="q" data-n="1">발문</p>` |
| 목차 장 | `<section class="slide toc" data-title="목차"></section>` (엔진이 묶음 목록을 만든다) |
| 장 표지 | `<section class="slide chapter" data-sec="2. 확산"><p class="kicker">2</p><h1>확산</h1></section>` |
| 퀴즈 | `<div class="quiz"><p>물음</p><button class="opt" data-why="이유">보기</button><button class="opt" data-ok data-why="이유">정답</button></div>` |

그 밖의 부품(엔진에 있음, 필요할 때만): 단계 막대 `.reveal`, 계산 상자 `.calc`, 그래프 `figure.plot`, 분류 `.sort`, 순서 맞추기 `ol.order`,
짧은 답 `.short`, 투표 `.poll`, 라벨 붙이기 `figure.labeling`, 연표 `ol.timeline`. 쓰는 법은 엔진 저장소 `engine/exploragram.js`의 「작성 모양」 주석.

## 4. 수식

- 줄 안 `$a^n$`, 가운데 한 줄 `$$\sum_{k=1}^n k$$`. KaTeX 문법(LaTeX). 분수는 `\dfrac`(크게), 근호 `\sqrt[n]{a}`.
- 글자 `$`를 그대로 쓰려면 `\$`. `<`, `>`, `&`는 HTML이므로 `&lt;` `&gt;` `&amp;`로(수식 안에서도).
- 수식 안 빈칸: `\boxed{\phantom{00}}`, `\underline{\hspace{3em}}`.
- 경우 나누기: `\begin{cases} a^{m-n} & (m > n) \\ 1 & (m = n) \end{cases}`.
- 원본 자료에 `⟦…⟧`로 적힌 것은 원본 수식의 원문(OMML·한글 수식)이다. 뜻을 살려 LaTeX로 옮긴다. `$…$⟦한글수식: …⟧`는 자동 변환이 틀릴 수 있으니 원문을 보고 고친다.

## 5. 원본을 옮길 때 판단

1. **캡처 그림 속 글·수식은 다시 쓴다.** 글과 수식은 HTML로 타이핑해야 선명하고 고칠 수 있다(교재 캡처를 그대로 붙이지 않는다).
2. **그래프·도형·사진·복잡한 그림은 원본 그림을 쓴다.** 추출 폴더(`lessons/work/…/media/`)의 그 그림을 `lessons/src/media/<수업 이름>/`으로 복사해 `src="media/<수업 이름>/파일"`. 웹 채팅에서는 그림 파일 이름만 적어 두면 선생님이 넣는다.
   캡처 안의 일부만 필요하면 잘라서 쓴다(그 자리를 비우고 판서하게 둬도 좋다).
3. **판서할 자리를 남긴다.** 교재의 풀이·증명·예 자리는 비우고 `.space`로. 답은 넣지 않는다(교사가 칠판에 쓴다). 답을 보여 줄 거면 `.step`이나 `.blank`로 숨긴다.
4. **원본의 구성·번호·강조를 지킨다.** 번호(1, (1), ①, ❶), 굵은 글씨(`<b>`·`.key`), 별표(★)·상자 테두리를 살린다.
5. **배치는 원본을 따르되 칠판에서 읽히게.** 원본이 좌우 두 단이면 `.cols`. 한 장에 문제는 2~3개까지.
6. 표의 빈칸(학생이 채울 칸)은 비운다. 그래프를 그릴 칸은 높이를 넉넉히(예: 200px).
7. 원본에 없는 내용(해설·정답)을 지어내지 않는다.

## 6. 하지 않는 것

- 엔진 코드·KaTeX 스크립트를 넣지 않는다. 외부 글꼴·스크립트·이미지 주소를 넣지 않는다(칠판은 인터넷이 없을 수 있다).
- `<script>`를 쓰지 않는다(필요한 동작은 부품으로).
- 장(section)에 `display`·`position`을 주지 않는다. 고정 너비가 1280px을 넘는 요소를 두지 않는다.
- `position:absolute` 배치는 `.slide.pp`(PPT 배치 그대로) 장에서만.

## 7. 다 만든 뒤 (도구가 있는 환경)

```bash
python3 tools/build.py lessons/src/X.html   # → lessons/out/X.html (엔진·그림을 넣은 한 파일)
node tools/check.mjs lessons/out/X.html     # 넘침·수식 오류 점검 + 장마다 스크린샷(lessons/work/shots/X/)
node tools/board.mjs lessons/out/X.html     # → lessons/out/X-칠판용.html (칠판에서 가볍게)
```

웹 채팅 AI는 위 도구를 못 쓰므로 **완성한 원본 HTML 한 파일**만 내놓는다. 선생님이 `lessons/src/`에 넣고 빌드한다.
브라우저에서 바로 열어 보려면 인터넷이 연결된 컴퓨터에서 그 파일을 열면 된다(CDN 엔진).

## 8. 예시 (1. 지수 1~2쪽)

```html
<section class="slide" id="p1" data-sec="1. 거듭제곱과 지수법칙" data-title="거듭제곱과 지수법칙">
  <h2>1 &nbsp;거듭제곱과 지수법칙</h2>
  <div class="cols">
    <div>
      <p>1) <span class="key">실수 $a$를 $n$번 곱한 것을 $a$의 $n$제곱</span>이라 하고, $a^n$으로 나타낸다.</p>
      <div class="space" style="height:150px"></div>
    </div>
    <div>
      <h3>2) 중학교 지수법칙</h3>
      <div class="frame laws">
        <p>$a$와 $b$가 실수이고 $m$과 $n$이 자연수일 때,</p>
        <p>❶ $a^m a^n = a^{m+n}$</p>
        <p>❷ $(a^m)^n = a^{mn}$</p>
      </div>
    </div>
  </div>
</section>

<section class="slide" id="p5" data-sec="2. 거듭제곱근" data-title="예제 2, 3">
  <div class="probs">
    <div class="prob" data-n="예제 2">
      <p style="padding-left:2.2em">$-64$의 세제곱근 중 실수인 것을 $a$라 할 때, …의 값을 구하시오.</p>
      <div class="space" style="--h:420px"></div>
    </div>
    <div class="prob" data-n="예제 3">
      <p style="padding-left:2.2em">… 의 값은?</p>
      <ol class="choices"><li>① $2$</li><li>② $3$</li><li>③ $4$</li><li>④ $5$</li><li>⑤ $6$</li></ol>
      <div class="space" style="--h:300px"></div>
    </div>
  </div>
</section>
```
