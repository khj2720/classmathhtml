/*! exploragram engine v2.10.0 */
(function () {
'use strict';
const VERSION = '2.10.0';
/* ---- 00-core.js ---- */
// 전자칠판 성능: 판서 캔버스는 화면 실제 해상도 그대로(선명하게) 그리되, 가로 2560픽셀을 넘지 않게 한다.
// FHD 칠판은 원래 선명도 그대로, 4K 칠판만 캔버스를 줄여 버벅임을 막는다.
// 안드로이드 전자칠판(TV용 저전력 칩 + 4K 화면)은 가벼운 모드: 판서 캔버스를 가로 1920픽셀까지, 화면 효과는 기본으로 끈다.
// (typeof 확인: 단위 시험은 브라우저 없이 Node에서 이 파일을 읽는다)
const HAS_DOM = typeof navigator !== 'undefined' && typeof document !== 'undefined';
const LITE = HAS_DOM && (/Android/i.test(navigator.userAgent || '') || document.documentElement.dataset.board === '1');   // 칠판용으로 저장한 파일도
if (LITE) document.documentElement.classList.add('ch-lite');
const INK_DPR = () => Math.min(window.devicePixelRatio || 1, Math.max(1, (LITE ? 1920 : 2560) / (window.innerWidth || 1280)));
// 공통 상수, 작은 DOM 도우미, 이벤트 훅, 공개 객체 Exploragram.
const STAGE_W = 1280;
const STAGE_H = 720;
const SVG_NS = 'http://www.w3.org/2000/svg';

const hooks = {};
function on(name, fn) { (hooks[name] = hooks[name] || []).push(fn); }
function emit(name, ...args) {
  for (const fn of hooks[name] || []) {
    try { fn(...args); } catch (err) { console.error('[exploragram]', name, err); }
  }
}

// h('button', { class: 'x', text: '다음', onclick: fn }, 자식...) — innerHTML 없이 요소를 만든다.
function h(tag, props, ...kids) {
  const el = document.createElement(tag);
  for (const [k, v] of Object.entries(props || {})) {
    if (v == null || v === false) continue;
    if (k === 'class') el.className = v;
    else if (k === 'text') el.textContent = v;
    else if (k.startsWith('on')) el.addEventListener(k.slice(2), v);
    else el.setAttribute(k, v === true ? '' : String(v));
  }
  for (const kid of kids.flat()) if (kid != null && kid !== false) el.append(kid);
  return el;
}

function qsa(sel, root) { return Array.from((root || document).querySelectorAll(sel)); }

// 엔진이 화면용으로 복제한 노드에서 편집 번호(data-eid)를 지운다. 번호는 원본 요소 하나에만 있어야 한다.
function bare(node) {
  if (node.nodeType === 1) for (const x of [node, ...node.querySelectorAll('[data-eid]')]) x.removeAttribute('data-eid');
  return node;
}
function clamp(v, lo, hi) { return Math.max(lo, Math.min(hi, v)); }

// 단축키 이름. 한글 입력 상태(key가 'Process'나 'ㅅ')에서도 같은 자리의 영문 글자로 읽는다.
function keyName(e) {
  if (/^Key[A-Z]$/.test(e.code || '')) return e.code.slice(3).toLowerCase();
  if (e.code === 'Slash' && e.shiftKey) return '?';
  return String(e.key || '').toLowerCase();
}

const Exploragram = {
  version: typeof VERSION === 'string' ? VERSION : 'dev',
  onShow(fn) { on('show', fn); },
  onHide(fn) { on('hide', fn); },
};

/* ---- 10-steps.js ---- */
// 순수 단계 로직. 슬라이드 안 .step 요소를 묶음 단위로 하나씩 연다.
// keys: 문서 순서대로 각 .step의 data-step 값(숫자) 또는 null.
// data-step이 없는 단계는 바로 앞 단계 다음에 열린다.
const Steps = {
  groups(keys) {
    const byKey = new Map();
    let base = 0;
    let n = 0;
    keys.forEach((v, i) => {
      let key;
      if (typeof v === 'number' && Number.isFinite(v)) { key = v; base = v; n = 0; } else { n += 1; key = base + n * 1e-6; }
      if (!byKey.has(key)) byKey.set(key, []);
      byKey.get(key).push(i);
    });
    return Array.from(byKey.entries()).sort((a, b) => a[0] - b[0]).map((e) => e[1]);
  },

  next(state, counts) {
    if (state.shown < counts[state.slide]) return { slide: state.slide, shown: state.shown + 1 };
    if (state.slide < counts.length - 1) return { slide: state.slide + 1, shown: 0 };
    return state;
  },

  prev(state, counts) {
    if (state.shown > 0) return { slide: state.slide, shown: state.shown - 1 };
    if (state.slide > 0) return { slide: state.slide - 1, shown: counts[state.slide - 1] };
    return state;
  },

  go(index, counts, allShown) {
    const slide = clamp(index, 0, counts.length - 1);
    return { slide, shown: allShown ? counts[slide] : 0 };
  },
};

/* ---- 11-stage.js ---- */
// 1280×720 고정 무대를 만들고 슬라이드를 옮겨 담아 창 크기에 맞춘다.
const Stage = {
  viewport: null,
  deck: null,
  slides: [],
  scale: 1,

  init() {
    this.slides = qsa('section.slide');
    if (!this.slides.length) {
      const empty = h('section', { class: 'slide' }, h('h2', { text: '슬라이드가 없어요' }),
        h('p', { text: '<section class="slide"> 요소를 넣어 주세요.' }));
      document.body.append(empty);
      this.slides = [empty];
    }
    this.viewport = h('div', { class: 'ch-viewport' });
    this.deck = h('div', { class: 'ch-deck' });
    this.viewport.append(this.deck);
    document.body.prepend(this.viewport);
    this.slides.forEach((s, i) => {
      this.deck.append(s);
      s.dataset.key = s.id || `s${i + 1}`;
      s.dataset.page = `${i + 1} / ${this.slides.length}`;
    });
    if (!document.body.dataset.tool) document.body.dataset.tool = 'hand';
    window.addEventListener('resize', () => this.fit());
    this.fit();
  },

  fit() {
    const w = this.viewport.clientWidth || window.innerWidth;
    const hgt = this.viewport.clientHeight || window.innerHeight;
    this.scale = Math.min(w / STAGE_W, hgt / STAGE_H);
    this.deck.style.transform = `scale(${this.scale})`;
    emit('resize', this.scale);
  },

  // 요소가 놓인 곳의 배율: 무대 배율 × 그 장을 줄여 보인 배율(Fit). 끌기 거리를 장 안의 px로 바꿀 때 쓴다.
  scaleAt(el) {
    const slide = el && el.closest ? el.closest('section.slide') : null;
    const paper = slide && slide === Paper.el && Paper.active ? Paper.view.z : 1;   // 확대해 본 긴 종이(16-paper)
    return this.scale * ((slide && parseFloat(slide.style.zoom)) || 1) * paper;
  },

  // 화면 좌표(clientX/Y) → 무대 좌표(0~1280, 0~720)
  toStage(clientX, clientY) {
    const r = this.deck.getBoundingClientRect();
    return [(clientX - r.left) * STAGE_W / r.width, (clientY - r.top) * STAGE_H / r.height];
  },
};

/* ---- 12-nav.js ---- */
// 넘기기: 단계 공개, 키보드, 손 모드 스와이프, 주소 #쪽, 진행 막대.
// 장 안의 글 입력칸(단답·서답). 여기에 포커스가 있어도 리모컨 넘기기(PageDown·PageUp)와 빈 칸의 화살표는 넘기기로 받는다.
const NAV_TEXT = 'textarea, input:not([type]), input[type="text"], input[type="search"], input[type="url"], input[type="email"], input[type="tel"]';

const Nav = {
  state: { slide: 0, shown: 0 },
  groups: [],
  counts: [],
  override: null,   // 칠판 모드처럼 넘기기를 가로채는 대상 { next(), prev(), close() }
  enterAll: false,
  digits: '',
  digitTimer: 0,
  progress: null,

  init() {
    this.groups = Stage.slides.map((slide) => {
      const steps = qsa('.step', slide);
      const keys = steps.map((el) => (el.dataset.step != null && el.dataset.step !== '' ? Number(el.dataset.step) : null));
      return Steps.groups(keys).map((g) => g.map((i) => steps[i]));
    });
    this.counts = this.groups.map((g) => g.length);
    const fromHash = parseInt(location.hash.slice(1), 10);
    this.state = Steps.go(Number.isFinite(fromHash) ? fromHash - 1 : 0, this.counts, false);
    this.progress = h('div', { class: 'ch-progress', 'aria-hidden': 'true' }, h('i'));
    document.body.append(this.progress);
    document.addEventListener('keydown', (e) => this.onKey(e));
    this.bindSwipe();
    this.render(-1);
  },

  // all: 장에 들어올 때 단계 막대를 끝 칸으로 둘지(이전 장으로 돌아올 때)
  set(next, all) {
    const before = this.state.slide;
    this.state = next;
    this.enterAll = !!all;
    this.render(before);
  },

  // 지금 장에서 다음에 열릴 단계의 첫 요소, 마지막으로 열린 단계의 첫 요소
  nextStepEl() { const g = this.groups[this.state.slide][this.state.shown]; return g ? g[0] : null; },
  lastStepEl() { const g = this.groups[this.state.slide][this.state.shown - 1]; return g ? g[0] : null; },

  next() {
    if (this.override) return this.override.next();
    if (Stepper.advance(this.state.slide, this.nextStepEl())) return;   // 단계 막대가 먼저면 한 칸 연다
    this.set(Steps.next(this.state, this.counts), false);
  },

  prev() {
    if (this.override) return this.override.prev();
    if (Stepper.retreat(this.state.slide, this.lastStepEl())) return;
    const next = Steps.prev(this.state, this.counts);
    this.set(next, next.slide !== this.state.slide);
  },

  // el이 든 단계까지 연다(지금 장일 때만). 정답 상자 ✓, 분류 완료 등이 쓴다.
  revealTo(el) {
    if (!el) return false;
    const { slide, shown } = this.state;
    const gi = this.groups[slide].findIndex((g) => g.some((s) => s === el || s.contains(el) || el.contains(s)));
    if (gi < 0 || shown > gi) return false;
    this.set({ slide, shown: gi + 1 }, false);
    return true;
  },

  // index는 0부터 센다(화면의 쪽 번호·#주소·숫자+Enter는 1부터). 숫자가 아니면 무시한다.
  go(index, allShown) {
    if (!Number.isFinite(index)) return;
    if (this.override) this.override.close();
    const before = this.state.slide;
    this.set(Steps.go(Math.round(index), this.counts, !!allShown), !!allShown);
    if (this.state.slide === before) Stepper.enter(before, !!allShown);   // 같은 장으로 가도 단계처럼 처음 상태로
  },

  render(before) {
    const { slide, shown } = this.state;
    Stage.slides.forEach((s, i) => s.classList.toggle('is-active', i === slide));
    this.groups[slide].forEach((g, gi) => g.forEach((el) => el.classList.toggle('is-shown', gi < shown)));
    this.progress.firstChild.style.transform = `scaleX(${(slide + 1) / Stage.slides.length})`;
    if (before !== slide) {
      // 떠나는 장의 입력칸에 포커스가 남으면 다음 장에서도 넘기기 키가 그 칸으로 가서 막힌다
      const a = document.activeElement;
      if (before >= 0 && a && a.blur && Stage.slides[before] && Stage.slides[before].contains(a)) a.blur();
      Stepper.enter(slide, this.enterAll);
      if (before >= 0) emit('hide', Stage.slides[before], before);
      emit('show', Stage.slides[slide], slide);
      try { history.replaceState(null, '', `#${slide + 1}`); } catch (err) { /* 잦은 호출을 막는 브라우저가 있다 */ }
    }
    emit('nav', this.state);   // 장이나 단계가 바뀔 때마다(실시간 수업이 학생에게 알린다)
  },

  onKey(e) {
    if (e.defaultPrevented || e.isComposing) return;
    const t = e.target;
    const field = t && t.closest && t.closest('input, textarea, select, [contenteditable=""], [contenteditable="true"]');
    if (field && !this.fieldNav(e, field)) return;
    if (e.ctrlKey || e.metaKey || e.altKey) { emit('key', e); return; }
    // PPT 리모컨(포인터)마다 보내는 키가 다르다: 미디어 키, 키 이름 없이 코드만 오는 키도 넘기기로 받는다
    const remote = this.remoteKey(e);
    if (remote === 'show') {   // 「슬라이드 쇼 시작」 단추(F5·Shift+F5): 새로고침 대신 전체 화면
      e.preventDefault();
      if (!document.fullscreenElement && document.documentElement.requestFullscreen) document.documentElement.requestFullscreen().catch(() => {});
      return;
    }
    if (remote === 'black') { e.preventDefault(); Panels.shadeTo('black'); return; }   // PPT처럼 「.」도 검은 화면
    const k = remote || e.key;
    if (/^[0-9]$/.test(k)) {
      this.digits += k;
      clearTimeout(this.digitTimer);
      this.digitTimer = setTimeout(() => { this.digits = ''; }, 1500);
      return;
    }
    if (k === 'Enter' && this.digits) {
      e.preventDefault();
      const n = parseInt(this.digits, 10);
      this.digits = '';
      this.go(n - 1);
      return;
    }
    this.digits = '';   // 쪽 번호를 치다가 다른 키를 누르면 번호는 버린다
    if (['ArrowRight', 'ArrowDown', 'PageDown', ' ', 'Enter'].includes(k)) {
      e.preventDefault();
      this.next();
    } else if (['ArrowLeft', 'ArrowUp', 'PageUp', 'Backspace'].includes(k)) {
      e.preventDefault();
      this.prev();
    } else if (k === 'Home') {
      e.preventDefault();
      this.go(0);
    } else if (k === 'End') {
      e.preventDefault();
      this.go(this.counts.length - 1);
    } else {
      emit('key', e);   // 나머지 글자 키는 각 모듈(목차, 툴바, 칠판, 점검)이 처리
    }
  },

  remoteKey(e) {
    const k = e.key;
    const c = e.keyCode || e.which;
    if (k === 'PageDown' || c === 34 || k === 'MediaTrackNext' || k === 'MediaFastForward' || k === 'NavigateNext' || k === 'BrowserForward') return 'PageDown';
    if (k === 'PageUp' || c === 33 || k === 'MediaTrackPrevious' || k === 'MediaRewind' || k === 'NavigatePrevious' || k === 'BrowserBack') return 'PageUp';
    if (k === 'F5' || c === 116) return 'show';
    if (k === '.' && !e.repeat) return 'black';
    return '';
  },

  // 장 안 글 입력칸에 포커스가 있을 때 넘기기로 보낼 키인가. 글을 쓰는 키(글자, Space, Enter, 글이 있는 칸의 화살표)는 칸에 둔다.
  // 보낼 때는 칸을 놓는다(전자칠판 화면 키보드도 닫힌다). Esc는 칸만 놓는다. 엔진 창(반 이름, 코드 입력)의 칸은 건드리지 않는다.
  fieldNav(e, field) {
    if (e.ctrlKey || e.metaKey || e.altKey || !field.matches(NAV_TEXT) || !field.closest('section.slide')) return false;
    const k = e.key;
    if (k === 'Escape') { field.blur(); return false; }
    const remote = ['PageDown', 'PageUp'].includes(this.remoteKey(e));
    const empty = /^Arrow(Right|Left|Up|Down)$/.test(k) && field.value === '';
    if (!remote && !empty) return false;
    field.blur();
    return true;
  },

  // 손 모드에서 손가락으로 좌우로 밀면 넘긴다.
  bindSwipe() {
    let start = null;
    Stage.deck.addEventListener('pointerdown', (e) => {
      // 두 번째 손가락이 닿으면(isPrimary 아님) 스와이프를 취소한다.
      // 긴 종이·확대해 본 장에서는 손가락으로 끌면 종이를 옮긴다(16-paper): 넘기기는 양옆 ‹ › 단추로
      const ok = e.isPrimary && e.pointerType === 'touch' && document.body.dataset.tool === 'hand' && !Paper.movable()
        && !(e.target.closest && e.target.closest('input, textarea, select, [data-no-ink]'));
      start = ok ? [e.clientX, e.clientY] : null;
    });
    Stage.deck.addEventListener('pointercancel', () => { start = null; });
    Stage.deck.addEventListener('pointerup', (e) => {
      if (!start || !e.isPrimary) return;
      const dx = e.clientX - start[0];
      const dy = e.clientY - start[1];
      start = null;
      if (Math.abs(dx) > 60 && Math.abs(dy) < 50) { if (dx < 0) this.next(); else this.prev(); }
    });
  },
};

/* ---- 13-panels.js ---- */
// 목차, 단축키 도움말, 화면 가리기(검정·흰색), 전체 화면.

// 툴바·HUD의 단추: 창을 닫는 바깥 누름이어도 제 할 일을 한다.
const UI_CONTROLS = '.ch-toolbar, .ch-edge-nav, .ch-hud';

// 화면 안 확인창. 브라우저 기본 confirm·alert·prompt는 전자칠판에서 작게 뜨거나 엉뚱한 화면에 뜨고,
// 「이 페이지의 대화상자 차단」을 한 번 누르면 이후로는 묻지도 않고 '취소'가 돼 버튼이 먹통처럼 보인다.
// opts: { ok: '단추 글자', alert: true(확인 단추만), input: '처음 값'(글자 입력, 확인하면 그 글자) }
const Ask = {
  ask(message, opts) {
    const o = opts || {};
    return new Promise((resolve) => {
      const input = o.input != null ? h('input', { type: 'text', class: 'ch-ask-input', value: o.input, placeholder: o.placeholder || '' }) : null;
      const no = input ? null : false;
      const done = (v) => { box.remove(); resolve(v); };
      const ok = h('button', { type: 'button', class: 'ch-ask-ok', text: o.ok || '확인', onclick: () => done(input ? input.value : true) });
      const cancel = o.alert ? null : h('button', { type: 'button', class: 'ch-ask-no', text: '취소', onclick: () => done(no) });
      const box = h('div', { class: 'ch-ask', role: 'dialog', 'aria-modal': 'true', 'aria-label': message },
        h('div', { class: 'ch-ask-card' }, h('p', { text: message }), input, h('div', { class: 'ch-ask-row' }, cancel, ok)));
      box.addEventListener('keydown', (e) => {
        e.stopPropagation();                                // 넘기기 단축키로 가지 않게
        if (e.key === 'Escape') done(o.alert ? true : no);
        else if (e.key === 'Enter' && e.target === input) done(input.value);
      });
      box.addEventListener('pointerdown', (e) => { if (e.target === box) done(o.alert ? true : no); });
      document.body.append(box);
      (input || ok).focus();
    });
  },
};

// 창을 닫는 데 쓴 누름이 아래로 내려가 판서·클릭이 되지 않게 삼킨다.
function swallowTap(e) {
  e.preventDefault();
  e.stopPropagation();
  const kill = (ev) => { ev.preventDefault(); ev.stopPropagation(); };
  window.addEventListener('click', kill, { capture: true, once: true });
  setTimeout(() => window.removeEventListener('click', kill, true), 600);
}
const Panels = {
  toc: null,
  help: null,
  shade: null,

  HELP: [
    ['→ · ↓ · Space · PageDown · Enter', '다음 (단계 → 다음 장)'],
    ['← · ↑ · PageUp · Backspace', '이전'],
    ['PPT 리모컨', '다음·이전 단추로 넘기기, 쇼 시작(F5)은 전체 화면'],
    ['Home · End', '처음 · 끝'],
    ['숫자 + Enter', '그 쪽으로 이동'],
    ['T', '목차'],
    ['F', '전체 화면'],
    ['B · W', '화면 가리기 (검정 · 흰색)'],
    ['P · H · E · L', '펜 · 형광펜 · 지우개 · 레이저'],
    ['Esc', '손(조작) 모드 · 창 닫기'],
    ['C', '칠판 ↔ 슬라이드'],
    ['Ctrl + Z', '판서 되돌리기'],
    ['D', '자동 점검'],
    ['툴바 「편집」', '글·상자·그림·도형을 고치고 HTML로 저장'],
    ['?', '이 도움말'],
  ],

  init() {
    this.toc = h('nav', { class: 'ch-panel ch-toc', 'aria-label': '목차' }, h('h2', { text: '목차' }), this.buildToc());
    // 목차 버튼을 키보드(Enter·Space)로 누를 때 넘기기 키로 가로채이지 않게 한다.
    this.toc.addEventListener('keydown', (e) => { if (e.key === 'Enter' || e.key === ' ') e.stopPropagation(); });
    this.help = h('div', { class: 'ch-panel ch-help', role: 'dialog', 'aria-label': '도움말' },
      h('h2', { text: '단축키' }),
      h('dl', null, ...this.HELP.flatMap(([k, d]) => [h('dt', { text: k }), h('dd', { text: d })])));
    this.shade = h('div', { class: 'ch-shade', 'data-mode': '', 'aria-hidden': 'true', onclick: () => { this.shade.dataset.mode = ''; } });
    document.body.append(this.toc, this.help, this.shade);
    on('show', (_, i) => this.markToc(i));
    on('key', (e) => this.onKey(e));
    // 목차·도움말이 열려 있을 때 바깥을 누르면 닫기만 한다(그 누름으로 판서·단추가 작동하지 않게).
    document.addEventListener('pointerdown', (e) => {
      const open = [this.toc, this.help].find((p) => p.classList.contains('is-open'));
      if (!open || open.contains(e.target)) return;
      const t = e.target.closest ? e.target : document.body;
      if (t.closest('[data-name="toc"]')) return;   // 목차 단추는 스스로 여닫는다
      this.close();
      if (!t.closest(UI_CONTROLS)) swallowTap(e);
    }, true);
  },

  buildToc() {
    const list = h('ol');
    Stage.slides.forEach((s, i) => {
      const heading = s.querySelector('h1, h2, h3');
      const title = s.dataset.title || (heading && heading.textContent.trim()) || `${i + 1}쪽`;
      list.append(h('li', null, h('button', { type: 'button', onclick: () => { Nav.go(i); this.close(); } },
        h('b', { text: String(i + 1) }), h('span', { text: title }), s.dataset.sec ? h('small', { text: s.dataset.sec }) : null)));
    });
    return list;
  },

  markToc(i) {
    qsa('button', this.toc).forEach((b, k) => {
      b.classList.toggle('is-current', k === i);
      if (k === i) b.setAttribute('aria-current', 'page'); else b.removeAttribute('aria-current');
    });
  },

  toggle(panel) {
    const open = !panel.classList.contains('is-open');
    this.close();
    panel.classList.toggle('is-open', open);
  },

  close() {
    this.toc.classList.remove('is-open');
    this.help.classList.remove('is-open');
    emit('panels-close');
  },

  shadeTo(mode) { this.shade.dataset.mode = this.shade.dataset.mode === mode ? '' : mode; },

  fullscreen() {
    const warn = (err) => console.warn('[exploragram] 전체 화면', err);
    const p = document.fullscreenElement
      ? document.exitFullscreen && document.exitFullscreen()
      : document.documentElement.requestFullscreen && document.documentElement.requestFullscreen();
    if (p && p.catch) p.catch(warn);
  },

  onKey(e) {
    if (e.ctrlKey || e.metaKey || e.altKey || e.repeat) return;
    const k = keyName(e);
    if (k === 't') this.toggle(this.toc);
    else if (k === '?') this.toggle(this.help);
    else if (k === 'f') this.fullscreen();
    else if (k === 'b') this.shadeTo('black');
    else if (k === 'w') this.shadeTo('white');
    else if (k === 'escape') { this.close(); this.shade.dataset.mode = ''; }
  },
};

/* ---- 14-fit.js ---- */
// 넘친 장을 교실에서 잘리지 않게 줄여 보이는 안전망.
// 채팅 AI는 화면을 보지 못해 넘친 장을 그대로 내놓는다(2026-10 연수 결과물: 한 파일에서 27장 중 11장).
// 잘린 채로 수업하는 것보다 조금 작게라도 다 보이는 쪽이 낫다. 원칙은 그대로다: 넘치면 장을 나눈다.
// 그래서 자동 점검은 줄이기 전 크기로 재서 계속 오류로 알린다. 끄기: <html data-fit="off">.
const Fit = {
  MIN: 0.75,       // 이보다 더 줄이지 않는다(본문 28px이 21px). 그래도 넘치면 잘린다
  off: true,
  slide: null,
  watch: null,
  timer: 0,
  caps: new WeakMap(),   // 장 → 이보다 크게 보이지 않는 배율(실시간 학생 화면: 교사 화면의 배율)

  init() {
    const root = document.documentElement;
    this.off = root.dataset.fit === 'off' || !('zoom' in root.style);
    if (this.off) return;
    // 그 장의 내용이 바뀌면(문제 풀이 글, 계산 결과, 늦게 뜬 그림) 다시 잰다. 한 번 줄인 장은 그 장을 보는 동안 다시 키우지 않는다.
    this.watch = new MutationObserver((list) => {
      if (list.some((m) => m.target !== this.slide || m.type !== 'attributes')) this.later();
    });
    on('show', (slide) => this.enter(slide));
    document.addEventListener('load', (e) => { if (this.slide && this.slide.contains(e.target)) this.later(); }, true);
    if (document.fonts && document.fonts.ready) document.fonts.ready.then(() => this.later());
    const now = Stage.slides.find((s) => s.classList.contains('is-active'));
    if (now) this.enter(now);
  },

  enter(slide) {
    this.watch.disconnect();
    this.slide = slide;
    this.apply(slide, true);
    this.watch.observe(slide, { subtree: true, childList: true, characterData: true, attributes: true, attributeFilter: ['class', 'hidden', 'style', 'open'] });
  },

  later() {
    if (this.timer) return;
    this.timer = setTimeout(() => { this.timer = 0; if (this.slide) this.apply(this.slide, false); }, 120);
  },

  get(slide) { return parseFloat(slide.style.zoom) || 1; },

  apply(slide, fresh) {
    const root = document.documentElement;
    if (this.off || root.classList.contains('ch-auditing') || root.classList.contains('ch-editing')) return;
    if (slide.hasAttribute('data-allow-overflow') || slide.querySelector('[data-allow-overflow]')) return;
    if (slide.dataset.size) return;   // 긴 종이(16-paper)는 옮겨 보는 장: 줄이지 않는다
    const was = this.get(slide);
    this.shrink(slide, fresh);
    const cap = this.caps.get(slide);
    if (cap && cap < this.get(slide)) slide.style.zoom = String(cap);
    if (this.get(slide) !== was) emit('fit', slide);   // 실시간 교사 화면: 바뀐 배율을 학생에게 알린다
  },

  // 실시간 학생 화면: 글꼴이 기기마다 달라 같은 장도 줄이는 배율이 다르다. 줄이면 장 안 배치 폭도 넓어져
  // 그림·칸의 자리가 바뀌므로, 교사 화면이 더 줄였으면 학생도 그 배율로 맞춰 판서가 같은 자리에 놓이게 한다.
  // 학생 기기가 더 줄여야 하면(글꼴이 더 넓음) 글이 잘리지 않게 학생 배율을 둔다.
  capTo(slide, z) {
    if (this.caps.get(slide) === z) return;
    this.caps.set(slide, z);
    if (slide === this.slide) this.apply(slide, z > this.get(slide));
  },

  shrink(slide, fresh) {
    if (fresh) slide.style.zoom = '';
    const over = () => Math.max(slide.scrollHeight / (slide.clientHeight || 1), slide.scrollWidth / (slide.clientWidth || 1));
    let r = over();
    if (r <= 1.002) return;
    // 줄이면 폭도 넓어져 글의 줄 수가 준다. 그래서 1/√r 에서 시작하고, 안 들어가면 남은 넘침만큼 더 줄인다.
    let k = Math.max(this.MIN, this.get(slide) / Math.sqrt(r));
    for (let n = 0; n < 8; n++) {
      slide.style.zoom = String(Math.floor(k * 1000) / 1000);
      r = over();
      if (r <= 1.002 || k <= this.MIN) break;
      k = Math.max(this.MIN, Math.min(k - 0.01, k / r));
    }
  },
};

/* ---- 15-compat.js ---- */
// 옛 브라우저 맞춤. 크로뮴 104·사파리 14.1보다 오래된 브라우저(업데이트를 막아 둔 학교 태블릿의 삼성 인터넷·웹뷰 등)는
// CSS translate 속성을 모른다. 편집에서 옮긴 자리는 style="translate: X Y"로 저장되므로 그 브라우저에서는 옮김이 빠진다.
// 그러면 교사 화면과 장 모양이 달라져 실시간 판서가 빗나간다(2026-10 수업: 그림과 ② 문장이 제자리로 돌아가 동그라미가 어긋남).
// 그런 브라우저에서만 같은 거리를 상대 위치나 여백으로 옮긴다. 원본(Source)은 건드리지 않아 저장 파일은 그대로다.
const COMPAT_LOOSEN = /:(where|is|matches|-webkit-any|has)\(|:not\([^)]*,/i;   // 옛 브라우저가 규칙째 버리는 선택자

const Compat = {
  done: new WeakSet(),

  init() {
    if (!window.CSS || !CSS.supports || CSS.supports('translate', '1px 1px')) return;
    // 장이 보일 때 맞춘다: 숨은 장은 auto 여백을 px로 알려 주지 않는다. 줄이기(Fit)보다 먼저 듣는다.
    on('show', (slide) => {
      if (this.done.has(slide)) return;
      this.done.add(slide);
      this.translate(slide);
    });
  },

  // root 안에서 style 속성에 translate를 px로 적은 요소를 그만큼 옮긴다. translate처럼 둘레 배치와 요소 폭은 바꾸지 않는다.
  translate(root) {
    const px = (v) => parseFloat(v) || 0;
    for (const el of qsa('[style*="translate"]', root)) {
      const m = /(?:^|;)\s*translate\s*:\s*([^;]+)/i.exec(el.getAttribute('style'));
      const v = m ? m[1].trim().split(/\s+/) : [];
      if (!v.length || v.length > 2 || !v.every((s) => /^-?(\d+\.?\d*|\.\d+)(px)?$/.test(s))) continue;   // 편집기가 적는 px만
      const [x, y = 0] = v.map(parseFloat);
      if (!x && !y) continue;
      if (el instanceof SVGElement && el.ownerSVGElement) {   // 그림 속 도형: 사용자 단위가 CSS px와 같다
        el.setAttribute('transform', `translate(${x} ${y}) ${el.getAttribute('transform') || ''}`.trim());
        continue;
      }
      const cs = getComputedStyle(el);
      if (cs.position === 'absolute' || cs.position === 'fixed') {
        // 떠 있는 요소: 한쪽 여백에 더하고 반대쪽에서 빼면 폭·높이는 그대로 자리만 옮겨진다(left·right를 함께 준 요소도)
        el.style.marginLeft = `${px(cs.marginLeft) + x}px`;
        el.style.marginRight = `${px(cs.marginRight) - x}px`;
        el.style.marginTop = `${px(cs.marginTop) + y}px`;
        el.style.marginBottom = `${px(cs.marginBottom) - y}px`;
      } else if (cs.position === 'static' || cs.position === 'relative') {
        if (cs.position === 'static') el.style.position = 'relative';
        el.style.left = `${px(cs.left) + x}px`;
        el.style.top = `${px(cs.top) + y}px`;
      }
    }
  },

  // ---- :where()·:is()를 모르는 옛 브라우저 ----
  // 크로뮴 88보다 오래된 브라우저는 :where()·:is()가 든 규칙을 통째로 버린다. 엔진의 장 글꼴 크기·줄 간격·여백(:where(.slide) h1,
  // :where(.slide) p 등)이 모두 이런 규칙이라, 그 기기에서는 제목·표·작은 글씨가 브라우저 기본 크기로 커지고 줄 간격과 여백이 달라졌다.
  // 교사 화면과 장 모양이 달라 실시간 판서가 빗나갔다(2026-10 수업, 학생 태블릿). 그런 브라우저에서만 엔진 CSS와 수업 <style>을
  // 다시 읽어, 그 규칙을 옛 브라우저가 읽는 선택자로 풀어 쓴 스타일을 원래 스타일 바로 뒤에 넣는다. 새 브라우저는 아무것도 하지 않는다.
  selOk(sel) {
    try { document.querySelector(sel); return true; } catch (err) { return false; }
  },

  async loosen() {
    if (this.selOk(':where(html)') && this.selOk(':is(html)')) return;
    const jobs = qsa('link[rel~="stylesheet"][href], style').map(async (el) => {
      if (el.hasAttribute('data-ch-compat')) return;
      // 링크한 CSS는 다시 받는다(방금 받은 파일이라 캐시에서 온다). 못 받으면(다른 사이트가 막음) 그대로 둔다.
      const text = el.tagName === 'STYLE' ? el.textContent : await this.get(el.href);
      const css = this.rewrite(text);
      if (css) el.after(h('style', { 'data-ch-compat': '' }, css));
    });
    await Promise.race([Promise.all(jobs), new Promise((r) => setTimeout(r, 3000))]);
  },

  // XMLHttpRequest: fetch와 달리 file:// 수업 파일 옆의 CSS도 읽는다
  get(url) {
    return new Promise((resolve) => {
      try {
        const x = new XMLHttpRequest();
        x.open('GET', url);
        x.onload = () => resolve(x.status === 200 || (x.status === 0 && x.responseText) ? x.responseText : '');
        x.onerror = () => resolve('');
        x.send();
      } catch (err) { resolve(''); }
    });
  },

  // CSS 글에서 옛 브라우저가 버리는 규칙만 골라 풀어 쓴다(@media·@supports 안도). 고칠 것이 없으면 ''.
  rewrite(text) { return this.block(String(text || '').replace(/\/\*[\s\S]*?\*\//g, '')); },

  block(src) {
    let out = '';
    let i = 0;
    for (;;) {
      const open = this.index(src, '{', i);
      if (open < 0) return out;
      const end = this.pair(src, open, '{', '}');
      if (end < 0) return out;
      const heads = this.split(src.slice(i, open), ';');   // 앞의 @import …; 같은 문장은 건너뛴다
      const head = heads[heads.length - 1].trim();
      const body = src.slice(open + 1, end);
      i = end + 1;
      if (head[0] === '@') {
        if (/^@(media|supports)\b/i.test(head)) {
          const inner = this.block(body);
          if (inner) out += `${head}{${inner}}\n`;
        }
        continue;
      }
      if (!COMPAT_LOOSEN.test(head)) continue;
      // 선택자 하나만 못 읽어도 규칙 전체가 버려졌으므로 같은 규칙의 다른 선택자도 함께 쓴다
      const sels = [...new Set(this.split(head, ',').flatMap((x) => this.sel(x.trim())))];
      if (sels.length) out += `${sels.join(',')}{${body}}\n`;
    }
  },

  // 선택자 하나 → 옛 브라우저가 읽는 선택자 목록. :has()는 흉내 낼 수 없어 뺀다.
  sel(s) {
    const plain = this.mask(s);   // 속성 값·따옴표 안은 찾지 않는다
    if (!s || /:has\(/i.test(plain)) return [];
    // :where(.slide) 뒤 자손: :where는 특정도가 0이라 '장 안' 조건만 덜어 내면 특정도가 같다(수업 CSS가 그대로 이긴다).
    // 태그만으로 된 선택자(h1, p, ul li)는 엔진 창(실시간 입장 화면 등)의 같은 태그까지 바뀌지 않게 section 안으로 묶는다.
    // 클래스·속성이 하나라도 있으면(.calc output) 묶지 않는다: 특정도가 올라가 같은 특정도의 수업 CSS를 이기게 된다.
    const m = /:where\(\s*\.slide\s*\)/i.exec(plain);
    if (m) {
      const after = s.slice(m.index + m[0].length);
      let rep = '.slide';
      let rest = after;
      if (/^\s+[^\s>+~]/.test(after)) {
        rest = after.replace(/^\s+/, '');
        rep = /[.#[]/.test(rest) ? '' : 'section ';
      }
      return this.sel(s.slice(0, m.index) + rep + rest);
    }
    // 남은 :where()·:is(): 고를 것마다 선택자를 하나씩. :where() 안의 .slide 조건은 덜어 낸다
    // (:where(.slide .sort) .bin → .sort .bin: 특정도가 덜 올라 수업 CSS의 .sort .bin이 그대로 이긴다)
    const g = /:(where|is|matches|-webkit-any)\(/i.exec(plain);
    if (g) {
      const at = g.index + g[0].length - 1;
      const end = this.pair(s, at, '(', ')');
      if (end < 0) return [];
      const head = s.slice(0, g.index);
      const tail = s.slice(end + 1);
      const where = g[1].toLowerCase() === 'where';
      return this.split(s.slice(at + 1, end), ',').flatMap((x) => {
        const alt = where ? x.replace(/(^|\s)\.slide(?=\s|$)/g, ' ').trim() : x.trim();
        return this.sel(head + alt + tail);
      });
    }
    // :not(가, 나) → :not(가):not(나)
    let k = 0;
    for (;;) {
      const at = this.mask(s).toLowerCase().indexOf(':not(', k);
      if (at < 0) break;
      const end = this.pair(s, at + 4, '(', ')');
      if (end < 0) return [];
      const list = this.split(s.slice(at + 5, end), ',');
      const rep = list.length > 1 ? list.map((x) => `:not(${x.trim()})`).join('') : s.slice(at, end + 1);
      s = s.slice(0, at) + rep + s.slice(end + 1);
      k = at + rep.length;
    }
    return [s.trim()];
  },

  // 대괄호·따옴표 안의 글자를 _로 가린 같은 길이의 글
  mask(s) {
    let out = '';
    let depth = 0;
    let q = '';
    for (let i = 0; i < s.length; i++) {
      const c = s[i];
      if (q) { out += '_'; if (c === '\\') { out += '_'; i++; } else if (c === q) q = ''; continue; }
      if (c === '"' || c === "'") { q = c; out += '_'; continue; }
      if (c === '[') depth++;
      out += depth ? '_' : c;
      if (c === ']') depth--;
    }
    return out;
  },

  // 괄호·대괄호·따옴표 밖에서 ch로 나눈다
  split(s, ch) {
    const out = [];
    let depth = 0;
    let q = '';
    let from = 0;
    for (let i = 0; i < s.length; i++) {
      const c = s[i];
      if (q) { if (c === '\\') i++; else if (c === q) q = ''; continue; }
      if (c === '"' || c === "'") q = c;
      else if (c === '(' || c === '[') depth++;
      else if (c === ')' || c === ']') depth--;
      else if (c === ch && depth === 0) { out.push(s.slice(from, i)); from = i + 1; }
    }
    out.push(s.slice(from));
    return out;
  },

  // 따옴표 밖의 첫 ch
  index(s, ch, from) {
    let q = '';
    for (let i = from; i < s.length; i++) {
      const c = s[i];
      if (q) { if (c === '\\') i++; else if (c === q) q = ''; continue; }
      if (c === '"' || c === "'") q = c;
      else if (c === ch) return i;
    }
    return -1;
  },

  // s[at]의 여는 괄호와 짝인 닫는 괄호(따옴표 안은 건너뛴다)
  pair(s, at, open, close) {
    let depth = 0;
    let q = '';
    for (let i = at; i < s.length; i++) {
      const c = s[i];
      if (q) { if (c === '\\') i++; else if (c === q) q = ''; continue; }
      if (c === '"' || c === "'") q = c;
      else if (c === open) depth++;
      else if (c === close && --depth === 0) return i;
    }
    return -1;
  },
};

/* ---- 16-paper.js ---- */
// 긴 종이: 화면(무대 1280×720)보다 큰 장·칠판 쪽을 옮겨 보고 키우고 줄여 본다.
// 연대표처럼 가로로 긴 판서, 긴 수학 풀이처럼 세로로 긴 판서를 위해.
// - 장 크기: <section class="slide" data-size="w3"> 가로 3화면, "h2" 세로 2화면, "w2h2" 둘 다.
// - 삼성 노트의 페이지 추가처럼, 종이 오른쪽·아래 끝에서 손으로 더 밀었다 놓으면 한 화면씩 늘어난다.
//   (끝에 이르면 ▶·▼ 단추도 ＋가 된다.) 늘어난 크기는 반별 판서 문서에 저장한다.
//   끄기: <html data-grow="off"> 또는 장에 data-grow="off". 끝 가까이에 쓰면 저절로 늘리기: <html data-grow="write">.
// - 보기(view) = { x, y, z }: 무대 창의 왼쪽 위가 가리키는 종이 좌표와 배율. 판서는 늘 종이 좌표로 저장한다.
// - 판서 캔버스는 무대(화면) 크기 그대로 두고, 보이는 부분의 획만 그린다(24-ink). 옮기는 동안에는
//   다시 그리지 않고 캔버스를 CSS로 밀고 늘리기만 했다가 손을 떼면 한 번 다시 그린다(안드로이드 칠판이 버벅이지 않게).
const PAPER_MAX = 12;        // 한 방향으로 최대 몇 화면
const ZOOM_MIN = 0.25;
const ZOOM_MAX = 3;
const GROW_EDGE = 140;       // 종이 끝에서 이만큼(종이 px) 안쪽에 쓰면 늘린다(길게 만든 방향·칠판)
const GROW_EDGE_PLAIN = 48;  // 그 밖의 방향은 끝에 바짝 닿게 썼을 때만(장 아래쪽에 쓰는 일이 잦아 함부로 늘리지 않는다)
const PAPER_DPR = 1.5;       // 긴 종이·확대 중일 때 캔버스 화면 밀도 상한(4K 칠판에서 그리는 양을 줄인다)
const PAN_STEP = 0.8;        // ◀▲▼▶ 한 번에 화면의 80%
const PINCH_YOUNG_MS = 350;  // 쓰기 시작한 지 이 시간 안에 두 번째 손가락이 닿으면 그 획을 취소하고 확대·이동
const PAN_PX = 8;
const ZOOM_DEAD = 0.15;      // 두 손가락 사이가 15% 넘게 벌어지거나 좁혀지기 전에는 옮기기만(배율 고정)
const RUB_R = 2.5;           // 여러 점 손바닥·주먹 지우개 반지름: 펜 지우개의 2.5배(화면 기준)
const PULL_PX = 150;         // 끝에서 이만큼(무대 px) 더 밀었다 놓으면 한 화면 늘린다
const PULL_DAMP = 0.4;       // 끝을 넘어 민 만큼의 40%만 따라온다(고무줄)
// 보통 장에서 위아래로 끌어 늘릴 때 건드리지 않는 것(스스로 끄는 부품)
const PULL_SKIP = 'figure, svg, .sort, .order, .labeling, .plot, .calc, [draggable="true"], [data-no-ink]';

const Paper = {
  el: null,            // 지금 종이 요소(장 또는 칠판)
  ref: null,
  w: STAGE_W,
  h: STAGE_H,
  view: { x: 0, y: 0, z: 1 },
  views: new Map(),    // 쪽 이름 → 보기(이 창이 열린 동안만)
  back: null,          // 전체 보기 전에 보던 곳
  active: false,       // 종이가 화면보다 크거나 확대·이동 중(24-ink가 캔버스 밀도 상한을 건다)
  drawn: null,         // 판서 캔버스를 마지막으로 그린 보기(움직이는 동안 CSS로 맞춘다)
  touches: new Map(),
  pinch: null,
  pan: null,
  rub: null,          // 손바닥·주먹이 여러 점으로 닿아 지우는 중 { ids, removed, page }
  swallow: new Set(),  // 확대 제스처가 끝난 뒤 남은 손가락: 뗄 때까지 판서로 받지 않는다
  wheelTimer: 0,
  bar: null,
  pullEl: null,        // 끝에서 밀 때 나오는 「＋ 한 화면 추가」 표시
  map: null,
  mapView: null,
  pct: null,
  btns: {},
  folded: false,      // 위 단추줄을 접어 「확대·이동」 단추 하나만 두었나(이 기기에 저장)

  init() {
    // 정해 둔 크기는 처음부터 건다: 점검(D)·인쇄도 큰 종이 크기로 잰다
    for (const s of Stage.slides) {
      const [w, h] = this.base(s);
      if (w > STAGE_W || h > STAGE_H) {
        s.classList.add('ch-paper');
        s.style.width = `${w}px`;
        s.style.height = `${h}px`;
      }
    }
    // 창(window)에서 먼저 듣는다: 두 손가락 확대를 판서(24-ink)·스와이프(12-nav)보다 먼저 가로챈다
    window.addEventListener('pointerdown', (e) => this.down(e), true);
    window.addEventListener('pointermove', (e) => this.move(e), true);
    window.addEventListener('pointerup', (e) => this.up(e), true);
    window.addEventListener('pointercancel', (e) => this.up(e), true);
    Stage.viewport.addEventListener('wheel', (e) => this.wheel(e), { passive: false });
    on('resize', () => this.layoutBar());
    on('session', () => this.sync());
    on('fit', (slide) => { if (slide === this.el) this.apply(); });   // 줄인 배율이 바뀌면 종이 크기를 다시 잡는다
    on('key', (e) => this.key(e));
  },

  // data-size="w3h2" → [3840, 1440]
  base(el) {
    const spec = (el && el.dataset && el.dataset.size) || '';
    const n = (re) => { const m = re.exec(spec); return m ? clamp(parseFloat(m[1]) || 1, 1, PAPER_MAX) : 1; };
    return [Math.round(STAGE_W * n(/w\s*(\d+(?:\.\d+)?)/i)), Math.round(STAGE_H * n(/h\s*(\d+(?:\.\d+)?)/i))];
  },

  get doc() { return Ink.mirror || Session.doc; },

  // 판서 문서에 저장된 늘어난 크기
  stored(ref) {
    const doc = this.doc;
    if (!doc || !ref) return null;
    if (ref.kind === 'board') return doc.boards[ref.index] ? doc.boards[ref.index].size : null;
    return doc.sizes && Object.prototype.hasOwnProperty.call(doc.sizes, ref.key) ? doc.sizes[ref.key] : null;
  },

  store(ref, w, h) {
    const doc = this.doc;
    if (!doc || !ref) return;
    if (ref.kind === 'board') { if (doc.boards[ref.index]) doc.boards[ref.index].size = [w, h]; return; }
    if (BAD_KEYS.includes(ref.key)) return;
    if (!doc.sizes) doc.sizes = {};
    doc.sizes[ref.key] = [w, h];
  },

  elFor(ref) {
    if (!ref) return null;
    if (ref.kind === 'board') return Board.el;
    return Stage.slides.find((s) => s.dataset.key === ref.key) || null;
  },

  nameOf(ref) { return ref ? (ref.kind === 'board' ? `board:${ref.index}` : `slide:${ref.key}`) : ''; },

  canGrow() {
    if (document.documentElement.dataset.grow === 'off' || Ink.mirror) return false;
    return !(this.el && this.el.dataset.grow === 'off');
  },

  // 판서 쪽이 바뀌었다(24-ink setPage, 반 바꾸기): 그 쪽의 종이 크기와 보던 곳을 건다
  sync(ref) {
    if (ref) this.ref = ref;
    if (this.pinch || this.pan) this.endGesture(false);
    const el = this.elFor(this.ref);
    if (this.el && this.el !== el) this.unstyle(this.el);
    this.el = el;
    const [bw, bh] = el && this.ref.kind === 'slide' ? this.base(el) : [STAGE_W, STAGE_H];
    const s = this.stored(this.ref);
    this.w = Math.max(bw, s ? s[0] : 0);
    this.h = Math.max(bh, s ? s[1] : 0);
    this.back = null;
    this.view = this.clampView(Object.assign({ x: 0, y: 0, z: 1 }, this.views.get(this.nameOf(this.ref))));
    this.apply();
  },

  unstyle(el) {
    el.style.transform = '';
    el.classList.remove('ch-paper-moving');
    if (el === Board.el || !el.dataset.size) {
      el.classList.remove('ch-paper');
      el.style.width = '';
      el.style.height = '';
    }
  },

  movable() { return this.w > STAGE_W || this.h > STAGE_H || this.view.z !== 1 || this.view.x !== 0 || this.view.y !== 0; },

  // 종이가 창보다 크면 끝을 넘지 않게, 작으면(축소) 가운데에
  clampView(v) {
    const z = clamp(v.z || 1, ZOOM_MIN, ZOOM_MAX);
    const vw = STAGE_W / z;
    const vh = STAGE_H / z;
    const fix = (p, size, span) => (size <= span ? (size - span) / 2 : clamp(p, 0, size - span));
    return { x: fix(v.x || 0, this.w, vw), y: fix(v.y || 0, this.h, vh), z };
  },

  // 종이 요소의 크기·위치, 판서 캔버스, 아래 단추를 지금 보기에 맞춘다
  apply(lazy) {
    const el = this.el;
    const was = this.active;
    this.active = !!el && this.movable();
    if (el) {
      const v = this.view;
      if (this.active || el.dataset.size) {
        // 줄여 보인 장(14-fit zoom)은 그만큼 크게 잡아 화면에서 종이 크기가 되게 한다
        const fz = el === Board.el ? 1 : Fit.get(el);
        el.classList.add('ch-paper');
        el.style.width = `${this.w / fz}px`;
        el.style.height = `${this.h / fz}px`;
        el.style.transform = this.active ? `translate(${-v.x * v.z}px, ${-v.y * v.z}px) scale(${v.z})` : '';
      } else {
        this.unstyle(el);
      }
      this.views.set(this.nameOf(this.ref), Object.assign({}, v));
    }
    Stage.deck.classList.toggle('ch-deck-paper', this.active);
    if (lazy) this.follow();
    else if (Ink.layer) {
      if (was !== this.active) Ink.resize();   // 캔버스 밀도 상한을 바꾼다(resize가 다시 그린다)
      else Ink.redraw();
    }
    this.renderBar();
  },

  // 움직이는 동안: 판서 캔버스를 다시 그리지 않고 마지막으로 그린 보기에서 지금 보기로 밀고 늘린다
  follow() {
    const d = this.drawn;
    if (!d || !Ink.layer) return;
    const v = this.view;
    const s = v.z / d.z;
    const t = `translate(${(d.x - v.x) * v.z}px, ${(d.y - v.y) * v.z}px) scale(${s})`;
    for (const name of ['hl', 'pen', 'laser']) Ink.cv[name].style.transform = t;
  },

  // 24-ink redraw가 부른다: 캔버스가 지금 보기로 그려졌다
  painted() {
    this.drawn = Object.assign({}, this.view);
    if (Ink.layer) for (const name of ['hl', 'pen', 'laser']) Ink.cv[name].style.transform = '';
  },

  // 화면에 보이는 종이 범위 [x0, y0, x1, y1]
  visible() {
    const v = this.view;
    return [v.x, v.y, v.x + STAGE_W / v.z, v.y + STAGE_H / v.z];
  },

  // 무대 좌표(0~1280, 0~720) → 종이 좌표
  toPaper(sx, sy, v) {
    const w = v || this.view;
    return [sx / w.z + w.x, sy / w.z + w.y];
  },

  set(v, lazy) {
    this.view = this.clampView(v);
    this.apply(lazy);
  },

  // 무대 좌표 (sx, sy)가 가리키는 종이 자리를 그대로 두고 배율을 바꾼다
  zoomAt(z, sx, sy, lazy) {
    const [px, py] = this.toPaper(sx, sy);
    const nz = clamp(z, ZOOM_MIN, ZOOM_MAX);
    this.set({ x: px - sx / nz, y: py - sy / nz, z: nz }, lazy);
  },

  zoomBy(k) { this.back = null; this.zoomAt(this.view.z * k, STAGE_W / 2, STAGE_H / 2); },

  zoomReset() {
    this.back = null;
    const [cx, cy] = this.toPaper(STAGE_W / 2, STAGE_H / 2);
    this.set({ x: cx - STAGE_W / 2, y: cy - STAGE_H / 2, z: 1 });
  },

  panBy(fx, fy) {
    this.back = null;
    const v = this.view;
    this.set({ x: v.x + (fx * PAN_STEP * STAGE_W) / v.z, y: v.y + (fy * PAN_STEP * STAGE_H) / v.z, z: v.z });
  },

  // 전체 보기: 종이 전체가 한 화면에. 다시 누르면 보던 곳으로.
  overview() {
    if (this.back) {
      const b = this.back;
      this.back = null;
      this.set(b);
      return;
    }
    const z = Math.min(1, STAGE_W / this.w, STAGE_H / this.h);
    const prev = Object.assign({}, this.view);
    this.set({ x: 0, y: 0, z });
    this.back = prev;
    this.renderBar();
  },

  // 끝 가까이에 썼으면 종이를 한 화면 늘린다(24-ink extend가 점마다 부른다)
  reach(x, y) {
    if (!this.el || !this.canGrow() || document.documentElement.dataset.grow !== 'write') return;
    let w = this.w;
    let h = this.h;
    // 길게 쓰라고 만든 방향(data-size, 이미 늘어난 방향, 칠판)은 넉넉히, 아닌 방향은 끝에 바짝 닿을 때만
    const board = this.ref.kind === 'board';
    const ex = board || w > STAGE_W ? GROW_EDGE : GROW_EDGE_PLAIN;
    const ey = board || h > STAGE_H ? GROW_EDGE : GROW_EDGE_PLAIN;
    if (x > w - ex && w < STAGE_W * PAPER_MAX) w += STAGE_W;
    if (y > h - ey && h < STAGE_H * PAPER_MAX) h += STAGE_H;
    if (w === this.w && h === this.h) return;
    this.w = w;
    this.h = h;
    this.store(this.ref, w, h);
    // 쓰는 중이니 판서 캔버스는 그대로 둔다(보기는 그대로라 획 위치가 바뀌지 않는다). 크기와 단추만 맞춘다.
    const el = this.el;
    const fz = el === Board.el ? 1 : Fit.get(el);
    el.classList.add('ch-paper');
    el.style.width = `${w / fz}px`;
    el.style.height = `${h / fz}px`;
    if (!this.active) { this.active = true; Stage.deck.classList.add('ch-deck-paper'); }
    this.renderBar();
    emit('paper-grow', this.ref, w, h);
  },

  // 한 화면 늘린다(dir: 'x' 오른쪽, 'y' 아래). 새로 생긴 곳이 보이게 옮긴다.
  grow(dir) {
    if (!this.el || !this.canGrow()) return false;
    if (dir === 'x' ? this.w >= STAGE_W * PAPER_MAX : this.h >= STAGE_H * PAPER_MAX) return false;
    if (dir === 'x') this.w += STAGE_W; else this.h += STAGE_H;
    this.store(this.ref, this.w, this.h);
    Session.changed();
    const v = this.view;
    this.back = null;
    this.set(dir === 'x' ? { x: this.w, y: v.y, z: v.z } : { x: v.x, y: this.h, z: v.z });   // 끝으로(clampView가 맞춘다)
    emit('paper-grow', this.ref, this.w, this.h);
    return true;
  },

  // 끌기·두 손가락으로 가려는 보기 d. 종이 끝을 넘으면 고무줄처럼 조금만 따라오고, 오른쪽·아래로
  // PULL_PX 넘게 밀었으면 놓을 때 한 화면 늘린다(pull.ready).
  drag(d) {
    const c = this.clampView(d);
    const z = c.z;
    const room = (size, span) => size >= span - 0.5;   // 줄여 봐서 종이가 창보다 작으면 밀어 늘리지 않는다
    const ox = room(this.w, STAGE_W / z) ? d.x - c.x : 0;
    const oy = room(this.h, STAGE_H / z) ? d.y - c.y : 0;
    let pull = null;
    if (this.canGrow()) {
      const px = ox * z;
      const py = oy * z;
      if (px > 0 && px >= py && this.w < STAGE_W * PAPER_MAX) pull = { dir: 'x', amount: px };
      else if (py > 0 && this.h < STAGE_H * PAPER_MAX) pull = { dir: 'y', amount: py };
    }
    this.pulling = pull ? Object.assign(pull, { ready: pull.amount >= PULL_PX }) : null;
    // 끝을 넘은 만큼 일부만 보여 준다(아무 쪽이든)
    this.view = { x: c.x + ox * PULL_DAMP, y: c.y + oy * PULL_DAMP, z };
    this.apply(true);
    this.showPull();
  },

  showPull() {
    if (!this.pullEl) {
      this.pullEl = h('div', { class: 'ch-paper-pull', 'aria-hidden': 'true' }, h('b', { text: '＋' }), h('span'));
      Stage.deck.append(this.pullEl);
    }
    const p = this.pulling;
    this.pullEl.hidden = !p;
    if (!p) return;
    this.pullEl.dataset.dir = p.dir;
    this.pullEl.classList.toggle('is-ready', p.ready);
    this.pullEl.lastChild.textContent = p.ready ? '놓으면 한 화면 추가' : (p.dir === 'x' ? '오른쪽으로 더 밀기' : '아래로 더 밀기');
    // 민 만큼 끝에서 나온다
    const k = Math.min(1, p.amount / PULL_PX);
    this.pullEl.style.setProperty('--k', String(k));
  },

  // 손을 뗐다: 충분히 밀었으면 늘리고, 아니면 끝으로 되돌린다
  release() {
    const p = this.pulling;
    this.pulling = null;
    this.showPull();
    if (p && p.ready && this.grow(p.dir)) return true;
    this.view = this.clampView(this.view);
    return false;
  },

  // ---- 입력: 두 손가락 확대·이동, 손 도구 끌기, 마우스 휠 ----

  stagePt(e) { return Stage.toStage(e.clientX, e.clientY); },

  onDeck(e) { return e.target && e.target.closest && !!e.target.closest('.ch-deck') && !e.target.closest(ALWAYS_LIVE); },

  stop(e) {
    e.preventDefault();
    e.stopImmediatePropagation();
  },

  down(e) {
    if (this.swallow.has(e.pointerId)) { this.stop(e); return; }
    this.unblock();
    if (!this.onDeck(e) || !this.el || document.documentElement.classList.contains('ch-editing')) return;
    if (e.pointerType === 'touch') {
      // 새 첫 손가락(isPrimary)이면 앞서 닿았던 점은 모두 떨어진 것이다. 칠판이 손바닥의 「뗌」 신호를 빠뜨려
      // 남은 점 때문에 손바닥 지우개가 끝나지 않고 다음 손가락까지 지우개가 되는 것을 막는다.
      if (e.isPrimary && this.touches.size) this.resetTouches();
      this.touches.set(e.pointerId, this.stagePt(e));
      // 세 점 이상 한꺼번에 닿으면 손바닥·주먹: 지우개(전자칠판이 넓은 접촉을 여러 점으로 알릴 때)
      if (this.rub) { this.rub.ids.add(e.pointerId); this.stop(e); this.rubAt(); return; }
      if (this.touches.size >= 3 && this.canRub()) { this.startRub(); this.stop(e); return; }
      if (this.touches.size === 2 && !this.pinch) {
        const g = Ink.gesture;
        // 이미 글씨를 쓰는 중(오래된 획)이면 손바닥·손등이 닿은 것: 두 번째 손가락은 판서가 무시한다
        if (g && g.started && !g.range && performance.now() - (g.t0 || 0) > PINCH_YOUNG_MS) { this.touches.delete(e.pointerId); return; }
        if (g) { Ink.cancelGesture(); Ink.redraw(); }     // 막 시작한 획은 버린다(형광펜은 판서층에 그려졌으니 다시 그림)
        this.pan = null;
        this.startPinch();
        this.stop(e);
        return;
      }
    }
    // 손 도구에서 끌면 종이를 옮긴다. 누름(톡)은 그대로 단추·카드로 보낸다.
    // 옮길 곳이 없는 보통 장에서는 위아래로 끌 때만(아래 끝에서 밀어 늘리기). 좌우로 밀면 장을 넘긴다(12-nav).
    if (Tools.current === 'hand' && !this.pinch && (e.pointerType !== 'mouse' || e.button === 0)) {
      if (this.pan && this.pan.on) return;   // 옮기는 중에 닿은 다른 손가락·손바닥은 끌기를 빼앗지 않는다
      if (e.target.closest(TAPPABLE) || e.target.closest('input[type="range"]')) return;
      const free = this.movable();
      if (!free && (!this.canGrow() || e.target.closest(PULL_SKIP))) return;
      this.pan = { id: e.pointerId, s0: this.stagePt(e), v0: Object.assign({}, this.view), on: false, vertical: !free };
    }
  },

  resetTouches() {
    if (this.rub) this.endRub();
    if (this.pinch) this.endGesture(true);
    this.touches.clear();
    this.swallow.clear();
  },

  canRub() {
    return Ink.palmErase && Settings.enabled('ink') && !!Ink.page && !Ink.mirror;
  },

  startRub() {
    if (this.pinch) {                                   // 두 손가락 옮기기로 시작됐다: 옮긴 것을 되돌린다
      this.view = this.clampView(this.pinch.v0);
      this.pinch = null;
      if (this.el) this.el.classList.remove('ch-paper-moving');
      this.pulling = null;
      this.showPull();
      this.apply();
    }
    this.pan = null;
    if (Ink.gesture) { Ink.cancelGesture(); Ink.redraw(); }
    this.rub = { ids: new Set(this.touches.keys()), removed: [], page: Ink.page };
    this.rubAt();
  },

  // 닿은 점들의 가운데에서, 점들이 퍼진 만큼(최소 펜 지우개의 2.5배) 지운다
  rubAt() {
    const r = this.rub;
    const pts = Array.from(r.ids).map((id) => this.touches.get(id)).filter(Boolean);
    if (!pts.length) return;
    const cx = pts.reduce((a, p) => a + p[0], 0) / pts.length;
    const cy = pts.reduce((a, p) => a + p[1], 0) / pts.length;
    const spread = Math.max(...pts.map((p) => Math.hypot(p[0] - cx, p[1] - cy)));
    const z = this.view.z;
    const R = Math.max(ERASER_R * RUB_R, spread + ERASER_R) / z;
    const [x, y] = this.toPaper(cx, cy);
    const [x0, y0] = r.last || [x, y];
    const n = Math.max(1, Math.ceil(Math.hypot(x - x0, y - y0) / (R / 2)));
    const before = r.removed.length;
    for (let i = 1; i <= n; i++) r.removed.push(...InkModel.eraseAt(r.page, x0 + ((x - x0) * i) / n, y0 + ((y - y0) * i) / n, R));
    r.last = [x, y];
    if (r.removed.length > before) { Ink.redraw(); emit('ink-dirty'); }
    this.rubRing(x, y, R);
  },

  rubRing(x, y, R) {
    Ink.wipe('laser');
    const c = Ink.ctx.laser;
    Ink.cv.laser.classList.remove('is-empty');
    c.save();
    c.lineWidth = 2 / this.view.z;
    c.setLineDash([6 / this.view.z, 6 / this.view.z]);
    c.strokeStyle = 'rgba(31, 35, 40, .7)';
    c.fillStyle = 'rgba(255, 255, 255, .25)';
    c.beginPath();
    c.arc(x, y, R, 0, Math.PI * 2);
    c.fill();
    c.stroke();
    c.restore();
  },

  endRub() {
    const r = this.rub;
    this.rub = null;
    Ink.wipe('laser');
    InkModel.commitErase(Session.hist, r.page, r.removed);   // 한 번 문지른 것 전체가 되돌리기 한 칸
    if (r.removed.length) { Session.changed(); emit('ink-dirty'); }
  },

  startPinch() {
    const [a, b] = Array.from(this.touches.values());
    this.back = null;
    this.pinch = { ids: Array.from(this.touches.keys()), d0: Math.max(1, Math.hypot(a[0] - b[0], a[1] - b[1])), m0: [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2], v0: Object.assign({}, this.view) };
    if (this.el) this.el.classList.add('ch-paper-moving');
  },

  move(e) {
    if (this.swallow.has(e.pointerId)) { this.stop(e); return; }
    if (this.touches.has(e.pointerId)) this.touches.set(e.pointerId, this.stagePt(e));
    if (this.rub && this.rub.ids.has(e.pointerId)) { this.stop(e); this.rubAt(); return; }
    const p = this.pinch;
    if (p && p.ids.includes(e.pointerId)) {
      this.stop(e);
      const [a, b] = p.ids.map((id) => this.touches.get(id));
      if (!a || !b) return;
      const d = Math.hypot(a[0] - b[0], a[1] - b[1]);
      const m = [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2];
      // 두 손가락으로 옮길 때 손가락 사이가 조금 변해도 배율이 흔들리지 않게: 충분히 벌리거나 좁혀야 확대·축소
      if (!p.zooming && Math.abs(d / p.d0 - 1) > ZOOM_DEAD) { p.zooming = true; p.d0 = d; }
      const z = p.zooming ? clamp(p.v0.z * (d / p.d0), ZOOM_MIN, ZOOM_MAX) : p.v0.z;
      // 처음 두 손가락 가운데가 가리키던 종이 자리를 지금 가운데에 둔다(확대 + 이동)
      const px = p.m0[0] / p.v0.z + p.v0.x;
      const py = p.m0[1] / p.v0.z + p.v0.y;
      this.drag({ x: px - m[0] / z, y: py - m[1] / z, z });
      return;
    }
    const pan = this.pan;
    if (pan && pan.id === e.pointerId) {
      const s = this.stagePt(e);
      const dx = s[0] - pan.s0[0];
      const dy = s[1] - pan.s0[1];
      if (!pan.on) {
        if (Math.hypot(dx, dy) * Stage.scale < PAN_PX) return;
        if (pan.vertical && Math.abs(dx) >= Math.abs(dy)) { this.pan = null; return; }   // 좌우로 밀기: 장 넘기기에 맡긴다
        pan.on = true;
        this.el.classList.add('ch-paper-moving');
        try { Stage.deck.setPointerCapture(e.pointerId); } catch (err) { /* 합성 이벤트 */ }
      }
      this.stop(e);
      this.drag({ x: pan.v0.x - (pan.vertical ? 0 : dx / pan.v0.z), y: pan.v0.y - dy / pan.v0.z, z: pan.v0.z });
    }
  },

  up(e) {
    if (this.swallow.delete(e.pointerId)) { this.stop(e); return; }
    this.touches.delete(e.pointerId);
    if (this.rub && this.rub.ids.has(e.pointerId)) {
      this.stop(e);
      this.rub.ids.delete(e.pointerId);
      if (!this.rub.ids.size) this.endRub();
      return;
    }
    const p = this.pinch;
    if (p && p.ids.includes(e.pointerId)) {
      this.stop(e);
      for (const id of p.ids) if (id !== e.pointerId && this.touches.has(id)) this.swallow.add(id);
      this.endGesture(true);
      return;
    }
    const pan = this.pan;
    if (pan && pan.id === e.pointerId) {
      this.pan = null;
      if (!pan.on) return;                     // 톡: 그대로 보낸다
      this.stop(e);
      // 끈 뒤 따라오는 클릭(단추 위에서 끝났을 때) 하나만 막는다. 다음 누름이 오면 푼다.
      this.unblock();
      this.blocker = (ev) => { ev.preventDefault(); ev.stopPropagation(); this.unblock(); };
      window.addEventListener('click', this.blocker, true);
      this.blockTimer = setTimeout(() => this.unblock(), 400);
      this.endGesture(true);
    }
  },

  unblock() {
    if (!this.blocker) return;
    window.removeEventListener('click', this.blocker, true);
    clearTimeout(this.blockTimer);
    this.blocker = null;
  },

  endGesture(paint) {
    this.pinch = null;
    this.pan = null;
    if (this.el) this.el.classList.remove('ch-paper-moving');
    if (this.release()) return;   // 밀어서 늘렸다(grow가 다시 그렸다)
    if (paint) this.apply();
  },

  wheel(e) {
    if (!this.el || document.documentElement.classList.contains('ch-editing') || Ink.gesture) return;
    const zoom = e.ctrlKey || e.metaKey;      // 터치패드 벌리기도 ctrlKey 휠로 온다
    if (!zoom && !this.movable()) return;
    // 장 안에서 스스로 스크롤되는 상자는 그대로 둔다
    for (let n = e.target; n && n !== Stage.deck && n.nodeType === 1; n = n.parentElement) {
      if (n.scrollHeight > n.clientHeight + 1 && /auto|scroll/.test(getComputedStyle(n).overflowY)) return;
    }
    e.preventDefault();
    this.back = null;
    if (zoom) {
      const [sx, sy] = this.stagePt(e);
      this.zoomAt(this.view.z * Math.exp(-e.deltaY / 300), sx, sy, true);
    } else {
      const k = e.deltaMode === 1 ? 30 : e.deltaMode === 2 ? STAGE_H : 1;
      let dx = e.deltaX * k;
      let dy = e.deltaY * k;
      if (e.shiftKey && !dx) { dx = dy; dy = 0; }
      const v = this.view;
      this.set({ x: v.x + dx / Stage.scale / v.z, y: v.y + dy / Stage.scale / v.z, z: v.z }, true);
    }
    clearTimeout(this.wheelTimer);
    this.wheelTimer = setTimeout(() => this.apply(), 140);
  },

  key(e) {
    if (e.ctrlKey || e.metaKey || e.altKey || !this.el) return;
    const k = e.key;
    if (k === '+' || k === '=') { e.preventDefault(); this.zoomBy(1.25); }
    else if (k === '-' || k === '_') { e.preventDefault(); this.zoomBy(0.8); }
    else if (keyName(e) === 'o') { e.preventDefault(); this.overview(); }
  },

  // ---- 아래 단추줄: 미니맵, ◀▲▼▶, − 배율 ＋, 전체 보기 ----

  initBar() {
    const btn = (name, label, text, fn) => {
      const b = h('button', { type: 'button', class: 'ch-paper-btn', 'data-name': name, title: label, 'aria-label': label, text });
      b.addEventListener('click', () => { fn(); b.blur(); });
      this.btns[name] = b;
      return b;
    };
    this.mapView = h('i', { class: 'ch-paper-map-view' });
    this.map = h('div', { class: 'ch-paper-map', title: '누른 곳으로 옮기기', 'aria-hidden': 'true' }, this.mapView);
    this.map.addEventListener('pointerdown', (e) => {
      e.preventDefault();
      const go = (ev) => {
        const r = this.map.getBoundingClientRect();
        const px = ((ev.clientX - r.left) / r.width) * this.w;
        const py = ((ev.clientY - r.top) / r.height) * this.h;
        const v = this.view;
        this.back = null;
        this.set({ x: px - STAGE_W / v.z / 2, y: py - STAGE_H / v.z / 2, z: v.z }, true);
      };
      go(e);
      const mv = (ev) => go(ev);
      const end = () => {
        window.removeEventListener('pointermove', mv, true);
        window.removeEventListener('pointerup', end, true);
        window.removeEventListener('pointercancel', end, true);
        this.apply();
      };
      window.addEventListener('pointermove', mv, true);
      window.addEventListener('pointerup', end, true);
      window.addEventListener('pointercancel', end, true);
    });
    this.pct = btn('reset', '100%로', '100%', () => this.zoomReset());
    this.bar = h('div', { class: 'ch-paper-bar', role: 'toolbar', 'aria-label': '종이 옮기기·확대', 'data-no-keep': '', hidden: true },
      this.map,
      h('div', { class: 'ch-paper-group' },
        btn('left', '왼쪽으로', '◀', () => this.panBy(-1, 0)),
        btn('up', '위로', '▲', () => this.panBy(0, -1)),
        btn('down', '아래로', '▼', () => (this.btns.down.classList.contains('is-add') ? this.grow('y') : this.panBy(0, 1))),
        btn('right', '오른쪽으로', '▶', () => (this.btns.right.classList.contains('is-add') ? this.grow('x') : this.panBy(1, 0)))),
      h('div', { class: 'ch-paper-group' },
        btn('out', '축소', '−', () => this.zoomBy(0.8)),
        this.pct,
        btn('in', '확대', '＋', () => this.zoomBy(1.25))),
      btn('all', '전체 보기', '전체', () => this.overview()),
      btn('fold', '확대·이동 단추 접기', '접기 ▲', () => this.setFolded(!this.folded)));
    this.bar.addEventListener('keydown', (e) => { if (e.key === 'Enter' || e.key === ' ') e.stopPropagation(); });
    document.body.append(this.bar);
    // 판서가 기본 크기인 장에서도 확대할 수 있게 「더보기」에 확대 단추
    if (Toolbar.slots && Toolbar.slots.misc) Toolbar.slots.misc.append(Toolbar.btn('zoom', '확대', () => this.zoomBy(1.25)));
    if (Toolbar.prefs && Toolbar.prefs.paperFolded) this.setFolded(true, true);
    this.layoutBar();
    this.renderBar();
  },

  // 접으면 위 가운데에 「확대·이동 ▼」 단추 하나만 남는다
  setFolded(f, quiet) {
    this.folded = f;
    this.bar.classList.toggle('is-folded', f);
    const b = this.btns.fold;
    b.textContent = f ? '확대·이동 ▼' : '접기 ▲';
    b.title = f ? '확대·이동 단추 펼치기' : '확대·이동 단추 접기';
    b.setAttribute('aria-label', b.title);
    b.setAttribute('aria-expanded', String(!f));
    if (!quiet && Toolbar.prefs) { Toolbar.prefs.paperFolded = f; Toolbar.savePrefs(); }
  },

  renderBar() {
    if (!this.bar) return;
    const show = !!this.el && this.movable() && !document.documentElement.classList.contains('ch-editing');
    this.bar.hidden = !show;
    if (!show) return;
    const v = this.view;
    const [x0, y0, x1, y1] = this.visible();
    const e = 1;
    const grow = this.canGrow();
    const endX = x1 >= this.w - e;
    const endY = y1 >= this.h - e;
    this.btns.left.disabled = x0 <= e;
    this.btns.up.disabled = y0 <= e;
    // 끝에 이르면 ▶·▼가 「＋ 한 화면 추가」가 된다(밀어서 늘리기와 같은 일)
    for (const [b, end, arrow, dir] of [[this.btns.right, endX, '▶', 'x'], [this.btns.down, endY, '▼', 'y']]) {
      const add = end && grow && (dir === 'x' ? this.w < STAGE_W * PAPER_MAX : this.h < STAGE_H * PAPER_MAX);
      b.disabled = end && !add;
      b.textContent = add ? '＋' : arrow;
      b.classList.toggle('is-add', add);
      const label = add ? (dir === 'x' ? '오른쪽에 한 화면 추가' : '아래에 한 화면 추가') : (dir === 'x' ? '오른쪽으로' : '아래로');
      b.title = label;
      b.setAttribute('aria-label', label);
    }
    this.btns.out.disabled = v.z <= ZOOM_MIN + 1e-6;
    this.btns.in.disabled = v.z >= ZOOM_MAX - 1e-6;
    this.pct.textContent = `${Math.round(v.z * 100)}%`;
    this.btns.all.setAttribute('aria-pressed', String(!!this.back));
    this.btns.all.textContent = this.back ? '돌아가기' : '전체';
    // 미니맵: 종이 비율 그대로, 지금 보이는 곳을 네모로
    const W = 140;
    const H = 64;
    const k = Math.min(W / this.w, H / this.h);
    this.map.style.width = `${Math.max(16, this.w * k)}px`;
    this.map.style.height = `${Math.max(12, this.h * k)}px`;
    const cx0 = clamp(x0, 0, this.w);
    const cy0 = clamp(y0, 0, this.h);
    const cx1 = clamp(x1, 0, this.w);
    const cy1 = clamp(y1, 0, this.h);
    Object.assign(this.mapView.style, {
      left: `${(cx0 / this.w) * 100}%`, top: `${(cy0 / this.h) * 100}%`,
      width: `${((cx1 - cx0) / this.w) * 100}%`, height: `${((cy1 - cy0) / this.h) * 100}%`,
    });
  },

  layoutBar() { if (this.bar) this.renderBar(); },
};

/* ---- 20-ink-geom.js ---- */
// 순수 획 기하. 점 배열은 [x0, y0, x1, y1, ...] (무대 px).
const InkGeom = {
  round(v) { return Math.round(v * 10) / 10; },

  distToSeg(px, py, ax, ay, bx, by) {
    const dx = bx - ax;
    const dy = by - ay;
    const len2 = dx * dx + dy * dy;
    const t = len2 ? Math.max(0, Math.min(1, ((px - ax) * dx + (py - ay) * dy) / len2)) : 0;
    return Math.hypot(px - (ax + t * dx), py - (ay + t * dy));
  },

  bbox(p) {
    let x0 = Infinity;
    let y0 = Infinity;
    let x1 = -Infinity;
    let y1 = -Infinity;
    for (let i = 0; i < p.length; i += 2) {
      x0 = Math.min(x0, p[i]);
      x1 = Math.max(x1, p[i]);
      y0 = Math.min(y0, p[i + 1]);
      y1 = Math.max(y1, p[i + 1]);
    }
    return [x0, y0, x1, y1];
  },

  // (x, y)에 놓인 반지름 r의 지우개가 획에 닿는가
  hit(stroke, x, y, r) {
    const p = stroke.p;
    const reach = r + stroke.w / 2;
    const [x0, y0, x1, y1] = InkGeom.bbox(p);
    if (x < x0 - reach || x > x1 + reach || y < y0 - reach || y > y1 + reach) return false;
    if (p.length === 2) return Math.hypot(x - p[0], y - p[1]) <= reach;
    for (let i = 0; i + 3 < p.length; i += 2) {
      if (InkGeom.distToSeg(x, y, p[i], p[i + 1], p[i + 2], p[i + 3]) <= reach) return true;
    }
    return false;
  },

  // 마지막 점과 minDist보다 가까우면 버린다(획 데이터를 작게)
  keep(p, x, y, minDist) {
    const n = p.length;
    return n < 2 || Math.hypot(x - p[n - 2], y - p[n - 1]) >= minDist;
  },
};

/* ---- 21-ink-model.js ---- */
// 순수 판서 문서 모델: 슬라이드별 획, 칠판 쪽, 되돌리기, 정화, 백업 파일.
// Doc    = { v: 1, slides: { [slideKey]: Stroke[] }, boards: [{ bg, strokes: Stroke[], size? }], board: number, sizes? }
// sizes  = { [slideKey]: [w, h] }: 판서로 늘어난 종이 크기(무대 px, 16-paper). 칠판 쪽은 board.size.
// Stroke = { t: 'pen' | 'hl', c: '#rrggbb', w: number, p: number[] }
const BOARD_BGS = ['white', 'grid', 'lines', 'green', 'coord'];
const BAD_KEYS = ['__proto__', 'constructor', 'prototype'];
const BACKUP_APPS = ['exploragram', 'class-html'];   // v1 엔진이 만든 판서 백업 파일도 받는다
const own = (o, k) => Object.prototype.hasOwnProperty.call(o, k);

const InkModel = {
  emptyDoc() { return { v: 1, slides: {}, boards: [{ bg: 'white', strokes: [] }], board: 0 }; },

  page(doc, ref) {
    if (ref.kind === 'board') return doc.boards[ref.index] ? doc.boards[ref.index].strokes : null;
    if (BAD_KEYS.includes(ref.key)) return null;
    if (!own(doc.slides, ref.key)) doc.slides[ref.key] = [];
    return doc.slides[ref.key];
  },

  // 쪽(획 배열)마다 되돌리기 기록. 쪽이 사라지면 기록도 함께 사라진다.
  history() { return new WeakMap(); },

  stack(hist, page) {
    if (!hist.has(page)) hist.set(page, []);
    return hist.get(page);
  },

  add(hist, page, stroke) {
    page.push(stroke);
    InkModel.stack(hist, page).push({ op: 'add', stroke });
  },

  // 지우개 원에 닿은 획을 모두 빼고, 뺀 순서대로 [{ i, s }]를 돌려준다.
  eraseAt(page, x, y, r) {
    const removed = [];
    for (let i = page.length - 1; i >= 0; i--) {
      if (InkGeom.hit(page[i], x, y, r)) removed.push({ i, s: page.splice(i, 1)[0] });
    }
    return removed;
  },

  // 지우개로 한 번 문지른 동작 전체를 되돌리기 한 칸으로.
  commitErase(hist, page, removed) {
    if (removed.length) InkModel.stack(hist, page).push({ op: 'erase', removed });
  },

  clear(hist, page) {
    if (!page.length) return false;
    const strokes = page.splice(0, page.length);
    InkModel.stack(hist, page).push({ op: 'clear', strokes });
    return true;
  },

  undo(hist, page) {
    const entry = InkModel.stack(hist, page).pop();
    if (!entry) return false;
    if (entry.op === 'add') {
      const i = page.lastIndexOf(entry.stroke);
      if (i >= 0) page.splice(i, 1);
    } else if (entry.op === 'erase') {
      for (let k = entry.removed.length - 1; k >= 0; k--) page.splice(entry.removed[k].i, 0, entry.removed[k].s);
    } else if (entry.op === 'clear') {
      for (const s of entry.strokes) page.push(s);   // 펼치기(...)는 획이 아주 많으면 RangeError
    }
    return true;
  },

  addBoard(doc, bg) {
    doc.boards.splice(doc.board + 1, 0, { bg: BOARD_BGS.includes(bg) ? bg : 'white', strokes: [] });
    doc.board += 1;
    return doc.board;
  },

  deleteBoard(doc) {
    if (doc.boards.length <= 1) {
      doc.boards[0].strokes = [];   // 새 배열: 지운 칠판의 되돌리기 기록이 따라오지 않는다
      doc.board = 0;
      return 0;
    }
    doc.boards.splice(doc.board, 1);
    doc.board = Math.min(doc.board, doc.boards.length - 1);
    return doc.board;
  },

  sanitizeStroke(s) {
    if (!s || (s.t !== 'pen' && s.t !== 'hl')) return null;
    if (typeof s.c !== 'string' || !/^#([0-9a-f]{3,4}|[0-9a-f]{6}|[0-9a-f]{8})$/i.test(s.c)) return null;
    if (typeof s.w !== 'number' || !(s.w > 0 && s.w <= 80)) return null;
    if (!Array.isArray(s.p) || s.p.length < 2 || s.p.length % 2 || s.p.length > 40000) return null;
    if (!s.p.every((v) => typeof v === 'number' && Number.isFinite(v))) return null;
    return { t: s.t, c: s.c, w: s.w, p: s.p.slice() };
  },

  sanitizeDoc(d) {
    if (!d || typeof d !== 'object' || Array.isArray(d)) return null;
    const clean = (arr) => (Array.isArray(arr) ? arr.map(InkModel.sanitizeStroke).filter(Boolean) : []);
    const doc = InkModel.emptyDoc();
    if (d.slides && typeof d.slides === 'object' && !Array.isArray(d.slides)) {
      for (const [k, v] of Object.entries(d.slides)) {
        if (BAD_KEYS.includes(k) || k.length > 200) continue;
        const strokes = clean(v);
        if (strokes.length) doc.slides[k] = strokes;
      }
    }
    if (Array.isArray(d.boards) && d.boards.length) {
      doc.boards = d.boards.slice(0, 200).map((b) => ({
        bg: b && BOARD_BGS.includes(b.bg) ? b.bg : 'white',
        strokes: clean(b && b.strokes),
      }));
    }
    const size = (v) => (Array.isArray(v) && v.length === 2 && v.every((n) => typeof n === 'number' && Number.isFinite(n))
      ? [clamp(Math.round(v[0]), 1280, 1280 * 12), clamp(Math.round(v[1]), 720, 720 * 12)] : null);
    if (d.sizes && typeof d.sizes === 'object' && !Array.isArray(d.sizes)) {
      for (const [k, v] of Object.entries(d.sizes)) {
        if (BAD_KEYS.includes(k) || k.length > 200) continue;
        const sz = size(v);
        if (sz) { if (!doc.sizes) doc.sizes = {}; doc.sizes[k] = sz; }
      }
    }
    if (Array.isArray(d.boards)) d.boards.slice(0, 200).forEach((b, i) => { const sz = size(b && b.size); if (sz && doc.boards[i]) doc.boards[i].size = sz; });
    const b = d.board;
    doc.board = Number.isInteger(b) && b >= 0 && b < doc.boards.length ? b : 0;
    return doc;
  },

  backup(deck, docsByClass) {
    return JSON.stringify({ app: 'exploragram', kind: 'ink-backup', v: 1, deck, savedAt: new Date().toISOString(), classes: docsByClass });
  },

  parseBackup(text) {
    let data;
    try { data = JSON.parse(text); } catch (err) { return { ok: false, error: '파일을 읽을 수 없어요 (JSON 형식이 아님)' }; }
    if (!data || !BACKUP_APPS.includes(data.app) || data.kind !== 'ink-backup' || !data.classes || typeof data.classes !== 'object' || Array.isArray(data.classes)) {
      return { ok: false, error: 'Exploragram 판서 백업 파일이 아니에요' };
    }
    const classes = {};
    for (const [name, d] of Object.entries(data.classes)) {
      if (BAD_KEYS.includes(name) || !name.trim() || name.length > 20) continue;
      const doc = InkModel.sanitizeDoc(d);
      if (doc) classes[name] = doc;
    }
    return { ok: true, deck: typeof data.deck === 'string' ? data.deck : '', classes };
  },
};

/* ---- 22-store.js ---- */
// 키-값 저장소. IndexedDB가 안 되면 localStorage, 그것도 안 되면 메모리(창을 닫으면 사라짐).
// <html data-save="off">면 이 기기에 아무것도 쓰지 않는다(판서, ⚙ 설정, 툴바 위치). 수업을 누구나 여는 사이트가
// 주인이 아닌 방문자의 판서·설정을 공용 기기(교실 전자칠판 PC 등)에 남기지 않을 때 쓴다. 판서는 Session이 메모리에 둔다.
const Store = {
  backend: 'memory',
  db: null,
  mem: new Map(),
  persist: true,   // 99-boot가 <html data-save>를 보고 정한다

  async init() {
    try {
      this.db = await new Promise((resolve, reject) => {
        const req = indexedDB.open('exploragram', 1);
        req.onupgradeneeded = () => req.result.createObjectStore('kv');
        req.onsuccess = () => resolve(req.result);
        req.onerror = () => reject(req.error);
        setTimeout(() => reject(new Error('indexedDB timeout')), 3000);
      });
      this.backend = 'idb';
      return;
    } catch (err) { /* localStorage로 */ }
    try {
      localStorage.setItem('exploragram:probe', '1');
      localStorage.removeItem('exploragram:probe');
      this.backend = 'local';
    } catch (err) {
      this.backend = 'memory';
      console.warn('[exploragram] 브라우저 저장소를 쓸 수 없어 판서가 창을 닫으면 사라집니다.');
    }
  },

  tx(mode, fn) {
    return new Promise((resolve, reject) => {
      const t = this.db.transaction('kv', mode);
      const req = fn(t.objectStore('kv'));
      t.oncomplete = () => resolve(req.result);
      // 용량 초과 같은 커밋 실패는 요청 오류 없이 abort만 온다
      t.onerror = t.onabort = () => reject(t.error || req.error || new Error('indexedDB transaction failed'));
    });
  },

  // 수업 중에 멈추거나 예외를 던지지 않도록, 실패하면 경고만 남기고 fallback을 돌려준다.
  async guard(what, key, fallback, fn) {
    try { return await fn(); } catch (err) {
      console.warn(`[exploragram] 저장소 ${what} 실패:`, key, err);
      return fallback;
    }
  },

  get(key) {
    return this.guard('읽기', key, undefined, () => {
      if (this.backend === 'idb') return this.tx('readonly', (s) => s.get(key));
      if (this.backend === 'local') {
        const v = localStorage.getItem(`exploragram:${key}`);
        return v == null ? undefined : JSON.parse(v);
      }
      return this.mem.get(key);
    });
  },

  set(key, value) {
    return this.guard('쓰기', key, false, async () => {
      if (!this.persist) return true;
      if (this.backend === 'idb') await this.tx('readwrite', (s) => s.put(value, key));
      else if (this.backend === 'local') localStorage.setItem(`exploragram:${key}`, JSON.stringify(value));
      else this.mem.set(key, value);
      return true;
    });
  },

  del(key) {
    return this.guard('지우기', key, false, async () => {
      if (!this.persist) return true;
      if (this.backend === 'idb') await this.tx('readwrite', (s) => s.delete(key));
      else if (this.backend === 'local') localStorage.removeItem(`exploragram:${key}`);
      else this.mem.delete(key);
      return true;
    });
  },
};

/* ---- 23-session.js ---- */
// 현재 반과 그 반의 판서 문서. 저장은 0.5초 늦춰서 한다.
// 반 바꾸기·추가·삭제·비우기·백업은 run으로 하나씩 차례로 하고, 현재 반과 문서는 swap으로 한 번에 바꾼다.
// 그래서 flush(지연 저장, 창 숨김, 창 닫기)가 언제 불려도 문서는 자기 반 키에만 써진다.
const Session = {
  deck: 'deck',
  classes: ['기본'],
  current: '기본',
  doc: null,
  hist: null,
  timer: 0,
  queue: Promise.resolve(),
  unsaved: new Map(),   // 저장에 실패한(또는 저장하지 않는) 반 문서: 창을 닫기 전까지는 반을 오가도, 백업에도 남는다
  // false면 이 기기에 판서를 저장하지도 읽지도 않는다(<html data-save="off">, Store.persist). 이 기기에 남은
  // 다른 사람의 판서도 보이지 않는다. 판서는 창을 닫을 때까지 메모리에만 있다.
  keep: true,
  warned: false,

  deckKey() {
    const raw = document.documentElement.dataset.deck || document.title || location.pathname;
    return String(raw).trim().slice(0, 120) || 'deck';
  },

  async init() {
    this.deck = this.deckKey();
    this.keep = Store.persist;
    const saved = this.keep ? await Store.get('classes') : null;
    if (saved && Array.isArray(saved.list)) {
      // 저장소 값은 믿지 않는다: 문자열, 20자 이하, 위험 키 아님, 중복 없음
      const ok = (c) => typeof c === 'string' && c.trim() && c.length <= 20 && !BAD_KEYS.includes(c);
      const list = [...new Set(saved.list.filter(ok))].slice(0, 50);
      if (list.length) {
        this.classes = list;
        this.current = list.includes(saved.current) ? saved.current : list[0];
      }
    }
    document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'hidden') this.flush(); });
    window.addEventListener('pagehide', () => this.flush());
    await this.loadCurrent();
  },

  key(cls) { return `ink:${this.deck}:${cls}`; },

  async load(cls) {
    if (this.unsaved.has(cls)) return this.unsaved.get(cls);
    if (!this.keep) return InkModel.emptyDoc();
    return InkModel.sanitizeDoc(await Store.get(this.key(cls))) || InkModel.emptyDoc();
  },

  async save(cls, doc) {
    if (!this.keep) this.unsaved.set(cls, doc);
    else if (await Store.set(this.key(cls), doc)) this.unsaved.delete(cls);
    else this.unsaved.set(cls, doc);
  },

  run(fn) {
    const p = this.queue.then(fn);
    this.queue = p.catch(() => {});
    return p;
  },

  swap(cls, doc) {
    clearTimeout(this.timer);
    this.current = cls;
    this.doc = doc;
    this.hist = InkModel.history();
    emit('session');
  },

  async loadCurrent() { this.swap(this.current, await this.load(this.current)); },

  changed() {
    clearTimeout(this.timer);
    this.timer = setTimeout(() => this.flush(), 500);
    if (!this.keep && !this.warned) {   // 저장하지 않는 화면이라는 것을 처음 쓸 때 한 번 알린다
      this.warned = true;
      Toolbar.notice('이 화면은 판서를 저장하지 않아요. 창을 닫으면 사라져요.');
    }
  },

  async flush() {
    clearTimeout(this.timer);
    if (this.doc) await this.save(this.current, this.doc);
  },

  async saveClasses() { if (this.keep) await Store.set('classes', { list: this.classes, current: this.current }); },

  switchTo(cls) {
    return this.run(async () => {
      if (!this.classes.includes(cls) || cls === this.current) return;
      const doc = await this.load(cls);
      const prev = this.current;
      const prevDoc = this.doc;
      this.swap(cls, doc);
      await this.save(prev, prevDoc);   // 읽는 동안 그린 획까지 옛 반에 저장
      await this.saveClasses();
    });
  },

  addClass(name) {
    return this.run(async () => {
      const n = String(name || '').trim().slice(0, 20);
      if (!n || this.classes.includes(n) || BAD_KEYS.includes(n)) return false;
      this.classes.push(n);
      await this.saveClasses();
      return true;
    });
  },

  removeClass(cls) {
    return this.run(async () => {
      if (this.classes.length <= 1 || !this.classes.includes(cls)) return false;
      this.classes = this.classes.filter((c) => c !== cls);
      // 현재 반이면 먼저 다른 반으로 옮긴 뒤 지운다(대기 중 저장은 swap이 버린다). 그래야 flush가 지운 키를 되살리지 못한다.
      if (cls === this.current) this.swap(this.classes[0], await this.load(this.classes[0]));
      this.unsaved.delete(cls);
      if (this.keep) await Store.del(this.key(cls));   // 저장하지 않는 화면은 이 기기에 남은 다른 사람의 판서를 지우지 않는다
      await this.saveClasses();
      return true;
    });
  },

  clearCurrent() {
    return this.run(async () => {
      this.swap(this.current, InkModel.emptyDoc());
      await this.flush();
    });
  },

  exportBackup() {
    return this.run(async () => {
      const all = {};
      // 현재 반은 메모리의 문서를 쓴다: 저장이 실패하고 있어도 백업은 된다
      for (const c of this.classes) all[c] = c === this.current ? this.doc : await this.load(c);
      return InkModel.backup(this.deck, all);
    });
  },

  async importBackup(text) {
    const r = InkModel.parseBackup(text);
    if (!r.ok) return r;
    return this.run(async () => {
      for (const [c, d] of Object.entries(r.classes)) {
        if (!this.classes.includes(c)) this.classes.push(c);
        if (c === this.current) this.swap(c, d);
        await this.save(c, d);
      }
      await this.saveClasses();
      return r;
    });
  },
};

/* ---- 24-ink.js ---- */
// 판서층: 화면 실제 픽셀 크기의 캔버스에 획을 그리고, 포인터 입력을 판서로 바꾼다.
const PEN_COLORS = ['#1F2328', '#D7263D', '#1F6FD1', '#2E9E6A', '#E8701A'];
const PEN_WHITE = '#FFFFFF';
const HL_COLORS = ['#FFE45C', '#B6F09C', '#FFB3D1', '#9FD8FF'];
const PEN_WIDTHS = [2, 4, 8];   // 가늘게·보통·굵게(전자칠판에서는 가는 선을 주로 쓴다)
const HL_WIDTH = 18;
// 굵기 슬라이더(아래 툴바)로 고를 수 있는 범위. 저장된 판서는 80까지 받는다(21-ink-model).
const PEN_RANGE = [1, 40];
const HL_RANGE = [8, 60];
const ERASER_R = 22;
const PALM_DEFAULT = 18;   // 손등 마디(약 2cm)와 손가락 끝(약 1cm) 사이(CSS px). 칠판마다 달라 설정에서 맞춘다.
const DRAG_PX = 8;
// 획을 뗀 뒤 이 시간 안에 다시 닿으면 쓰는 중으로 본다. 글씨의 점·짧은 획이나 칠판 터치 틀이 놓친 접촉이
// 버튼·입력칸 위에 떨어져도 누름이 아니라 판서가 된다.
const WRITING_MS = 700;
// 도구와 상관없이 늘 조작되는 요소(쓰는 중이 아닐 때)
const ALWAYS_LIVE = 'select, textarea, input:not([type="range"]):not([type="checkbox"]):not([type="radio"]), [contenteditable=""], [contenteditable="true"], [data-no-ink]';
// 톡 누르면 작동하고 끌면 판서가 되는 요소
const TAPPABLE = 'button, a[href], label, summary, input[type="checkbox"], input[type="radio"], [role="button"], [data-tap], .blank, .ch-card';

const Tools = {
  current: 'hand',
  penColor: PEN_COLORS[0],
  penWidth: PEN_WIDTHS[1],
  hlWidth: HL_WIDTH,
  hlColor: HL_COLORS[0],
  set(tool) {
    if (tool !== 'hand' && !Settings.enabled('ink')) tool = 'hand';   // 판서를 끈 기기에서는 손만
    this.current = tool;
    document.body.dataset.tool = tool;
    emit('tool', tool);
  },
};

const Ink = {
  layer: null,
  cv: {},
  ctx: {},
  ref: null,
  gesture: null,
  suppressClick: false,
  palmErase: false,
  palmSize: 0,       // 닿은 면의 긴 변(CSS px)이 이 값 이상이면 지우개. 0이면 기본값.
  lastUp: -1e9,       // 마지막 획을 뗀 시각(쓰는 중 판정)
  noClickUntil: 0,   // 터치·펜 획 뒤 늦게 오는 클릭을 이 시각까지 막는다
  laser: [],
  laserHead: null,
  laserRAF: 0,
  mirror: null,      // 실시간 학생 화면: 교사 판서를 받아 두는 문서(저장하지 않는다). 있으면 Session.doc 대신 그린다.

  init() {
    this.layer = h('div', { class: 'ch-ink', 'aria-hidden': 'true' });
    for (const name of ['hl', 'pen', 'laser']) {
      this.cv[name] = h('canvas', { class: `ch-ink-${name}` });
      // desynchronized(저지연)는 쓰지 않는다: 윈도 크롬·엣지·웨일은 이 캔버스를 투명도를 무시하는 덧씌움층으로 올려
      // 슬라이드를 가린다(2026-10 윈도 데스크톱·학교 노트북에서 장이 어두운 바탕만 보이고 판서만 남았다).
      this.ctx[name] = this.cv[name].getContext('2d');
      this.layer.append(this.cv[name]);
    }
    Stage.deck.append(this.layer);
    // 그리는 중인 펜 획만 따로 그리는 화면 맨 위 캔버스. 확대(transform)된 무대 안 캔버스는 슬라이드와
    // 함께 다시 합성돼야 화면에 오르지만, 바깥 캔버스는 그 캔버스만 다시 그려 빨리 오른다.
    // 손을 떼면 획을 무대 판서층에 옮기고 이 캔버스는 비운다. desynchronized는 위 이유로 쓰지 않는다.
    this.live = h('canvas', { class: 'ch-ink-live', 'aria-hidden': 'true' });
    this.lctx = this.live.getContext('2d');
    document.body.append(this.live);
    const d = Stage.deck;
    // pointerrawupdate: 화면 갱신 주기에 맞춰 모아 보내는 pointermove보다 먼저, 입력이 들어오는 즉시 온다.
    // 액자(iframe) 안에서는 쓰지 않는다: 크롬은 이 이벤트 좌표를 액자가 아닌 바깥 창 기준으로 줘서
    // 점 하나를 찍어도 엉뚱한 곳으로 선이 튄다(사이트 체험 덱, 실시간 수업 체험).
    if ('onpointerrawupdate' in window && window.self === window.top) d.addEventListener('pointerrawupdate', (e) => this.raw(e), true);
    d.addEventListener('pointerdown', (e) => this.down(e), true);
    d.addEventListener('pointermove', (e) => this.move(e), true);
    // 덱 밖에서 손을 떼도 획이 끝나도록 창에서 듣는다
    window.addEventListener('pointerup', (e) => this.up(e), true);
    window.addEventListener('pointercancel', (e) => this.up(e), true);
    // 펜을 든 채로 링크·그림을 끌면 브라우저 끌어 놓기가 포인터를 가로채 획이 끊긴다
    d.addEventListener('dragstart', (e) => {
      if (Tools.current !== 'hand' && !(e.target.closest && e.target.closest(ALWAYS_LIVE))) e.preventDefault();
    }, true);
    d.addEventListener('click', (e) => {
      if (!this.suppressClick && performance.now() >= this.noClickUntil) return;
      this.suppressClick = false;
      this.noClickUntil = 0;
      e.preventDefault();
      e.stopPropagation();
    }, true);
    on('resize', () => this.resize());
    on('show', (slide) => { if (!Nav.override) this.setPage({ kind: 'slide', key: slide.dataset.key }); });
    on('session', () => { this.cancelGesture(); this.redraw(); });
    this.resize();
    this.setPage({ kind: 'slide', key: Stage.slides[Nav.state.slide].dataset.key });
  },

  resize() {
    const dpr = INK_DPR();
    this.live.width = Math.max(1, Math.round(window.innerWidth * dpr));
    this.live.height = Math.max(1, Math.round(window.innerHeight * dpr));
    // 판서층은 무대(화면) 크기 그대로다. 긴 종이·확대 중에는 화면 밀도를 낮춰(16-paper) 다시 그리는 양을 줄인다.
    const ratio = Stage.scale * (Paper.active ? Math.min(dpr, PAPER_DPR) : dpr);
    this.ratio = ratio;
    for (const name of ['hl', 'pen', 'laser']) {
      this.cv[name].width = Math.max(1, Math.round(STAGE_W * ratio));
      this.cv[name].height = Math.max(1, Math.round(STAGE_H * ratio));
    }
    this.redraw();
  },

  // 판서층 캔버스에 지금 보기(종이 좌표 → 캔버스 픽셀)를 건다
  viewTransform(name) {
    const v = Paper.view;
    const k = (this.ratio || Stage.scale) * v.z;
    this.ctx[name].setTransform(k, 0, 0, k, -v.x * k, -v.y * k);
  },

  // 캔버스 전체를 비운다(보기 변환과 상관없이)
  wipe(name) {
    if (name === 'laser') this.cv.laser.classList.add('is-empty');   // 빈 레이저층은 숨겨 합성하지 않는다
    const c = this.ctx[name];
    c.setTransform(1, 0, 0, 1, 0, 0);
    c.clearRect(0, 0, this.cv[name].width, this.cv[name].height);
    this.viewTransform(name);
  },

  get page() {
    const doc = this.mirror || Session.doc;
    return this.ref && doc ? InkModel.page(doc, this.ref) : null;
  },

  setPage(ref) {
    this.cancelGesture();
    // 다른 장·칠판 쪽으로 옮겼다면 앞 쪽 글씨를 이어 쓰는 중이 아니다: 새 쪽의 첫 톡은 누름으로 받는다
    const r = this.ref;
    if (!r || r.kind !== ref.kind || r.key !== ref.key || r.index !== ref.index) this.lastUp = -1e9;
    this.ref = ref;
    Paper.sync(ref);   // 그 쪽의 종이 크기와 보던 곳(다시 그리기도 한다)
    emit('ink-dirty');   // 실시간 수업: 학생 화면의 판서 쪽을 맞춘다
  },

  cancelGesture() {
    const g = this.gesture;
    this.gesture = null;
    // 지우개는 입력 도중 원래 배열을 바꾼다. 중간에 장·반을 바꾸면 되돌려 취소한다.
    if (g) {
      for (let i = g.removed.length - 1; i >= 0; i--) {
        const removed = g.removed[i];
        g.page.splice(removed.i, 0, removed.s);
      }
      // 입력 중 지연 저장이 실행됐어도 취소하여 복구한 문서를 다시 저장한다.
      if (g.removed.length && Session.doc === g.doc) Session.changed();
      try { Stage.deck.releasePointerCapture(g.id); } catch (err) { /* 합성 이벤트 */ }
    }
    this.suppressClick = false;
    if (this.live) this.clearLive();
    if (this.laserRAF) cancelAnimationFrame(this.laserRAF);
    this.laserRAF = 0;
    this.laser = [];
    this.laserHead = null;
    this.wipe('laser');
    if (g) emit('ink-dirty');
  },

  redraw() {
    this.wipe('hl');
    this.wipe('pen');
    this.viewTransform('laser');
    const page = this.page;
    if (page) {
      // 보이는 곳에 걸친 획만 그린다(긴 종이에 획이 수천 개여도). 줄여 볼 때는 점을 건너뛰어 간단히 그린다.
      const [x0, y0, x1, y1] = Paper.visible();
      const skip = Math.max(1, Math.floor(0.5 / Paper.view.z));
      for (const s of page) {
        const b = this.box(s);
        const r = s.w / 2;
        if (b[2] + r < x0 || b[0] - r > x1 || b[3] + r < y0 || b[1] - r > y1) continue;
        this.drawStrokeOn(this.ctx[s.t === 'hl' ? 'hl' : 'pen'], s, skip);
      }
    }
    Paper.painted();
  },

  // 획의 경계 상자(점 수가 바뀌면 다시 잰다: 실시간 학생 화면은 쓰는 중인 획을 받는다)
  boxes: new WeakMap(),
  box(s) {
    const c = this.boxes.get(s);
    if (c && c.n === s.p.length) return c.b;
    const b = InkGeom.bbox(s.p);
    this.boxes.set(s, { n: s.p.length, b });
    return b;
  },

  drawStrokeOn(ctx, s, skip) {
    let p = s.p;
    if (skip > 1 && p.length > 8) {
      const q = [];
      for (let i = 0; i < p.length; i += 2 * skip) q.push(p[i], p[i + 1]);
      if (q[q.length - 2] !== p[p.length - 2] || q[q.length - 1] !== p[p.length - 1]) q.push(p[p.length - 2], p[p.length - 1]);
      p = q;
    }
    ctx.strokeStyle = s.c;
    ctx.fillStyle = s.c;
    ctx.lineWidth = s.w;
    ctx.lineCap = 'round';
    ctx.lineJoin = 'round';
    ctx.beginPath();
    if (p.length === 2) {
      ctx.arc(p[0], p[1], s.w / 2, 0, Math.PI * 2);
      ctx.fill();
      return;
    }
    ctx.moveTo(p[0], p[1]);
    for (let i = 2; i < p.length - 2; i += 2) {
      ctx.quadraticCurveTo(p[i], p[i + 1], (p[i] + p[i + 2]) / 2, (p[i + 1] + p[i + 3]) / 2);
    }
    ctx.lineTo(p[p.length - 2], p[p.length - 1]);
    ctx.stroke();
  },

  // 닿은 면이 넓은 터치(손등·손바닥)인가. 닿은 크기를 알려 주지 않는 칠판은 늘 1×1이라 걸리지 않는다.
  isPalm(e) {
    return this.palmErase && e.pointerType === 'touch' && Math.max(e.width || 0, e.height || 0) >= (this.palmSize || PALM_DEFAULT);
  },

  // 손등 지우개가 꺼져 있을 때, 손가락보다 훨씬 넓게 닿은 터치(옷자락·손바닥)는 무시한다.
  // 닿은 크기를 알려 주지 않는 칠판은 늘 1×1이라 걸리지 않는다.
  isBroad(e) {
    return !this.palmErase && Tools.current !== 'hand' && e.pointerType === 'touch'
      && Math.max(e.width || 0, e.height || 0) >= Math.max(36, (this.palmSize || PALM_DEFAULT) * 2);
  },

  toolFor(e) {
    if (Tools.current === 'hand') return null;
    if (e.pointerType === 'pen' && (e.buttons & 32)) return 'eraser';   // 펜 뒤쪽 지우개
    if (this.isPalm(e)) return 'eraser';
    return Tools.current;
  },

  // 판서 도구일 때 슬라이더는 꺼 두고(CSS) 손잡이 근처를 잡았을 때만 엔진이 움직인다.
  // 그래야 슬라이더 위를 지나가는 획이 값을 바꾸지 않는다.
  // under: 포인터 아래 요소. 슬라이더는 눌리지 않으니 그 부모가 잡힌다: 그 요소가 감싼 슬라이더만 본다(위에 겹친 단추는 제외).
  rangeAt(x, y, under) {
    if (Nav.override || !under) return null;
    for (const r of qsa('input[type="range"]', Stage.slides[Nav.state.slide])) {
      const b = r.getBoundingClientRect();
      if (!r.disabled && under.contains(r) && b.width && x >= b.left && x <= b.right && y >= b.top - 6 && y <= b.bottom + 6) return r;
    }
    return null;
  },

  rangeSpec(r) {
    const b = r.getBoundingClientRect();
    const min = r.min === '' ? 0 : Number(r.min);
    const max = r.max === '' ? 100 : Number(r.max);
    const k = Math.min(b.height, b.width);                // 손잡이 폭 어림
    return { b, min, max, k };
  },

  nearThumb(r, x) {
    const { b, min, max, k } = this.rangeSpec(r);
    const f = max > min ? (Number(r.value) - min) / (max - min) : 0;
    return Math.abs(x - (b.left + k / 2 + f * (b.width - k))) <= Math.max(28, k);
  },

  slideTo(r, x) {
    const { b, min, max, k } = this.rangeSpec(r);
    const step = r.step === 'any' ? 0 : (Number(r.step) || 1);
    let v = min + clamp((x - b.left - k / 2) / Math.max(1, b.width - k), 0, 1) * (max - min);
    if (step) v = min + Math.round((v - min) / step) * step;
    const next = String(+clamp(v, min, max).toFixed(10));
    if (r.value === next) return;
    r.value = next;
    r.dispatchEvent(new Event('input', { bubbles: true }));
  },

  down(e) {
    if (e.pointerType === 'mouse' && e.button !== 0) return;
    if (this.isBroad(e)) {                                // 옷자락·손바닥처럼 넓게 닿은 터치: 판서도 지우개도 하지 않는다
      e.preventDefault();
      e.stopPropagation();
      this.noClickUntil = performance.now() + 600;
      return;
    }
    if (this.gesture && e.pointerType === 'touch' && e.isPrimary && this.gesture.ptype === 'touch' && e.pointerId !== this.gesture.id) {
      // 앞 터치의 「뗌」 신호를 칠판이 빠뜨렸다: 그 획(지우개)을 끝내고 새 손가락으로 시작한다
      this.up({ pointerId: this.gesture.id, pointerType: 'touch', stopPropagation() {}, preventDefault() {} });
    }
    if (this.gesture) {
      if (e.pointerId !== this.gesture.id) {              // 두 번째 손가락·손바닥은 무시
        e.preventDefault();
        e.stopPropagation();
        return;
      }
      this.up(e);                                         // 같은 포인터가 다시 눌렸다: 놓친 pointerup 대신 지금 끝낸다
    }
    this.suppressClick = false;
    const tool = this.toolFor(e);
    if (!tool || !this.page) return;
    const target = e.target && e.target.closest ? e.target : null;
    const writing = performance.now() - this.lastUp < WRITING_MS;
    if (!writing && target && target.closest(ALWAYS_LIVE)) return;   // 입력칸은 조작(쓰는 중이면 판서)
    const range = !writing && tool !== 'eraser' ? this.rangeAt(e.clientX, e.clientY, target) : null;
    if (range && this.nearThumb(range, e.clientX)) {      // 슬라이더 손잡이를 잡았다: 판서 대신 슬라이더
      e.preventDefault();
      e.stopPropagation();
      this.gesture = { id: e.pointerId, range, started: true, removed: [], page: this.page, doc: Session.doc };
      try { Stage.deck.setPointerCapture(e.pointerId); } catch (err) { /* 합성 이벤트 */ }
      this.slideTo(range, e.clientX);
      return;
    }
    // 무대 위치는 획 하나 동안 그대로다: 처음 한 번만 잰다. 표본마다 getBoundingClientRect를 부르면
    // 움직이는 그림·애니메이션이 있는 슬라이드에서 매번 배치 계산을 다시 해 입력이 밀린다.
    const rect = Stage.deck.getBoundingClientRect();
    const view = Object.assign({}, Paper.view);   // 획 하나 동안 보기도 그대로다(옮기기·확대는 획을 끝내거나 취소한 뒤)
    const [x, y] = this.at(rect, e, view);
    this.gesture = { id: e.pointerId, ptype: e.pointerType, tool, rect, view, t0: performance.now(), x0: x, y0: y, started: false, stroke: null, removed: [], page: this.page, doc: Session.doc };
    // 누를 수 있는 요소 위면 끌 때까지 기다린다. 쓰는 중이면 바로 판서.
    if (writing || !(target && target.closest(TAPPABLE))) this.begin(e);
  },

  begin(e) {
    const g = this.gesture;
    g.started = true;
    e.preventDefault();
    e.stopPropagation();                                  // 아래 요소(카드 끌기·수업 스크립트)가 판서 입력을 받지 않게
    this.suppressClick = true;                            // 판서가 된 누름 뒤의 클릭은 늘 취소
    try { Stage.deck.setPointerCapture(g.id); } catch (err) { /* 합성 이벤트에는 캡처가 없다 */ }
    const start = [InkGeom.round(g.x0), InkGeom.round(g.y0)];
    if (g.tool === 'pen') {
      g.stroke = { t: 'pen', c: Tools.penColor, w: Tools.penWidth, p: start };
      // 종이 좌표 → 화면 실제 픽셀: 그리는 동안 무대·보기가 움직이지 않으니 시작할 때 한 번 잰다
      const r = g.rect;
      const v = g.view;
      const dpr = INK_DPR();
      const s = r.width / STAGE_W;
      const k = s * v.z * dpr;
      g.live = true;
      const c = this.lctx;
      c.setTransform(k, 0, 0, k, (r.left - v.x * v.z * s) * dpr, (r.top - v.y * v.z * s) * dpr);
      c.strokeStyle = g.stroke.c;
      c.fillStyle = g.stroke.c;
      c.lineWidth = g.stroke.w;
      c.lineCap = 'round';
      c.lineJoin = 'round';
      c.beginPath();
      c.arc(start[0], start[1], g.stroke.w / 2, 0, Math.PI * 2);
      c.fill();
    }
    else if (g.tool === 'hl') g.stroke = { t: 'hl', c: Tools.hlColor, w: Tools.hlWidth, p: start };
    this.extend(g.x0, g.y0);
    if (g.stroke) emit('ink-dirty');
  },

  move(e) {
    const g = this.gesture;
    if (!g || e.pointerId !== g.id) return;
    if (g.range) {
      e.preventDefault();
      e.stopPropagation();
      this.slideTo(g.range, e.clientX);
      return;
    }
    if (!g.started) {
      const [x, y] = this.at(g.rect, e, g.view);
      if (Math.hypot(x - g.x0, y - g.y0) * g.view.z < DRAG_PX) return;
      this.begin(e);                                      // 끌었으니 판서, 뒤따르는 클릭은 취소
    }
    e.preventDefault();
    e.stopPropagation();
    // 칠판 터치 틀은 처음엔 작게 알리다 문지르면 넓게 알리기도 한다: 획 도중 넓어지면 지우개로 바꾼다
    if (g.stroke && this.isPalm(e)) {
      g.tool = 'eraser';
      g.stroke = null;
      g.live = null;
      this.clearLive();                                   // 그리던 선을 걷어 낸다
      emit('ink-dirty');
    }
    if (g.raw && g.live) return;                          // 펜 획은 pointerrawupdate가 이미 그렸다
    this.feed(e);
  },

  // pointerrawupdate: 펜 획만 받아 바로 그린다
  raw(e) {
    const g = this.gesture;
    if (!g || !g.started || !g.live || e.pointerId !== g.id) return;
    g.raw = true;
    this.feed(e);
  },

  // 화면 좌표 → 종이 좌표(무대 좌표를 보기 v로 옮긴다)
  at(r, e, v) { return Paper.toPaper((e.clientX - r.left) * STAGE_W / r.width, (e.clientY - r.top) * STAGE_H / r.height, v); },

  feed(e) {
    const g = this.gesture;
    const list = e.getCoalescedEvents && e.getCoalescedEvents().length ? e.getCoalescedEvents() : [e];
    for (const ev of list) {
      const [x, y] = this.at(g.rect, ev, g.view);
      this.extend(x, y);
    }
  },

  clearLive() {
    this.lctx.setTransform(1, 0, 0, 1, 0, 0);
    this.lctx.clearRect(0, 0, this.live.width, this.live.height);
  },

  extend(x, y) {
    const g = this.gesture;
    if (g.stroke) {
      const p = g.stroke.p;
      if (!InkGeom.keep(p, x, y, 0.8)) return;
      // 펜은 맨 위 저지연 캔버스에 새 마디만 그린다(지우고 다시 그리지 않는다), 형광펜은 판서층에
      const ctx = g.live ? this.lctx : this.ctx[g.stroke.t === 'hl' ? 'hl' : 'pen'];
      ctx.strokeStyle = g.stroke.c;
      ctx.lineWidth = g.stroke.w;
      ctx.lineCap = 'round';
      ctx.lineJoin = 'round';
      ctx.beginPath();
      ctx.moveTo(p[p.length - 2], p[p.length - 1]);
      ctx.lineTo(x, y);
      ctx.stroke();
      p.push(InkGeom.round(x), InkGeom.round(y));
      Paper.reach(x, y);                                  // 종이 끝 가까이면 한 화면 늘린다
      emit('ink-dirty');
    } else if (g.tool === 'eraser') {
      // 빠르게 문질러 표본 사이가 벌어져도 빠짐없이 지우도록 반지름의 절반 간격으로 채운다.
      // 지우개는 화면에서 늘 같은 크기: 종이 좌표로는 배율로 나눈다.
      const R = ERASER_R / g.view.z;
      const [x0, y0] = g.last || [x, y];
      const n = Math.max(1, Math.ceil(Math.hypot(x - x0, y - y0) / (R / 2)));
      const before = g.removed.length;
      for (let i = 1; i <= n; i++) g.removed.push(...InkModel.eraseAt(g.page, x0 + ((x - x0) * i) / n, y0 + ((y - y0) * i) / n, R));
      if (g.removed.length > before) { this.redraw(); emit('ink-dirty'); }
      g.last = [x, y];
      this.ring(x, y);
    } else if (g.tool === 'laser') {
      this.laser.push({ x, y, t: performance.now() });
      this.laserHead = { x, y };                          // 누르고 있는 동안은 멈춰 있어도 점이 보인다
      this.animateLaser();
    }
  },

  up(e) {
    const g = this.gesture;
    if (!g || e.pointerId !== g.id) return;
    this.gesture = null;
    if (g.range) {
      e.stopPropagation();
      g.range.dispatchEvent(new Event('change', { bubbles: true }));
      this.noClickUntil = performance.now() + 400;
      return;
    }
    if (!g.started) return;                               // 톡 누름: 클릭을 그대로 보낸다
    e.stopPropagation();
    this.lastUp = performance.now();
    // 마우스 클릭은 같은 차례에 오고, 터치·펜 클릭은 조금 늦게 온다. 그 사이 클릭만 막고,
    // 클릭이 안 오면(취소, 덱 밖에서 뗌) 다음 클릭을 막지 않게 풀어 둔다.
    if (e.pointerType === 'mouse') setTimeout(() => { this.suppressClick = false; });
    else { this.suppressClick = false; this.noClickUntil = this.lastUp + 400; }
    if (g.stroke) {
      InkModel.add(Session.hist, this.page, g.stroke);
      this.redraw();
      Session.changed();
      emit('ink-dirty');
      // 무대 판서층이 화면에 오른 다음(두 번째 프레임) 비운다: 바로 비우면 한 프레임 깜빡인다.
      // 그사이 새 획이 시작됐으면 그 획이 끝날 때 함께 비운다(지난 획은 이미 판서층에도 있다).
      if (g.live) requestAnimationFrame(() => requestAnimationFrame(() => { if (!(this.gesture && this.gesture.live)) this.clearLive(); }));
    } else if (g.tool === 'eraser') {
      InkModel.commitErase(Session.hist, this.page, g.removed);
      if (!this.laser.length) this.wipe('laser');
      if (g.removed.length) Session.changed();
    } else if (g.tool === 'laser') {
      this.laserHead = null;                              // 점은 떼면 사라지고 꼬리는 1초에 걸쳐 옅어진다
      this.animateLaser();
    }
  },

  // 지우개 위치를 점선 원으로 보여 준다(레이저층 사용).
  ring(x, y) {
    if (this.laser.length) return;
    const c = this.ctx.laser;
    const z = Paper.view.z;
    this.wipe('laser');
    this.cv.laser.classList.remove('is-empty');
    c.save();
    c.lineWidth = 1.5 / z;
    c.setLineDash([4 / z, 4 / z]);
    // 흰 점선과 어두운 점선을 엇갈려 그려 흰 화면과 초록 칠판 어디서나 보인다
    for (const [color, offset] of [['rgba(255, 255, 255, .85)', 4], ['rgba(31, 35, 40, .75)', 0]]) {
      c.strokeStyle = color;
      c.lineDashOffset = offset / z;
      c.beginPath();
      c.arc(x, y, ERASER_R / z, 0, Math.PI * 2);
      c.stroke();
    }
    c.restore();
  },

  animateLaser() {
    if (this.laserRAF) return;
    const tick = () => {
      const now = performance.now();
      this.laser = this.laser.filter((pt) => now - pt.t < 1000);
      const c = this.ctx.laser;
      this.wipe('laser');
      if (this.laser.length || this.laserHead) this.cv.laser.classList.remove('is-empty');
      c.lineCap = 'round';
      c.lineJoin = 'round';
      c.lineWidth = 6;
      for (let i = 1; i < this.laser.length; i++) {
        const a = this.laser[i - 1];
        const b = this.laser[i];
        if (b.t - a.t > 120) continue;                    // 시간 간격이 크면 다른 레이저 획
        c.strokeStyle = `rgba(255, 45, 45, ${Math.max(0, 1 - (now - b.t) / 1000)})`;
        c.beginPath();
        c.moveTo(a.x, a.y);
        c.lineTo(b.x, b.y);
        c.stroke();
      }
      const head = this.laserHead;
      if (head) {
        c.fillStyle = 'rgba(255, 45, 45, .28)';
        c.beginPath();
        c.arc(head.x, head.y, 16, 0, Math.PI * 2);
        c.fill();
        c.fillStyle = 'rgb(255, 45, 45)';
        c.beginPath();
        c.arc(head.x, head.y, 8, 0, Math.PI * 2);
        c.fill();
      }
      this.laserRAF = this.laser.length || head ? requestAnimationFrame(tick) : 0;
    };
    this.laserRAF = requestAnimationFrame(tick);
  },

  // 칠판이 「뗌」 신호를 빠뜨려 지우개가 끝나지 않은 채 남았으면, 버리지 말고 지금 끝내 기록에 넣는다.
  // (취소하면 지운 획이 조용히 돌아오고, 이어 부른 되돌리기가 앞 획 하나를 더 지운다)
  settle() {
    const g = this.gesture;
    if (g && g.started && !g.range && g.tool === 'eraser') {   // 미완성 펜 흔적은 예전처럼 버린다
      this.up({ pointerId: g.id, pointerType: g.ptype || 'touch', stopPropagation() {}, preventDefault() {} });
    }
  },

  undo() {
    this.settle();
    this.cancelGesture();
    const p = this.page;
    const changed = !!p && InkModel.undo(Session.hist, p);
    this.redraw();
    if (!changed) return false;
    Session.changed();
    emit('ink-dirty');
    return true;
  },

  clear() {
    this.settle();
    this.cancelGesture();
    const p = this.page;
    const changed = !!p && InkModel.clear(Session.hist, p);
    this.redraw();
    if (!changed) return false;
    Session.changed();
    emit('ink-dirty');
    return true;
  },
};

/* ---- 25-board.js ---- */
// 칠판 모드: 슬라이드와 단계는 그대로 두고, 반별 칠판 쪽으로 판서·넘기기 대상을 바꾼다.
const BOARD_LABELS = { white: '흰색', grid: '모눈', lines: '줄', green: '초록 칠판', coord: '좌표평면' };

const Board = {
  active: false,
  el: null,
  label: null,
  toggleBtn: null,   // 슬라이드·칠판 두 칸 묶음
  slidesBtn: null,
  boardBtn: null,

  init() {
    this.label = h('div', { class: 'ch-board-label', role: 'status', 'aria-live': 'polite', 'data-no-keep': '' });   // 엔진 글: 어절 보정 안 함
    this.el = h('div', { class: 'ch-board', 'data-bg': 'white', 'aria-label': '칠판', hidden: true }, this.label);
    Stage.deck.append(this.el);
    // 지금 보는 쪽에 불이 들어오는 두 칸 전환(누르면 그쪽으로 간다). 한 단추가 글자를 바꾸면 지금 상태인지 갈 곳인지 헷갈린다.
    this.slidesBtn = Toolbar.btn('slides', '슬라이드', () => this.close(), { 'aria-pressed': 'true' });
    this.boardBtn = Toolbar.btn('board', '칠판', () => this.open(), { 'aria-pressed': 'false' });
    this.toggleBtn = h('div', { class: 'ch-seg', role: 'group', 'aria-label': '슬라이드 · 칠판' }, this.slidesBtn, this.boardBtn);
    const add = Toolbar.btn('boardAdd', '칠판 추가', () => this.add());
    const del = Toolbar.btn('boardDel', '칠판 삭제', () => this.remove());
    const bg = Toolbar.btn('bg', '바탕', (e) => {
      if (this.active) Toolbar.togglePop(e.currentTarget, () => this.bgPanel());
    });
    for (const b of [add, del, bg]) b.classList.add('ch-board-only');
    Toolbar.slots.board.append(this.toggleBtn, add, del, bg);
    on('session', () => {
      Toolbar.closePop();
      if (this.active) this.render();
    });
    on('key', (e) => {
      if (e.ctrlKey || e.metaKey || e.altKey || e.repeat || keyName(e) !== 'c') return;
      e.preventDefault();
      this.toggle();
    });
    this.setToggle();
    if (document.body.dataset.theme === 'chalk') this.setDark(true);   // 흰 펜, 밝게 겹치는 형광펜
  },

  get doc() { return Session.doc; },

  toggle() { if (this.active) this.close(); else this.open(); },

  open() {
    if (this.active || !Settings.enabled('board')) return;
    this.active = true;
    Nav.override = this;
    document.body.classList.add('ch-board-on');
    this.render();
    emit('board', true);
  },

  close() {
    if (!this.active) return;
    Toolbar.closePop();
    this.active = false;
    if (Nav.override === this) Nav.override = null;
    document.body.classList.remove('ch-board-on');
    this.el.hidden = true;
    this.setDark(document.body.dataset.theme === 'chalk');   // 칠판 테마의 슬라이드는 어둡다
    this.setToggle();
    Ink.setPage({ kind: 'slide', key: Stage.slides[Nav.state.slide].dataset.key });
    emit('board', false);
  },

  render() {
    if (!this.active) return;
    Toolbar.closePop();
    const doc = this.doc;
    doc.board = clamp(doc.board, 0, doc.boards.length - 1);
    const b = doc.boards[doc.board];
    this.el.hidden = false;
    this.el.dataset.bg = b.bg;
    this.label.textContent = `칠판 ${doc.board + 1} / ${doc.boards.length}`;
    this.setDark(b.bg === 'green');
    this.setToggle();
    // 새 반의 문서에서는 그 반의 번호를 쓰고, 미완성 획이 다른 쪽에 기록되지 않도록 취소한다.
    Ink.setPage({ kind: 'board', index: doc.board });
  },

  setDark(dark) {
    document.body.classList.toggle('ch-dark-page', dark);
    if (dark && Tools.penColor === PEN_COLORS[0]) {
      Tools.penColor = PEN_WHITE;
      emit('tool', Tools.current);
    } else if (!dark && Tools.penColor === PEN_WHITE) {
      Tools.penColor = PEN_COLORS[0];
      emit('tool', Tools.current);
    }
  },

  next() {
    if (!this.active || this.doc.board >= this.doc.boards.length - 1) return;
    this.doc.board += 1;
    this.render();
    Session.changed();
  },

  prev() {
    if (!this.active || this.doc.board <= 0) return;
    this.doc.board -= 1;
    this.render();
    Session.changed();
  },

  add() {
    if (!this.active) return;
    InkModel.addBoard(this.doc, this.doc.boards[this.doc.board].bg);
    this.render();
    Session.changed();
  },

  async remove() {
    if (!this.active) return;
    const b = this.doc.boards[this.doc.board];
    if (b.strokes.length && !await Ask.ask('이 칠판을 지울까요? 판서도 함께 사라져요.', { ok: '삭제' })) return;
    if (!this.active || this.doc.boards[this.doc.board] !== b) return;   // 묻는 사이 반·칠판이 바뀌었으면 그만둔다
    InkModel.deleteBoard(this.doc);
    this.render();
    Session.changed();
  },

  setBg(bg) {
    if (!this.active || !BOARD_BGS.includes(bg)) return;
    this.doc.boards[this.doc.board].bg = bg;
    this.render();
    Session.changed();
  },

  setToggle() {
    this.slidesBtn.setAttribute('aria-pressed', String(!this.active));
    this.boardBtn.setAttribute('aria-pressed', String(this.active));
    emit('board-mode', this.active);   // 양옆 HUD의 전환 단추도 맞춘다
  },

  bgPanel() {
    const cur = this.doc.boards[this.doc.board].bg;
    return h('div', { class: 'ch-pop-bg' }, h('h3', { text: '칠판 바탕' }),
      h('div', { class: 'ch-bg-list' }, ...BOARD_BGS.map((bg) => h('button', {
        type: 'button', class: 'ch-bg', 'data-bg': bg, 'aria-pressed': String(bg === cur),
        onclick: () => { this.setBg(bg); Toolbar.closePop(); },
      }, h('i', { 'aria-hidden': 'true' }), h('span', { text: BOARD_LABELS[bg] })))));
  },
};

/* ---- 30-toolbar.js ---- */
// 화면 양옆 가장자리: ‹ 이전, › 다음. 판서 도구는 화면에 떠 있는 단추 하나(HUD)에 모은다.
// 툴바(색·굵기, 되돌리기, 칠판(25-board가 채움), 반 메뉴, 설정·편집·점검·타이머·목차·전체 화면)는
// 화면 아래에 깔지 않고 떠 있는 도구판의 「더보기」 안에 둔다.
// 아이콘은 24×24 선 그림(직접 그린 단순 도형).
const ICONS = {
  prev: 'M15 18l-6-6 6-6',
  next: 'M9 18l6-6-6-6',
  hand: 'M5 3l13 7.5-5.5 1.5L10 18z',
  pen: 'M4 20l4.5-1L19 8.5 15.5 5 5 15.5zM13.5 7l3.5 3.5',
  hl: 'M4 21h8M7 17l-2 2M7 17l9.5-9.5 3 3L10 20zM14 5l5 5',
  eraser: 'M8 20h12M4.5 15.5l9-9 6 6-7.5 7.5H9z',
  laser: 'M12 9a3 3 0 1 1 0 6a3 3 0 1 1 0-6M12 2v3M12 19v3M2 12h3M19 12h3',
  style: 'M12 4a8 8 0 1 1 0 16a8 8 0 1 1 0-16',
  undo: 'M9 14L4 9l5-5M4 9h10.5a5.5 5.5 0 0 1 0 11H11',
  clear: 'M4 7h16M10 11v6M14 11v6M6 7l1 13h10l1-13M9 7V4h6v3',
  board: 'M3 4h18v12H3zM8 20l4-4 4 4',
  slides: 'M3 5h18v14H3zM7 9h10M7 13h6',
  boardAdd: 'M3 4h18v12H3zM12 7v6M9 10h6M8 20l4-4 4 4',
  boardDel: 'M3 4h18v12H3zM9.5 7.5l5 5M14.5 7.5l-5 5M8 20l4-4 4 4',
  bg: 'M3 3h18v18H3zM3 9h18M3 15h18M9 3v18M15 3v18',
  class: 'M9 5a3 3 0 1 1 0 6a3 3 0 1 1 0-6M3 20c0-3.3 2.7-5.5 6-5.5s6 2.2 6 5.5M16 5.5a3 3 0 0 1 0 5.5M18 14.5c2 .6 3 2.6 3 5.5',
  toc: 'M8 6h13M8 12h13M8 18h13M3.5 6h.01M3.5 12h.01M3.5 18h.01',
  more: 'M5 12h.01M12 12h.01M19 12h.01',
  full: 'M4 9V4h5M20 9V4h-5M4 15v5h5M20 15v5h-5',
  tools: 'M4 20l4.5-1L19 8.5 15.5 5 5 15.5z',
  gear: 'M12 9a3 3 0 1 1 0 6a3 3 0 1 1 0-6M12 2v3M12 19v3M4.9 4.9l2.1 2.1M17 17l2.1 2.1M2 12h3M19 12h3M4.9 19.1L7 17M17 7l2.1-2.1',
  zoom: 'M10.5 4a6.5 6.5 0 1 1 0 13a6.5 6.5 0 1 1 0-13M15.5 15.5L21 21M10.5 7.5v6M7.5 10.5h6',
  check: 'M5 12.5l4.5 4.5L19 7',
  edit: 'M12 20h9M16.5 3.5a2.1 2.1 0 0 1 3 3L7 19l-4 1 1-4z',
  timer: 'M10 2h4M12 2v2M12 4a9 9 0 1 1 0 18a9 9 0 1 1 0-18M12 9v4l3 2',
  fold: 'M6 9l6 6 6-6',
  unfold: 'M6 15l6-6 6 6',
};

function icon(name) {
  const svg = document.createElementNS(SVG_NS, 'svg');
  svg.setAttribute('viewBox', '0 0 24 24');
  svg.setAttribute('aria-hidden', 'true');
  svg.setAttribute('class', `ch-icon ch-icon-${name}`);
  const path = document.createElementNS(SVG_NS, 'path');
  path.setAttribute('d', ICONS[name] || '');
  svg.append(path);
  return svg;
}

// 텍스트 파일 내려받기(판서 백업, M2의 저장 기능에서도 쓴다).
function saveText(filename, text, type) {
  const url = URL.createObjectURL(new Blob([text], { type: type || 'text/plain;charset=utf-8' }));
  const a = h('a', { href: url, download: filename.replace(/[\\/:*?"<>|]+/g, '-') });
  document.body.append(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

const HUD_HOME = { x: 0.03, y: 0.8 };   // 떠 있는 판서 도구 단추의 처음 자리(화면 비율): 왼쪽 아래
const TOOL_LIST = [['hand', '손'], ['pen', '펜'], ['hl', '형광펜'], ['eraser', '지우개'], ['laser', '레이저']];

const Toolbar = {
  el: null,
  slots: {},
  pop: null,
  popAnchor: null,
  styleBtn: null,
  huds: {},
  edges: {},
  moreBtn: null,
  classBtn: null,
  noticeEl: null,
  noticeTimer: 0,
  prefs: { hud: { ...HUD_HOME } },
  // 'float': 떠 있는 판서 도구 단추(기본). 'bottom': 화면 아래에 늘 펼쳐진 툴바(<html data-toolbar="bottom">)
  dock: 'float',
  folded: false,
  foldBtn: null,
  sizeBtn: null,

  async init() {
    const saved = await Store.get('toolbar');
    if (saved && typeof saved === 'object') {
      // 예전 저장(양옆 HUD 둘, 아래 툴바 위치)은 버리고 떠 있는 단추 자리만 읽는다
      const p = saved.float;
      if (p && [p.x, p.y].every((v) => typeof v === 'number' && v >= 0 && v <= 1)) this.prefs.hud = { x: p.x, y: p.y };
      if (PEN_COLORS.includes(saved.penColor)) Tools.penColor = saved.penColor;
      const inRange = (v, [lo, hi]) => typeof v === 'number' && Number.isFinite(v) && v >= lo && v <= hi;
      // 2.10에서 기본 굵기를 가늘게 바꿨다: 예전 단추 굵기(3·6·12, 형광 16·24·40)로 저장된 값은 새 단추 굵기로 한 번 옮긴다
      const old = saved.wv !== 2;
      const penOld = { 3: 2, 6: 4, 12: 8 };
      const hlOld = { 16: 12, 24: 18, 40: 30 };
      if (inRange(saved.penWidth, PEN_RANGE)) Tools.penWidth = old && penOld[saved.penWidth] ? penOld[saved.penWidth] : Math.round(saved.penWidth);   // 굵기 슬라이더로 고른 값도 받는다
      if (inRange(saved.hlWidth, HL_RANGE)) Tools.hlWidth = old && hlOld[saved.hlWidth] ? hlOld[saved.hlWidth] : Math.round(saved.hlWidth);
      if (HL_COLORS.includes(saved.hlColor)) Tools.hlColor = saved.hlColor;
      this.prefs.folded = saved.folded === true;             // 아래 툴바를 접어 두었나
      this.prefs.paperFolded = saved.paperFolded === true;   // 위 확대·이동 바를 접어 두었나(16-paper)
    }
    this.dock = document.documentElement.dataset.toolbar === 'bottom' ? 'bottom' : 'float';
    const bottom = this.dock === 'bottom';
    this.el = h('div', { class: 'ch-toolbar', role: 'toolbar', 'aria-label': '수업 도구', 'data-dock': this.dock, hidden: !bottom });
    for (const name of ['nav', 'tools', 'style', 'edit', 'board', 'class', 'misc', 'dock']) {
      this.slots[name] = h('div', { class: `ch-tb-group ch-tb-${name}` });
      this.el.append(this.slots[name]);
    }
    this.build();
    this.el.addEventListener('keydown', (e) => this.buttonKeys(e));
    // 더보기에서 바로 일을 하는 단추(칠판 추가, 전체 화면, 목차…)를 누르면 도구판을 닫아 화면을 비운다.
    // 팝오버를 여는 단추(색, 바탕, 반, 타이머, 설정)는 팝오버에서 고른 뒤 닫힌다(closePop).
    this.el.addEventListener('click', (e) => {
      const b = e.target.closest('.ch-tb-btn');
      if (!b || (this.pop && this.popAnchor === b)) return;
      for (const hud of Object.values(this.huds)) if (hud.contains(b)) this.setHud(hud, false);
    });
    on('tool', () => this.sync());
    on('session', () => this.sync());
    // 반을 바꾸면(목록에서 고르기, 지금 반 삭제) 어느 반 판서인지 화면에 잠깐 알린다
    let shownClass = Session.current;
    on('session', () => {
      if (Session.current === shownClass) return;
      shownClass = Session.current;
      this.notice(h('b', { text: Session.current }), ' 판서로 바꿨어요');
    });
    on('key', (e) => this.onKey(e));
    on('panels-close', () => this.closePop());
    document.addEventListener('pointerdown', (e) => {
      const t = e.target.closest ? e.target : document.body;
      const inPop = this.pop && this.pop.contains(t);
      for (const hud of Object.values(this.huds)) {
        if (hud.classList.contains('is-open') && !hud.contains(t) && !inPop) this.setHud(hud, false);
      }
      if (!this.pop || inPop || (this.popAnchor && this.popAnchor.contains(t))) return;
      this.closePop(Object.values(this.huds).some((hud) => hud.contains(t)));   // 도구판 안을 눌렀으면 도구판은 둔다
      if (!t.closest(UI_CONTROLS)) swallowTap(e);   // 창 닫으려고 누른 것이 판서·클릭이 되지 않게
    }, true);
    this.buildEdges();
    if (bottom) this.buildBottom();
    else this.buildHud();
    this.applyDock();
    // <html data-tool="pen">: 전자칠판처럼 펜을 든 채로 시작(한 손가락·펜은 쓰기, 두 손가락은 옮기기, 손바닥은 지우기)
    Tools.set(document.documentElement.dataset.tool === 'pen' ? 'pen' : 'hand');
  },

  btn(name, label, onclick, attrs) {
    const b = h('button', Object.assign({ type: 'button', class: 'ch-tb-btn', 'data-name': name, title: label, 'aria-label': label }, attrs || {}),
      icon(name), h('span', { text: label }));
    b.addEventListener('click', (e) => { onclick(e); b.blur(); });
    return b;
  },

  // 화면 가운데에 2초쯤 떴다가 사라지는 알림
  notice(...kids) {
    if (!this.noticeEl) {
      this.noticeEl = h('div', { class: 'ch-notice', role: 'status', 'aria-live': 'polite' });
      document.body.append(this.noticeEl);
    }
    const el = this.noticeEl;
    el.replaceChildren(...kids);
    el.classList.add('is-on');
    clearTimeout(this.noticeTimer);
    this.noticeTimer = setTimeout(() => el.classList.remove('is-on'), 2000);
  },

  menuItem(label, onclick) { return h('button', { type: 'button', class: 'ch-menu-item', text: label, onclick }); },

  // 버튼의 기본 Enter·Space 클릭은 유지하고, 장 넘기기 단축키까지 전달하지 않는다.
  buttonKeys(e) {
    if (e.key === 'Enter' || e.key === ' ') e.stopPropagation();
  },

  build() {
    const S = this.slots;
    for (const [tool, label] of TOOL_LIST) {
      S.tools.append(this.btn(tool, label, () => Tools.set(tool), { 'data-tool': tool, 'aria-pressed': 'false' }));
    }
    this.styleBtn = this.btn('style', '색', (e) => this.togglePop(e.currentTarget, () => this.stylePanel()));
    S.style.append(this.styleBtn);
    S.edit.append(
      this.btn('undo', '되돌리기', () => Ink.undo()),
      // 묻지 않고 지운다: 되돌리기 한 번이면 모두 돌아온다(기본 확인창은 칠판에서 막혀 먹통이 되곤 했다)
      this.btn('clear', '이 장 지우기', () => Ink.clear()),
    );
    this.classBtn = this.btn('class', '반', (e) => this.togglePop(e.currentTarget, () => this.classPanel()));
    S.class.append(this.classBtn);
    S.misc.append(
      this.btn('timer', '타이머', (e) => this.togglePop(e.currentTarget, () => PopTimer.panel())),
      this.btn('toc', '목차', () => Panels.toggle(Panels.toc)),
      this.btn('full', '전체 화면', () => Panels.fullscreen()),
    );
  },

  // 아래 툴바: 이전·다음, 판서 도구, 색과 굵기(바로 고르기), 되돌리기·지우기, 칠판, 반, 나머지 도구, 접기.
  // 칠판·설정·확대 단추는 그 모듈이 init에서 각 자리에 넣는다.
  buildBottom() {
    const S = this.slots;
    S.nav.append(this.btn('prev', '이전', () => Nav.prev()), this.btn('next', '다음', () => Nav.next()));
    // 이미 고른 펜·형광펜을 다시 누르면 색 고르기
    for (const b of qsa('[data-tool]', S.tools)) {
      b.addEventListener('click', (e) => {
        const t = b.dataset.tool;
        if (b.dataset.armed && (t === 'pen' || t === 'hl')) this.togglePop(e.currentTarget, () => this.stylePanel());
      }, true);
      b.addEventListener('pointerdown', () => { if (Tools.current === b.dataset.tool) b.dataset.armed = '1'; else delete b.dataset.armed; }, true);
    }
    // 굵기: 단추 하나(지금 굵기를 점으로). 누르면 가늘게·보통·굵게와 세밀 조정 슬라이더가 뜬다.
    this.sizeDot = h('i', { class: 'ch-tb-size-dot', 'aria-hidden': 'true' });
    this.sizeBtn = h('button', { type: 'button', class: 'ch-tb-btn', 'data-name': 'size', title: '굵기', 'aria-label': '굵기' },
      this.sizeDot, h('span', { text: '굵기' }));
    this.sizeBtn.addEventListener('click', (e) => { this.togglePop(e.currentTarget, () => this.sizePanel()); this.sizeBtn.blur(); });
    S.style.append(this.sizeBtn);
    this.foldBtn = this.btn('fold', '접기', () => this.setFolded(!this.folded), { 'aria-expanded': 'true' });
    S.dock.append(this.foldBtn);
    document.body.append(this.el);
    on('resize', () => this.reserve());
    // 단추가 늘어나면(칠판·설정·확대는 나중에 들어온다) 높이를 다시 잰다
    if ('ResizeObserver' in window) new ResizeObserver(() => this.reserve()).observe(this.el);
    this.reserve();   // 접기 전에 펼친 높이를 재 둔다(접어도 그 자리를 비워 둔다)
    if (this.prefs.folded) this.setFolded(true, true);
    // 전체 화면으로 바꾸면 늘 펼친 채로 시작한다(접어 둔 것을 잊고 도구를 못 찾지 않게)
    document.addEventListener('fullscreenchange', () => { if (document.fullscreenElement && this.folded) this.setFolded(false, true); });
  },

  // 접은 상태는 이 기기에 저장한다(다음 수업에서도 접힌 채로)
  // 굵기 슬라이더: 펜(1~40)이나, 형광펜을 들었을 때는 형광펜(8~60) 굵기를 한 칸씩 고른다. 옆에 미리보기 선과 숫자.
  // 굵기 창: 펜이면 가늘게·보통·굵게(3·6·12)와 1~40 슬라이더, 형광펜을 들었으면 16·24·40과 8~60 슬라이더
  sizePanel() {
    const hl = Tools.current === 'hl';
    const presets = hl ? [12, HL_WIDTH, 30] : PEN_WIDTHS;
    const [lo, hi] = hl ? HL_RANGE : PEN_RANGE;
    const setW = (v, save) => {
      if (hl) Tools.hlWidth = v;
      else {
        Tools.penWidth = v;
        if (Tools.current !== 'pen') Tools.set('pen');
      }
      if (save) this.savePrefs();
      this.sync();
    };
    this.sizePresets = presets.map((w, i) => h('button', {
      type: 'button', class: 'ch-width ch-size-preset', 'data-w': w, style: `--w:${Math.min(w, 24)}px`, 'aria-pressed': 'false',
      onclick: () => setW(w, true),
    }, h('span', { text: ['가늘게', '보통', '굵게'][i] })));
    this.sizeRange = h('input', { type: 'range', class: 'ch-size-range', min: lo, max: hi, step: 1, 'aria-label': '굵기 세밀 조정' });
    this.sizeOut = h('output', { class: 'ch-size-out' });
    this.sizeRange.addEventListener('input', () => setW(Number(this.sizeRange.value), false));
    this.sizeRange.addEventListener('change', () => this.savePrefs());
    const wrap = h('div', { class: 'ch-pop-size' },
      h('h3', { text: hl ? '형광펜 굵기' : '펜 굵기' }),
      h('div', { class: 'ch-size-presets' }, ...this.sizePresets),
      h('div', { class: 'ch-size-fine' }, h('span', { text: '세밀하게' }), this.sizeRange, this.sizeOut));
    setTimeout(() => this.syncSize());
    return wrap;
  },

  syncSize() {
    const hl = Tools.current === 'hl';
    const v = hl ? Tools.hlWidth : Tools.penWidth;
    if (this.sizeDot) {
      this.sizeDot.style.setProperty('--w', `${Math.min(v, 24)}px`);
      this.sizeDot.style.setProperty('--c', hl ? Tools.hlColor : Tools.penColor);
    }
    if (!this.sizeRange || !this.sizeRange.isConnected) return;   // 굵기 창이 열려 있을 때만
    this.sizeRange.value = String(v);
    this.sizeOut.textContent = String(v);
    for (const b of this.sizePresets) b.setAttribute('aria-pressed', String(Number(b.dataset.w) === v));
  },

  setFolded(f, quiet) {
    this.folded = f;
    this.prefs.folded = f;
    if (!quiet) this.savePrefs();
    this.el.classList.toggle('is-folded', f);
    if (f) this.closePop();
    this.foldBtn.querySelector('span').textContent = f ? '도구' : '접기';
    this.foldBtn.replaceChild(icon(f ? 'unfold' : 'fold'), this.foldBtn.firstChild);
    this.foldBtn.setAttribute('aria-expanded', String(!f));
    this.reserve();
  },

  // 아래 툴바 높이만큼 무대를 비켜 둔다. 접어도 그 자리를 비워 두어 슬라이드·판서가 커지거나 움직이지 않는다.
  reservedPx: 0,
  reserve() {
    if (this.dock === 'bottom' && !this.folded) this.reservedPx = Math.ceil(this.el.getBoundingClientRect().height);
    const px = this.dock === 'bottom' ? this.reservedPx : 0;
    const root = document.documentElement.style;
    if (root.getPropertyValue('--ch-reserve-bottom') === `${px}px`) return;
    root.setProperty('--ch-reserve-bottom', `${px}px`);
    Stage.fit();
  },

  // 화면 양옆 가장자리의 반원 탭: 왼쪽 ‹ 이전, 오른쪽 › 다음. 펜을 든 채로도 넘긴다.
  buildEdges() {
    for (const [side, name, label, go] of [['left', 'prev', '이전 장', () => Nav.prev()], ['right', 'next', '다음 장', () => Nav.next()]]) {
      const b = h('button', { type: 'button', class: 'ch-edge-nav', 'data-side': side, 'data-name': name, title: label, 'aria-label': label }, icon(name));
      b.addEventListener('click', () => { go(); b.blur(); });
      b.addEventListener('keydown', (e) => this.buttonKeys(e));
      this.edges[side] = b;
      document.body.append(b);
    }
  },

  // 떠 있는 판서 도구 단추: 누르면 도구판이 화면 가운데 쪽으로 나오고, 끌면 화면 어디로든 옮긴다.
  // 도구판 끝의 「더보기」는 나머지 수업 도구(툴바)를 도구판 옆에 펼친다. 자리는 이 PC에 저장한다.
  buildHud() {
    const panel = h('div', { class: 'ch-hud-panel', role: 'toolbar', 'aria-label': '판서 도구' });
    const hud = h('div', { class: 'ch-hud', 'data-side': 'float' });
    const tab = h('button', { type: 'button', class: 'ch-hud-tab', title: '판서 도구 (끌어서 옮기기)', 'aria-label': '판서 도구 꺼내기', 'aria-expanded': 'false' }, icon('tools'));
    tab.addEventListener('click', () => {
      if (tab.dataset.dragged) { delete tab.dataset.dragged; return; }   // 끌어 옮긴 끝의 클릭은 열지 않는다
      this.setHud(hud, !hud.classList.contains('is-open'));
    });
    this.bindHudDrag(hud, tab);
    for (const [tool, label] of TOOL_LIST) {
      panel.append(this.btn(tool, label, (e) => {
        // 이미 고른 펜·형광펜을 다시 누르면 색 고르기
        if (Tools.current === tool && (tool === 'pen' || tool === 'hl')) { this.togglePop(e.currentTarget, () => this.stylePanel()); return; }
        Tools.set(tool);
        this.setHud(hud, false);
      }, { 'data-tool': tool, 'aria-pressed': 'false' }));
    }
    const seg = h('div', { class: 'ch-seg' },
      this.btn('slides', '슬라이드', () => Board.close(), { 'aria-pressed': 'true' }),
      this.btn('board', '칠판', () => Board.open(), { 'aria-pressed': 'false' }));
    this.moreBtn = this.btn('more', '더보기', () => this.setMore(hud, !hud.classList.contains('is-more')), { 'aria-expanded': 'false' });
    panel.append(this.btn('undo', '되돌리기', () => Ink.undo()), seg, this.moreBtn);
    hud.addEventListener('keydown', (e) => this.buttonKeys(e));   // 단추·도구판·더보기의 Enter·Space가 장을 넘기지 않게
    const body = h('div', { class: 'ch-hud-body' }, panel, this.el);
    hud.append(tab, body);
    this.huds.float = hud;
    document.body.append(hud);
    this.placeHud(hud);
    on('board-mode', (active) => {
      for (const b of qsa('.ch-hud [data-name="slides"]')) b.setAttribute('aria-pressed', String(!active));
      for (const b of qsa('.ch-hud [data-name="board"]')) b.setAttribute('aria-pressed', String(active));
    });
    on('resize', () => { for (const h2 of Object.values(this.huds)) this.placeHud(h2); });
    this.sync();
  },

  setMore(hud, open) {
    if (!open && this.pop && this.el.contains(this.popAnchor)) this.closePop(true);
    hud.classList.toggle('is-more', open);
    this.el.hidden = !open;
    this.moreBtn.setAttribute('aria-pressed', String(open));
    this.moreBtn.setAttribute('aria-expanded', String(open));
    if (hud.classList.contains('is-open')) this.fitHudPanel(hud);
  },

  // prefs.hud = { x, y }: 0~1 비율(화면 너비·높이에서 단추가 움직일 수 있는 범위).
  placeHud(hud) {
    const pos = this.prefs.hud;
    const tab = hud.firstChild;
    const w = tab.offsetWidth;
    const hgt = tab.offsetHeight;
    const left = pos.x * Math.max(0, window.innerWidth - w);
    hud.style.left = `${left}px`;
    const top = pos.y * Math.max(0, window.innerHeight - hgt);
    hud.style.top = `${top}px`;
    hud.toggleAttribute('data-top', top < 72);   // 위에 붙는 알림(점검)이 들어갈 자리가 없다
    hud.dataset.open = left + w / 2 < window.innerWidth / 2 ? 'right' : 'left';   // 도구판은 화면 가운데 쪽으로 연다
    if (hud.classList.contains('is-open')) this.fitHudPanel(hud);
  },

  bindHudDrag(hud, tab) {
    let d = null;
    tab.addEventListener('pointerdown', (e) => {
      if (e.pointerType === 'mouse' && e.button !== 0) return;
      const r = hud.getBoundingClientRect();
      d = { id: e.pointerId, x: e.clientX, y: e.clientY, left: r.left, top: r.top, moved: false };
      try { tab.setPointerCapture(e.pointerId); } catch (err) { /* 합성 이벤트 */ }
    });
    tab.addEventListener('pointermove', (e) => {
      if (!d || e.pointerId !== d.id) return;
      const dx = e.clientX - d.x;
      const dy = e.clientY - d.y;
      if (!d.moved && Math.hypot(dx, dy) < 8) return;
      if (!d.moved) { d.moved = true; this.setHud(hud, false); }
      e.preventDefault();
      hud.style.left = `${clamp(d.left + dx, 0, window.innerWidth - tab.offsetWidth)}px`;
      hud.style.top = `${clamp(d.top + dy, 0, window.innerHeight - tab.offsetHeight)}px`;
    });
    const end = (e) => {
      if (!d || e.pointerId !== d.id) return;
      const moved = d.moved;
      d = null;
      if (!moved) return;
      tab.dataset.dragged = '1';
      setTimeout(() => { delete tab.dataset.dragged; }, 400);   // 클릭이 오지 않는 경우(터치 취소)를 대비
      const r = tab.getBoundingClientRect();
      const frac = (at, room) => (room > 0 ? clamp(at / room, 0, 1) : 0);
      this.prefs.hud = { x: frac(r.left, window.innerWidth - r.width), y: frac(r.top, window.innerHeight - r.height) };
      this.placeHud(hud);
      this.savePrefs();
    };
    tab.addEventListener('pointerup', end);
    tab.addEventListener('pointercancel', end);
  },

  // 열린 도구판이 화면 위아래로 넘치지 않게 끌어 올리거나 내린다.
  fitHudPanel(hud) {
    const panel = hud.lastChild;   // 도구판과 더보기를 함께 담은 몸통
    panel.style.setProperty('--dy', '0px');
    panel.style.setProperty('--dx', '0px');
    const r = panel.getBoundingClientRect();
    let dy = 0;
    let dx = 0;
    if (r.top < 8) dy = 8 - r.top;
    else if (r.bottom > window.innerHeight - 8) dy = window.innerHeight - 8 - r.bottom;
    // 좁은 화면에서 더보기까지 펼치면 옆으로 넘칠 수 있다: 화면 안으로 민다(단추를 조금 덮는 것은 괜찮다)
    if (r.right > window.innerWidth - 8) dx = Math.max(8 - r.left, window.innerWidth - 8 - r.right);
    else if (r.left < 8) dx = Math.min(8 - r.left, window.innerWidth - 8 - r.right);
    panel.style.setProperty('--dy', `${dy}px`);
    panel.style.setProperty('--dx', `${dx}px`);
  },

  setHud(hud, open) {
    if (!open && this.pop && hud.contains(this.popAnchor)) this.closePop(true);
    if (!open) this.setMore(hud, false);
    hud.classList.toggle('is-open', open);
    hud.firstChild.setAttribute('aria-expanded', String(open));
    if (open) this.fitHudPanel(hud);
  },

  sync() {
    for (const b of qsa('.ch-toolbar [data-tool], .ch-hud [data-tool]')) b.setAttribute('aria-pressed', String(b.dataset.tool === Tools.current));
    this.styleBtn.style.setProperty('--swatch', Tools.current === 'hl' ? Tools.hlColor : Tools.penColor);
    this.syncSize();
    this.classBtn.querySelector('span').textContent = Session.current;
    this.classBtn.title = `반: ${Session.current}`;   // 툴바 알약에서 말줄임된 긴 반 이름도 다 보이게
    this.classBtn.setAttribute('aria-label', `반: ${Session.current}`);
  },

  togglePop(anchor, makeContent) {
    if (this.pop && this.popAnchor === anchor) { this.closePop(); return; }
    this.closePop(true);
    this.pop = h('div', { class: 'ch-pop', role: 'dialog' }, makeContent());
    this.pop.addEventListener('keydown', (e) => this.buttonKeys(e));
    this.popAnchor = anchor;
    document.body.append(this.pop);
    const a = anchor.getBoundingClientRect();
    const p = this.pop.getBoundingClientRect();
    // 툴바가 아래면 버튼 위로, 왼쪽이면 오른편으로, 오른쪽이면 왼편으로 띄운다(HUD는 그 HUD의 쪽).
    const hud = anchor.closest('.ch-hud');
    // 도구판이 오른쪽으로 열렸으면(단추가 화면 왼쪽) 팝오버도 오른편으로, 아니면 왼편으로
    const side = hud ? (hud.dataset.open === 'right' ? 'left' : 'right') : 'bottom';
    let x = a.left + a.width / 2 - p.width / 2;
    let y = a.top - p.height - 10;
    if (side === 'left') {
      x = a.right + 10;
      y = a.top + a.height / 2 - p.height / 2;
    } else if (side === 'right') {
      x = a.left - p.width - 10;
      y = a.top + a.height / 2 - p.height / 2;
    }
    this.pop.style.left = `${clamp(x, 8, window.innerWidth - p.width - 8)}px`;
    this.pop.style.top = `${clamp(y, 8, window.innerHeight - p.height - 8)}px`;
  },

  // keepHud가 아니면, 더보기에서 연 팝오버를 닫을 때(골랐을 때) 도구판도 함께 닫는다.
  closePop(keepHud) {
    const anchor = this.popAnchor;
    if (this.pop) this.pop.remove();
    this.pop = null;
    this.popAnchor = null;
    if (keepHud || !anchor || !this.el.contains(anchor)) return;
    for (const hud of Object.values(this.huds)) if (hud.contains(anchor)) this.setHud(hud, false);
  },

  stylePanel() {
    const isHl = Tools.current === 'hl';
    const dark = document.body.classList.contains('ch-dark-page');
    const colors = isHl ? HL_COLORS : PEN_COLORS.concat(dark ? [PEN_WHITE] : []);
    const cur = isHl ? Tools.hlColor : Tools.penColor;
    const pick = (c) => {
      if (isHl) Tools.hlColor = c; else Tools.penColor = c;
      if (!isHl && Tools.current !== 'pen') Tools.set('pen');
      this.savePrefs();
      this.closePop();
      this.sync();
    };
    const wrap = h('div', { class: 'ch-pop-style' },
      h('div', { class: 'ch-swatches' }, ...colors.map((c) => h('button', {
        type: 'button', class: 'ch-swatch', 'aria-label': c, 'aria-pressed': String(c === cur), style: `--c:${c}`, onclick: () => pick(c),
      }))));
    if (!isHl) {
      wrap.append(h('div', { class: 'ch-widths' }, ...PEN_WIDTHS.map((w, i) => h('button', {
        type: 'button', class: 'ch-width', 'aria-label': ['가늘게', '보통', '굵게'][i], 'aria-pressed': String(w === Tools.penWidth), style: `--w:${w}px`,
        onclick: () => {
          Tools.penWidth = w;
          if (Tools.current !== 'pen') Tools.set('pen');
          this.savePrefs();
          this.closePop();
          this.sync();
        },
      }))));
    }
    return wrap;
  },

  classPanel() {
    const file = h('input', { type: 'file', accept: '.json,application/json', hidden: true });
    file.addEventListener('change', async () => {
      const f = file.files[0];
      if (!f) return;
      const text = await f.text();
      const parsed = InkModel.parseBackup(text);
      if (!parsed.ok) { await Ask.ask(parsed.error, { alert: true }); return; }
      if (parsed.deck && parsed.deck !== Session.deck && !await Ask.ask('다른 수업의 백업이에요. 그래도 불러올까요?', { ok: '불러오기' })) return;
      await Session.importBackup(text);
      this.closePop();
      await Ask.ask('판서 백업을 불러왔어요.', { alert: true });
    });
    return h('div', { class: 'ch-pop-class' },
      h('h3', { text: '반 고르기' }),
      h('div', { class: 'ch-class-list' }, ...Session.classes.map((c) => h('button', {
        type: 'button', class: 'ch-class', 'aria-pressed': String(c === Session.current), text: c,
        onclick: async () => { this.closePop(); await Session.switchTo(c); },
      }))),
      this.menuItem('＋ 반 추가', async () => {
        this.closePop();
        const name = await Ask.ask('반 이름 (예: 2반)', { input: '', ok: '추가' });
        if (name && await Session.addClass(name)) await Session.switchTo(name.trim().slice(0, 20));
      }),
      this.menuItem('이 반 판서 모두 지우기', async () => {
        this.closePop();
        if (await Ask.ask(`${Session.current}: 이 수업의 판서를 모두 지울까요?`, { ok: '모두 지우기' })) await Session.clearCurrent();
      }),
      this.menuItem('이 반 삭제', async () => {
        this.closePop();
        if (Session.classes.length <= 1) { await Ask.ask('반이 하나뿐이라 지울 수 없어요.', { alert: true }); return; }
        if (await Ask.ask(`${Session.current}을(를) 반 목록에서 지울까요? 이 수업의 그 반 판서도 지워져요.`, { ok: '삭제' })) await Session.removeClass(Session.current);
      }),
      this.menuItem('판서 백업 파일로 저장', async () => {
        this.closePop();
        saveText(`${Session.deck}-판서백업-${new Date().toISOString().slice(0, 10)}.json`, await Session.exportBackup(), 'application/json');
      }),
      this.menuItem('백업 파일 불러오기', () => file.click()),
      file);
  },

  // 떠 있는 도구판이면 무대 여백은 모두 0이다. 아래 툴바면 그 높이만큼 아래를 비운다(reserve).
  applyDock() {
    const root = document.documentElement.style;
    for (const side of ['bottom', 'left', 'right']) root.setProperty(`--ch-reserve-${side}`, '0px');
    this.closePop();
    if (this.dock === 'bottom') this.reserve();
    Stage.fit();
  },

  savePrefs() {
    Store.set('toolbar', { wv: 2, float: this.prefs.hud, penColor: Tools.penColor, penWidth: Tools.penWidth, hlWidth: Tools.hlWidth, hlColor: Tools.hlColor, folded: !!this.prefs.folded, paperFolded: !!this.prefs.paperFolded });
  },

  onKey(e) {
    if (!Settings.enabled('ink')) return;   // 판서를 끈 기기: 도구 단축키·되돌리기 없음
    const k = keyName(e);
    if ((e.ctrlKey || e.metaKey) && k === 'z') { e.preventDefault(); Ink.undo(); return; }
    if (e.ctrlKey || e.metaKey || e.altKey) return;
    const map = { p: 'pen', h: 'hl', e: 'eraser', l: 'laser', escape: 'hand' };
    if (map[k]) Tools.set(map[k]);
  },
};

/* ---- 31-settings.js ---- */
// ⚙ 설정: 이 PC의 저장소에 저장하고 수업 화면에 즉시 적용한다.
// 기능 스위치(판서·칠판)는 엔진이 늘 넣어 두는 기능을 이 기기에서 켜고 끈다.
// 저장소 키가 수업과 상관없으므로 한 번 끄면 이 기기에서 여는 다른 수업 파일에서도 꺼져 있다. 편집 기능은 스위치가 없다.
const Settings = {
  values: { ink: true, board: true, motionOff: LITE, timerSound: true, printInk: false, palmErase: false, palmSize: 0 },
  button: null,
  extras: [],   // 다른 모듈이 설정 창 아래에 붙이는 묶음(그림 채우기·저장 등)
  ITEMS: {
    ink: ['판서', '펜, 형광펜, 지우개, 레이저로 화면에 씁니다. 학교 전자칠판의 펜을 쓰려면 꺼 두세요'],
    board: ['칠판', '슬라이드 대신 빈 칠판을 열어 씁니다'],
    motionOff: ['움직임 끄기', '슬라이드 전환과 단계 효과를 끕니다'],
    timerSound: ['타이머 끝 소리', '타이머가 끝나면 딩동댕 소리를 두 번 울립니다'],
    printInk: ['인쇄에 판서 포함', '지금 반의 판서와 칠판을 함께 인쇄합니다'],
    palmErase: ['손등·손바닥으로 지우기', '넓게 닿는 터치를 지우개로 씁니다. 잘 안 되면 「손으로 맞추기」'],
  },
  // [제목, 스위치들, 이 기능이 꺼지면 묶음을 숨김]
  GROUPS: [
    ['기능 켜고 끄기', ['ink', 'board']],
    ['화면과 소리', ['motionOff', 'timerSound']],
    ['판서', ['printInk', 'palmErase'], 'ink'],
  ],
  // 다른 기능이 켜져 있어야 쓸 수 있는 스위치. 막혀 있으면 꺼진 모양으로 잠그고 설명을 바꾼다.
  NEEDS: { board: ['ink'], printInk: ['ink'], palmErase: ['ink'] },
  NEED_TEXT: { ink: '판서를 켜야 쓸 수 있습니다' },   // 꺼져 있는 기능 → 설명

  async init() {
    const saved = await Store.get('settings');
    if (saved && typeof saved === 'object') {
      for (const key of Object.keys(this.values)) {
        if (typeof saved[key] === typeof this.values[key] && (typeof saved[key] !== 'number' || Number.isFinite(saved[key]))) this.values[key] = saved[key];
      }
    }
    this.apply();
    if (!this.button || !this.button.isConnected) {
      this.button = Toolbar.btn('gear', '설정', (e) => Toolbar.togglePop(e.currentTarget, () => this.panel()));
      Toolbar.slots.misc.append(this.button);
    }
  },

  // 켜져 있고, 기대는 기능도 모두 켜져 있는가
  enabled(key) {
    if (this.fileOff(key)) return false;
    return !!this.values[key] && (this.NEEDS[key] || []).every((k) => this.values[k] && !this.fileOff(k));
  },

  // 수업 파일이 아예 뺀 기능: 지금은 없다(스위치를 숨길 기능이 생기면 여기서 고른다)
  fileOff() { return false; },

  panel() {
    const el = h('div', { class: 'ch-pop-settings' }, h('h3', { text: '설정' }),
      ...this.GROUPS.map(([title, keys, need]) => h('div', { class: 'ch-set-group', 'data-need': need || null },
        h('h4', { text: title }),
        ...keys.filter((key) => !this.fileOff(key)).map((key) => this.row(key)),
        keys.includes('palmErase') ? Toolbar.menuItem('손으로 맞추기 (이 칠판에서 손등 지우개 인식)', () => { Toolbar.closePop(); this.calibrate(); }) : null)),
      ...this.extras.map((fn) => fn()));
    this.sync(el);
    return el;
  },

  // 스위치 한 줄
  row(key) {
    const [label, desc] = this.ITEMS[key];
    return h('label', { class: 'ch-switch' },
      h('input', {
        type: 'checkbox', 'data-key': key, checked: this.values[key],
        onchange: async (e) => {
          const want = e.target.checked;
          this.set(key, want);
        },
      }),
      h('span', null, h('b', { text: label }), h('small', { text: desc })));
  },

  set(key, value) {
    if (!Object.prototype.hasOwnProperty.call(this.values, key)) return;
    this.values[key] = typeof this.values[key] === 'number' ? Math.max(0, Number(value) || 0) : !!value;
    this.apply();
    return Store.set('settings', { ...this.values });
  },

  apply() {
    const root = document.documentElement.classList;
    root.toggle('ch-motion-off', this.values.motionOff);
    emit('motion', this.values.motionOff);   // 저장값은 첫 장이 보인 뒤에 읽으므로, 그 사이 저절로 움직인 부품이 멈추게 알린다
    Ink.palmErase = this.values.palmErase;
    Ink.palmSize = this.values.palmSize;
    // 꺼진 기능은 툴바·양옆 도구에서 숨기고(CSS), 쓰던 중이면 멈춘다
    root.toggle('ch-off-ink', !this.enabled('ink'));
    root.toggle('ch-off-board', !this.enabled('board'));
    if (!this.enabled('ink') && Tools.current !== 'hand') Tools.set('hand');
    if (!this.enabled('board') && Board.active) Board.close();
    this.sync();
  },

  // 화면에 있는 스위치(⚙ 설정 창, 실시간 수업 창)를 저장값에 맞춘다
  sync(root) {
    for (const input of qsa('.ch-switch input[data-key]', root)) {
      const key = input.dataset.key;
      if (!this.ITEMS[key]) continue;
      const missing = (this.NEEDS[key] || []).filter((k) => !this.values[k]);
      const blocked = missing.length > 0;
      input.disabled = blocked;
      input.checked = !blocked && this.values[key];
      input.closest('.ch-switch').classList.toggle('is-blocked', blocked);
      const small = input.closest('.ch-switch').querySelector('small');
      if (small) small.textContent = (blocked && this.NEED_TEXT[missing.join(' ')]) || this.ITEMS[key][1];
    }
    for (const group of qsa('.ch-set-group[data-need]', root)) group.hidden = !this.values[group.dataset.need];
  },

  // 손가락 끝으로 한 번, 손등(검지 마디)으로 한 번 문질러 이 칠판이 알려 주는 닿은 크기를 잰다.
  // 둘의 가운데를 지우개 기준으로 삼는다. 칠판이 크기를 알려 주지 않으면 그렇다고 말해 준다.
  calibrate() {
    const sizes = [0, 0];
    let step = 0;
    const msg = h('p', { class: 'ch-calib-msg' });
    const read = h('p', { class: 'ch-calib-read' });
    const close = h('button', { type: 'button', class: 'ch-calib-close', text: '닫기', onclick: () => box.remove() });
    const box = h('div', { class: 'ch-calib', role: 'dialog', 'aria-label': '손등 지우개 맞추기' }, msg, read, close);
    const say = () => {
      msg.textContent = step === 0 ? '① 손가락 끝으로 화면을 한 번 그어 주세요' : '② 지우개처럼 손등(검지 마디)으로 문질러 주세요';
    };
    const size = (e) => Math.max(e.width || 0, e.height || 0);
    box.addEventListener('pointerdown', (e) => {
      if (e.target === close) return;
      e.preventDefault();
      if (e.pointerType !== 'touch') { read.textContent = '마우스·펜이 아니라 칠판에 손을 대 주세요.'; return; }
      sizes[step] = Math.max(sizes[step], size(e));
    });
    box.addEventListener('pointermove', (e) => {
      if (e.pointerType !== 'touch' || !e.buttons) return;
      sizes[step] = Math.max(sizes[step], size(e));
      read.textContent = `닿은 크기 ${Math.round(size(e))}`;
    });
    box.addEventListener('pointerup', (e) => {
      if (e.pointerType !== 'touch' || !sizes[step]) return;
      if (step === 0) { step = 1; say(); read.textContent = `손가락 ${Math.round(sizes[0])}`; return; }
      const [finger, palm] = sizes;
      box.classList.add('is-done');
      if (palm < finger * 1.4 || palm - finger < 4) {
        msg.textContent = '이 칠판은 손등과 손가락을 크기로 구별해 알려 주지 않아요.';
        read.textContent = `손가락 ${Math.round(finger)} · 손등 ${Math.round(palm)} — 지우개는 툴바·양옆 도구에서 골라 주세요.`;
        return;
      }
      const cut = Math.round((finger + palm) / 2);
      this.set('palmErase', true);
      this.set('palmSize', cut);
      msg.textContent = '맞췄어요. 이제 손등으로 문지르면 지워집니다.';
      read.textContent = `손가락 ${Math.round(finger)} · 손등 ${Math.round(palm)} → 기준 ${cut}`;
    });
    say();
    document.body.append(box);
  },
};

/* ---- 40-keepwords.js ---- */
// 어절을 nowrap 요소(ch-w.w)로 감싸고 인라인 요소 사이에 WORD JOINER(U+2060)를 넣는다.
// span이 아닌 전용 태그를 써서 수업 CSS의 'span' 선택자가 어절까지 잡지 않게 한다.
// 원래 요소와 이벤트는 보존하며, .w 내부를 건너뛰어 다시 적용해도 중첩하지 않는다.
const KeepWords = {
  SKIP: 'svg, math, script, style, pre, code, textarea, select, button, canvas, .katex, .ch-math, .w, [data-no-keep], [contenteditable=""], [contenteditable="true"]',

  apply(root) {
    const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT, {
      acceptNode: (node) => {
        const parent = node.parentElement;
        if (!parent || parent.closest(KeepWords.SKIP)) return NodeFilter.FILTER_REJECT;
        return /\S/.test(node.nodeValue) ? NodeFilter.FILTER_ACCEPT : NodeFilter.FILTER_REJECT;
      },
    });
    const nodes = [];
    while (walker.nextNode()) nodes.push(walker.currentNode);
    nodes.forEach((node) => this.wrap(node));
  },

  inline(el) {
    if (/^(BR|WBR)$/.test(el.tagName)) return false;
    const display = getComputedStyle(el).display;
    if (display) return /^(inline|inline-block|inline-flex|inline-grid|inline-table|contents|ruby.*)$/.test(display);
    // 분리된 요소도 보정할 수 있도록 브라우저 기본 인라인 태그를 사용한다.
    return /^(A|ABBR|B|BDI|BDO|CITE|CODE|DATA|DEL|DFN|EM|I|INS|KBD|LABEL|MARK|Q|RP|RT|RUBY|S|SAMP|SMALL|SPAN|STRONG|SUB|SUP|TIME|U|VAR|CH-W|CH-WRUN)$/.test(el.tagName);
  },

  // 경계 쪽 첫 문자가 공백이면 끊고, 빈 요소·주석은 건너뛴다.
  edge(node, before) {
    if (node.nodeType === Node.TEXT_NODE) {
      if (!node.nodeValue) return null;
      return before ? /\S$/.test(node.nodeValue) : /^\S/.test(node.nodeValue);
    }
    if (node.nodeType !== Node.ELEMENT_NODE) return null;
    if (!this.inline(node)) return false;
    let child = before ? node.lastChild : node.firstChild;
    while (child) {
      const result = this.edge(child, before);
      if (result !== null) return result;
      child = before ? child.previousSibling : child.nextSibling;
    }
    return null;
  },

  joined(node, before) {
    let current = node;
    while (current) {
      let sibling = before ? current.previousSibling : current.nextSibling;
      while (sibling) {
        const result = this.edge(sibling, before);
        if (result !== null) return result;
        sibling = before ? sibling.previousSibling : sibling.nextSibling;
      }
      const parent = current.parentElement;
      if (!parent || !this.inline(parent)) return false;
      current = parent;
    }
    return false;
  },

  wrap(node) {
    let text = node.nodeValue;
    if (/^\S/.test(text) && !text.startsWith('\u2060') && this.joined(node, true)) text = `\u2060${text}`;
    if (/\S$/.test(text) && !text.endsWith('\u2060') && this.joined(node, false)) text = `${text}\u2060`;
    const frag = document.createDocumentFragment();
    for (const part of text.split(/(\s+)/)) {
      if (!part) continue;
      if (/^\s+$/.test(part)) frag.append(part);
      else frag.append(h('ch-w', { class: 'w', text: part }));
    }
    // flex·grid 상자 안에서는 낱말 span 하나하나가 따로 놓여 사이 공백이 사라진다. 한 덩어리로 감싼다.
    const parent = node.parentElement;
    if (parent && /flex|grid/.test(getComputedStyle(parent).display) && frag.childNodes.length > 1) {
      node.replaceWith(h('ch-wrun', { class: 'ch-wrun' }, frag));
    } else node.replaceWith(frag);
  },
};

/* ---- 41-print.js ---- */
// 모든 슬라이드의 단계를 펼쳐 인쇄한다. 판서는 현재 반의 문서에서 가져온다.
const Print = {
  added: [],
  opened: false,

  init() {
    window.addEventListener('beforeprint', () => this.before());
    window.addEventListener('afterprint', () => this.after());
  },

  inkImage(strokes) {
    const canvas = document.createElement('canvas');
    canvas.width = STAGE_W * 2;
    canvas.height = STAGE_H * 2;
    const ctx = canvas.getContext('2d');
    ctx.setTransform(2, 0, 0, 2, 0, 0);
    // 화면과 같게: 형광펜 획은 불투명하게 그리고 그림 전체의 투명도는 CSS(.ch-print-hl)가 정한다
    for (const pass of ['hl', 'pen']) {
      for (const stroke of strokes) if (stroke.t === pass) Ink.drawStrokeOn(ctx, stroke);
    }
    return h('img', { class: 'ch-print-ink', alt: '', src: canvas.toDataURL('image/png') });
  },

  add(parent, el) {
    parent.append(el);
    this.added.push(el);
  },

  appendInk(parent, strokes) {
    // 형광펜은 별도 그림으로 합성하여 인쇄에서도 본문 글자가 비치게 한다.
    for (const pass of ['hl', 'pen']) {
      const selected = strokes.filter((s) => s.t === pass);
      if (!selected.length) continue;
      const img = this.inkImage(selected);
      img.classList.add(`ch-print-${pass}`);
      this.add(parent, img);
    }
  },

  before() {
    this.after();
    this.opened = true;
    emit('print-before');   // 부품: 단계 막대 끝 칸, 문제 정답 표시 등
    if (!Settings.values.printInk || !Settings.enabled('ink') || !Session.doc) return;
    for (const slide of Stage.slides) {
      const strokes = Session.doc.slides[slide.dataset.key];
      if (Array.isArray(strokes) && strokes.length) this.appendInk(slide, strokes);
    }
    Session.doc.boards.forEach((board, i) => {
      if (!board.strokes.length) return;
      const page = h('section', {
        class: 'slide ch-print-board', 'data-page': `칠판 ${i + 1}`, 'data-bg': board.bg,
      }, h('div', { class: 'ch-board', 'data-bg': board.bg }));
      this.add(Stage.deck, page);
      this.appendInk(page, board.strokes);
    });
  },

  after() {
    for (const el of this.added) el.remove();
    this.added = [];
    if (this.opened) emit('print-after');
    this.opened = false;
  },
};

/* ---- 42-audit.js ---- */
// D 또는 ?audit로 열며, Exploragram.audit()은 화면 상태를 보존하고 보고서만 반환한다.
const Audit = {
  panel: null,
  badge: null,     // 툴바의 「점검 N」 단추(고칠 곳이 있을 때만)
  state: null,     // { sig, errors, off }: 이 파일을 점검한 결과. 같은 파일은 다시 재지 않는다
  inMenu: false,

  init() {
    this.panel = h('div', { class: 'ch-panel ch-audit', role: 'dialog', 'aria-label': '자동 점검' });
    this.panel.addEventListener('keydown', (e) => {
      if (e.key === 'Enter' || e.key === ' ') e.stopPropagation();
    });
    document.body.append(this.panel);
    on('key', (e) => {
      if (!e.ctrlKey && !e.metaKey && !e.altKey && !e.repeat && keyName(e) === 'd') this.toggle();
    });
    on('panels-close', () => this.close());
    // 전자칠판에는 D 키가 없다. ⚙ 설정에서도 열 수 있게 한다.
    if (!this.inMenu) {
      this.inMenu = true;
      Settings.extras.push(() => Toolbar.menuItem('자동 점검 (넘친 장과 작은 글자 찾기)', () => { Toolbar.closePop(); this.toggle(); }));
    }
    if (new URLSearchParams(location.search).has('audit')) this.toggle();
    else this.schedule();
  },

  // 처음 여는 파일(고쳐서 다시 받은 파일 포함)을 한 번 점검하고, 고칠 곳이 있으면 툴바에 「점검 N」 단추를 띄운다.
  // 채팅 AI는 화면을 보지 못해 넘친 장을 그대로 내놓는다. 선생님이 수업 전에 알아야 고쳐 달라고 할 수 있다.
  schedule() {
    if (LITE || document.documentElement.dataset.audit === 'off') return;   // 칠판에서는 자동 점검을 돌리지 않는다(설정에서 직접 열 수는 있다)
    const idle = window.requestIdleCallback || ((fn) => setTimeout(fn, 300));
    setTimeout(() => idle(() => this.firstCheck()), 1500);
  },

  storeKey() { return `audit:${Session.deck}`; },

  async firstCheck() {
    const sig = `${Source.html.length}:${Stage.slides.length}`;
    const saved = await Store.get(this.storeKey());
    if (saved && saved.sig === sig) this.state = saved;
    else if (document.documentElement.classList.contains('ch-editing') || this.panel.classList.contains('is-open')) return;
    else this.remember(this.run(), sig);
    this.mark();
  },

  remember(report, sig) {
    const off = !!(this.state && this.state.off && (!sig || this.state.sig === sig));
    this.state = { sig: sig || (this.state && this.state.sig) || `${Source.html.length}:${Stage.slides.length}`, errors: report.errors.length, off };
    Store.set(this.storeKey(), this.state);
  },

  mark() {
    const n = this.state && !this.state.off ? this.state.errors : 0;
    if (!n) {
      if (this.badge) this.badge.remove();
      this.badge = null;
      return;
    }
    const label = `점검 ${n}`;
    if (!this.badge) {
      this.badge = Toolbar.btn('check', label, () => this.toggle(), { class: 'ch-tb-btn ch-audit-badge' });
      // 툴바는 더보기 안에 숨어 있으니 떠 있는 판서 도구 단추 위에 붙여 늘 보이게 한다(단추를 옮기면 같이 간다)
      const hud = Toolbar.huds.float;
      if (hud) hud.append(this.badge); else Toolbar.slots.misc.prepend(this.badge);
    }
    this.badge.lastChild.textContent = label;
    this.badge.title = `자동 점검: 고칠 곳 ${n}건`;
    this.badge.setAttribute('aria-label', this.badge.title);
  },

  // 선생님이 AI 채팅에 그대로 붙여 넣을 수정 요청 글
  prompt(report) {
    const line = (x) => `- ${x.page == null ? '' : `${x.page}쪽: `}${x.msg}`;
    return [
      '이 수업 HTML을 Exploragram 엔진의 자동 점검으로 열어 보니 고칠 곳이 있어요. 아래를 고친 파일 전체를 다시 주세요.',
      ...(report.errors.length ? ['', '[꼭 고칠 것]', ...report.errors.map(line)] : []),
      ...(report.warnings.length ? ['', '[함께 살펴볼 것]', ...report.warnings.map(line)] : []),
      '',
      '[지킬 것]',
      document.documentElement.dataset.mode === 'plain'
        ? '- 기본 변환 파일이에요. 글자를 20px 아래로 줄이지 말고, 넘치는 장은 쪼개지 말고 긴 종이(data-size="h2" 등)로 아래로 늘려 주세요. 활동·슬라이더는 넣지 마세요.'
        : '- 글자를 20px 아래로 줄이지 말고 넘치는 장은 둘로 나눠 주세요.',
      '- <head>의 엔진 css·js 두 줄과 장마다 붙인 id는 그대로 두세요.',
      '- 수업 내용(사실, 정답, 순서)은 그대로 두고 위 항목만 고쳐 주세요.',
      ...(report.warnings.some((x) => x.code === 'static-model' || x.code === 'use-part')
        ? ['- 익스플로라그램은 엔진 부품(계산 상자, 입자 상자, 그래프)을 먼저 쓰고 맞는 부품이 없을 때만 직접 짜 주세요.'] : []),
    ].join('\n');
  },

  async copy(text) {
    try { await navigator.clipboard.writeText(text); return true; } catch (err) { /* 권한이 없으면 옛 방식으로 */ }
    const box = h('textarea', { class: 'ch-audit-copybox', readonly: true, 'aria-hidden': 'true' });
    box.value = text;
    document.body.append(box);
    box.select();
    let ok = false;
    try { ok = document.execCommand('copy'); } catch (err) { ok = false; }
    box.remove();
    return ok;
  },

  describe(el) {
    const cls = typeof el.className === 'string' && el.className.trim()
      ? `.${el.className.trim().split(/\s+/).join('.')}` : '';
    const text = (el.textContent || '').replace(/\u2060/g, '').trim().slice(0, 14);
    return `<${el.tagName.toLowerCase()}${el.id ? `#${el.id}` : ''}${cls}>${text ? ` 「${text}」` : ''}`;
  },

  run() {
    const errors = [];
    const warnings = [];
    // 상태마다·단계 막대 칸마다 다시 재므로 같은 장·같은 내용의 알림은 한 번만 적는다.
    // 넘침(amount가 있는 알림)은 장마다 하나만 두고 가장 많이 넘친 값으로 바꾼다.
    const seen = new Map();
    const add = (list, level) => (slide, code, msg, amount, same) => {
      const k = amount == null ? `${slide}|${code}|${same || msg}` : `${slide}|${code}`;
      const old = seen.get(k);
      if (old) {
        if (amount != null && amount > old.amount) Object.assign(old, { msg, amount });
        return;
      }
      const item = { level, slide, page: slide == null ? null : slide + 1, code, msg };   // page는 화면 쪽 번호(1부터)
      seen.set(k, Object.defineProperty(item, 'amount', { value: amount, writable: true }));
      list.push(item);
    };
    const err = add(errors, 'error');
    const warn = add(warnings, 'warn');
    Calc.settle();   // 흘러가는 중인 그림은 끝값으로 놓고 잰다
    const ids = new Map();
    for (const el of qsa('[id]')) ids.set(el.id, (ids.get(el.id) || 0) + 1);
    for (const [id, count] of ids) if (count > 1) err(null, 'dup-id', `id "${id}"가 ${count}번 쓰였어요`);
    // 보고 있지 않은 장이 드러나 있으면 그 장이 앞 장들을 덮는다(인라인 스타일 등으로 엔진의 숨김을 이긴 경우)
    Stage.slides.forEach((s, i) => {
      if (!s.classList.contains('is-active') && getComputedStyle(s).display !== 'none') {
        err(i, 'slide-shown', '다른 장을 볼 때도 이 장이 화면에 남아요. 장(section.slide)에 준 display를 지우세요');
      }
    });

    // Nav.set()으로 점검하면 수업의 onShow/onHide 훅과 판서 입력도 바뀐다.
    // DOM의 표시 상태만 잠깐 바꾸고, 예외가 나도 원래 클래스 상태를 복구한다.
    const snapshots = Stage.slides.map((slide) => ({
      slide, active: slide.classList.contains('is-active'),
      steps: qsa('.step', slide).map((el) => ({ el, shown: el.classList.contains('is-shown') })),
    }));
    const root = document.documentElement;
    const wasAuditing = root.classList.contains('ch-auditing');
    const stepperSnap = Stepper.snapshot();
    root.classList.add('ch-auditing');
    try {
      // when: 어떤 상태에서 잰 것인지(계산 상자 슬라이더 끝값 등). 알림 끝에 붙인다.
      const measure = (slide, i, when) => {
        const tail = when ? ` (${when})` : '';
        Stage.slides.forEach((other) => other.classList.toggle('is-active', other === slide));
        qsa('.step', slide).forEach((el) => el.classList.add('is-shown'));
        const box = slide.getBoundingClientRect();
        const scale = box.width / STAGE_W;
        const reported = [];
        const textBlocks = new Map();
        // 허용 영역은 요소 검사에서도 제외한다. 전체 scroll 값에는 그 영역도 포함된다.
        if (!slide.closest('[data-allow-overflow]') && !slide.querySelector('[data-allow-overflow]')
          && (slide.scrollHeight > slide.clientHeight + 1 || slide.scrollWidth > slide.clientWidth + 1)) {
          const over = Math.max(slide.scrollHeight - slide.clientHeight, slide.scrollWidth - slide.clientWidth);
          const lows = qsa('*', slide).filter((x) => x.getClientRects().length && !x.closest('svg'));
          const low = lows.reduce((a, b) => (b.getBoundingClientRect().bottom > (a ? a.getBoundingClientRect().bottom : -Infinity) ? b : a), null);
          const top = low ? low.closest('section.slide > *') : null;
          err(i, 'slide-overflow', `내용이 ${over}px 넘쳐요${top ? ` (맨 아래: ${this.describe(top)})` : ''}${tail}. 여백·그림 크기를 줄이거나 장을 나누세요`, over);
        }
        for (const el of qsa('*', slide)) {
          const allowOverflow = !!el.closest('[data-allow-overflow]');
          // KaTeX의 스크린리더용 MathML 복제는 의도적으로 1px 안에 숨긴다.
          if (el.closest('.katex-mathml')) continue;
          if (el.closest('svg') && el.tagName.toLowerCase() !== 'svg') continue;
          // SVG 안 글자는 viewBox 배율까지 곱한 실제 크기로 잰다(그림을 줄이면 글자도 준다)
          if (el.tagName.toLowerCase() === 'svg' && el.querySelector('text') && el.getBoundingClientRect().width) {   // 숨은 칸(data-only 등)의 그림은 잴 수 없으니 건너뛴다
            const vb = el.viewBox && el.viewBox.baseVal;
            const r = el.getBoundingClientRect();
            const k = vb && vb.width ? (r.width / scale) / vb.width : 1;
            let min = Infinity;
            let which = null;
            for (const t of el.querySelectorAll('text')) {
              if (!t.textContent.trim()) continue;
              const px = parseFloat(getComputedStyle(t).fontSize) * k;
              if (px < min) { min = px; which = t; }
            }
            if (which && min < 19.5) err(i, 'tiny-text', `<svg> 안 글자 「${which.textContent.trim().slice(0, 12)}」가 실제 ${Math.round(min * 10) / 10}px예요 (최소 20px, 그림 폭이나 font-size를 키우세요)`);
          }
          // 크기가 0인 빈 그림 자리도 경고한다.
          if (el.matches('img[data-ppt]') && !el.getAttribute('src')) warn(i, 'empty-image', `빈 그림 자리: 원본 PPT ${el.dataset.ppt}`);
          if (el.matches('img:not([alt])')) warn(i, 'no-alt', `${this.describe(el)}에 alt 설명이 없어요`);
          if (el.matches('.katex-error')) err(i, 'math-error', `수식 오류: ${this.describe(el)}`);
          if (el.matches('.katex') && el.getClientRects().length > 1) err(i, 'math-wrap', `수식이 두 줄로 갈렸어요: ${this.describe(el)}`);
          if (reported.some((parent) => parent.contains(el))) continue;
          const rect = el.getBoundingClientRect();
          if (!rect.width && !rect.height) continue;
          if (!allowOverflow && (rect.right > box.right + scale || rect.bottom > box.bottom + scale
            || rect.left < box.left - scale || rect.top < box.top - scale)) {
            err(i, 'out', `${this.describe(el)}이(가) 슬라이드 밖으로 나가요${tail}`, null, this.describe(el));
            reported.push(el);
            continue;
          }
          const cs = getComputedStyle(el);
          if (!allowOverflow && /(hidden|clip|auto|scroll)/.test(`${cs.overflowX} ${cs.overflowY}`)
            && (el.scrollWidth > el.clientWidth + 1 || el.scrollHeight > el.clientHeight + 1)) {
            err(i, 'clip', `${this.describe(el)} 안의 내용이 잘려요${tail}`, null, this.describe(el));
            reported.push(el);
            continue;
          }
          // 수식의 첨자 등 라이브러리가 그린 내부 글자는 본문 최소 크기에서 제외한다.
          if (el.closest('.katex, math')) continue;
          const hasText = Array.from(el.childNodes).some((node) =>
            node.nodeType === 3 && /\S/.test(node.nodeValue.replace(/\u2060/g, '')));
          if (!hasText) continue;
          // 어절 보정이 감싼 ch-w.w는 낱말 하나이므로 그 부모를 글 덩어리로 본다
          const base = el.classList.contains('w') && el.parentElement ? el.parentElement : el;
          const block = base.closest('p, li, td, th, h1, h2, h3, h4, figcaption, small, .caption, label') || base;
          const size = parseFloat(cs.fontSize);
          if (!textBlocks.has(block) || size < textBlocks.get(block)) textBlocks.set(block, size);
        }
        // 표는 칸마다 알리지 않고 표 하나에 한 번만 알린다(칸이 수십 개면 알림이 수십 줄이 된다)
        const tables = new Map();
        const keepSize = slide.classList.contains('pp');   // PPT 배치 그대로 옮긴 장은 원본 글자 크기를 지킨다
        for (const [block, size] of textBlocks) {
          if (size >= 19.5 || keepSize) continue;
          const table = block.closest('table');
          if (!table) { err(i, 'tiny-text', `${this.describe(block)} 글자가 ${size}px로 너무 작아요 (최소 20px)`); continue; }
          const t = tables.get(table) || { min: size, n: 0 };
          tables.set(table, { min: Math.min(t.min, size), n: t.n + 1 });
        }
        for (const [table, t] of tables) {
          const k = qsa('table', slide).indexOf(table) + 1;
          err(i, 'tiny-text', `${k}번째 표의 글자가 ${t.min}px로 너무 작아요 (최소 20px, ${t.n}칸). 줄이지 말고 표를 두 장으로 나누세요`, null, `table${k}`);
        }
      };
      Stepper.openAll('audit');
      // 풀기 전(분류 카드 더미가 칸 위에 있을 때)이 더 긴 부품도 있으므로 두 상태를 모두 잰다.
      // 푸는 부품이 있는 장은 알림에 어느 상태였는지 적는다.
      const SOLVABLE = '.sort, .labeling, .quiz, .ch-order, .blank';
      const state = (slide, name) => (slide.querySelector(SOLVABLE) ? name : undefined);
      Stage.slides.forEach((slide, i) => measure(slide, i, state(slide, '부품을 풀기 전')));
      emit('audit-expand');   // 부품: 다 맞힌 뒤·이유가 나온 뒤처럼 가장 길어지는 상태로 잠깐 바꾼다
      Stage.slides.forEach((slide, i) => measure(slide, i, state(slide, '부품을 다 푼 뒤')));
      // data-only 내용은 칸마다 다르므로 단계 막대의 칸마다 다시 잰다
      for (const st of Stepper.all) {
        if (!st.targets.some((t) => t.hasAttribute('data-only'))) continue;
        for (let k = 0; k < st.max; k++) { st.set(k, 'audit'); measure(st.slide, st.index); }
        st.set(st.max, 'audit');
      }
      // 계산 상자: 슬라이더를 끝값으로, 단추는 값마다 옮겨 잰다(상태 글이 길어지는 경우). 재고 나면 되돌린다.
      for (const item of Calc.list) {
        const slide = item.box.closest('section.slide');
        const i = Stage.slides.indexOf(slide);
        if (i < 0) continue;
        for (const el of item.inputs.filter((x) => x.type === 'range')) {
          const keep = el.value;
          try {
            for (const [v, end] of [[el.min || '0', '최솟값'], [el.max || '100', '최댓값']]) {
              el.value = v;
              Calc.update(item);
              measure(slide, i, `슬라이더 ${el.name}를 ${end} ${v}로 옮겼을 때`);
            }
          } finally { el.value = keep; Calc.update(item); }
        }
        // 그래프 위 끌 수 있는 점: 범위의 네 귀퉁이(눈금에 붙인 자리)로 하나씩 옮겨 잰다(값 글자가 길어지거나 숨은 글이 나오는 경우)
        for (const d of item.drags.filter((x) => x.range)) {
          const keep = [d.x, d.y];
          const name = `점 ${d.label || d.names.join(', ')}`;
          try {
            for (const [cx, cy, where] of [[0, 0, '왼쪽 아래'], [1, 1, '오른쪽 위'], [0, 1, '왼쪽 위'], [1, 0, '오른쪽 아래']]) {
              d.x = Plot.snap(d.range[0][cx], d.snap[0], d.range[0]);
              d.y = Plot.snap(d.range[1][cy], d.snap[1], d.range[1]);
              Calc.update(item);
              measure(slide, i, `${name}을(를) ${where} 끝 (${Expr.format(d.x)}, ${Expr.format(d.y)})로 옮겼을 때`);
            }
          } finally { [d.x, d.y] = keep; Calc.update(item); }
        }
        const groups = new Map();
        for (const b of item.sets) groups.set(b.dataset.set, (groups.get(b.dataset.set) || []).concat(b));
        for (const group of groups.values()) {
          const keep = group.map((b) => b.getAttribute('aria-pressed'));
          try {
            for (const b of group) {
              for (const x of group) x.setAttribute('aria-pressed', String(x === b));
              Calc.update(item);
              measure(slide, i, `단추 「${b.textContent.trim().slice(0, 12)}」를 눌렀을 때`);
            }
          } finally {
            group.forEach((b, k) => b.setAttribute('aria-pressed', keep[k]));
            Calc.update(item);
          }
        }
      }
    } finally {
      emit('audit-restore');
      Stepper.restore(stepperSnap, 'audit');
      for (const snapshot of snapshots) {
        snapshot.slide.classList.toggle('is-active', snapshot.active);
        for (const step of snapshot.steps) step.el.classList.toggle('is-shown', step.shown);
      }
      root.classList.toggle('ch-auditing', wasAuditing);
      // 표시 상태를 되돌릴 때 다시 시작된 슬라이드 등장·단계 전환 효과는 바로 끝낸다(점검할 때마다 깜박이지 않게)
      if (!wasAuditing && Stage.deck.getAnimations) {
        void Stage.deck.offsetWidth;
        for (const a of Stage.deck.getAnimations({ subtree: true })) a.finish();
      }
    }
    const info = this.checkParts(err, warn);
    return { ok: !errors.length, errors, warnings,
      info: Object.assign({ slides: Stage.slides.length, aiAdded: qsa('[data-ai]', Stage.deck).length }, info) };
  },

  // 부품 작성 실수, 단계형 슬라이더의 시작 값, 활동 장 비율(설계서 7.2-5: 3분의 1 이상)
  checkParts(err, warn) {
    const at = (el) => { const i = Stage.slides.indexOf(el.closest('section.slide')); return i < 0 ? null : i; };
    const part = (el, msg) => err(at(el), 'part', `${this.describe(el)}: ${msg}`);
    for (const el of Stepper.orphans || []) part(el, '어느 단계 막대에 딸린 것인지 몰라요(data-for="단계 막대 id")');
    for (const st of Stepper.all) {
      for (const t of st.targets) {
        const nums = (t.dataset.only != null ? String(t.dataset.only).split(/[\s,]+/) : [t.dataset.at]).map(Number);
        if (nums.some((v) => !Number.isInteger(v) || v < 0 || v > st.max)) part(t, `단계 번호는 0~${st.max}이어야 해요`);
      }
    }
    for (const item of Calc.list.concat(Plot.list, Particles.list)) for (const e of item.errors) part(e.el, e.msg);
    for (const box of qsa('.sort', Stage.deck)) {
      const bins = qsa('.bin[data-bin]', box).map((b) => b.dataset.bin);
      const cards = qsa('[data-bin]:not(.bin)', box);
      if (!bins.length || !cards.length) part(box, '칸(.bin[data-bin])과 카드([data-bin])가 모두 있어야 해요');
      for (const c of cards) if (!bins.includes(c.dataset.bin)) part(c, `data-bin="${c.dataset.bin}"인 칸이 없어요`);
    }
    for (const box of qsa('.quiz', Stage.deck)) {
      if (!box.querySelector('.opt')) part(box, '보기(.opt)가 없어요');
      else if (!box.querySelector('.opt[data-ok]')) part(box, '정답 보기(data-ok)가 없어요');
    }
    for (const fig of qsa('figure.map-reveal', Stage.deck)) {
      const st = Stepper.all.find((s) => s.el === fig);
      const froms = qsa('[data-from]', fig).map((p) => Number(p.dataset.from));
      if (!froms.length) part(fig, '열릴 땅(svg 안 [data-from] 다각형)이 없어요');
      if (st && froms.some((v) => !Number.isInteger(v) || v < 1 || v > st.max)) part(fig, `data-from은 1~${st.max}이어야 해요`);
    }
    for (const ol of qsa('ol.yearline', Stage.deck)) if (!ol.querySelector('li[data-year]')) part(ol, '연도(li[data-year])가 없어요');
    for (const ol of qsa('ol.order', Stage.deck)) if (ol.querySelectorAll(':scope > li').length < 2) part(ol, '항목이 2개 이상이어야 해요');
    for (const box of qsa('.poll', Stage.deck)) if (Poll.names(box).length < 2) part(box, '보기가 2개 이상이어야 해요(data-options="가|나")');
    for (const fig of qsa('figure.labeling', Stage.deck)) {
      const lbs = qsa('.lb', fig);
      if (lbs.length < 2) part(fig, '이름표(.lb)가 2개 이상이어야 해요');
      for (const lb of lbs) if (!lb.style.getPropertyValue('--x') || !lb.style.getPropertyValue('--y')) part(lb, '자리가 없어요(style="--x:30%; --y:40%")');
    }
    for (const box of qsa('.video', Stage.deck)) if (!Media.parse(box.dataset.youtube)) part(box, '유튜브 주소나 영상 ID를 읽지 못했어요(data-youtube)');
    for (const a of qsa('a.link-card', Stage.deck)) if (!/^https?:\/\//i.test(a.getAttribute('href') || '')) part(a, '주소는 http:// 또는 https://로 시작해야 해요(href)');
    // 엔진 부품 밖의 슬라이더가 최솟값이 아닌 곳에서 시작하면 단계형인지 확인하게 한다(7.2-9)
    for (const r of qsa('input[type="range"]', Stage.deck)) {
      if (r.closest('.calc, .ch-stops, .ch-yearline')) continue;
      // 결과를 가림막으로 가린 장은 기준값에서 시작해도 된다(조건을 비교하는 막대)
      const home = r.closest('section.slide');
      if (home && qsa('[class*="veil"]', home).some((v) => /(^|[\s-])veil(\s|$)/.test(v.getAttribute('class')) && !v.closest('.map-reveal, .reveal, .switch'))) continue;
      if (Number(r.defaultValue || r.getAttribute('value') || r.min || 0) !== Number(r.min || 0)) {
        warn(at(r), 'not-veiled', `${this.describe(r)}: 단계를 여는 막대라면 '시작'(최솟값)에서 시작하세요`);
      }
    }
    // 활동 = 입력에 따라 화면이 달라지는 부품. 글만 차례로 여는 .reveal·.switch는 그림·도식·계산이 함께 있을 때만 센다.
    const ACT = '.map-reveal, .ch-yearline, .sort, .labeling, .quiz, .short, .ch-order, .calc, .plot, .ch-plot-drag, .particles, input[type="range"]:not(.ch-stops input), [data-activity]';
    const visual = (st) => st.el.matches('[data-name]') || !!st.el.closest('.calc')
      || !!st.el.querySelector('.veil, img, svg, figure, canvas');
    // 단추만 있고 그림·수치·입력이 하나도 없는 장의 data-activity는 '누르면 글만 바뀌는 것'이다. 알리고, 활동 장으로 세지 않는다.
    const RICH = 'svg, canvas, img, video, meter, progress, input, select, textarea, [data-expr], .particles, .plot';
    const SOLVE = '.quiz, .sort, .labeling, .ch-order, .short, .poll, .calc, .map-reveal, .ch-yearline, .ch-stops';
    const textOnly = new Set();
    for (const el of qsa('[data-activity]', Stage.deck)) {
      const s = el.closest('section.slide');
      if (!s || s.querySelector(RICH) || s.querySelector(SOLVE) || !s.querySelector('button, [role="button"]')) continue;
      if (!textOnly.has(s)) warn(at(el), 'text-only', `${this.describe(el)}: 단추를 누르면 글만 바뀌는 활동으로 보여요. 고른 값에 따라 그림, 수치, 그래프가 계산되어 바뀌게 하세요(확인용 장이면 data-activity를 떼세요)`);
      textOnly.add(s);
    }
    const activityPages = Stage.slides.map((s, i) => ((!textOnly.has(s) && s.querySelector(ACT))
      || (Stepper.bySlide[i] || []).some((st) => (st.el.matches('.reveal, .switch') ? visual(st) : true)) ? i + 1 : 0)).filter(Boolean);
    const activities = activityPages.length;
    const total = Stage.slides.length;
    if (total > 40) warn(null, 'long-deck', `장이 ${total}장이에요. 40장을 넘으면 차시별로 파일을 나누세요`);
    const plain = document.documentElement.dataset.mode === 'plain';   // 기본 변환(판서 보조) 파일은 활동을 넣지 않는다
    if (!plain && total >= 3 && activities * 3 < total) warn(null, 'few-activities', `활동 장이 ${activities}/${total}장이에요. 3분의 1(${Math.ceil(total / 3)}장) 이상이 되게 하세요`);
    // 표지 그림(.cover-art)이 제목·글을 가리면 경고(넘침과 달리 무대 안에서 겹치는 것)
    for (const [i, s] of Stage.slides.entries()) {
      const art = s.querySelector('img.cover-art');
      if (!art) continue;
      const shown = s.classList.contains('is-active');
      if (!shown) s.classList.add('ch-measure');
      const a = art.getBoundingClientRect();
      for (const el of qsa('h1, h2, h3, p, .kicker', s)) {
        if (el.closest('.art-cap') || !el.textContent.trim()) continue;
        // 상자 폭이 아니라 실제 글자가 놓인 범위로 잰다
        const range = document.createRange();
        range.selectNodeContents(el);
        const r = range.getBoundingClientRect();
        if (r.width && r.right > a.left + 4 && r.left < a.right && r.bottom > a.top && r.top < a.bottom) {
          warn(i, 'overlap', `${this.describe(el)}이(가) 표지 그림과 겹쳐요(제목 폭을 줄이거나 <br>로 나누세요)`);
        }
      }
      if (!shown) s.classList.remove('ch-measure');
    }
    this.checkWriting(warn);
    this.checkMotion(warn);
    const imgs = qsa('img[data-ppt]', Stage.deck);
    return { activities, activityPages, placeholders: imgs.length, emptyPlaceholders: imgs.filter((x) => !x.getAttribute('src')).length };
  },

  // 학생이 보는 화면에 만드는 쪽 이야기가 섞였는지, 문제 정답이 한 자리에 몰렸는지 본다.
  // 2026-10 연수 결과물에서 되풀이된 실수다: 장 아래의 '원본 PPT를 재구성함', '수업용으로만 쓰고 공개하지 마세요', '익스플로라그램 ①' 꼬리표.
  META: [
    [/원본\s?PPT|PPT\s?\d+\s?쪽|PPT(?:의|에서|에|가|는)\s?(?:설명|표기|예시|표현|보충|계산|제시|활용|인용|수록)|PPT\s?(?:예제|계산|사례)(?:의|를|을|처럼)/, '원본 PPT 이야기가'],
    [/익스플로라그램\s?[①-⑳\d]|손잡이\s?[①-⑳\d]/, '만드는 쪽에서 쓰는 이름이'],
    [/수업용으로만\s?(?:사용|쓰)|인터넷에\s?공개하지/, '저작권 안내가'],
    [/엔진\s?(?:툴바|기능)|이\s?HTML은|HTML을\s?열/, '파일 사용 안내가'],
    [/수업\s?전(?:에)?\s?교사가|교사가\s?수업\s?전/, '선생님께 하는 말이'],
  ],

  // 직접 짠 익스플로라그램(엔진 부품 밖의 슬라이더·고르기가 있는 장)을 본다. 2026-10 연수의 ChatGPT판 삼투 수업은
  // 엔진에 입자 상자가 있는데도 입자를 손으로 그렸고, 슬라이더를 밀면 그림이 한 번에 바뀌기만 했다.
  // 수업 스크립트·CSS에 움직임이 조금이라도 있으면 둘 다 알리지 않는다(소음을 줄인다). 경고라 툴바 「점검 N」에는 세지 않는다.
  checkMotion(warn) {
    const ENGINE = '.calc, .ch-stops, .ch-yearline, .ch-stepper, .particles, .plot, .poll';
    const hand = [];
    Stage.slides.forEach((s, i) => {
      const own = qsa('input[type="range"], select', s).filter((x) => !x.closest(ENGINE));
      if (own.length && !own.some((x) => x.hasAttribute('data-play'))) hand.push([s, i]);
    });
    if (!hand.length) return;
    const mine = (el) => !/exploragram engine v\d/.test(el.textContent.slice(0, 400));   // --offline으로 넣은 엔진은 뺀다
    const js = qsa('script:not([src])').filter(mine).map((el) => el.textContent).join('\n');
    const css = qsa('style').filter(mine).map((el) => el.textContent).join('\n');
    if (/requestAnimationFrame|\.animate\(|setInterval/.test(js) || /transition|@keyframes|animation\s*:/.test(css)) return;
    warn(hand[0][1], 'static-model', `직접 짠 익스플로라그램(${hand.map(([, i]) => i + 1).join(', ')}쪽)은 손잡이를 움직이면 그림이 한 번에 바뀌어요. 그림을 계산 상자(.calc)의 data-attr, data-style, data-value로 바꾸면 엔진이 0.6초 동안 움직여 보여 줘요. 시간이 흐르는 실험이면 슬라이더에 data-play를 붙이세요`);
    // 움직이지 않는 점 그림이 많으면 입자 상자를 권한다(농도를 점으로 나타낸 정지 그림일 수도 있어 경고로만)
    for (const [s, i] of hand) {
      if (s.querySelector('.particles')) continue;
      const dots = qsa('svg circle', s).filter((c) => !c.closest('.plot')).length;
      if (dots >= 12) warn(i, 'use-part', `입자 ${dots}개를 직접 그렸어요. 입자가 막을 오가며 움직이는 모습은 입자 상자(figure.particles)로 만드세요`);
    }
  },

  checkWriting(warn) {
    const flat = (t) => String(t || '').replace(/⁠/g, '').replace(/\s+/g, ' ');
    const texts = Stage.slides.map((slide) => {
      const hidden = qsa('[data-why], [data-hint]', slide).map((el) => `${el.dataset.why || ''} ${el.dataset.hint || ''}`).join(' ');
      let text = slide.textContent;
      for (const ph of qsa('.ch-ppt-ph', slide)) text = text.replace(ph.textContent, ' ');   // 엔진이 띄운 빈 그림 자리 안내는 뺀다
      return flat(`${slide.dataset.sec || ''} ${text} ${hidden}`);
    });
    // 같은 종류는 한 줄로 모아 쪽 번호를 적는다(장마다 적으면 알림이 수십 줄이 된다)
    for (const [re, what] of this.META) {
      const hits = texts.map((t, i) => [i, re.exec(t), t]).filter((x) => x[1]);
      if (!hits.length) continue;
      const [first, m, t] = hits[0];
      const quote = t.slice(Math.max(0, m.index - 6), m.index + m[0].length + 10).trim();
      warn(first, 'meta-text', `학생이 보는 장에 ${what} 있어요(${hits.map((x) => x[0] + 1).join(', ')}쪽): 「${quote}」. 화면에서 빼고 선생님께 드릴 말은 전달 메모(채팅 답변)에 쓰세요`, null, what);
    }
    const spots = Quiz.list.filter((q) => !q.multi && q.opts.length >= 2)
      .map((q) => q.opts.findIndex((o) => o.hasAttribute('data-ok'))).filter((k) => k >= 0);
    if (spots.length >= 3 && spots.every((k) => k === spots[0])) {
      warn(null, 'quiz-spot', `문제 ${spots.length}개의 정답이 모두 ${spots[0] + 1}번이에요. 정답 자리를 섞으세요`);
    }
  },

  toggle() {
    if (this.panel.classList.contains('is-open')) { this.close(); return; }
    Panels.close();
    Toolbar.closePop();
    const report = this.run();
    this.remember(report);
    this.mark();
    this.render(report);
    this.panel.classList.add('is-open');
    document.documentElement.classList.add('ch-audit-on');
  },

  close() {
    this.panel.classList.remove('is-open');
    document.documentElement.classList.remove('ch-audit-on');
  },

  render(report) {
    const items = report.errors.concat(report.warnings);
    const title = report.ok ? `자동 점검: 오류 없음 · 경고 ${report.warnings.length}`
      : `자동 점검: 오류 ${report.errors.length} · 경고 ${report.warnings.length}`;
    this.panel.replaceChildren(h('h2', { text: title }),
      items.length ? this.actions(report) : '',   // 목록이 길어도 단추가 먼저 보이게 위에 둔다
      items.length ? h('ul', null, ...items.map((item) => h('li', { class: `is-${item.level}` },
        item.slide == null ? h('span', { text: item.msg })
          : h('button', { type: 'button', text: `${item.slide + 1}쪽 · ${item.msg}`,
            onclick: () => Nav.go(item.slide, true) })))) : h('p', { text: '고칠 것이 없어요.' }),
      h('p', { class: 'ch-audit-info', text: `슬라이드 ${report.info.slides}장 · 활동 장 ${report.info.activities}장(${report.info.activityPages.join(', ')}쪽) · AI 추가 표시 ${report.info.aiAdded}곳 (점선으로 보임)` }));
  },

  // 고칠 곳을 AI에게 넘기는 단추와, 툴바 알림을 끄는 단추
  actions(report) {
    const said = h('p', { class: 'ch-audit-said', role: 'status', 'aria-live': 'polite' });
    const copy = h('button', { type: 'button', class: 'ch-audit-btn is-main', text: 'AI에게 보낼 말 복사', onclick: async () => {
      said.textContent = (await this.copy(this.prompt(report)))
        ? '복사했어요. 이 파일을 만든 AI 채팅에 붙여 넣으세요.' : '복사하지 못했어요. 위 목록을 직접 적어 보내 주세요.';
    } });
    const quiet = this.state && this.state.errors && !this.state.off
      ? h('button', { type: 'button', class: 'ch-audit-btn', text: '이 파일은 그만 알리기', onclick: () => {
        this.state.off = true;
        Store.set(this.storeKey(), this.state);
        this.mark();
        quiet.remove();
        said.textContent = '툴바의 「점검」 단추를 껐어요. ⚙ 설정의 「자동 점검」에서 다시 볼 수 있어요.';
      } }) : null;
    return h('div', { class: 'ch-audit-actions' }, h('div', { class: 'ch-audit-row' }, copy, quiet), said);
  },
};

/* ---- 43-parts.js ---- */
// 공통 부품의 시작점과 정답 상자·그림 확대. 부품은 Nav가 단계를 모으기 전에 만든다(99-boot).
const Parts = {
  init() {
    TocSlide.init();
    Answer.init();
    Blank.init();
    Zoom.init();
    Stepper.init();
    MapReveal.init();
    Yearline.init();
    Sort.init();
    Quiz.init();
    Short.init();
    Order.init();
    Calc.init();
    Plot.init();
    Particles.init();
    Play.init();     // 계산 상자 뒤: 재생이 보내는 input을 계산 상자가 받는다
    PptFill.init();
    Timer.init();
    Picker.init();
    Score.init();
    Checklist.init();
    Hotspots.init();
    Poll.init();
    Labeling.init();
    Media.init();
    Stepper.sort();   // 모든 단계 막대를 만든 뒤 문서 순서로 정렬하고 0단계로 둔다(계산 상자는 ch-stepper 이벤트로 다시 계산)
  },
};

// 정답 상자: <div class="answer">…</div>. 안에 .step이 없으면 내용 전체를 한 단계로 묶고 가운데 ✓ 단추를 단다.
const Answer = {
  init() {
    for (const box of qsa('.answer', Stage.deck)) {
      if (!box.querySelector('.step')) {
        const wrap = h('div', { class: 'step' });
        wrap.append(...box.childNodes);
        box.append(wrap);
      }
      box.append(h('button', { type: 'button', class: 'ch-check', 'aria-label': '정답 보기',
        onclick: (e) => { this.reveal(box); e.currentTarget.blur(); } }, icon('check')));
    }
  },

  // 상자 안 첫 단계까지 연다. 다른 장의 상자는 무시한다.
  reveal(box) { Nav.revealTo(box.querySelector('.step')); },
};

// 목차 슬라이드: <section class="slide toc">에 data-sec 묶음 목록을 만든다(누르면 그 묶음의 첫 장으로).
const TocSlide = {
  init() {
    for (const slide of qsa('section.slide.toc', Stage.deck)) {
      const groups = [];
      Stage.slides.forEach((s, i) => {
        const sec = s.dataset.sec;
        if (!sec || s === slide) return;
        if (!groups.length || groups[groups.length - 1].sec !== sec) groups.push({ sec, i });
      });
      if (!groups.length) continue;
      const ol = h('ol', { class: 'ch-toc-list' }, ...groups.map((g) => h('li', null, h('button', {
        type: 'button', onclick: (e) => { Nav.go(g.i); e.currentTarget.blur(); },
      }, h('span', { text: g.sec }), h('small', { text: `${g.i + 1}쪽` })))));
      if (!slide.querySelector('h1, h2')) slide.prepend(h('h2', { text: '차례' }));
      slide.append(ol);
    }
  },
};

// 빈칸: <span class="blank">확산</span>. 핵심어를 가렸다가 누르면 연다(다시 누르면 가린다). 펜을 든 채로도 톡 누르면 된다.
const Blank = {
  init() {
    for (const b of qsa('.blank', Stage.deck)) {
      b.setAttribute('role', 'button');
      b.setAttribute('aria-pressed', 'false');
      b.tabIndex = 0;
      const flip = () => b.setAttribute('aria-pressed', String(b.getAttribute('aria-pressed') !== 'true'));
      b.addEventListener('click', flip);
      b.addEventListener('keydown', (e) => {
        if (e.key !== 'Enter' && e.key !== ' ') return;
        e.preventDefault();
        e.stopPropagation();
        flip();
      });
    }
    // 점검·다 연 화면: 빈칸도 연다(열면 굵어져 폭이 조금 바뀐다)
    let snap = null;
    on('audit-expand', () => {
      snap = qsa('.blank', Stage.deck).map((b) => [b, b.getAttribute('aria-pressed')]);
      for (const [b] of snap) b.setAttribute('aria-pressed', 'true');
    });
    on('audit-restore', () => {
      for (const [b, v] of snap || []) b.setAttribute('aria-pressed', v);
      snap = null;
    });
  },
};

// 그림 확대: figure.fig 안 그림. 확대 단추나 손 모드에서 그림을 누르면 크게 본다.
const Zoom = {
  el: null,

  init() {
    this.el = h('div', { class: 'ch-zoom', role: 'dialog', 'aria-label': '그림 크게 보기',
      onclick: () => this.close() }, h('img', { alt: '' }), h('p'));
    document.body.append(this.el);
    for (const fig of qsa('figure.fig', Stage.deck)) {
      const img = fig.querySelector('img');
      if (!img || fig.dataset.zoom === 'off') continue;   // 단추가 그림 속 글자를 가리면 data-zoom="off"
      const open = () => this.open(img, fig.querySelector('figcaption'));
      img.addEventListener('click', () => { if (Tools.current === 'hand') open(); });
      fig.append(h('button', { type: 'button', class: 'ch-zoom-btn', 'aria-label': '그림 크게 보기',
        onclick: (e) => { open(); e.currentTarget.blur(); } }, icon('zoom')));
    }
    on('panels-close', () => this.close());
    on('show', () => this.close());
    on('key', (e) => { if (keyName(e) === 'escape') this.close(); });
  },

  get isOpen() { return !!this.el && this.el.classList.contains('is-open'); },

  open(img, caption) {
    if (!img.getAttribute('src')) return;   // 비어 있는 그림 자리
    const [big, text] = this.el.children;
    big.src = img.currentSrc || img.src;
    big.alt = img.alt;
    text.textContent = caption ? caption.textContent.replace(/⁠/g, '').trim() : img.alt;
    this.el.classList.add('is-open');
  },

  close() { if (this.el) this.el.classList.remove('is-open'); },
};

/* ---- 50-expr.js ---- */
// 순수 식 해석기: 계산 상자(.calc)와 그래프(.plot)가 쓴다. eval 없이 재귀 하강으로 읽어 함수로 바꾼다.
// 문법: 수, '글자', + - * / % ^, 비교, && || !, 조건 ? 가 : 나, 함수, 상수 pi e.
const EXPR_DEPTH = 200;

// 반올림은 절댓값 기준(-2.5 → -3). 1.005 같은 이진수 오차는 지수 표기로 피한다.
function exprRound(x, n) {
  const d = Math.trunc(Number(n) || 0);
  if (!Number.isFinite(x)) return x;
  const a = Math.abs(x);
  const r = Math.sign(x) * (/e/.test(String(a)) ? Math.round(a * 10 ** d) / 10 ** d
    : Number(`${Math.round(Number(`${a}e${d}`))}e${-d}`));
  return Object.is(r, -0) ? 0 : r;
}

const EXPR_FUNCS = Object.assign(Object.create(null), {
  abs: Math.abs, floor: Math.floor, ceil: Math.ceil, sqrt: Math.sqrt, exp: Math.exp, sign: Math.sign,
  sin: Math.sin, cos: Math.cos, tan: Math.tan, asin: Math.asin, acos: Math.acos, atan: Math.atan,
  pow: Math.pow, ln: Math.log, log: (x, b) => (b == null ? Math.log10(x) : Math.log(x) / Math.log(b)),
  min: (...a) => Math.min(...a), max: (...a) => Math.max(...a),
  round: (x, n) => exprRound(x, n),
  rad: (d) => (d * Math.PI) / 180, deg: (r) => (r * 180) / Math.PI,
  clamp: (x, lo, hi) => Math.max(lo, Math.min(hi, x)),
  if: (c, a, b) => (c ? a : b),
  len: (s) => Array.from(String(s == null ? '' : s)).length,   // 글자 수
  fix: (x, n) => Expr.format(Number(x), Math.max(0, Math.min(10, Math.trunc(Number(n) || 0)))),
});
const EXPR_CONSTS = Object.assign(Object.create(null), { pi: Math.PI, e: Math.E, true: true, false: false });
// 객체 기본 속성 이름은 변수로 쓰지 못하게 막는다(엔진은 hasOwnProperty로만 찾지만 실수를 일찍 알린다).
const EXPR_BAD = new Set(['__proto__', 'constructor', 'prototype', 'toString', 'valueOf', 'hasOwnProperty',
  'isPrototypeOf', 'propertyIsEnumerable', 'toLocaleString', '__defineGetter__', '__defineSetter__',
  '__lookupGetter__', '__lookupSetter__']);
const EXPR_OPS = { '×': '*', '÷': '/', '−': '-', '≤': '<=', '≥': '>=', '≠': '!=' };

const Expr = {
  tokenize(src) {
    const out = [];
    let i = 0;
    while (i < src.length) {
      const c = src[i];
      if (/\s/.test(c)) { i++; continue; }
      const num = /^(?:\d+\.?\d*|\.\d+)(?:[eE][+-]?\d+)?/.exec(src.slice(i));
      if (num) { out.push({ t: 'num', v: Number(num[0]), at: i }); i += num[0].length; continue; }
      if (c === '"' || c === "'") {
        const end = src.indexOf(c, i + 1);
        if (end < 0) throw this.fail('글자를 닫는 따옴표가 없어요', i);
        out.push({ t: 'str', v: src.slice(i + 1, end), at: i });
        i = end + 1;
        continue;
      }
      const id = /^[\p{L}_][\p{L}\p{N}_]*/u.exec(src.slice(i));
      if (id) { out.push({ t: 'id', v: id[0], at: i }); i += id[0].length; continue; }
      const two = src.slice(i, i + 2);
      if (['==', '!=', '<=', '>=', '&&', '||'].includes(two)) { out.push({ t: 'op', v: two, at: i }); i += 2; continue; }
      if (EXPR_OPS[c]) { out.push({ t: 'op', v: EXPR_OPS[c], at: i }); i++; continue; }
      if ('+-*/%^!?:(),<>'.includes(c)) { out.push({ t: 'op', v: c, at: i }); i++; continue; }
      throw this.fail(`'${c}'는 식에 쓸 수 없어요`, i);
    }
    out.push({ t: 'end', v: '', at: src.length });
    return out;
  },

  fail(msg, at) {
    const err = new Error(msg);
    err.at = at;
    return err;
  },

  // src → { ok, fn(scope), vars, error, at }
  compile(src) {
    const vars = new Set();
    try {
      const toks = this.tokenize(String(src == null ? '' : src));
      let p = 0;
      let depth = 0;
      const peek = () => toks[p];
      const isOp = (v) => toks[p].t === 'op' && toks[p].v === v;
      const take = (v) => {
        if (!isOp(v)) throw this.fail(v === ')' ? '괄호가 닫히지 않았어요' : `'${v}'가 필요해요`, peek().at);
        p++;
      };
      const deeper = () => { if (++depth > EXPR_DEPTH) throw this.fail('식이 너무 깊어요', peek().at); };
      const binary = (next, ops, make) => () => {
        let left = next();
        while (peek().t === 'op' && ops.includes(peek().v)) {
          const op = toks[p++].v;
          const right = next();
          left = make(op, left, right);
        }
        return left;
      };
      const num = (v) => (typeof v === 'number' ? v : Number(v));
      const loose = (a, b) => {
        if (typeof a === 'string' && typeof b === 'string') return a === b;
        const x = num(a);
        const y = num(b);
        return Number.isNaN(x) || Number.isNaN(y) ? String(a) === String(b) : x === y;
      };
      const expr = () => {
        deeper();
        const cond = or();
        let out = cond;
        if (isOp('?')) {
          p++;
          const a = expr();
          take(':');
          const b = expr();
          out = (s) => (cond(s) ? a(s) : b(s));
        }
        depth--;
        return out;
      };
      const unary = () => {
        deeper();
        let out;
        if (isOp('-') || isOp('+') || isOp('!')) {
          const op = toks[p++].v;
          const arg = unary();
          out = op === '-' ? (s) => -num(arg(s)) : op === '+' ? (s) => num(arg(s)) : (s) => !arg(s);
        } else {
          const base = primary();
          if (isOp('^')) {
            p++;
            const ex = unary();
            out = (s) => Math.pow(num(base(s)), num(ex(s)));
          } else out = base;
        }
        depth--;
        return out;
      };
      const mul = binary(unary, ['*', '/', '%'], (op, l, r) => (op === '*' ? (s) => num(l(s)) * num(r(s))
        : op === '/' ? (s) => num(l(s)) / num(r(s)) : (s) => num(l(s)) % num(r(s))));
      const add = binary(mul, ['+', '-'], (op, l, r) => (op === '-' ? (s) => num(l(s)) - num(r(s)) : (s) => {
        const a = l(s);
        const b = r(s);
        if (typeof a === 'string' || typeof b === 'string') {
          return (typeof a === 'string' ? a : this.format(a)) + (typeof b === 'string' ? b : this.format(b));
        }
        return num(a) + num(b);
      }));
      const cmp = binary(add, ['<', '<=', '>', '>='], (op, l, r) => (s) => {
        const a = num(l(s));
        const b = num(r(s));
        return op === '<' ? a < b : op === '<=' ? a <= b : op === '>' ? a > b : a >= b;
      });
      const eq = binary(cmp, ['==', '!='], (op, l, r) => (op === '==' ? (s) => loose(l(s), r(s)) : (s) => !loose(l(s), r(s))));
      const and = binary(eq, ['&&'], (op, l, r) => (s) => !!(l(s) && r(s)));
      const or = binary(and, ['||'], (op, l, r) => (s) => !!(l(s) || r(s)));
      const primary = () => {
        const tk = peek();
        if (tk.t === 'num' || tk.t === 'str') { p++; const v = tk.v; return () => v; }
        if (isOp('(')) { p++; const inner = expr(); take(')'); return inner; }
        if (tk.t === 'id') {
          p++;
          const name = tk.v;
          if (isOp('(')) {
            p++;
            const fn = EXPR_FUNCS[name];
            if (!fn) throw this.fail(`모르는 함수예요: ${name}`, tk.at);
            const args = [];
            if (!isOp(')')) {
              args.push(expr());
              while (isOp(',')) { p++; args.push(expr()); }
            }
            take(')');
            return (s) => fn(...args.map((a) => a(s)));
          }
          if (EXPR_BAD.has(name)) throw this.fail(`${name}은(는) 이름으로 쓸 수 없어요`, tk.at);
          if (name in EXPR_CONSTS) { const v = EXPR_CONSTS[name]; return () => v; }
          if (EXPR_FUNCS[name]) throw this.fail(`${name}은(는) 함수예요. ${name}( )처럼 써 주세요`, tk.at);
          vars.add(name);
          return (s) => {
            if (!Object.prototype.hasOwnProperty.call(s, name)) throw new Error(`모르는 이름이에요: ${name}`);
            return s[name];
          };
        }
        throw this.fail(tk.t === 'end' ? '식이 덜 끝났어요' : `여기에 '${tk.v}'가 올 수 없어요`, tk.at);
      };
      const root = expr();
      if (peek().t !== 'end') throw this.fail(`'${peek().v}' 앞에서 식이 끝나야 해요`, peek().at);
      return { ok: true, fn: root, vars: Array.from(vars), error: '', at: -1 };
    } catch (err) {
      return { ok: false, fn: null, vars: Array.from(vars), error: err.message, at: Number.isInteger(err.at) ? err.at : -1 };
    }
  },

  // 'a = 식; b = 식' → { ok, list: [{ name, fn, src }], error }. 따옴표 안의 ;는 나누지 않는다.
  lets(src) {
    const parts = [];
    let cur = '';
    let quote = '';
    for (const c of String(src || '')) {
      if (quote) { if (c === quote) quote = ''; cur += c; continue; }
      if (c === '"' || c === "'") quote = c;
      if (c === ';') { parts.push(cur); cur = ''; continue; }
      cur += c;
    }
    parts.push(cur);
    const list = [];
    for (const part of parts) {
      if (!part.trim()) continue;
      const m = /^\s*([\p{L}_][\p{L}\p{N}_]*)\s*=(?!=)([\s\S]*)$/u.exec(part);
      if (!m) return { ok: false, list, error: `'이름 = 식' 꼴이 아니에요: ${part.trim()}` };
      const name = m[1];
      if (EXPR_BAD.has(name) || name in EXPR_CONSTS || EXPR_FUNCS[name]) return { ok: false, list, error: `${name}은(는) 이름으로 쓸 수 없어요` };
      const c = this.compile(m[2]);
      if (!c.ok) return { ok: false, list, error: `${name}: ${c.error}` };
      list.push({ name, fn: c.fn, src: m[2].trim(), vars: c.vars });
    }
    return { ok: true, list, error: '' };
  },

  // 화면 표시: digits가 있으면 그 자리까지, 없으면 소수 셋째 자리까지 쓰고 끝의 0을 지운다.
  format(v, digits) {
    if (typeof v === 'boolean') return v ? '참' : '거짓';
    if (typeof v === 'string') return v;
    const x = Number(v);
    if (!Number.isFinite(x)) return '?';
    if (Number.isInteger(digits) && digits >= 0) {
      const s = exprRound(x, digits).toFixed(digits);
      return /^-0(\.0*)?$/.test(s) ? s.slice(1) : s;
    }
    const a = Math.abs(x);
    if (a !== 0 && (a >= 1e9 || a < 1e-3)) {
      const [m, ex] = x.toExponential(2).split('e');
      const sup = { '-': '⁻', '+': '', 0: '⁰', 1: '¹', 2: '²', 3: '³', 4: '⁴', 5: '⁵', 6: '⁶', 7: '⁷', 8: '⁸', 9: '⁹' };
      return `${m.replace(/\.?0+$/, '')}×10${Array.from(ex).map((c) => sup[c]).join('')}`;
    }
    const r = exprRound(x, 3);
    return String(Object.is(r, -0) ? 0 : r);
  },
};

// 천 단위 쉼표(정수 부분만, ×10ⁿ 꼴은 그대로)
function groupDigits(text) {
  return /×/.test(text) ? text : text.replace(/^(-?)(\d{4,})/, (m, sign, int) => sign + int.replace(/\B(?=(\d{3})+(?!\d))/g, ','));
}

/* ---- 51-stepper.js ---- */
// 단계 막대 공통: 0단계(전부 가림)에서 시작해 한 칸씩 연다. 슬라이더나 단추로 움직이고, → ←로도 움직인다.
// 작성 모양: <div class="reveal" data-stops="시작|1단계|2단계"> … [data-at="1"] … [data-only="2"] … .veil … </div>
//           <div class="switch" data-stops="시작|가|나"> … </div> (단추형)
const Stepper = {
  all: [],
  bySlide: [],
  limit: null,   // (st) → 손으로 열 수 있는 마지막 칸. 실시간 학생 화면이 교사보다 앞 칸을 막는 데 쓴다.

  init() {
    this.all = [];
    this.bySlide = Stage.slides.map(() => []);
    for (const el of qsa('.reveal[data-stops]', Stage.deck)) this.create(el, { ui: 'range' });
    for (const el of qsa('.switch[data-stops]', Stage.deck)) this.create(el, { ui: 'buttons' });
  },

  // 다른 부품(지도, 연표)도 이 함수로 단계 막대를 만든다. 부품 init이 모두 끝나면 Parts가 sort()를 부른다.
  create(el, opts) {
    const o = opts || {};
    const slide = el.closest('section.slide');
    const index = Stage.slides.indexOf(slide);
    if (index < 0) return null;
    const stops = this.parseStops(o.stops || el.dataset.stops);
    const st = {
      el, slide, index, stops, pos: -1, max: stops.length - 1, ui: o.ui || 'range',
      nav: el.dataset.nav !== 'off', listeners: [], input: null, labels: [], buttons: [], hint: null,
      set: (pos, src) => this.set(st, pos, src),
      onChange: (fn) => st.listeners.push(fn),
    };
    el.classList.add('ch-stepper');
    if (!el.dataset.veil) el.dataset.veil = st.ui === 'buttons' ? '단추를 눌러 보자' : '막대를 움직여 하나씩 열어 보자';
    // 가림막 글은 CSS attr()로 띄우므로 .veil 요소마다 옮겨 적는다
    for (const v of qsa('.veil', el)) if (!v.dataset.veil) v.dataset.veil = el.dataset.veil;
    if (st.ui === 'range') this.buildRange(st, o.mount);
    else if (st.ui === 'buttons') this.buildButtons(st, o.mount);
    st.targets = [];
    this.all.push(st);
    this.bySlide[index].push(st);
    if (o.onChange) st.listeners.push(o.onChange);
    return st;
  },

  // '시작|가|나'(또는 배열) → ['시작', '가', '나']. <br>과 줄바꿈은 눈금 이름 안의 줄바꿈. 첫 칸이 '시작'이 아니면 붙인다.
  parseStops(text) {
    const raw = Array.isArray(text) ? text.map(String) : String(text || '').split('|');
    const list = raw.map((s) => s.replace(/<br\s*\/?>/gi, '\n').trim()).filter((s) => s);
    if (list[0] !== '시작') list.unshift('시작');
    return list;
  },

  // 작성자가 둔 막대 자리(.ch-stops) 가운데 이 단계 막대의 것만(안에 든 다른 단계 막대의 것은 빼고)
  ownPlace(el) {
    const hosts = '.reveal[data-stops], .switch[data-stops], figure.map-reveal, .ch-yearline';
    return qsa('.ch-stops', el).find((p) => p.parentElement.closest(hosts) === el && !p.querySelector('input')) || null;
  },

  buildRange(st, mount) {
    const wrap = this.ownPlace(st.el) || h('div', { class: 'ch-stops' });
    st.input = h('input', { type: 'range', min: 0, max: st.max, step: 1, value: 0, 'aria-label': st.el.getAttribute('aria-label') || '단계' });
    const labels = h('div', { class: `ch-stop-labels${st.stops.length > 7 ? ' is-dense' : ''}`, 'aria-hidden': 'true' });
    st.labels = st.stops.map((t, i) => h('span', { text: t, style: `left:${st.max ? (i / st.max) * 100 : 0}%` }));
    labels.append(...st.labels);
    wrap.replaceChildren(st.input, labels);
    if (!wrap.isConnected) {
      if (mount) mount.after(wrap);
      // 작성자가 단계 막대 자체를 grid·flex로 배치했으면 막대가 칸 하나로 끼지 않게 바로 뒤에 둔다
      else if (/grid|flex/.test(getComputedStyle(st.el).display)) st.el.after(wrap);
      else st.el.append(wrap);
    }
    st.input.addEventListener('input', () => this.set(st, Number(st.input.value), 'input'));
    // 손을 뗀 뒤에는 Space·→가 다시 넘기기로 가도록 포커스를 놓는다
    st.input.addEventListener('change', () => st.input.blur());
  },

  buildButtons(st, mount) {
    const row = h('div', { class: 'ch-switch-btns', role: 'group', 'aria-label': st.el.getAttribute('aria-label') || '고르기' });
    st.buttons = st.stops.slice(1).map((t, i) => h('button', {
      type: 'button', class: 'ch-switch-btn', text: t, 'aria-pressed': 'false',
      onclick: (e) => { this.set(st, i + 1, 'input'); e.currentTarget.blur(); },
    }));
    row.append(...st.buttons);
    st.hint = h('p', { class: 'ch-switch-hint', text: st.el.dataset.veil });
    const place = this.ownPlace(st.el);
    if (place) place.replaceWith(row);
    else if (mount) mount.before(row);
    else if (/grid|flex/.test(getComputedStyle(st.el).display)) st.el.before(row);
    else st.el.prepend(row);
    row.after(st.hint);
  },

  // data-at·data-only 요소를 단계 막대에 묶는다: data-for → 가장 가까운 단계 막대 → 그 장의 유일한 단계 막대.
  bindTargets() {
    for (const st of this.all) st.targets = [];
    this.orphans = [];
    for (const el of qsa('[data-at], [data-only]', Stage.deck)) {
      const slide = el.closest('section.slide');
      const index = Stage.slides.indexOf(slide);
      if (index < 0) continue;
      const list = this.bySlide[index];
      let st = null;
      if (el.dataset.for) st = list.find((s) => s.el.id === el.dataset.for) || null;
      else {
        const host = el.closest('.ch-stepper');
        st = host ? list.find((s) => s.el === host) : null;
        if (!st && list.length === 1) st = list[0];
      }
      if (!st) { this.orphans.push(el); continue; }
      el.classList.add(el.hasAttribute('data-only') ? 'ch-only' : 'ch-at');
      st.targets.push(el);
    }
  },

  // 문서 순서로 정렬하고 처음 상태(0단계)를 그린다.
  sort() {
    const order = (a, b) => (a.el.compareDocumentPosition(b.el) & Node.DOCUMENT_POSITION_FOLLOWING ? -1 : 1);
    for (const list of this.bySlide) list.sort(order);
    this.bindTargets();
    for (const st of this.all) this.set(st, 0, 'init');
  },

  set(st, pos, src) {
    let next = clamp(Math.round(Number(pos) || 0), 0, st.max);
    if (src === 'input' && this.limit) next = Math.min(next, Math.max(0, this.limit(st)));
    if (next === st.pos && src !== 'init') {
      if (st.input && st.input.value !== String(next)) st.input.value = String(next);   // 막힌 칸까지 끈 손잡이를 되돌린다
      return;
    }
    const prev = st.pos;
    st.pos = next;
    st.el.dataset.pos = String(next);
    st.el.classList.toggle('is-veiled', next === 0);
    if (st.input) {
      st.input.value = String(next);
      st.input.style.setProperty('--p', `${st.max ? (next / st.max) * 100 : 0}%`);
      st.input.setAttribute('aria-valuetext', st.stops[next].replace(/\n/g, ' '));
    }
    st.labels.forEach((s, i) => s.classList.toggle('is-on', i === next));
    st.buttons.forEach((b, i) => b.setAttribute('aria-pressed', String(i + 1 === next)));
    if (st.hint) st.hint.hidden = next !== 0;
    for (const el of st.targets) {
      const off = el.hasAttribute('data-only')
        ? !String(el.dataset.only).split(/[\s,]+/).map(Number).includes(next)
        : next < Number(el.dataset.at);
      el.classList.toggle('ch-off', off);
    }
    for (const fn of st.listeners) {
      try { fn(next, prev, src); } catch (err) { console.error('[exploragram] stepper', err); }
    }
    st.el.dispatchEvent(new CustomEvent('ch-stepper', { bubbles: true, detail: { pos: next, prev, label: st.stops[next], src } }));
  },

  shown(st) { return !st.el.closest('.step:not(.is-shown)'); },

  // → : 같은 장에서 다음 미공개 단계(beforeEl)보다 앞에 있는 단계 막대를 한 칸 연다. 열었으면 true.
  advance(index, beforeEl) {
    for (const st of this.bySlide[index] || []) {
      if (!st.nav || !this.shown(st)) continue;
      if (beforeEl && !(st.el.compareDocumentPosition(beforeEl) & Node.DOCUMENT_POSITION_FOLLOWING)) break;
      if (st.pos < st.max) { this.set(st, st.pos + 1, 'nav'); return true; }
    }
    return false;
  },

  // ← : 마지막으로 연 단계(afterEl)보다 뒤에 있는 단계 막대부터 한 칸 닫는다. 닫았으면 true.
  retreat(index, afterEl) {
    const list = (this.bySlide[index] || []).slice().reverse();
    for (const st of list) {
      if (!st.nav || st.pos === 0) continue;
      if (afterEl && !(afterEl.compareDocumentPosition(st.el) & Node.DOCUMENT_POSITION_FOLLOWING)) return false;
      this.set(st, st.pos - 1, 'nav');
      return true;
    }
    return false;
  },

  // 장에 들어올 때: 이전 장에서 돌아오면 끝 칸, 그 밖에는 0단계.
  enter(index, all) {
    for (const st of this.bySlide[index] || []) this.set(st, all ? st.max : 0, 'enter');
  },

  // 인쇄·점검처럼 잠깐 모두 펼쳤다가 되돌릴 때 쓴다.
  snapshot() { return this.all.map((st) => [st, st.pos]); },
  openAll(src) { for (const st of this.all) this.set(st, st.max, src); },
  restore(snap, src) { for (const [st, pos] of snap) this.set(st, pos, src); },
};

on('print-before', () => { Stepper.printSnap = Stepper.snapshot(); Stepper.openAll('print'); });
on('print-after', () => {
  if (Stepper.printSnap) Stepper.restore(Stepper.printSnap, 'print');
  Stepper.printSnap = null;
});

/* ---- 53-map-reveal.js ---- */
// 그림 지도 단계 공개: 교과서 지도 그림 위에 근사 다각형을 겹쳐, 아직 아닌 땅을 회색으로 가렸다가 한 칸씩 연다.
// 작성 모양: <figure class="map-reveal" data-stops="시작|…"><img …><svg viewBox="…">
//             <polygon data-from="1" points="…"/> <polygon data-lost="2" points="…"/></svg><figcaption>…</figcaption></figure>
const MapReveal = {
  list: [],

  init() {
    this.list = [];
    qsa('figure.map-reveal', Stage.deck).forEach((fig, n) => {
      // 지도와 막대를 한 덩어리로 묶어 바깥 칸 배치(grid 등)에서 함께 움직이게 한다
      const holder = h('div', { class: 'ch-map-holder' });
      fig.before(holder);
      holder.append(fig);
      const img = fig.querySelector(':scope > img');
      const svg = fig.querySelector(':scope > svg');
      // 그림과 다각형만 상자로 묶어 그림 설명(figcaption)과 겹치지 않게 한다. 상자가 0단계 가림막이 된다.
      const box = h('div', { class: 'ch-map-box veil' });
      fig.insertBefore(box, img || svg || fig.firstChild);
      if (img) box.append(img);
      if (svg) {
        box.append(svg);
        if (!svg.hasAttribute('preserveAspectRatio')) svg.setAttribute('preserveAspectRatio', 'none');
      }
      if (!fig.querySelector('.approx, .ch-approx')) {
        box.append(h('span', { class: 'ch-approx', text: fig.dataset.approx || '근사 · 회색은 아직 열리지 않은 곳' }));
      }
      const masks = [];
      const lost = [];
      if (svg) {
        const hatch = `ch-hatch-${n + 1}`;
        const defs = document.createElementNS(SVG_NS, 'defs');
        const pat = document.createElementNS(SVG_NS, 'pattern');
        for (const [k, v] of Object.entries({ id: hatch, width: 22, height: 22, patternUnits: 'userSpaceOnUse', patternTransform: 'rotate(45)' })) pat.setAttribute(k, v);
        for (const [w, fill, op] of [[22, '#fff', '.55'], [9, '#C8352B', '.55']]) {
          const r = document.createElementNS(SVG_NS, 'rect');
          for (const [k, v] of Object.entries({ width: w, height: 22, fill, 'fill-opacity': op })) r.setAttribute(k, v);
          pat.append(r);
        }
        defs.append(pat);
        svg.prepend(defs);
        for (const shape of qsa('[data-from]', svg)) {
          shape.classList.add('ch-m');
          const ring = bare(shape.cloneNode(false));
          ring.removeAttribute('data-from');
          ring.removeAttribute('id');   // 복제본이 같은 id를 갖지 않게
          ring.setAttribute('class', 'ch-o');
          svg.append(ring);   // 테두리는 가림 다각형들보다 위에 그린다
          masks.push({ shape, ring, from: Number(shape.dataset.from) });
        }
        for (const shape of qsa('[data-lost]', svg)) {
          shape.classList.add('ch-lost');
          shape.setAttribute('fill', `url(#${hatch})`);
          lost.push({ shape, at: Number(shape.dataset.lost) });
        }
      }
      const item = { fig, masks, lost, st: null };
      item.st = Stepper.create(fig, { ui: 'range', mount: fig, onChange: (pos) => this.render(item, pos) });
      this.list.push(item);
    });
  },

  render(item, pos) {
    for (const { shape, ring, from } of item.masks) {
      shape.classList.toggle('is-open', from <= pos);
      ring.classList.remove('is-new');
      if (from === pos) {
        ring.getBoundingClientRect();   // 같은 칸을 다시 열면 깜빡임을 처음부터
        ring.classList.add('is-new');
      }
    }
    for (const { shape, at } of item.lost) shape.classList.toggle('is-on', at <= pos);
  },
};

/* ---- 54-yearline.js ---- */
// 연표 막대: 연도에 비례한 축 위에 사건 점을 찍고, 막대로 연도를 옮기면 그해까지의 사건이 켜진다.
// 작성 모양: <ol class="yearline" data-from="1815" data-to="1871"><li data-year="1830" data-tag="프랑스" data-flag>7월 혁명</li>…</ol>
// 단계(→)는 사건이 있는 해마다 한 칸. 막대는 한 해씩 움직일 수 있고, 그사이 연도는 바로 앞 사건 칸으로 센다.
const YL_COLORS = ['#2F5FBF', '#C8352B', '#1E8E4E', '#C04F15', '#7A4FBF', '#1E8EB0', '#3A3F47', '#B8860B'];

const Yearline = {
  list: [],

  init() {
    this.list = [];
    for (const ol of qsa('ol.yearline', Stage.deck)) {
      const events = qsa(':scope > li[data-year]', ol)
        .map((li) => ({ li, year: Number(li.dataset.year), tag: li.dataset.tag || '', flag: li.hasAttribute('data-flag') }))
        .filter((e) => Number.isFinite(e.year))
        .sort((a, b) => a.year - b.year);
      if (!events.length) continue;
      const years = [...new Set(events.map((e) => e.year))];
      const num = (v) => (v != null && v.trim() !== '' && Number.isFinite(Number(v)) ? Number(v) : null);
      const from = Math.min(num(ol.dataset.from) ?? years[0], years[0]);
      const to = Math.max(num(ol.dataset.to) ?? years[years.length - 1], years[years.length - 1]);
      const min = from - 1;   // 맨 왼쪽은 '시작'
      const span = Math.max(1, to - min);
      const x = (y) => `${((y - min) / span) * 100}%`;
      const colors = new Map();
      for (const li of qsa(':scope > li[data-color]', ol)) colors.set(li.dataset.tag || '', li.dataset.color);
      for (const e of events) if (!colors.has(e.tag)) colors.set(e.tag, YL_COLORS[colors.size % YL_COLORS.length]);

      const wrap = h('div', { class: 'ch-yearline' });
      ol.before(wrap);
      const now = h('div', { class: 'ch-yl-now', 'aria-live': 'polite', text: '시작' });
      const recent = h('ul', { class: 'ch-yl-list' });
      const axis = h('div', { class: 'ch-yl-axis', 'aria-hidden': 'true' });
      const sameYear = new Map();
      for (const e of events) {
        const n = sameYear.get(e.year) || 0;
        sameYear.set(e.year, n + 1);
        e.color = colors.get(e.tag);
        e.dot = h('i', { class: 'ch-yl-dot', style: `left:${x(e.year)};--c:${e.color};--n:${n}` });
        axis.append(e.dot);
        if (e.flag) {
          e.flagEl = h('div', { class: 'ch-yl-flag', style: `left:${x(e.year)}` }, h('b', { text: String(e.year) }), h('span', null, ...this.copy(e.li)));
          axis.append(e.flagEl);
        }
      }
      const range = h('input', { type: 'range', min, max: to, step: 1, value: min, 'aria-label': ol.getAttribute('aria-label') || '연도' });
      const ticks = h('div', { class: 'ch-stop-labels ch-yl-ticks', 'aria-hidden': 'true' });
      const tickYears = [...new Set([years[0], ...events.filter((e) => e.flag).map((e) => e.year), to])];
      const pct = (y) => ((y - min) / span) * 100;
      const kept = [];
      for (const y of tickYears) {
        const last = kept.length ? pct(kept[kept.length - 1]) : 0;
        if (pct(y) - last < 7 && y !== to) continue;
        if (y === to && kept.length && pct(y) - pct(kept[kept.length - 1]) < 7) kept.pop();
        kept.push(y);
      }
      ticks.append(h('span', { text: '시작', style: 'left:0%' }), ...kept.map((y) => h('span', { text: String(y), style: `left:${x(y)}` })));
      wrap.append(h('div', { class: 'ch-yl-head' }, now, recent), axis, h('div', { class: 'ch-stops ch-yl-stops' }, range, ticks), ol);

      const item = { ol, wrap, events, years, min, to, range, now, recent, year: min, st: null };
      item.st = Stepper.create(wrap, { ui: 'none', stops: ['시작', ...years.map(String)], onChange: (pos, prev, src) => this.render(item, pos, src) });
      range.addEventListener('input', () => {
        item.year = Number(range.value);
        const pos = years.filter((y) => y <= item.year).length;
        if (pos === item.st.pos) this.render(item, pos, 'input');
        else item.st.set(pos, 'input');
      });
      range.addEventListener('change', () => range.blur());
      this.list.push(item);
    }
  },

  // li 안의 글(줄바꿈·굵게 포함)을 복제한다. 어절 span(.w)은 그대로 둔다.
  copy(li) { return Array.from(li.childNodes).map((n) => bare(n.cloneNode(true))); },

  render(item, pos, src) {
    // 막대로 고른 연도는 그대로 두고, → ←나 처음·인쇄로 바뀐 칸은 그 칸의 연도로 맞춘다
    if (src !== 'input') item.year = pos === 0 ? item.min : item.years[pos - 1];
    const y = item.year;
    item.range.value = String(y);
    item.range.style.setProperty('--p', `${((y - item.min) / Math.max(1, item.to - item.min)) * 100}%`);
    item.range.setAttribute('aria-valuetext', y === item.min ? '시작' : `${y}년`);
    item.now.textContent = y === item.min ? '시작' : `${y}년`;
    for (const e of item.events) {
      e.dot.classList.toggle('is-on', e.year <= y);
      if (e.flagEl) e.flagEl.classList.toggle('is-on', e.year <= y);
    }
    const past = item.events.filter((e) => e.year <= y).slice(-4).reverse();
    item.recent.replaceChildren(...(y === item.min
      ? [h('li', { class: 'ch-yl-hint', text: '막대를 오른쪽으로 움직여 보자.' })]
      : past.map((e) => h('li', { class: e.year === y ? 'is-now' : '' },
        e.tag ? h('span', { class: 'ch-yl-tag', style: `--c:${e.color}`, text: e.tag }) : null,
        h('b', { text: String(e.year) }), h('span', null, ...this.copy(e.li))))));
  },
};

/* ---- 55-sort.js ---- */
// 분류 카드: 카드를 끌어 칸에 놓거나, 카드를 누른 뒤 칸을 누른다. 맞으면 칸에 붙고 이유, 틀리면 흔들림과 실마리.
// 작성 모양: <div class="sort"><div class="bin" data-bin="a"><h3>칸 이름</h3></div> …
//            <span data-bin="a" data-why="맞을 때 이유" data-hint="틀릴 때 실마리">카드</span> …</div>
// 펜을 든 채로 끌어도 카드가 움직인다(data-no-ink). 칸은 톡 누르기(data-tap).

// 장 열쇠로 정해지는 난수: 같은 덱은 열 때마다 같은 순서로 섞인다.
function seededRandom(text) {
  let a = 2166136261;
  for (const c of String(text)) a = Math.imul(a ^ c.codePointAt(0), 16777619);
  return () => {
    a = (a + 0x6D2B79F5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function shuffled(list, seed) {
  const rnd = seededRandom(seed);
  const out = list.slice();
  for (let i = out.length - 1; i > 0; i--) {
    const j = Math.floor(rnd() * (i + 1));
    [out[i], out[j]] = [out[j], out[i]];
  }
  return out;
}

// 틀렸을 때 흔들기(transform 애니메이션). 같은 요소를 연달아 흔들어도 처음부터 다시 한다.
function shake(el) {
  el.classList.remove('ch-shake');
  void el.offsetWidth;
  el.classList.add('ch-shake');
}

const Sort = {
  list: [],

  init() {
    this.list = [];
    qsa('.sort', Stage.deck).forEach((box, n) => {
      const bins = qsa(':scope .bin[data-bin]', box);
      const cards = qsa(':scope [data-bin]:not(.bin)', box);
      if (!bins.length || !cards.length) return;
      const slide = box.closest('section.slide');
      const order = shuffled(cards, `${slide ? slide.dataset.key : ''}#sort${n}`);
      const pool = h('div', { class: 'ch-pool' });
      const fb = h('p', { class: 'ch-fb', 'aria-live': 'polite' });
      const reset = h('button', { type: 'button', class: 'ch-reset', text: '다시', onclick: (e) => { this.reset(item); e.currentTarget.blur(); } });
      const item = { box, bins, cards, order, pool, fb, reset, sel: null, slide };
      box.prepend(pool);
      box.append(h('div', { class: 'ch-row' }, fb, reset));
      if (bins.every((b) => b.parentElement === box)) box.style.setProperty('--cols', String(Math.min(bins.length, 4)));
      for (const b of bins) {
        b.setAttribute('data-tap', '');
        // 칸 안의 빈 곳이나 이미 놓인 카드를 눌러도 그 칸에 놓는다
        b.addEventListener('click', (e) => {
          const card = e.target.closest('.ch-card');
          if (item.sel && (!card || card.classList.contains('is-done'))) this.drop(item, item.sel, b);
        });
      }
      for (const c of cards) {
        c.classList.add('ch-card');
        c.setAttribute('data-no-ink', '');
        c.setAttribute('role', 'button');
        c.tabIndex = 0;
        this.bindDrag(item, c);
        c.addEventListener('keydown', (e) => {
          if (e.key !== 'Enter' && e.key !== ' ') return;
          e.preventDefault();
          e.stopPropagation();   // 장 넘기기로 가지 않게
          this.select(item, c);
        });
      }
      this.reset(item);
      this.list.push(item);
    });
    on('print-before', () => this.printOpen());
    on('print-after', () => this.printClose());
    // 점검: 다 맞힌 상태(카드가 칸에, 가장 긴 이유)로 재고 되돌린다
    on('audit-expand', () => {
      this.printOpen();
      for (const item of this.list) {
        item.fbSnap = [item.fb.textContent, item.fb.className];
        const why = item.cards.map((c) => c.dataset.why || '').reduce((a, b) => (b.length > a.length ? b : a), '');
        item.fb.textContent = `모두 맞혔다! ${why}`;
      }
    });
    on('audit-restore', () => {
      for (const item of this.list) if (item.fbSnap) [item.fb.textContent, item.fb.className] = item.fbSnap;
      this.printClose();
    });
  },

  reset(item) {
    item.sel = null;
    for (const c of item.order) {
      c.classList.remove('is-done', 'is-sel', 'is-drag', 'ch-shake');
      c.style.transform = '';
      item.pool.append(c);
    }
    item.pool.hidden = false;
    item.fb.textContent = '';
    item.fb.className = 'ch-fb';
  },

  select(item, card) {
    if (card.classList.contains('is-done')) return;
    const on = !card.classList.contains('is-sel');
    for (const c of item.cards) c.classList.remove('is-sel');
    card.classList.toggle('is-sel', on);
    item.sel = on ? card : null;
  },

  drop(item, card, bin) {
    card.classList.remove('is-sel', 'is-drag');
    card.style.transform = '';
    item.sel = null;
    if (card.dataset.bin === bin.dataset.bin) {
      bin.append(card);
      card.classList.add('is-done');
      item.fb.textContent = card.dataset.why || '맞다.';
      item.fb.className = 'ch-fb is-ok';
      if (item.cards.every((c) => c.classList.contains('is-done'))) this.finish(item, card);
    } else {
      item.fb.textContent = `다시 생각해 보자. ${card.dataset.hint || ''}`.trim();
      item.fb.className = 'ch-fb is-bad';
      shake(card);
    }
  },

  // 다 맞히면 같은 장에서 이 부품 뒤의 첫 단계를 연다(조금 뒤에).
  finish(item, last) {
    item.fb.textContent = `모두 맞혔다! ${last.dataset.why || ''}`.trim();
    item.pool.hidden = true;
    const next = item.slide && qsa('.step', item.slide).find((s) => item.box.compareDocumentPosition(s) & Node.DOCUMENT_POSITION_FOLLOWING && !item.box.contains(s));
    if (next) setTimeout(() => Nav.revealTo(next), 600);
  },

  binAt(item, x, y, card) {
    card.style.visibility = 'hidden';
    const under = document.elementFromPoint(x, y);
    card.style.visibility = '';
    const bin = under && under.closest('.bin[data-bin]');
    return bin && item.bins.includes(bin) ? bin : null;
  },

  bindDrag(item, card) {
    let d = null;
    card.addEventListener('pointerdown', (e) => {
      if (card.classList.contains('is-done') || !e.isPrimary || (e.pointerType === 'mouse' && e.button !== 0)) return;
      e.preventDefault();
      d = { x: e.clientX, y: e.clientY, moved: false, id: e.pointerId };
      try { card.setPointerCapture(e.pointerId); } catch (err) { /* 합성 이벤트 */ }
    });
    card.addEventListener('pointermove', (e) => {
      if (!d || e.pointerId !== d.id) return;
      const k = Stage.scaleAt(card);   // 줄여 보인 장(Fit)에서도 카드가 손가락을 따라오게
      const dx = (e.clientX - d.x) / k;
      const dy = (e.clientY - d.y) / k;
      if (!d.moved && Math.hypot(dx, dy) < DRAG_PX) return;
      d.moved = true;
      card.classList.add('is-drag');
      card.style.transform = `translate(${dx}px, ${dy}px)`;
      const bin = this.binAt(item, e.clientX, e.clientY, card);
      for (const b of item.bins) b.classList.toggle('is-hover', b === bin);
    });
    const end = (e, cancel) => {
      if (!d || e.pointerId !== d.id) return;
      const moved = d.moved;
      d = null;
      for (const b of item.bins) b.classList.remove('is-hover');
      if (!moved) { card.classList.remove('is-drag'); if (!cancel) this.select(item, card); return; }
      const bin = cancel ? null : this.binAt(item, e.clientX, e.clientY, card);
      if (bin) this.drop(item, card, bin);
      else { card.style.transform = ''; card.classList.remove('is-drag'); }
    };
    card.addEventListener('pointerup', (e) => end(e, false));
    card.addEventListener('pointercancel', (e) => end(e, true));
  },

  // 인쇄: 카드를 모두 정답 칸에 넣었다가 되돌린다.
  printOpen() {
    this.printSnap = [];
    for (const item of this.list) {
      this.printSnap.push({ item, places: item.cards.map((c) => [c, c.parentNode, c.nextSibling, c.className]), poolHidden: item.pool.hidden });
      for (const c of item.cards) {
        const bin = item.bins.find((b) => b.dataset.bin === c.dataset.bin);
        if (bin && c.parentNode !== bin) bin.append(c);
        c.classList.add('is-done');
      }
      item.pool.hidden = true;
    }
  },

  printClose() {
    for (const { item, places, poolHidden } of (this.printSnap || []).reverse()) {
      for (const [c, parent, next, cls] of places.slice().reverse()) {
        parent.insertBefore(c, next && next.parentNode === parent ? next : null);
        c.className = cls;
      }
      item.pool.hidden = poolHidden;
    }
    this.printSnap = null;
  },
};

/* ---- 56-quiz.js ---- */
// 즉시 확인 문제. 하나 고르기: 누르면 바로 맞음·틀림과 그 보기의 이유. 여러 개 고르기(data-multi): 고른 뒤 「확인」.
// 작성 모양: <div class="quiz"><p>물음</p><button class="opt" data-why="…">보기</button><button class="opt" data-ok data-why="…">보기</button></div>
// 번호는 엔진이 동그라미 배지에 1, 2…로 붙인다(data-num="off"로 끔). ①을 배지에 넣으면 동그라미가 겹쳐 ⊙처럼 보인다. data-cols="2"면 보기를 두 줄로 놓는다.

const Quiz = {
  list: [],

  init() {
    this.list = [];
    for (const box of qsa('.quiz', Stage.deck)) {
      const opts = qsa(':scope .opt', box);
      if (!opts.length) continue;
      const slide = box.closest('section.slide');
      const multi = box.hasAttribute('data-multi');
      // 바로 아래 보기들을 한 상자에 모아 줄을 맞춘다
      const direct = opts.filter((o) => o.parentElement === box);
      if (direct.length) {
        const wrap = h('div', { class: 'ch-opts', style: `--cols:${clamp(Number(box.dataset.cols) || 1, 1, 4)}` });
        direct[0].before(wrap);
        wrap.append(...direct);
      }
      opts.forEach((o, i) => {
        // 보기 글을 한 덩어리로: 이유 줄(flex-wrap) 때문에 긴 글이 번호 아래로 떨어지지 않게
        const t = h('span', { class: 'ch-opt-t' });
        t.append(...Array.from(o.childNodes));
        o.append(t);
        if (o.tagName !== 'BUTTON') { o.setAttribute('role', 'button'); o.setAttribute('data-tap', ''); o.tabIndex = 0; }
        else o.type = 'button';
        if (box.dataset.num !== 'off') o.prepend(h('i', { class: 'ch-opt-n', 'aria-hidden': 'true', text: String(i + 1) }));
        if (multi) o.setAttribute('aria-pressed', 'false');
      });
      const fb = h('p', { class: 'ch-fb', 'aria-live': 'polite' });
      const item = { box, opts, multi, fb, slide, solved: false };
      if (multi) {
        const check = h('button', { type: 'button', class: 'ch-check-btn', text: '확인', onclick: (e) => { this.check(item); e.currentTarget.blur(); } });
        box.append(h('div', { class: 'ch-row' }, check, fb));
        item.check = check;
      } else box.append(fb);
      for (const o of opts) {
        o.addEventListener('click', () => (multi ? this.toggle(item, o) : this.pick(item, o)));
        if (o.tagName !== 'BUTTON') {
          o.addEventListener('keydown', (e) => {
            if (e.key !== 'Enter' && e.key !== ' ') return;
            e.preventDefault();
            e.stopPropagation();
            o.click();
          });
        }
      }
      this.list.push(item);
    }
    // 점검: 가장 긴 이유 줄, 여러 개 고르기는 모든 보기의 이유까지 보인 상태로 잰다
    on('audit-expand', () => {
      for (const item of this.list) {
        item.fbSnap = [item.fb.textContent, item.fb.className];
        const texts = item.opts.map((o) => o.dataset.why || '').concat(item.box.dataset.why || '', item.multi ? `${item.opts.length}개 가운데 ${Math.max(0, item.opts.length - 1)}개를 맞게 판단했다. 점선은 골라야 하는데 고르지 않은 것이다.` : '');
        item.fb.textContent = texts.reduce((a, b) => (b.length > a.length ? b : a), '');
        // 여러 개 고르기: 이유는 틀린 보기에만 나온다. 이유가 가장 긴 두 보기를 틀린 상태를 잰다.
        if (item.multi) {
          const longest = item.opts.filter((o) => o.dataset.why && !o.querySelector(':scope > .ch-opt-why'))
            .sort((x, y) => y.dataset.why.length - x.dataset.why.length).slice(0, 2);
          for (const o of longest) { this.why(o, true); o.dataset.auditWhy = '1'; }
        }
      }
    });
    on('audit-restore', () => {
      for (const item of this.list) {
        if (item.fbSnap) [item.fb.textContent, item.fb.className] = item.fbSnap;
        for (const o of item.opts) if (o.dataset.auditWhy) { this.why(o, false); delete o.dataset.auditWhy; }
      }
    });
  },

  pick(item, o) {
    const ok = o.hasAttribute('data-ok');
    if (!item.sent) { item.sent = true; emit('quiz-answer', item, [item.opts.indexOf(o)]); }   // 처음 고른 것만(다시 고르는 것은 배우는 과정)
    o.classList.add(ok ? 'is-right' : 'is-wrong');
    item.fb.textContent = o.dataset.why || (ok ? '맞다.' : '다시 생각해 보자.');
    item.fb.className = `ch-fb ${ok ? 'is-ok' : 'is-bad'}`;
    if (!ok) shake(o);
    else this.solve(item);
    o.blur();   // div 보기(role=button)도: 포커스가 남으면 Space·Enter가 넘기기 대신 그 보기를 다시 누른다
  },

  toggle(item, o) {
    for (const x of item.opts) { x.classList.remove('is-right', 'is-wrong', 'is-miss'); this.why(x, false); }
    const on = o.getAttribute('aria-pressed') !== 'true';
    o.setAttribute('aria-pressed', String(on));
    o.classList.toggle('is-pick', on);
    item.fb.textContent = '';
    item.fb.className = 'ch-fb';
    o.blur();
  },

  // 여러 개 고르기에서 잘못 고른 것·놓친 것 아래에 그 보기의 이유(data-why)를 보인다
  why(o, show) {
    let w = o.querySelector(':scope > .ch-opt-why');
    if (!show || !o.dataset.why) { if (w) w.remove(); return; }
    if (!w) { w = h('small', { class: 'ch-opt-why' }); o.append(w); }
    w.textContent = o.dataset.why;
  },

  check(item) {
    let right = 0;
    for (const o of item.opts) {
      const ok = o.hasAttribute('data-ok');
      const pick = o.classList.contains('is-pick');
      o.classList.toggle('is-right', pick && ok);
      o.classList.toggle('is-wrong', pick && !ok);
      o.classList.toggle('is-miss', !pick && ok);
      this.why(o, pick !== ok);
      if (pick === ok) right += 1;
    }
    emit('quiz-answer', item, item.opts.map((o, i) => (o.classList.contains('is-pick') ? i : -1)).filter((i) => i >= 0));
    const all = right === item.opts.length;
    item.fb.textContent = all ? (item.box.dataset.why || '맞다. 모두 바르게 골랐다.')
      : `${item.opts.length}개 가운데 ${right}개를 맞게 판단했다. 점선은 골라야 하는데 고르지 않은 것이다.`;
    item.fb.className = `ch-fb ${all ? 'is-ok' : 'is-bad'}`;
    if (all) this.solve(item);
  },

  // 처음 맞혔을 때 같은 장에서 문제 뒤의 첫 단계를 연다(조금 뒤에).
  solve(item) {
    if (item.solved) return;
    item.solved = true;
    const next = item.slide && qsa('.step', item.slide).find((s) => item.box.compareDocumentPosition(s) & Node.DOCUMENT_POSITION_FOLLOWING && !item.box.contains(s));
    if (next) setTimeout(() => Nav.revealTo(next), 600);
  },
};

// 단답 쓰기: 짧게 적어 「보내기」
// 작성 모양: <div class="short"><p>물음</p></div>  (data-ph="입력칸 안내 글"은 고를 때만)
const SHORT_MAX = 200;
const Short = {
  list: [],

  init() {
    this.list = [];
    for (const box of qsa('.short', Stage.deck)) {
      const ask = box.querySelector('p, h3, h4');
      const input = h('textarea', {
        class: 'ch-short-in', rows: '2', maxlength: String(SHORT_MAX), autocomplete: 'off', spellcheck: 'false',
        placeholder: box.dataset.ph || '여기에 적어요', 'aria-label': `${(ask && ask.textContent.trim()) || '물음'} 답`,
      });
      const fb = h('p', { class: 'ch-fb', 'aria-live': 'polite' });
      const item = { box, input, fb, slide: box.closest('section.slide') };
      const send = h('button', { type: 'button', class: 'ch-check-btn ch-short-send', text: '보내기', onclick: (e) => { this.send(item); e.currentTarget.blur(); } });
      box.append(h('div', { class: 'ch-short-row' }, input, send), fb);
      this.list.push(item);
    }
  },

  // 교사 화면(전자칠판)은 입력칸에 포커스를 두지 않는다. 두면 화면 키보드가 뜨고 리모컨 넘기기가 그 칸으로 간다.
  send(item) {
    const t = String(item.input.value || '').replace(/[\u0000-\u001f\u007f\u2028\u2029]+/g, ' ').replace(/\s+/g, ' ').trim().slice(0, SHORT_MAX);
    if (!t) {
      item.fb.textContent = '먼저 적어 주세요.';
      item.fb.className = 'ch-fb is-bad';
      return;
    }
    item.input.blur();   // 단추를 눌러도 포커스가 칸에 남는 브라우저(사파리)가 있다
    item.fb.textContent = '적었어요.';
    item.fb.className = 'ch-fb is-ok';
  },
};

/* ---- 57-order.js ---- */
// 순서 배열: 작성자는 정답 순서로 쓰고, 엔진이 섞어 내놓는다. 차례로 눌러 '내가 만든 순서'를 쌓고, 다 쌓으면 자리마다 채점한다.
// 작성 모양: <ol class="order"><li data-why="이유">첫 사건</li><li>둘째 사건</li>…</ol>
const Order = {
  list: [],

  init() {
    this.list = [];
    qsa('ol.order', Stage.deck).forEach((ol, n) => {
      const items = qsa(':scope > li', ol).map((li, i) => ({ li, i }));
      if (items.length < 2) return;
      const slide = ol.closest('section.slide');
      let mixed = shuffled(items, `${slide ? slide.dataset.key : ''}#order${n}`);
      if (mixed.every((x, k) => x.i === k)) mixed = mixed.slice(1).concat(mixed[0]);   // 처음부터 정답이면 한 칸 돌린다
      const wrap = h('div', { class: 'ch-order' });
      ol.before(wrap);
      const bank = h('div', { class: 'ch-order-bank' });
      const slots = h('ol', { class: 'ch-order-slots' });
      const fb = h('p', { class: 'ch-fb', 'aria-live': 'polite' });
      const item = { ol, wrap, items, mixed, bank, slots, fb, seq: [], slide, solved: false };
      for (const x of mixed) {
        x.btn = h('button', { type: 'button', class: 'ch-order-item' }, ...Array.from(x.li.childNodes).map((c) => bare(c.cloneNode(true))));
        x.btn.addEventListener('click', (e) => { this.push(item, x); e.currentTarget.blur(); });
        bank.append(x.btn);
      }
      const undo = h('button', { type: 'button', class: 'ch-reset', text: '한 칸 되돌리기', onclick: (e) => { this.pop(item); e.currentTarget.blur(); } });
      const reset = h('button', { type: 'button', class: 'ch-reset', text: '다시', onclick: (e) => { this.reset(item); e.currentTarget.blur(); } });
      wrap.append(bank, h('div', { class: 'ch-order-out' }, h('h3', { text: '내가 만든 순서' }), slots, h('div', { class: 'ch-row' }, undo, reset)), fb);
      wrap.append(ol);
      this.reset(item);
      this.list.push(item);
    });
    // 점검: 다 쌓아 채점한 상태(칸마다 이유)로 재고 되돌린다
    on('audit-expand', () => {
      for (const item of this.list) {
        item.auditSnap = { seq: item.seq.slice(), solved: item.solved };
        item.solved = true;   // 점검 중에는 뒤 단계를 열지 않는다
        item.seq = item.items.slice();
        this.render(item);
      }
    });
    on('audit-restore', () => {
      for (const item of this.list) {
        if (!item.auditSnap) continue;
        item.seq = item.auditSnap.seq;
        item.solved = item.auditSnap.solved;
        this.render(item);
        item.auditSnap = null;
      }
    });
  },

  render(item) {
    const n = item.items.length;
    item.slots.replaceChildren(...Array.from({ length: n }, (_, k) => {
      const x = item.seq[k];
      return x ? h('li', { class: 'is-filled' }, h('span', null, ...Array.from(x.li.childNodes).map((c) => bare(c.cloneNode(true)))))
        : h('li', { class: 'is-empty', 'aria-label': '빈칸' });
    }));
    for (const x of item.items) x.btn.disabled = item.seq.includes(x);
    if (item.seq.length === n) this.grade(item);
    else { item.wrap.classList.remove('is-done'); item.fb.textContent = ''; item.fb.className = 'ch-fb'; }
  },

  push(item, x) {
    if (item.seq.includes(x) || item.seq.length >= item.items.length) return;
    item.seq.push(x);
    this.render(item);
  },

  pop(item) { item.seq.pop(); this.render(item); },
  reset(item) { item.seq = []; this.render(item); },

  grade(item) {
    let right = 0;
    Array.from(item.slots.children).forEach((li, k) => {
      const ok = item.seq[k].i === k;
      li.classList.add(ok ? 'is-right' : 'is-wrong');
      if (ok) {
        right += 1;
        if (item.seq[k].li.dataset.why) li.append(h('small', { class: 'ch-order-why', text: item.seq[k].li.dataset.why }));
      }
    });
    const all = right === item.items.length;
    item.wrap.classList.toggle('is-done', true);   // 다 쌓으면 섞인 항목 칸을 접고 결과를 넓게
    item.fb.textContent = all ? '맞다. 순서가 모두 맞다.' : `${item.items.length}개 가운데 ${right}개가 제자리다. 빨간 칸부터 다시 생각해 보자.`;
    item.fb.className = `ch-fb ${all ? 'is-ok' : 'is-bad'}`;
    if (all && !item.solved) {
      item.solved = true;
      const next = item.slide && qsa('.step', item.slide).find((s) => item.wrap.compareDocumentPosition(s) & Node.DOCUMENT_POSITION_FOLLOWING && !item.wrap.contains(s));
      if (next) setTimeout(() => Nav.revealTo(next), 600);
    }
  },
};

/* ---- 58-calc.js ---- */
// 계산 상자: 입력(슬라이더·숫자·고르기·단추·그래프 위 끌 수 있는 점)이 바뀌면 식을 다시 계산해 글자·보이기·클래스·모양·SVG 속성을 바꾼다.
// 작성 모양: <div class="calc" data-const="k = 8.7" data-let="o = k / v; s = o - t">
//   <input type="range" name="v" …> <output data-expr="s" data-digits="1" data-unit="기압"></output>
//   <p data-show="v < 1">…</p> <p data-class="is-ok: s > 0"> <div class="bar" data-value="s" data-max="10"></div>
//   <button data-set="sex" data-value="여">여</button> <rect data-attr="width: 200 * v"/> </div>
// 식은 50-expr.js(eval 없음). 식 오류는 그 자리에 '?'를 쓰고 자동 점검에 알린다.
// 움직임: 사람이 손잡이를 움직이면 수·막대·SVG 속성·스타일 값이 0.6초 동안 끝값으로 흘러간다(그래프는 59-plot이 같은 기준으로).
//   점검·도구·수업 스크립트가 값을 바꿀 때, ⚙ 움직임 끄기, 보고 있지 않은 장에서는 바로 끝값을 쓴다.
//   data-tween="off"(그 요소나 상자에서 끄기), data-tween="1.5"(초), <html data-tween="off">(파일 전체).
// 입자 상자의 개수: <i data-kind="물" data-count="wl, wr">이면 그 입자의 왼쪽·오른쪽 개수가 변수 wl, wr이 된다(66-particles가 센다).
const CALC_BIND = '[data-expr], [data-show], [data-class], [data-style], [data-attr], .bar[data-value]';
const CALC_UNITLESS = /^(opacity|z-index|flex|flex-grow|flex-shrink|order|font-weight|line-height|scale)$/;
const CALC_TWEEN_MS = 600;
const CALC_NUM = /-?(?:\d+\.?\d*|\.\d+)(?:e[+-]?\d+)?/gi;

const Calc = {
  list: [],
  userAt: -1e9,    // 사람이 마지막으로 누르거나 민 때(performance.now)
  hooked: false,

  init() {
    this.list = [];
    if (!this.hooked) {
      this.hooked = true;
      for (const t of ['pointerdown', 'pointerup', 'click', 'keydown', 'input', 'change']) {
        document.addEventListener(t, (e) => { if (e.isTrusted) this.userAt = performance.now(); }, true);
      }
    }
    for (const box of qsa('.calc', Stage.deck)) {
      const item = { box, consts: {}, lets: [], binds: [], errors: [], listeners: [], scope: {}, jobs: [], raf: 0 };
      const own = (el) => el.closest('.calc') === box;
      const fail = (el, msg) => item.errors.push({ el, msg });
      const consts = Expr.lets(box.dataset.const || '');
      if (!consts.ok) fail(box, `data-const: ${consts.error}`);
      for (const { name, fn } of consts.list) {
        try { item.consts[name] = fn(item.consts); } catch (err) { fail(box, `data-const ${name}: ${err.message}`); }
      }
      const lets = Expr.lets(box.dataset.let || '');
      if (!lets.ok) fail(box, `data-let: ${lets.error}`);
      item.lets = lets.list;
      const targets = qsa(CALC_BIND, box).filter(own);
      if (box.matches(CALC_BIND)) targets.unshift(box);
      for (const el of targets) this.bind(item, el, fail);
      // 단추 고르기: 같은 이름 단추 가운데 하나만 눌린다. 처음에는 aria-pressed="true"인 것, 없으면 첫 단추.
      const sets = qsa('[data-set][data-value]', box).filter(own);
      for (const name of new Set(sets.map((b) => b.dataset.set))) {
        const group = sets.filter((b) => b.dataset.set === name);
        const first = group.find((b) => b.getAttribute('aria-pressed') === 'true') || group[0];
        for (const b of group) {
          if (b.tagName === 'BUTTON') b.type = 'button';
          else { b.setAttribute('role', 'button'); b.setAttribute('data-tap', ''); }
          b.setAttribute('aria-pressed', String(b === first));
          b.addEventListener('click', () => {
            for (const x of group) x.setAttribute('aria-pressed', String(x === b));
            if (b.blur) b.blur();
            this.update(item, { user: true });
          });
        }
      }
      item.inputs = qsa('input[name], select[name], textarea[name]', box).filter((el) => own(el) && !el.closest('.ch-stops'));
      // 단계 막대(.reveal 등)에 data-name이 있으면 지금 칸 번호를 그 이름의 변수로 쓴다
      item.steppers = qsa('.ch-stepper[data-name]', box).filter(own);
      // 그래프 위 끌 수 있는 점(<i data-drag="ax, ay" data-value="1, 4">)은 자리가 변수 둘이 된다. 범위·모양·끌기는 그래프(59-plot)가 맡는다.
      const taken = new Map();
      for (const name of Object.keys(item.consts)) taken.set(name, 'data-const');
      for (const { name } of item.lets) taken.set(name, 'data-let');
      for (const el of item.inputs) taken.set(el.getAttribute('name'), '입력');
      for (const b of sets) taken.set(b.dataset.set, '단추');
      for (const el of item.steppers) taken.set(el.dataset.name, '단계 막대');
      item.drags = qsa('figure.plot > [data-drag]', box).filter(own).map((el) => this.drag(item, el, fail, taken)).filter(Boolean);
      item.counts = qsa('figure.particles > i[data-kind][data-count]', box).filter(own).map((el) => this.counter(el, fail, taken)).filter(Boolean);
      box.addEventListener('ch-stepper', (e) => {
        if (!item.steppers.includes(e.target)) return;
        const src = e.detail && e.detail.src;
        this.update(item, { user: src === 'input' || src === 'nav' });   // 장에 들어올 때 되돌리는 것('enter')은 바로
      });
      item.sets = sets;
      // 재생(72-play.js)이 보낸 input에는 chPlay(한 칸에 걸리는 ms)가 붙어 있다
      box.addEventListener('input', (e) => { if (own(e.target)) this.update(item, { user: true, ms: e.chPlay }); });
      box.addEventListener('change', (e) => {
        if (!own(e.target)) return;
        this.update(item, { user: true, ms: e.chPlay });
        if (e.target.type === 'range') e.target.blur();   // 손을 떼면 Space·→가 다시 넘기기로
      });
      this.list.push(item);
      this.update(item);
    }
  },

  // 끌 수 있는 점 하나: data-drag(변수 이름 둘), data-value(처음 자리), data-snap(붙을 눈금 간격). 잘못 쓰면 null.
  drag(item, el, fail, taken) {
    const fig = el.parentElement;
    const label = (el.dataset.label || '').trim();
    const bad = (msg) => fail(fig, `끌 수 있는 점${label ? ` ${label}` : ''}: ${msg}`);
    const names = String(el.dataset.drag).split(',').map((s) => s.trim());
    if (names.length !== 2 || !names.every((n) => /^[\p{L}_][\p{L}\p{N}_]*$/u.test(n))) {
      bad(`data-drag="${el.dataset.drag}": 가로와 세로 변수 이름 두 개를 'ax, ay' 꼴로 써 주세요`);
      return null;
    }
    if (names[0] === names[1]) { bad(`data-drag: 가로와 세로 변수 이름이 같아요(${names[0]})`); return null; }
    for (const n of names) {
      if (n === 'x') { bad('data-drag: x는 곡선의 가로 변수라 점의 변수로 쓸 수 없어요. ax처럼 다른 이름을 쓰세요'); return null; }
      if (EXPR_BAD.has(n) || n in EXPR_CONSTS || EXPR_FUNCS[n]) { bad(`data-drag: ${n}은(는) 이름으로 쓸 수 없어요`); return null; }
      if (taken.has(n)) { bad(`data-drag: ${n}은(는) ${taken.get(n)}에서도 쓰는 이름이에요`); return null; }
    }
    for (const n of names) taken.set(n, '다른 끌 수 있는 점');
    const d = { el, fig, names, label, color: el.dataset.color || '', x: NaN, y: NaN, snap: [0, 0], range: null };
    const at = String(el.dataset.value || '').trim() ? Plot.split(el.dataset.value).map((s) => Expr.compile(s)) : [];
    let ok = at.length === 2 && at.every((c) => c.ok);
    if (ok) {
      try { [d.x, d.y] = at.map((c) => Number(c.fn(item.consts))); } catch (err) { ok = false; }
      ok = ok && Number.isFinite(d.x) && Number.isFinite(d.y);
    }
    if (!ok) { d.x = NaN; d.y = NaN; bad("data-value: 처음 자리를 'x, y' 꼴의 수로 써 주세요(예: data-value=\"1, 4\")"); }
    const snap = String(el.dataset.snap || '').trim();
    if (snap) {
      const s = snap.split(',').map((v) => (v.trim() === '' ? NaN : Number(v)));
      if (s.length <= 2 && s.every((v) => Number.isFinite(v) && v >= 0)) d.snap = [s[0], s.length === 2 ? s[1] : s[0]];
      else bad(`data-snap="${snap}": 0보다 큰 수로 써 주세요(가로와 세로가 다르면 '1, 0.5')`);
    }
    return d;
  },

  // 입자 상자 개수 변수: data-count="wl, wr"(왼쪽, 오른쪽). 개수는 입자 상자가 셀 때마다 채운다. 잘못 쓰면 null.
  counter(el, fail, taken) {
    const kind = el.dataset.kind || '';
    const bad = (msg) => fail(el.parentElement, `입자 상자 ${kind}의 data-count: ${msg}`);
    const names = String(el.dataset.count).split(',').map((v) => v.trim());
    if (names.length !== 2 || !names.every((n) => /^[\p{L}_][\p{L}\p{N}_]*$/u.test(n))) {
      bad(`"${el.dataset.count}" — 왼쪽과 오른쪽 개수를 담을 변수 이름 두 개를 'wl, wr' 꼴로 써 주세요`);
      return null;
    }
    if (names[0] === names[1]) { bad(`왼쪽과 오른쪽 변수 이름이 같아요(${names[0]})`); return null; }
    for (const n of names) {
      if (n === 'x') { bad('x는 그래프 곡선의 가로 변수라 쓸 수 없어요. wl처럼 다른 이름을 쓰세요'); return null; }
      if (EXPR_BAD.has(n) || n in EXPR_CONSTS || EXPR_FUNCS[n]) { bad(`${n}은(는) 이름으로 쓸 수 없어요`); return null; }
      if (taken.has(n)) { bad(`${n}은(는) ${taken.get(n)}에서도 쓰는 이름이에요`); return null; }
    }
    for (const n of names) taken.set(n, '입자 상자 개수');
    return { el, names, left: 0, right: 0 };
  },

  // 'a: 식; b: 식' → [[a, 식]]. 따옴표 안의 ;는 나누지 않고, 이름 뒤 첫 :에서 자른다(식 안의 ? :는 그대로).
  pairs(src) {
    const out = [];
    let cur = '';
    let quote = '';
    for (const c of `${src};`) {
      if (quote) { if (c === quote) quote = ''; cur += c; continue; }
      if (c === '"' || c === "'") quote = c;
      if (c === ';') {
        const m = /^\s*([\w-]+)\s*:([\s\S]*)$/.exec(cur);
        if (m) out.push([m[1], m[2].trim()]);
        else if (cur.trim()) out.push([null, cur.trim()]);
        cur = '';
        continue;
      }
      cur += c;
    }
    return out;
  },

  compileOne(src, el, fail, label) {
    const c = Expr.compile(src);
    if (!c.ok) { fail(el, `${label}: ${c.error}`); return null; }
    return c.fn;
  },

  bind(item, el, fail) {
    const b = { el, expr: null, show: null, cls: [], style: [], attr: [], bar: null, max: null, warned: false, now: {} };
    const ds = el.dataset;
    if (ds.expr != null) b.expr = this.compileOne(ds.expr, el, fail, 'data-expr') || 'bad';
    if (ds.show != null) b.show = this.compileOne(ds.show, el, fail, 'data-show') || 'bad';
    for (const [key, list] of [['class', b.cls], ['style', b.style], ['attr', b.attr]]) {
      if (ds[key] == null) continue;
      for (const [name, src] of this.pairs(ds[key])) {
        if (!name) { fail(el, `data-${key}: '이름: 식' 꼴이 아니에요 (${src})`); continue; }
        const fn = this.compileOne(src, el, fail, `data-${key} ${name}`);
        if (fn) list.push([name, fn]);
      }
    }
    if (el.matches('.bar[data-value]')) {
      b.bar = this.compileOne(ds.value, el, fail, 'data-value');
      b.max = this.compileOne(ds.max || '100', el, fail, 'data-max');
    }
    item.binds.push(b);
  },

  read(item) {
    const scope = Object.assign(Object.create(null), item.consts);
    const num = (v) => (/^\s*-?(\d+\.?\d*|\.\d+)(e[+-]?\d+)?\s*$/i.test(v) ? Number(v) : v);
    for (const el of item.inputs) {
      const name = el.getAttribute('name');
      if (el.type === 'radio') { if (el.checked) scope[name] = num(el.value); else if (!(name in scope)) scope[name] = ''; continue; }
      if (el.type === 'checkbox') { scope[name] = el.checked; continue; }
      if (el.type === 'range' || el.type === 'number') {
        scope[name] = el.value === '' ? NaN : Number(el.value);
        if (el.type === 'range') {
          const lo = Number(el.min || 0);
          const hi = Number(el.max || 100);
          el.style.setProperty('--p', `${hi > lo ? ((Number(el.value) - lo) / (hi - lo)) * 100 : 0}%`);
        }
        continue;
      }
      scope[name] = num(el.value);
    }
    for (const b of item.sets) if (b.getAttribute('aria-pressed') === 'true') scope[b.dataset.set] = num(b.dataset.value);
    for (const el of item.steppers) scope[el.dataset.name] = Number(el.dataset.pos || 0);
    for (const d of item.drags) { scope[d.names[0]] = d.x; scope[d.names[1]] = d.y; }
    for (const c of item.counts) { scope[c.names[0]] = c.left; scope[c.names[1]] = c.right; }
    return scope;
  },

  // opt.user: 사람의 조작으로 불렸을 수 있음(바로 앞에 isTrusted 이벤트가 있었는지로 가린다), opt.ms: 재생이 정한 시간
  update(item, opt = {}) {
    const scope = this.read(item);
    for (const { name, fn } of item.lets) {
      try { scope[name] = fn(scope); } catch (err) { scope[name] = NaN; this.runtime(item, item.box, `data-let ${name}: ${err.message}`); }
    }
    item.scope = scope;
    const val = (b, fn) => {
      try { return fn(scope); } catch (err) { this.runtime(item, b.el, err.message); return NaN; }
    };
    const base = this.base(item, opt);
    const now = performance.now();
    const next = [];
    // 값 하나(글자·스타일·속성·막대)를 끝값 to로 보낸다. 흘려 보낼 수 있으면 일감으로 남기고, 아니면 바로 쓴다.
    // 같은 끝값으로 가는 중이면 그대로 둔다(손을 뗄 때의 change, 입자 상자가 개수를 알려 다시 계산할 때).
    const put = (b, key, to, write, dec) => {
      const old = item.jobs.find((j) => j.b === b && j.key === key);
      if (old && old.to === to) { next.push(old); return; }
      const ms = base && this.dur(b.el, base, opt);
      const from = b.now[key];
      const lerp = ms && from !== undefined && from !== to ? this.lerp(from, to) : null;
      if (lerp) { next.push({ b, key, to, write, lerp, dec, t0: now, ms }); return; }
      write(to, false, dec);
      b.now[key] = to;
    };
    for (const b of item.binds) {
      const el = b.el;
      if (b.expr) {
        // 한글 단위(초·원·인분·년)는 숫자에 붙이고, 기호 단위(℃·mL·%)는 띄운다
        const u = (el.dataset.unit || '').trim();
        const unit = u ? (/^[가-힣]/.test(u) ? u : ` ${u}`) : '';   // 띄울 때는 줄이 갈리지 않는 공백
        const digits = el.dataset.digits != null && el.dataset.digits !== '' ? Number(el.dataset.digits) : undefined;
        const fixed = Number.isInteger(digits) ? digits : undefined;
        const v = b.expr === 'bad' ? NaN : val(b, b.expr);
        const write = (x, mid, dec) => {
          // 흘러가는 중에는 끝값의 소수 자리에 맞춰 반올림한다(12개로 가는 중이면 7개, 8개…)
          const shown = mid && fixed === undefined && typeof x === 'number' ? exprRound(x, dec) : x;
          const raw = Expr.format(shown, fixed);
          const text = el.hasAttribute('data-comma') && typeof shown === 'number' ? groupDigits(raw) : raw;
          el.textContent = text === '?' ? '?' : text + unit;
        };
        const raw = Expr.format(v, fixed);
        const dec = /×10/.test(raw) ? -1 : (raw.split('.')[1] || '').length;
        // 글자 결과와 ×10ⁿ 꼴은 흘리지 않는다
        if (typeof v !== 'number' || dec < 0) { write(v); b.now.text = typeof v === 'number' ? undefined : v; } else put(b, 'text', v, write, dec);
      }
      if (b.show) el.classList.toggle('ch-hide', b.show === 'bad' || !val(b, b.show));
      for (const [name, fn] of b.cls) el.classList.toggle(name, !!val(b, fn));
      for (const [name, fn] of b.style) {
        put(b, `style:${name}`, val(b, fn), (v) => {
          const ok = typeof v === 'string' || Number.isFinite(v);
          el.style.setProperty(name, !ok ? '' : typeof v === 'number' && !name.startsWith('--') && !CALC_UNITLESS.test(name) ? `${v}px` : String(v));
        });
      }
      for (const [name, fn] of b.attr) {
        put(b, `attr:${name}`, val(b, fn), (v) => {
          if (typeof v === 'number') { if (Number.isFinite(v)) el.setAttribute(name, String(Math.round(v * 1000) / 1000)); }
          else el.setAttribute(name, String(v));
        });
      }
      if (b.bar && b.max) {
        const v = Number(val(b, b.bar));
        const max = Number(val(b, b.max));
        put(b, 'bar', Number.isFinite(v) && max > 0 ? clamp(v / max, 0, 1) : 0, (f) => el.style.setProperty('--f', String(f)));
      }
    }
    item.jobs = next;
    cancelAnimationFrame(item.raf);
    if (next.length) this.play(item);
    // 그래프 등은 같은 기준(base, opt)으로 흘려 보낼지 정한다(Calc.dur)
    for (const fn of item.listeners) {
      try { fn(scope, { base, opt }); } catch (err) { console.error('[exploragram] calc', err); }
    }
  },

  // 흘려 보낼 기본 시간(ms). 0이면 바로 끝값.
  base(item, opt) {
    const root = document.documentElement;
    if (root.classList.contains('ch-motion-off') || root.classList.contains('ch-auditing') || root.dataset.tween === 'off') return 0;
    const slide = item.box.closest('section.slide');
    if (!slide || !slide.classList.contains('is-active')) return 0;
    if (opt.ms != null) return opt.ms > 34 ? Math.min(opt.ms, CALC_TWEEN_MS) : 0;   // 재생: 한 칸 시간 안에 닿게(아주 짧으면 바로)
    return opt.user && performance.now() - this.userAt < 250 ? CALC_TWEEN_MS : 0;
  },

  // 요소나 상자의 data-tween: off면 0, 초를 주면 그 시간(재생 중에는 재생 시간을 따른다)
  dur(el, base, opt) {
    const host = el.closest('[data-tween]');
    if (!host) return base;
    const v = String(host.dataset.tween).trim();
    if (v === 'off' || v === '0') return 0;
    const s = Number(v);
    return Number.isFinite(s) && s > 0 && opt.ms == null ? Math.min(s, 5) * 1000 : base;
  },

  // from → to 사이 값을 주는 함수. 수끼리, 또는 수만 다른 글자끼리('rotate(30 100 100)', 'M0 0 L100 50')만 흘린다.
  lerp(from, to) {
    if (typeof from === 'number' && typeof to === 'number') {
      return Number.isFinite(from) && Number.isFinite(to) ? (e) => from + (to - from) * e : null;
    }
    if (typeof from !== 'string' || typeof to !== 'string' || /#[0-9a-f]{3,8}\b/i.test(from + to)) return null;   // #색은 글자째 바꾼다
    const a = from.match(CALC_NUM);
    const b = to.match(CALC_NUM);
    if (!a || !b || a.length !== b.length || from.replace(CALC_NUM, '#') !== to.replace(CALC_NUM, '#')) return null;
    const parts = to.split(CALC_NUM);
    const x = a.map(Number);
    const y = b.map(Number);
    return (e) => parts.reduce((out, p, i) => out + p + (i < y.length ? String(Math.round((x[i] + (y[i] - x[i]) * e) * 1000) / 1000) : ''), '');
  },

  play(item) {
    const tick = (t) => {
      item.jobs = item.jobs.filter((j) => {
        const u = clamp((t - j.t0) / j.ms, 0, 1);
        const v = u >= 1 ? j.to : j.lerp(1 - (1 - u) ** 3);   // ease-out
        j.write(v, u < 1, j.dec);
        j.b.now[j.key] = v;
        return u < 1;
      });
      if (item.jobs.length) item.raf = requestAnimationFrame(tick);
    };
    item.raf = requestAnimationFrame(tick);
  },

  // 흘러가는 중인 값을 모두 끝값으로(점검 전, 시험). 그래프 곡선과 점도 함께.
  settle() {
    for (const item of this.list) {
      cancelAnimationFrame(item.raf);
      for (const j of item.jobs) { j.write(j.to, false, j.dec); j.b.now[j.key] = j.to; }
      item.jobs = [];
    }
    Plot.settle();
  },

  // 실행 중 오류(모르는 이름 등)는 처음 한 번만 적는다.
  runtime(item, el, msg) {
    if (item.errors.some((e) => e.el === el && e.msg === msg)) return;
    item.errors.push({ el, msg });
  },

  of(el) { const box = el.closest('.calc'); return box ? this.list.find((x) => x.box === box) || null : null; },
};

/* ---- 59-plot.js ---- */
// 그래프: 식 곡선, 세로 표시선, 점. .calc 안에 있으면 그 변수를 쓰고 값이 바뀔 때마다 다시 그린다. 곡선의 가로 변수는 x.
// 작성 모양: <figure class="plot" data-x="0.85, 1.35" data-y="0, 11" data-xlabel="부피" data-ylabel="압력(기압)">
//   <i data-line="8.7 / x" data-label="삼투압"></i> <i data-vline="v"></i> <i data-point="v, s" data-label="지금"></i></figure>
// 눈금: data-xstep·data-ystep(간격), data-comma(천 단위 쉼표). 선: data-x="10, 60"(그릴 범위), data-show="식"(참일 때만).
// 측정값: <i data-points="10, 360; 20, 260" data-label="측정값"></i>  선분·다각형: <i data-path="ax, ay; bx, by; cx, cy" data-close></i>
// 끌 수 있는 점: <i data-drag="ax, ay" data-value="1, 4" data-label="A" data-snap="1"></i> (계산 상자 안에서만. 점 자리가 변수 ax, ay가 된다)
// 움직임: 사람이 손잡이를 움직이면 곡선·선분·표시선·점이 계산 상자의 수와 같은 시간(0.6초) 동안 새 자리로 흘러간다.
//   재생은 다음 칸까지 걸리는 시간 안에, 점검·끌 수 있는 점·⚙ 움직임 끄기는 바로 끝값. 곡선의 마디 수가 달라지면 바로 바꾼다.
const PLOT_MOVE = new Set(['d', 'x1', 'x2', 'y1', 'y2', 'cx', 'cy', 'x', 'y']);
const PLOT_COLORS = ['var(--accent)', '#2563EB', '#2E9E6A', '#7A4FBF', '#C8352B', '#B8860B'];
const PLOT_PAD = { l: 76, r: 18, t: 18, b: 64 };
const PLOT_GRIP = 56;   // 끌 수 있는 점의 누르는 자리(무대 px). 그래프 위·오른쪽 여백을 그 반 넘게 둔다

// 눈금 글자 폭 어림(20px 글꼴): 숫자 11.5px, 쉼표·점 6px, 나머지 20px
function tickWidth(text) {
  let w = 0;
  for (const c of text) w += /[0-9]/.test(c) ? 11.5 : /[.,]/.test(c) ? 6 : /[-−]/.test(c) ? 9 : 20;
  return w;
}

function svgEl(tag, attrs, ...kids) {
  const el = document.createElementNS(SVG_NS, tag);
  for (const [k, v] of Object.entries(attrs || {})) if (v != null) el.setAttribute(k, String(v));
  for (const kid of kids) if (kid != null) el.append(kid);
  return el;
}

// 1·2·5 × 10ⁿ 간격 눈금. fixed(작성자가 정한 간격)가 있으면 그 간격으로 쓴다.
function niceTicks(lo, hi, count, fixed) {
  const span = hi - lo;
  if (!(span > 0)) return [lo];
  const raw = span / Math.max(1, count);
  const p = 10 ** Math.floor(Math.log10(raw));
  const step = fixed > 0 && span / fixed <= 50 ? fixed : [1, 2, 5, 10].map((m) => m * p).find((s) => s >= raw * 0.999) || 10 * p;
  const out = [];
  for (let v = Math.ceil(lo / step - 1e-9) * step; v <= hi + step * 1e-9; v += step) out.push(Math.round(v / step) * step);
  return out;
}

const Plot = {
  list: [],

  init() {
    this.list = [];
    qsa('figure.plot', Stage.deck).forEach((fig, n) => {
      const item = { fig, n, errors: [], lines: [], vlines: [], points: [], sets: [], paths: [], drags: [], svg: null, area: null, legend: null, w: 0, h: 0, pad: PLOT_PAD, calc: Calc.of(fig), jobs: [], raf: 0 };
      const fail = (msg) => item.errors.push({ el: fig, msg });
      const range = (src, name) => {
        const parts = String(src || '').trim() ? this.split(src).map((s) => Expr.compile(s.trim())) : [];
        if (parts.length !== 2 || parts.some((c) => !c.ok)) { fail(`${name}: '작은 값, 큰 값' 꼴로 써 주세요`); return [0, 1]; }
        try {
          const [a, b] = parts.map((c) => Number(c.fn(item.calc ? item.calc.consts : {})));
          if (!(b > a)) { fail(`${name}: 큰 값이 작은 값보다 커야 해요`); return [0, 1]; }
          return [a, b];
        } catch (err) { fail(`${name}: ${err.message}`); return [0, 1]; }
      };
      item.x = range(fig.dataset.x, 'data-x');
      item.y = range(fig.dataset.y, 'data-y');
      item.step = { x: Number(fig.dataset.xstep) || 0, y: Number(fig.dataset.ystep) || 0 };
      item.comma = fig.hasAttribute('data-comma');
      let color = 0;
      for (const el of qsa(':scope > [data-line], :scope > [data-vline], :scope > [data-point], :scope > [data-points], :scope > [data-path]', fig)) {
        el.hidden = true;
        const c = (src, label) => {
          const r = Expr.compile(src);
          if (!r.ok) { fail(`${label}: ${r.error}`); return null; }
          return r.fn;
        };
        const show = el.dataset.show != null ? c(el.dataset.show, 'data-show') : null;
        if (el.dataset.line != null) {
          const fn = c(el.dataset.line, 'data-line');
          // 선의 범위는 계산 상자 변수로도 쓸 수 있어 그릴 때마다 계산한다
          let dom = null;
          if (el.dataset.x != null) {
            const [as, bs] = this.split(el.dataset.x);
            if (!bs) fail("data-line의 data-x: '작은 값, 큰 값' 꼴로 써 주세요");
            else dom = [c(as, 'data-line의 data-x'), c(bs, 'data-line의 data-x')];
            if (dom && !dom.every(Boolean)) dom = null;
          }
          if (fn) item.lines.push({ fn, dom, show, label: el.dataset.label || '', dash: el.hasAttribute('data-dash'), color: el.dataset.color || PLOT_COLORS[color++ % PLOT_COLORS.length] });
        } else if (el.dataset.points != null) {
          const pts = String(el.dataset.points).split(';').map((pair) => pair.trim()).filter(Boolean).map((pair) => {
            const [xs, ys] = this.split(pair);
            return [c(xs, 'data-points x'), c(ys, 'data-points y')];
          });
          if (pts.length && pts.every(([fx, fy]) => fx && fy)) item.sets.push({ pts, show, label: el.dataset.label || '', color: el.dataset.color || PLOT_COLORS[color++ % PLOT_COLORS.length] });
          else if (!pts.length) fail("data-points: 'x, y; x, y' 꼴로 써 주세요");
        } else if (el.dataset.path != null) {
          // 점을 차례로 잇는 선분(data-close면 처음 점으로 닫아 다각형, data-fill이면 옅게 칠한다)
          const pts = String(el.dataset.path).split(';').map((pair) => pair.trim()).filter(Boolean).map((pair) => {
            const [xs, ys] = this.split(pair);
            return [c(xs, 'data-path x'), c(ys, 'data-path y')];
          });
          if (pts.length >= 2 && pts.every(([fx, fy]) => fx && fy)) {
            item.paths.push({ pts, show, close: el.hasAttribute('data-close'), fill: el.hasAttribute('data-fill'), label: el.dataset.label || '', dash: el.hasAttribute('data-dash'), color: el.dataset.color || PLOT_COLORS[color++ % PLOT_COLORS.length] });
          } else if (pts.length < 2) fail("data-path: 'x, y; x, y' 꼴로 점을 두 개 이상 써 주세요");
        } else if (el.dataset.vline != null) {
          const fn = c(el.dataset.vline, 'data-vline');
          if (fn) item.vlines.push({ fn, show, label: el.dataset.label || '' });
        } else {
          const [xs, ys] = this.split(el.dataset.point);
          const fx = c(xs, 'data-point x');
          const fy = c(ys, 'data-point y');
          if (fx && fy) item.points.push({ fx, fy, show, label: el.dataset.label || '', color: el.dataset.color || 'var(--ch-ink)' });
        }
      }
      // 끌 수 있는 점: 계산 상자(58-calc)가 이름과 처음 자리를 읽어 두었다. 여기서는 범위를 맞추고 손잡이를 단다.
      for (const el of qsa(':scope > [data-drag]', fig)) {
        el.hidden = true;
        if (!item.calc) { fail('끌 수 있는 점(data-drag)은 계산 상자(.calc) 안의 그래프에 두세요'); continue; }
        const d = item.calc.drags.find((x) => x.el === el);
        if (d) item.drags.push(this.grip(item, d, fail));   // 없으면 이름을 잘못 쓴 점이다(계산 상자 오류에 있다)
      }
      const keyed = [...item.lines, ...item.sets, ...item.paths].filter((l) => l.label);
      if (keyed.length) {
        for (const l of keyed) {
          l.key = h('span', { class: l.pts ? 'is-dot' : l.dash ? 'is-dash' : '', style: `--c:${l.color}`, text: l.label });
        }
        item.legend = h('div', { class: 'ch-plot-legend' }, ...keyed.map((l) => l.key));
        fig.prepend(item.legend);
      }
      item.svg = svgEl('svg', { class: 'ch-plot-svg', role: 'img', 'aria-label': fig.getAttribute('aria-label') || fig.dataset.ylabel || '그래프' });
      // 점 손잡이는 그림과 같은 좌표(무대 px)로 겹쳐 놓는다
      if (item.drags.length) item.area = h('div', { class: 'ch-plot-area' }, item.svg, ...item.drags.map((g) => g.el));
      fig.append(item.area || item.svg);
      if (item.calc) item.calc.listeners.push((scope, how) => this.draw(item, how && how.base ? Calc.dur(fig, how.base, how.opt) : 0));
      this.list.push(item);
      if (item.drags.length) Calc.update(item.calc);   // 범위에 맞춘 처음 자리로 다시 계산한다
      this.layout(item);
    });
    on('show', (slide) => { for (const item of this.list) if (slide.contains(item.fig)) this.layout(item); });
    on('print-before', () => { for (const item of this.list) this.layout(item); });
  },

  // 'v, s' → ['v', 's'] (괄호 안의 쉼표는 나누지 않는다)
  split(src) {
    let depth = 0;
    const s = String(src || '');
    for (let i = 0; i < s.length; i++) {
      if (s[i] === '(') depth++;
      else if (s[i] === ')') depth--;
      else if (s[i] === ',' && depth === 0) return [s.slice(0, i).trim(), s.slice(i + 1).trim()];
    }
    return [s, ''];
  },

  // 보이지 않는 장에 있어도 크기를 재도록 잠깐 펼쳐 잰다(화면에 그리지는 않는다).
  layout(item) {
    const slide = item.fig.closest('section.slide');
    const hidden = slide && getComputedStyle(slide).display === 'none';
    if (hidden) slide.classList.add('ch-measure');
    const w = Math.round(item.fig.clientWidth);
    const h = Math.round(Number(item.fig.dataset.height) || 340);
    if (hidden) slide.classList.remove('ch-measure');
    if (!w) return;
    if (w === item.w && h === item.h && item.svg.firstChild) { this.draw(item); return; }
    item.w = w;
    item.h = h;
    this.axes(item);
    this.draw(item);
  },

  sx(item, v) { return item.pad.l + ((v - item.x[0]) / (item.x[1] - item.x[0])) * (item.w - item.pad.l - item.pad.r); },
  sy(item, v) { return item.h - item.pad.b - ((v - item.y[0]) / (item.y[1] - item.y[0])) * (item.h - item.pad.t - item.pad.b); },
  tick(item, v) { const t = Expr.format(v); return item.comma ? groupDigits(t) : t; },

  axes(item) {
    const { w, h } = item;
    const svg = item.svg;
    svg.setAttribute('viewBox', `0 0 ${w} ${h}`);
    svg.setAttribute('width', w);
    svg.setAttribute('height', h);
    const clip = `ch-plot-clip-${item.n + 1}`;
    // 세로 눈금 글자가 길면(4,000 등) 세로축 이름과 겹치지 않게 왼쪽 여백을 늘린다
    const yTicks = niceTicks(item.y[0], item.y[1], Math.max(2, Math.floor((h - PLOT_PAD.t - PLOT_PAD.b) / 70)), item.step.y);
    const widest = Math.max(0, ...yTicks.map((v) => tickWidth(this.tick(item, v))));
    item.pad = Object.assign({}, PLOT_PAD, { l: Math.max(PLOT_PAD.l, Math.ceil(widest + (item.fig.dataset.ylabel ? 50 : 20))) });
    // 끌 수 있는 점이 범위 끝에 가도 누르는 자리가 그래프 밖으로 나가지 않게
    if (item.drags.length) Object.assign(item.pad, { r: Math.max(PLOT_PAD.r, PLOT_GRIP / 2 + 2), t: Math.max(PLOT_PAD.t, PLOT_GRIP / 2 + 2) });
    const x0 = item.pad.l;
    const x1 = w - item.pad.r;
    const y0 = h - item.pad.b;
    const y1 = item.pad.t;
    const grid = svgEl('g', { class: 'ch-plot-grid' });
    const labels = svgEl('g', { class: 'ch-plot-ticks' });
    for (const v of niceTicks(item.x[0], item.x[1], Math.max(2, Math.floor((x1 - x0) / 90)), item.step.x)) {
      const x = this.sx(item, v);
      grid.append(svgEl('line', { x1: x, x2: x, y1, y2: y0 }));
      labels.append(svgEl('text', { x, y: y0 + 26, 'text-anchor': 'middle' }, this.tick(item, v)));
    }
    for (const v of yTicks) {
      const y = this.sy(item, v);
      grid.append(svgEl('line', { x1: x0, x2: x1, y1: y, y2: y }));
      labels.append(svgEl('text', { x: x0 - 10, y: y + 7, 'text-anchor': 'end' }, this.tick(item, v)));
    }
    const axis = svgEl('path', { class: 'ch-plot-axis', d: `M${x0} ${y1}V${y0}H${x1}` });
    const kids = [
      svgEl('defs', null, svgEl('clipPath', { id: clip }, svgEl('rect', { x: x0, y: y1, width: x1 - x0, height: y0 - y1 }))),
      grid, axis, labels,
    ];
    if (item.fig.dataset.xlabel) kids.push(svgEl('text', { class: 'ch-plot-label', x: (x0 + x1) / 2, y: h - 8, 'text-anchor': 'middle' }, item.fig.dataset.xlabel));
    if (item.fig.dataset.ylabel) kids.push(svgEl('text', { class: 'ch-plot-label', x: 0, y: 0, 'text-anchor': 'middle', transform: `translate(22 ${(y0 + y1) / 2}) rotate(-90)` }, item.fig.dataset.ylabel));
    item.layer = svgEl('g', { 'clip-path': `url(#${clip})` });
    item.marks = svgEl('g', { class: 'ch-plot-marks' });
    kids.push(item.layer, item.marks);
    svg.replaceChildren(...kids);
  },

  // 곡선은 가로 200칸으로 나눠 계산하고, 값이 없는 곳(0으로 나누기 등)에서 끊는다. dom이 있으면 그 범위만 그린다.
  sample(item, fn, scope, dom) {
    const N = 200;
    const pts = [];
    let seg = [];
    const s = Object.assign(Object.create(null), scope);
    const lo = dom ? Math.max(item.x[0], dom[0]) : item.x[0];
    const hi = dom ? Math.min(item.x[1], dom[1]) : item.x[1];
    if (!(hi >= lo)) return pts;
    // 점근선(k / (x − p), tan x)을 건너는 곳에서는 선을 끊는다. 화면 위아래 밖으로 반대쪽까지 뛰면 이어 긋지 않는다.
    const span = item.y[1] - item.y[0];
    const far = (y) => (y > item.y[1] + span ? 1 : y < item.y[0] - span ? -1 : 0);
    let prev = NaN;
    for (let i = 0; i <= N; i++) {
      const x = lo + ((hi - lo) * i) / N;
      s.x = x;
      let y;
      try { y = Number(fn(s)); } catch (err) { y = NaN; }
      if (Number.isFinite(y) && Number.isFinite(prev) && far(y) && far(prev) === -far(y) && seg.length) { pts.push(seg); seg = []; }
      if (Number.isFinite(y)) seg.push([this.sx(item, x), clamp(this.sy(item, y), -10 * item.h, 11 * item.h)]);
      else if (seg.length) { pts.push(seg); seg = []; }
      prev = y;
    }
    if (seg.length) pts.push(seg);
    return pts;
  },

  // ms > 0이면 곡선·점이 지금 자리에서 새 자리로 ms 동안 흘러간다(계산 상자가 정한 시간). 0이면 바로 끝값.
  draw(item, ms = 0) {
    if (!item.layer) return;
    const scope = item.calc ? item.calc.scope : {};
    const r = (v) => Math.round(v * 10) / 10;
    const val = (fn) => { try { return Number(fn(scope)); } catch (err) { return NaN; } };
    const shown = (l) => { if (!l.show) return true; try { return !!l.show(scope); } catch (err) { return false; } };
    for (const l of [...item.lines, ...item.sets, ...item.paths]) {
      l.on = shown(l);
      if (l.key) l.key.hidden = !l.on;
    }
    // 그림 조각마다 이름(key)을 붙여 두고, 다시 그릴 때 같은 이름끼리 이어서 움직인다
    const layer = [];
    item.lines.forEach((l, i) => {
      if (!l.on) return;
      const dom = l.dom ? [val(l.dom[0]), val(l.dom[1])] : null;
      if (dom && !dom.every(Number.isFinite)) { layer.push({ key: `line${i}`, tag: 'path', attrs: { class: 'ch-plot-line', d: '' } }); return; }
      const d = this.sample(item, l.fn, scope, dom).map((seg) => `M${seg.map(([x, y]) => `${r(x)} ${r(y)}`).join('L')}`).join('');
      layer.push({ key: `line${i}`, tag: 'path', attrs: { class: `ch-plot-line${l.dash ? ' is-dash' : ''}`, d, style: `stroke:${l.color}` } });
    });
    item.paths.forEach((l, i) => {
      if (!l.on) return;
      const xy = l.pts.map(([fx, fy]) => [val(fx), val(fy)]);
      // 값이 없는 점이 하나라도 있으면 긋지 않는다(어긋난 도형을 보이지 않게). 범위 밖은 그림 테두리에서 잘린다
      const d = xy.every(([x, y]) => Number.isFinite(x) && Number.isFinite(y))
        ? `M${xy.map(([x, y]) => `${r(this.sx(item, x))} ${r(clamp(this.sy(item, y), -10 * item.h, 11 * item.h))}`).join('L')}${l.close ? 'Z' : ''}` : '';
      layer.push({ key: `path${i}`, tag: 'path', attrs: { class: `ch-plot-line${l.dash ? ' is-dash' : ''}${l.fill ? ' is-fill' : ''}`, d, style: `stroke:${l.color}${l.fill ? `;fill:${l.color}` : ''}` } });
    });
    const marks = [];
    item.vlines.forEach((v, i) => {
      if (!shown(v)) return;
      const x = val(v.fn);
      if (!Number.isFinite(x) || x < item.x[0] || x > item.x[1]) return;
      const px = r(this.sx(item, x));
      marks.push({ key: `vline${i}`, tag: 'line', attrs: { class: 'ch-plot-vline', x1: px, x2: px, y1: item.pad.t, y2: item.h - item.pad.b } });
    });
    item.sets.forEach((set, i) => {
      if (!set.on) return;
      set.pts.forEach(([fx, fy], j) => {
        const x = val(fx);
        const y = val(fy);
        if (![x, y].every(Number.isFinite) || x < item.x[0] || x > item.x[1] || y < item.y[0] || y > item.y[1]) return;
        marks.push({ key: `set${i}.${j}`, tag: 'circle', attrs: { class: 'ch-plot-point', cx: r(this.sx(item, x)), cy: r(this.sy(item, y)), r: 7, style: `fill:${set.color}` } });
      });
    });
    item.points.forEach((p, i) => {
      if (!shown(p)) return;
      const x = val(p.fx);
      const y = val(p.fy);
      if (![x, y].every(Number.isFinite) || x < item.x[0] || x > item.x[1] || y < item.y[0] || y > item.y[1]) return;
      const px = r(this.sx(item, x));
      const py = r(this.sy(item, y));
      marks.push({ key: `point${i}`, tag: 'circle', attrs: { class: 'ch-plot-point', cx: px, cy: py, r: 7, style: `fill:${p.color}` } });
      if (p.label) marks.push({ key: `plabel${i}`, tag: 'text', attrs: { class: 'ch-plot-plabel', x: px + 12, y: py - 12 }, text: p.label });
    });
    const now = performance.now();
    this.sync(item, item.layer, layer, ms, now);
    this.sync(item, item.marks, marks, ms, now);
    item.jobs = item.jobs.filter((j) => j.el.isConnected);
    cancelAnimationFrame(item.raf);
    if (item.jobs.length) this.play(item);
    for (const g of item.drags) this.place(item, g);
  },

  // parent의 자식을 specs대로 맞춘다. 같은 key·같은 태그의 요소는 그대로 두고 속성만 바꾼다.
  // 자리 속성(PLOT_MOVE)은 ms > 0이면 지금 값에서 끝값으로 흘려 보낸다(수만 다른 글자끼리일 때, Calc.lerp).
  sync(item, parent, specs, ms, now) {
    const old = new Map();
    for (const el of parent.children) if (el.chKey) old.set(el.chKey, el);
    const drop = (el, name) => { item.jobs = item.jobs.filter((j) => !(j.el === el && (name == null || j.name === name))); };
    const kids = specs.map((sp) => {
      let el = old.get(sp.key);
      if (!el || el.tagName !== sp.tag) {
        if (el) drop(el);
        el = svgEl(sp.tag, sp.attrs, sp.text);
        el.chKey = sp.key;
        return el;
      }
      for (const [name, v] of Object.entries(sp.attrs)) {
        const to = String(v);
        if (PLOT_MOVE.has(name)) {
          const job = item.jobs.find((j) => j.el === el && j.name === name);
          if (job && job.to === to) continue;   // 같은 끝값으로 가는 중이면 그대로
          drop(el, name);
          const from = el.getAttribute(name);
          const lerp = ms && from != null && from !== to ? Calc.lerp(from, to) : null;
          if (lerp) { item.jobs.push({ el, name, to, lerp, t0: now, ms }); continue; }
        }
        if (el.getAttribute(name) !== to) el.setAttribute(name, to);
      }
      if (sp.text != null && el.textContent !== sp.text) el.textContent = sp.text;
      return el;
    });
    parent.replaceChildren(...kids);
  },

  play(item) {
    const tick = (t) => {
      item.jobs = item.jobs.filter((j) => {
        const u = clamp((t - j.t0) / j.ms, 0, 1);
        j.el.setAttribute(j.name, u >= 1 ? j.to : j.lerp(1 - (1 - u) ** 3));   // ease-out(계산 상자와 같다)
        return u < 1;
      });
      if (item.jobs.length) item.raf = requestAnimationFrame(tick);
    };
    item.raf = requestAnimationFrame(tick);
  },

  // 흘러가는 중인 곡선·점을 끝값으로(점검 전, 시험)
  settle() {
    for (const item of this.list) {
      cancelAnimationFrame(item.raf);
      for (const j of item.jobs) j.el.setAttribute(j.name, j.to);
      item.jobs = [];
    }
  },

  // ---- 끌 수 있는 점 ----
  // 화면 px → 그래프 값
  vx(item, px) { return item.x[0] + ((px - item.pad.l) / (item.w - item.pad.l - item.pad.r)) * (item.x[1] - item.x[0]); },
  vy(item, py) { return item.y[0] + ((item.h - item.pad.b - py) / (item.h - item.pad.t - item.pad.b)) * (item.y[1] - item.y[0]); },

  // 범위 [lo, hi] 안에서 step의 배수(눈금)에 붙인다. step이 0이면 범위만 지킨다.
  snap(v, step, [lo, hi]) {
    const free = clamp(Number.isFinite(v) ? v : (lo + hi) / 2, lo, hi);
    if (!(step > 0)) return free;
    let out = Math.round(free / step) * step;
    if (out > hi + 1e-9) out -= step;
    else if (out < lo - 1e-9) out += step;
    if (out < lo - 1e-9 || out > hi + 1e-9) return free;   // 범위가 눈금 한 칸보다 좁다
    return exprRound(out, 10);   // 0.1 × 3 = 0.30000000000000004 같은 이진수 오차를 지운다
  },

  // 화살표 키 한 번에 움직이는 거리: 눈금 간격, 없으면 범위의 약 20분의 1(1·2·5 간격)
  keyStep(step, [lo, hi]) {
    if (step > 0) return step;
    const raw = (hi - lo) / 20;
    const p = 10 ** Math.floor(Math.log10(raw));
    return [1, 2, 5, 10].map((m) => m * p).find((s) => s >= raw * 0.999);
  },

  grip(item, d, fail) {
    const who = `끌 수 있는 점${d.label ? ` ${d.label}` : ''}`;
    const span = (r) => `${Expr.format(r[0])}~${Expr.format(r[1])}`;
    d.range = [item.x, item.y];
    d.snap.forEach((s, k) => {
      if (s > d.range[k][1] - d.range[k][0]) fail(`${who}: data-snap ${Expr.format(s)}이(가) 그래프 ${k ? '세로' : '가로'} 범위(${span(d.range[k])})보다 커요`);
    });
    const inside = (v, [lo, hi]) => v >= lo && v <= hi;
    if (Number.isFinite(d.x) && Number.isFinite(d.y) && !(inside(d.x, item.x) && inside(d.y, item.y))) {
      fail(`${who}: 처음 자리 (${Expr.format(d.x)}, ${Expr.format(d.y)})가 그래프 범위(가로 ${span(item.x)}, 세로 ${span(item.y)}) 밖이에요`);
    }
    // 처음 자리는 data-value 그대로 둔다(범위 밖이거나 없을 때만 고친다). 눈금에는 처음 움직일 때 붙는다
    if (!(Number.isFinite(d.x) && inside(d.x, item.x))) d.x = this.snap(d.x, d.snap[0], item.x);
    if (!(Number.isFinite(d.y) && inside(d.y, item.y))) d.y = this.snap(d.y, d.snap[1], item.y);
    const label = d.label ? h('b', { class: 'ch-plot-dlabel', 'data-no-keep': '', 'aria-hidden': 'true', text: d.label }) : null;
    const el = h('span', { class: 'ch-plot-drag', 'data-no-ink': '', tabindex: '0', role: 'button', 'aria-roledescription': '끌어 옮기는 점',
      style: d.color ? `--c:${d.color}` : null }, label);
    const g = { d, el, label };
    this.bindGrip(item, g);
    return g;
  },

  // 점을 (x, y)로 옮긴다(눈금에 붙이고 범위 안으로). 자리가 바뀌면 계산 상자가 다시 계산하고 그래프를 다시 그린다.
  // 값은 바로 끝값으로 쓴다(손가락을 따라오는 점과 수가 어긋나지 않게).
  moveTo(item, g, x, y) {
    const d = g.d;
    const nx = this.snap(x, d.snap[0], item.x);
    const ny = this.snap(y, d.snap[1], item.y);
    if (nx === d.x && ny === d.y) return false;
    d.x = nx;
    d.y = ny;
    Calc.update(item.calc);
    return true;
  },

  place(item, g) {
    const px = this.sx(item, g.d.x);
    const py = this.sy(item, g.d.y);
    g.el.style.left = `${Math.round(px * 10) / 10}px`;
    g.el.style.top = `${Math.round(py * 10) / 10}px`;
    g.el.setAttribute('aria-label', `${g.d.label ? `점 ${g.d.label}` : '점'} (${Expr.format(g.d.x)}, ${Expr.format(g.d.y)})`);
    // 이름은 점의 오른쪽 위에 둔다. 그래프 오른쪽 끝이나 위쪽 끝에서는 안쪽으로 돌린다
    const wide = g.label ? tickWidth(g.d.label) * 1.25 + PLOT_GRIP / 2 + 16 : 0;
    g.el.classList.toggle('is-left', px + wide > item.w);
    g.el.classList.toggle('is-low', py < item.pad.t + 16);
  },

  // 끌기: 펜을 든 채로도 끌린다(data-no-ink). 줄여 보인 장(Fit)에서도 손가락을 따라오게 화면 거리를 장 안의 px로 바꾼다.
  bindGrip(item, g) {
    const el = g.el;
    let p = null;
    el.addEventListener('pointerdown', (e) => {
      if (!e.isPrimary || (e.pointerType === 'mouse' && e.button !== 0)) return;
      e.preventDefault();
      p = { id: e.pointerId, x: e.clientX, y: e.clientY, px: this.sx(item, g.d.x), py: this.sy(item, g.d.y), moved: false };
      try { el.setPointerCapture(e.pointerId); } catch (err) { /* 합성 이벤트 */ }
    });
    el.addEventListener('pointermove', (e) => {
      if (!p || e.pointerId !== p.id) return;
      const k = Stage.scaleAt(item.fig);
      const dx = (e.clientX - p.x) / k;
      const dy = (e.clientY - p.y) / k;
      if (!p.moved && Math.hypot(dx, dy) < DRAG_PX) return;   // 톡 누르기만 해서는 자리가 바뀌지 않게
      p.moved = true;
      el.classList.add('is-drag');
      this.moveTo(item, g, this.vx(item, p.px + dx), this.vy(item, p.py + dy));
    });
    const end = (e) => {
      if (!p || e.pointerId !== p.id) return;
      p = null;
      el.classList.remove('is-drag');
    };
    el.addEventListener('pointerup', end);
    el.addEventListener('pointercancel', end);
    // 화살표 키: 눈금 한 칸씩. 위쪽 화살표는 세로 값이 커진다. 장 넘기기로 가지 않게 막는다
    el.addEventListener('keydown', (e) => {
      const dir = { ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, 1], ArrowDown: [0, -1] }[e.key];
      if (!dir || e.altKey || e.ctrlKey || e.metaKey) return;
      e.preventDefault();
      e.stopPropagation();
      const d = g.d;
      this.moveTo(item, g, d.x + dir[0] * this.keyStep(d.snap[0], item.x), d.y + dir[1] * this.keyStep(d.snap[1], item.y));
    });
  },
};

/* ---- 60-zip.js ---- */
// PPTX(zip) 읽기: 브라우저 안에서만 푼다(외부 전송 없음). 압축 방식 0(저장)과 8(deflate)을 지원한다.
// 그림 번호 '12-2' = presentation.xml 순서로 12번째 슬라이드, 그 슬라이드 XML의 a:blip 가운데 2번째(문서 순서).
// extract_pptx.py도 같은 규칙을 쓴다. XML은 DOMParser('application/xml')로만 읽는다(HTML로 해석하지 않음).
const NS_A = 'http://schemas.openxmlformats.org/drawingml/2006/main';
const NS_R = 'http://schemas.openxmlformats.org/officeDocument/2006/relationships';
const NS_P = 'http://schemas.openxmlformats.org/presentationml/2006/main';
const NS_REL = 'http://schemas.openxmlformats.org/package/2006/relationships';

const Zip = {
  // ArrayBuffer → Map(이름 → { method, csize, size, offset, encrypted })
  entries(buf) {
    const v = new DataView(buf);
    const n = buf.byteLength;
    let eocd = -1;
    for (let i = n - 22; i >= Math.max(0, n - 22 - 65535); i--) {
      if (v.getUint32(i, true) === 0x06054b50) { eocd = i; break; }
    }
    if (eocd < 0) throw new Error('zip 파일이 아니에요');
    const count = v.getUint16(eocd + 10, true);
    let p = v.getUint32(eocd + 16, true);
    if (p === 0xFFFFFFFF || count === 0xFFFF) throw new Error('너무 큰 파일(zip64)은 열 수 없어요');
    const dec = new TextDecoder();
    const out = new Map();
    for (let k = 0; k < count; k++) {
      if (p + 46 > n || v.getUint32(p, true) !== 0x02014b50) throw new Error('zip 목차가 깨졌어요');
      const flags = v.getUint16(p + 8, true);
      const nameLen = v.getUint16(p + 28, true);
      const extraLen = v.getUint16(p + 30, true);
      const commentLen = v.getUint16(p + 32, true);
      const name = dec.decode(new Uint8Array(buf, p + 46, nameLen));
      out.set(name, {
        method: v.getUint16(p + 10, true), csize: v.getUint32(p + 20, true), size: v.getUint32(p + 24, true),
        offset: v.getUint32(p + 42, true), encrypted: !!(flags & 1),
      });
      p += 46 + nameLen + extraLen + commentLen;
    }
    return out;
  },

  // 항목 하나 → Uint8Array
  async read(buf, e) {
    if (!e) throw new Error('파일 안에 그 항목이 없어요');
    if (e.encrypted) throw new Error('암호가 걸린 파일은 열 수 없어요');
    const v = new DataView(buf);
    if (v.getUint32(e.offset, true) !== 0x04034b50) throw new Error('zip 항목이 깨졌어요');
    const start = e.offset + 30 + v.getUint16(e.offset + 26, true) + v.getUint16(e.offset + 28, true);
    const data = new Uint8Array(buf, start, e.csize);
    if (e.method === 0) return data.slice();
    if (e.method !== 8) throw new Error(`지원하지 않는 압축 방식(${e.method})이에요`);
    const stream = new Blob([data]).stream().pipeThrough(new DecompressionStream('deflate-raw'));
    return new Uint8Array(await new Response(stream).arrayBuffer());
  },

  async text(buf, e) { return new TextDecoder().decode(await this.read(buf, e)); },
};

const Pptx = {
  xml(text) {
    const doc = new DOMParser().parseFromString(text, 'application/xml');
    if (doc.getElementsByTagName('parsererror').length) throw new Error('PPT 안의 XML을 읽지 못했어요');
    return doc;
  },

  // 'ppt/slides/slide1.xml' 기준 상대 경로 → zip 안의 경로
  resolve(base, target) {
    if (target.startsWith('/')) return target.slice(1);
    const parts = base.split('/').slice(0, -1);
    for (const seg of target.split('/')) {
      if (seg === '..') parts.pop();
      else if (seg !== '.') parts.push(seg);
    }
    return parts.join('/');
  },

  async rels(buf, entries, path) {
    const relPath = path.replace(/([^/]+)$/, '_rels/$1.rels');
    const map = new Map();
    if (!entries.has(relPath)) return map;
    const doc = this.xml(await Zip.text(buf, entries.get(relPath)));
    for (const r of Array.from(doc.getElementsByTagNameNS(NS_REL, 'Relationship'))) {
      if (r.getAttribute('TargetMode') === 'External') continue;
      map.set(r.getAttribute('Id'), this.resolve(path, r.getAttribute('Target') || ''));
    }
    return map;
  },

  // ArrayBuffer → { slides: [{ n, path, images: [{ id: '12-2', path, ext }] }], entries }
  async open(buf) {
    const entries = Zip.entries(buf);
    const presPath = 'ppt/presentation.xml';
    if (!entries.has(presPath)) throw new Error('PPTX 파일이 아니에요(presentation.xml 없음)');
    const pres = this.xml(await Zip.text(buf, entries.get(presPath)));
    const presRels = await this.rels(buf, entries, presPath);
    const slides = [];
    const ids = Array.from(pres.getElementsByTagNameNS(NS_P, 'sldId'));
    for (const [i, el] of ids.entries()) {
      const path = presRels.get(el.getAttributeNS(NS_R, 'id'));
      const slide = { n: i + 1, path, images: [] };
      slides.push(slide);
      if (!path || !entries.has(path)) continue;
      const doc = this.xml(await Zip.text(buf, entries.get(path)));
      const rels = await this.rels(buf, entries, path);
      let k = 0;
      for (const blip of Array.from(doc.getElementsByTagNameNS(NS_A, 'blip'))) {
        const rid = blip.getAttributeNS(NS_R, 'embed');
        if (!rid) continue;
        k += 1;
        const media = rels.get(rid);
        slide.images.push({ id: `${slide.n}-${k}`, path: media, ext: media ? (media.split('.').pop() || '').toLowerCase() : '' });
      }
    }
    return { slides, entries, buf };
  },

  find(pptx, id) {
    const [s] = String(id).split('-');
    const slide = pptx.slides[Number(s) - 1];
    return slide ? slide.images.find((im) => im.id === id) || null : null;
  },
};

/* ---- 61-pptfill.js ---- */
// 그림 자리 채우기와 저장. 엔진이 시작하자마자 원본 HTML을 보관하고(Source), 저장할 때는 원본에 그림만 넣는다.
// <img data-ppt="12-2" alt="…">가 비어 있으면 회색 자리를 보여 준다. 원본 PPTX를 화면에 끌어다 놓거나 ⚙에서 열면 채운다.
// 손 모드에서 그림(자리)을 누르면 「그림 바꾸기」. ⚙에 「그림 넣어 저장」, 「오프라인용 저장」.
const IMG_MAX = 1600;
const IMG_TYPES = { png: 'image/png', jpg: 'image/jpeg', jpeg: 'image/jpeg', jfif: 'image/jpeg', gif: 'image/gif', bmp: 'image/bmp', webp: 'image/webp', svg: 'image/svg+xml' };

const Source = {
  html: '',
  doc: null,   // 편집 모드가 고치는 원본 문서. 처음 고칠 때 만든다.
  capture() { this.html = `<!doctype html>\n${document.documentElement.outerHTML}`; },
  model() { return this.doc || (this.doc = new DOMParser().parseFromString(this.html, 'text/html')); },
  text() { return this.doc ? `<!doctype html>\n${this.doc.documentElement.outerHTML}` : this.html; },
};

function bytesToBase64(bytes) {
  let s = '';
  for (let i = 0; i < bytes.length; i += 0x8000) s += String.fromCharCode.apply(null, bytes.subarray(i, i + 0x8000));
  return btoa(s);
}

const PptFill = {
  imgs: [],
  ph: new WeakMap(),
  pptx: null,
  cache: new Map(),
  busy: null,
  banner: null,
  zone: null,
  picker: null,
  dirty: false,

  init() {
    this.imgs = qsa('section.slide img[data-ppt]', Stage.deck);
    for (const img of this.imgs) this.prepare(img);
    this.zone = h('div', { class: 'ch-dropzone', 'aria-hidden': 'true', text: '원본 PPT를 여기에 놓으세요' });
    this.banner = h('div', { class: 'ch-banner', role: 'status', 'aria-live': 'polite', hidden: true });
    this.picker = h('div', { class: 'ch-panel ch-picker', role: 'dialog', 'aria-label': '그림 바꾸기' });
    this.picker.addEventListener('keydown', (e) => { if (e.key === 'Enter' || e.key === ' ') e.stopPropagation(); });
    this.banner.addEventListener('keydown', (e) => { if (e.key === 'Enter' || e.key === ' ') e.stopPropagation(); });
    document.body.append(this.zone, this.banner, this.picker);
    const files = (e) => !!e.dataTransfer && Array.from(e.dataTransfer.types || []).includes('Files');
    window.addEventListener('dragover', (e) => { if (!files(e)) return; e.preventDefault(); this.zone.classList.add('is-on'); });
    window.addEventListener('dragleave', (e) => { if (!e.relatedTarget) this.zone.classList.remove('is-on'); });
    window.addEventListener('drop', (e) => {
      if (!files(e)) return;
      e.preventDefault();
      this.zone.classList.remove('is-on');
      const file = Array.from(e.dataTransfer.files).find((f) => /\.pptx$/i.test(f.name));
      if (!file) { this.notify('PPTX 파일만 끌어다 놓을 수 있어요.', true); return; }
      this.busy = this.openFile(file);
    });
    on('panels-close', () => this.closePicker());
    on('show', () => this.closePicker());
    on('key', (e) => { if (keyName(e) === 'escape') this.closePicker(); });
    window.addEventListener('beforeunload', (e) => {
      if (!this.dirty) return;
      e.preventDefault();
      e.returnValue = '';   // 채운 그림을 저장하지 않고 닫으려 할 때 브라우저가 묻는다
    });
    Settings.extras.push(() => this.panel());
  },

  // 그림 자리: 빈 그림은 숨기고 같은 자리에 회색 상자를 둔다.
  prepare(img) {
    const [s, k] = String(img.dataset.ppt).split('-');
    const ph = h('span', { class: 'ch-ppt-ph', role: 'img', 'aria-label': img.alt || '그림 자리', 'data-tap': '' },
      h('b', { text: '원본 PPT를 이 화면에 끌어다 놓으세요' }),
      h('small', { text: `PPT ${s}쪽 그림 ${k || '?'}${img.alt ? ` · ${img.alt}` : ''}` }));
    for (const dim of ['width', 'height']) {
      const v = img.getAttribute(dim) || img.style[dim];
      if (v) ph.style[dim] = /^\d+$/.test(v) ? `${v}px` : v;
    }
    // 그림을 폭에 맞춰 늘리는 부품(라벨 붙이기, 지도)에서도 그림과 같은 비율이 되게
    const [w, ht] = ['width', 'height'].map((d) => img.getAttribute(d));
    if (/^\d+$/.test(w) && /^\d+$/.test(ht) && +w > 0 && +ht > 0) ph.style.aspectRatio = `${w} / ${ht}`;
    img.after(ph);
    this.ph.set(img, ph);
    this.show(img);
    const pick = () => { if (Tools.current === 'hand') this.openPicker(img); };
    img.addEventListener('click', pick);
    ph.addEventListener('click', pick);
  },

  show(img, note, bad) {
    const ph = this.ph.get(img);
    const empty = !img.getAttribute('src');
    img.hidden = empty;
    ph.hidden = !empty;
    ph.classList.toggle('is-bad', !!bad);
    if (note) ph.firstChild.textContent = note;
  },

  async openFile(file) {
    try {
      this.notify('원본 PPT를 읽고 있어요…');
      this.pptx = await Pptx.open(await file.arrayBuffer());
      this.cache.clear();
      const r = await this.fillAll();
      const parts = [`그림 ${r.filled}개를 채웠어요.`];
      if (r.missing.length) parts.push(`PPT에 없는 번호 ${r.missing.length}개(${r.missing.slice(0, 3).join(', ')}).`);
      if (r.unsupported.length) parts.push(`열 수 없는 형식 ${r.unsupported.length}개.`);
      this.notify(parts.join(' '), r.missing.length + r.unsupported.length > 0, r.filled > 0);
      return r;
    } catch (err) {
      this.notify(`PPT를 열지 못했어요: ${err.message}`, true);
      return null;
    }
  },

  // 비어 있는 그림 자리만 채운다(이미 그림이 있는 자리는 그대로).
  async fillAll() {
    const r = { filled: 0, missing: [], unsupported: [] };
    for (const img of this.imgs) {
      if (img.getAttribute('src')) continue;
      const id = img.dataset.ppt;
      const media = this.pptx && Pptx.find(this.pptx, id);
      if (!media || !media.path) { r.missing.push(id); this.show(img, `PPT에 ${id} 그림이 없어요 · 손 모드에서 눌러 바꾸기`, true); continue; }
      const url = await this.dataUrl(media);
      if (!url) { r.unsupported.push(id); this.show(img, `브라우저가 열 수 없는 그림(${media.ext.toUpperCase()})이에요 · 눌러서 다른 그림 고르기`, true); continue; }
      this.set(img, url);
      r.filled += 1;
    }
    return r;
  },

  set(img, url) {
    img.setAttribute('src', url);
    // 편집 모드의 원본 문서에도 넣는다(복제·되돌리기가 이 그림을 잃지 않게)
    const m = Source.model().querySelector(`[data-eid="${img.dataset.eid}"]`);
    if (m) m.setAttribute('src', url);
    this.show(img);
    this.dirty = true;
  },

  async dataUrl(media) {
    if (this.cache.has(media.path)) return this.cache.get(media.path);
    let url = null;
    const type = IMG_TYPES[media.ext];
    if (type) {
      try {
        const bytes = await Zip.read(this.pptx.buf, this.pptx.entries.get(media.path));
        url = await this.shrink(bytes, type);
      } catch (err) { url = null; }
    }
    this.cache.set(media.path, url);
    return url;
  },

  // 긴 변이 1600px을 넘으면 줄인다. 큰 불투명 PNG는 JPEG로, 투명이 있으면 PNG로 둔다. SVG는 그대로.
  async shrink(bytes, type) {
    if (type === 'image/svg+xml') return `data:${type};base64,${bytesToBase64(bytes)}`;
    const bmp = await createImageBitmap(new Blob([bytes], { type }));
    const scale = Math.min(1, IMG_MAX / Math.max(bmp.width, bmp.height));
    if (scale === 1 && bytes.length <= 400 * 1024) { bmp.close(); return `data:${type};base64,${bytesToBase64(bytes)}`; }
    const canvas = h('canvas', { width: Math.max(1, Math.round(bmp.width * scale)), height: Math.max(1, Math.round(bmp.height * scale)) });
    const ctx = canvas.getContext('2d');
    ctx.drawImage(bmp, 0, 0, canvas.width, canvas.height);
    bmp.close();
    let opaque = type === 'image/jpeg';
    if (!opaque) {
      const px = ctx.getImageData(0, 0, canvas.width, canvas.height).data;
      opaque = true;
      for (let i = 3; i < px.length; i += 4) if (px[i] < 255) { opaque = false; break; }
    }
    return opaque ? canvas.toDataURL('image/jpeg', 0.85) : canvas.toDataURL('image/png');
  },

  notify(text, bad, offerSave) {
    const b = this.banner;
    b.replaceChildren(h('span', { text }));
    if (offerSave) b.append(h('button', { type: 'button', class: 'is-main', text: '저장', onclick: () => this.save() }));
    b.append(h('button', { type: 'button', text: '닫기', onclick: () => { b.hidden = true; } }));
    b.classList.toggle('is-bad', !!bad);
    b.hidden = false;
  },

  // 「그림 바꾸기」: 그 슬라이드의 PPT 그림 가운데 고르거나 다른 그림 파일을 고른다.
  async openPicker(img) {
    const [s] = String(img.dataset.ppt).split('-');
    const slide = this.pptx && this.pptx.slides[Number(s) - 1];
    const file = h('input', { type: 'file', accept: 'image/*', hidden: true });
    file.addEventListener('change', async () => {
      const f = file.files[0];
      if (!f) return;
      const type = f.type || IMG_TYPES[(f.name.split('.').pop() || '').toLowerCase()] || 'image/png';
      try { this.set(img, await this.shrink(new Uint8Array(await f.arrayBuffer()), type)); } catch (err) { this.notify('그 그림 파일을 열지 못했어요.', true); }
      this.closePicker();
    });
    const pptFile = h('input', { type: 'file', accept: '.pptx', hidden: true });
    pptFile.addEventListener('change', async () => {
      if (!pptFile.files[0]) return;
      this.busy = this.openFile(pptFile.files[0]);
      await this.busy;
      this.openPicker(img);
    });
    const list = h('div', { class: 'ch-picker-list' });
    if (slide && slide.images.length) {
      for (const media of slide.images) {
        const url = await this.dataUrl(media);
        list.append(h('button', {
          type: 'button', class: 'ch-picker-item', 'aria-pressed': String(media.id === img.dataset.ppt), disabled: !url,
          onclick: () => { img.dataset.ppt = media.id; this.set(img, url); this.closePicker(); },
        }, url ? h('img', { src: url, alt: '' }) : h('span', { text: media.ext.toUpperCase() }), h('small', { text: media.id })));
      }
    }
    this.picker.replaceChildren(h('h2', { text: '그림 바꾸기' }),
      h('p', { text: slide ? `PPT ${s}쪽의 그림이에요. 맞는 그림을 고르세요.` : '원본 PPT를 열면 이 슬라이드의 그림을 고를 수 있어요.' }),
      list,
      h('div', { class: 'ch-picker-actions' },
        slide ? null : h('button', { type: 'button', text: '원본 PPT 열기', onclick: () => pptFile.click() }),
        h('button', { type: 'button', text: '다른 그림 파일 고르기', onclick: () => file.click() }),
        h('button', { type: 'button', text: '닫기', onclick: () => this.closePicker() })),
      file, pptFile);
    Panels.close();
    this.picker.classList.add('is-open');
  },

  closePicker() { if (this.picker) this.picker.classList.remove('is-open'); },

  // 원본 HTML(편집 모드에서 고친 것 포함)에 지금 그림만 넣은 문서. 엔진이 덧붙인 툴바·무대 등은 들어가지 않는다.
  buildDoc() {
    const doc = new DOMParser().parseFromString(Source.text(), 'text/html');
    for (const live of this.imgs) {
      const el = doc.querySelector(`[data-eid="${live.dataset.eid}"]`);   // 번호는 Editor.tag()가 붙인다
      if (!el) continue;
      if (live.getAttribute('src')) el.setAttribute('src', live.getAttribute('src'));
      el.setAttribute('data-ppt', live.dataset.ppt);
    }
    return doc;
  },

  // 편집용 번호(data-eid)는 빼고 쓴다
  serialize(doc) {
    for (const el of qsa('[data-eid]', doc)) el.removeAttribute('data-eid');
    return `<!doctype html>\n${doc.documentElement.outerHTML}`;
  },

  fileName(suffix) {
    let name = '';
    try { name = decodeURIComponent(location.pathname.split('/').pop() || ''); } catch (err) { name = ''; }
    if (!/\.html?$/i.test(name)) name = `${Session.deck}.html`;
    return suffix ? name.replace(/(\.html?)$/i, `${suffix}$1`) : name;
  },

  save() {
    saveText(this.fileName(), this.serialize(this.buildDoc()), 'text/html;charset=utf-8');
    this.dirty = false;
    this.notify('저장했어요. 내려받은 파일로 원래 파일을 바꾸면 다음부터 그림이 바로 보여요.');
  },

  // 오프라인용: 엔진 CSS·JS를 파일 안에 넣는다. 인터넷 주소(CDN)로 엔진을 불러온 경우에만 받을 수 있다.
  async offlineHtml() {
    const isEngine = (url, ext) => new RegExp(`exploragram(\\.min)?\\.${ext}(\\?|#|$)`).test(url || '');
    const liveCss = qsa('link[rel~="stylesheet"]').find((l) => isEngine(l.getAttribute('href'), 'css'));
    const liveJs = qsa('script[src]').find((s) => isEngine(s.getAttribute('src'), 'js'));
    if (!liveCss || !liveJs) throw new Error('엔진 파일 주소를 찾지 못했어요');
    const get = async (url) => {
      const res = await fetch(url);
      if (!res.ok) throw new Error(`${res.status}`);
      return res.text();
    };
    let css;
    let js;
    try { [css, js] = await Promise.all([get(liveCss.href), get(liveJs.src)]); } catch (err) {
      throw new Error('엔진 파일을 받지 못했어요. 인터넷 주소(CDN)로 엔진을 불러온 수업에서만 오프라인용 저장이 됩니다');
    }
    const doc = this.buildDoc();
    const link = qsa('link[rel~="stylesheet"]', doc).find((l) => isEngine(l.getAttribute('href'), 'css'));
    const script = qsa('script[src]', doc).find((s) => isEngine(s.getAttribute('src'), 'js'));
    const style = doc.createElement('style');
    style.textContent = css;
    link.replaceWith(style);
    const inline = doc.createElement('script');
    inline.textContent = js.replace(/<\/script/gi, '<\\/script');
    script.replaceWith(inline);
    if (MathTex.spans.length) await this.inlineMath(doc, inline, get);
    return this.serialize(doc);
  },

  // 수식이 있으면 KaTeX 스크립트와 CSS(글꼴은 woff2만 data URI로)도 넣는다. 엔진보다 먼저 두어 엔진이 다시 받지 않게 한다.
  async inlineMath(doc, before, get) {
    let css = await get(`${KATEX_URL}katex.min.css`);
    const js = await get(`${KATEX_URL}katex.min.js`);
    const fonts = [...new Set([...css.matchAll(/url\(fonts\/([^)]+\.woff2)\)/g)].map((m) => m[1]))];
    for (const name of fonts) {
      const res = await fetch(`${KATEX_URL}fonts/${name}`);
      if (!res.ok) throw new Error(`수식 글꼴을 받지 못했어요(${name})`);
      const b64 = bytesToBase64(new Uint8Array(await res.arrayBuffer()));
      css = css.split(`url(fonts/${name}) format("woff2")`).join(`url(data:font/woff2;base64,${b64}) format("woff2")`);
    }
    css = css.replace(/,url\(fonts\/[^)]+\) format\("(woff|truetype)"\)/g, '');
    const style = doc.createElement('style');
    style.textContent = css;
    const s = doc.createElement('script');
    s.textContent = js.replace(/<\/script/gi, '<\\/script');
    before.before(style, s);
  },

  // 칠판용: 수식을 미리 그려 넣고 수식 프로그램(KaTeX 스크립트, 약 270KB)을 뺀다.
  // 칠판에서 열 때 수식을 새로 그리지 않아 가볍다. 대신 이 파일에서는 수식을 고칠 수 없다(원본 파일에서 고쳐 다시 내보낸다).
  boardHtml() {
    if (!window.katex) throw new Error('수식 프로그램이 아직 준비되지 않았어요. 잠시 뒤 다시 눌러 주세요');
    const doc = this.buildDoc();
    let n = 0;
    for (const node of MathTex.textNodes(doc.body)) {
      const text = node.nodeValue;
      const frag = doc.createDocumentFragment();
      let last = 0;
      let m;
      MATH_RE.lastIndex = 0;
      while ((m = MATH_RE.exec(text))) {
        if (m.index > last) frag.append(text.slice(last, m.index).replace(/\\\$/g, '$'));
        const display = m[1] != null || m[2] != null;
        const tex = [m[1], m[2], m[3], m[4]].find((v) => v !== undefined).replace(/\\\$/g, '\\$');
        const span = doc.createElement('span');
        span.className = `ch-math${display ? ' is-display' : ''}`;
        span.dataset.tex = tex;
        try {
          const html = window.katex.renderToString(tex, { displayMode: display, throwOnError: false, output: 'html' });
          span.append(...new DOMParser().parseFromString(html, 'text/html').body.childNodes);
        } catch (err) { span.classList.add('ch-math-raw'); span.textContent = tex; }
        frag.append(span);
        last = MATH_RE.lastIndex;
        n++;
      }
      if (!last) continue;
      if (last < text.length) frag.append(text.slice(last).replace(/\\\$/g, '$'));
      node.replaceWith(frag);
    }
    // 글꼴(style)은 남기고 KaTeX 프로그램(script)만 뺀다. 속성 이름을 나눠 쓴 까닭: bundle.py는 결과에 이 글자가 있으면 수식이 있다고 본다
    const katexAttr = ['data', 'katex'].join('-');
    for (const el of qsa(`script[${katexAttr}]`, doc)) el.remove();
    doc.documentElement.dataset.board = '1';
    return { html: this.serialize(doc), n };
  },

  saveBoard() {
    try {
      const { html, n } = this.boardHtml();
      saveText(this.fileName('-칠판용'), html, 'text/html;charset=utf-8');
      this.notify(`칠판용 파일을 저장했어요(수식 ${n}개를 미리 그림). 수식을 고칠 때는 원본 파일에서 고친 뒤 다시 내보내 주세요.`);
    } catch (err) { this.notify(err.message, true); }
  },

  async saveOffline() {
    try {
      saveText(this.fileName('-오프라인'), await this.offlineHtml(), 'text/html;charset=utf-8');
      this.notify('오프라인용 파일을 저장했어요. 인터넷이 없어도 열립니다(글꼴은 맑은 고딕으로 바뀝니다).');
    } catch (err) { this.notify(err.message, true); }
  },

  // ⚙ 설정 창 아래쪽 '파일' 묶음
  panel() {
    const empty = this.imgs.filter((i) => !i.getAttribute('src')).length;
    const pptFile = h('input', { type: 'file', accept: '.pptx', hidden: true });
    pptFile.addEventListener('change', () => { if (pptFile.files[0]) this.busy = this.openFile(pptFile.files[0]); Toolbar.closePop(); });
    return h('div', { class: 'ch-set-file' }, h('h3', { text: '파일' }),
      this.imgs.length ? h('p', { class: 'ch-set-note', text: `그림 자리 ${this.imgs.length}개 · 빈 곳 ${empty}개` }) : null,
      this.imgs.length ? Toolbar.menuItem('원본 PPT에서 그림 채우기', () => pptFile.click()) : null,
      Toolbar.menuItem('그림 넣어 저장', () => { Toolbar.closePop(); this.save(); }),
      Toolbar.menuItem('오프라인용 저장', () => { Toolbar.closePop(); this.saveOffline(); }),
      document.documentElement.dataset.board === '1' ? null : Toolbar.menuItem('칠판용 저장 (수식을 미리 그려 가볍게)', () => { Toolbar.closePop(); this.saveBoard(); }),
      pptFile);
  },
};

/* ---- 62-timer.js ---- */
// 타이머 끝 소리: 소리 파일 없이 Web Audio로 딩동댕을 두 번 울린다(약 3초). ⚙ 설정 「타이머 끝 소리」로 끈다.
// 브라우저는 사람이 화면을 누른 뒤에만 소리를 내게 하므로, 「시작」 등을 누를 때 소리 장치를 깨워 둔다(prime).
// 실시간 학생 화면의 남은 시간은 울리지 않는다(교실에서 학생 기기 30대가 한꺼번에 울리지 않게).
const Chime = {
  ctx: null,
  played: 0,   // 울린 횟수(시험용)

  prime() {
    const AC = window.AudioContext || window.webkitAudioContext;
    if (!AC || !Settings.enabled('timerSound')) return;
    try {
      if (!this.ctx) this.ctx = new AC();
      if (this.ctx.state === 'suspended') this.ctx.resume().catch(() => {});
    } catch (err) { /* 소리를 낼 수 없는 브라우저: 깜빡임만 */ }
  },

  play() {
    if (!Settings.enabled('timerSound')) return;
    this.prime();
    const ctx = this.ctx;
    if (!ctx) return;
    this.played += 1;
    const t0 = ctx.currentTime + 0.05;
    for (const round of [0, 1.6]) {
      [[1046.5, 0], [830.6, 0.38], [659.3, 0.76]].forEach(([freq, at]) => this.tone(ctx, freq, t0 + round + at));
    }
  },

  // 종소리 한 번: 바탕음과 배음 하나, 빠르게 올라갔다가 천천히 사라진다
  tone(ctx, freq, at) {
    const gain = ctx.createGain();
    gain.gain.setValueAtTime(0.0001, at);
    gain.gain.exponentialRampToValueAtTime(0.5, at + 0.02);
    gain.gain.exponentialRampToValueAtTime(0.0001, at + 1.1);
    gain.connect(ctx.destination);
    for (const [mul, type] of [[1, 'sine'], [2, 'triangle']]) {
      const osc = ctx.createOscillator();
      osc.type = type;
      osc.frequency.value = freq * mul;
      if (mul > 1) {   // 배음은 작게
        const soft = ctx.createGain();
        soft.gain.value = 0.25;
        osc.connect(soft).connect(gain);
      } else osc.connect(gain);
      osc.start(at);
      osc.stop(at + 1.15);
    }
  },
};

// 타이머: 활동 시간을 잰다. <div class="timer" data-sec="300" data-label="모둠 활동"></div>
// 「시작」·「멈춤」·「다시」 단추, 끝나면 '끝'과 함께 세 번 깜빡이고 알림 소리를 울린다(1초에 세 번 넘게 번쩍이지 않는다).
const Timer = {
  list: [],

  init() {
    this.list = [];
    for (const el of qsa('.timer', Stage.deck)) {
      const total = clamp(Math.round(Number(el.dataset.sec) || 60), 1, 24 * 3600);
      const face = h('output', { class: 'ch-timer-face', 'aria-live': 'off' });
      const run = h('button', { type: 'button', class: 'ch-timer-run' });
      const reset = h('button', { type: 'button', class: 'ch-reset', text: '다시' });
      const t = { el, total, left: total, face, run, reset, timer: 0, end: 0 };
      // replaceChildren은 null을 글자 'null'로 넣으므로 이름이 없을 때는 빼고 넘긴다
      el.replaceChildren(...[el.dataset.label ? h('span', { class: 'ch-timer-label', text: el.dataset.label }) : null,
        face, h('span', { class: 'ch-timer-btns' }, run, reset)].filter(Boolean));
      run.addEventListener('click', (e) => { this.toggle(t); e.currentTarget.blur(); });
      reset.addEventListener('click', (e) => { this.reset(t); e.currentTarget.blur(); });
      this.list.push(t);
      this.render(t);
    }
  },

  fmt(sec) {
    const s = Math.max(0, Math.ceil(sec));
    const m = Math.floor(s / 60);
    return `${m}:${String(s % 60).padStart(2, '0')}`;
  },

  render(t) {
    t.face.textContent = t.left <= 0 ? '끝' : this.fmt(t.left);
    t.run.textContent = t.timer ? '멈춤' : t.left < t.total && t.left > 0 ? '이어서' : '시작';
    t.el.classList.toggle('is-running', !!t.timer);
    t.el.classList.toggle('is-done', t.left <= 0);
  },

  toggle(t) {
    if (t.timer) { this.pause(t); return; }
    Chime.prime();   // 누른 지금 깨워 두어야 끝날 때 소리가 난다
    if (t.left <= 0) t.left = t.total;
    t.end = performance.now() + t.left * 1000;
    t.timer = setInterval(() => this.tick(t), 250);
    this.render(t);
  },

  tick(t) {
    t.left = (t.end - performance.now()) / 1000;
    if (t.left <= 0) {
      t.left = 0;
      clearInterval(t.timer);
      t.timer = 0;
      t.face.setAttribute('aria-live', 'assertive');
      Chime.play();
    }
    this.render(t);
  },

  pause(t) {
    clearInterval(t.timer);
    t.timer = 0;
    t.left = Math.max(0, (t.end - performance.now()) / 1000);
    this.render(t);
  },

  reset(t) {
    clearInterval(t.timer);
    t.timer = 0;
    t.left = t.total;
    t.face.setAttribute('aria-live', 'off');
    this.render(t);
  },

  // 남은 시간(초)을 늘린다. 끝난 타이머도 다시 이어 갈 수 있게 된다.
  add(t, sec) {
    t.total += sec;
    if (t.timer) t.end += sec * 1000;
    else t.left = Math.max(0, t.left) + sec;
    t.face.setAttribute('aria-live', 'off');
    this.render(t);
  },

  // 실시간 수업이 학생에게 보낼 모양 { left: 남은 ms, total: 초, run }. 기기마다 시계가 달라 끝 시각 대신 남은 시간을 보낸다.
  wire(t) {
    const left = t.timer ? t.end - performance.now() : t.left * 1000;
    return { left: Math.max(0, Math.round(left)), total: t.total, run: !!t.timer && left > 0 };
  },
};

// 툴바 「타이머」: 어느 장에서나 시간을 골라 화면 위에 띄운다(익스플로라그램을 다룰 시간 주기 등).
// 장을 넘기거나 칠판을 열어도 떠 있고, 끌어서 옮길 수 있다. 실시간 수업 중이면 학생 화면에도 남은 시간이 보인다(68-live).
const POP_TIMER_PRESETS = [30, 60, 120, 180, 300, 600];
const PopTimer = {
  t: null,          // Timer와 같은 모양. 떠 있지 않으면 null
  el: null,
  pick: 240,        // 창의 「직접 정하기」 값(초)
  pos: null,        // 끌어 옮긴 자리 { x, y }(px). 없으면 위 가운데

  label(sec) { return sec < 60 ? `${sec}초` : `${sec / 60}분`; },

  // 툴바 창 내용
  panel() {
    const go = (sec) => { Toolbar.closePop(); this.open(sec); };
    const value = h('output', { class: 'ch-ptimer-pick', text: this.label(this.pick) });
    const step = (d) => { this.pick = clamp(this.pick + d, 60, 3600); value.textContent = this.label(this.pick); };
    return h('div', { class: 'ch-pop-timer' },
      h('h3', { text: '타이머' }),
      h('div', { class: 'ch-ptimer-presets' }, POP_TIMER_PRESETS.map((sec) => h('button', {
        type: 'button', class: 'ch-class', text: this.label(sec), onclick: () => go(sec),
      }))),
      h('div', { class: 'ch-ptimer-own' },
        h('button', { type: 'button', class: 'ch-class', text: '−', 'aria-label': '1분 줄이기', onclick: () => step(-60) }),
        value,
        h('button', { type: 'button', class: 'ch-class', text: '+', 'aria-label': '1분 늘리기', onclick: () => step(60) }),
        h('button', { type: 'button', class: 'ch-class ch-ptimer-start', text: '시작', onclick: () => go(this.pick) })),
      this.shown() ? Toolbar.menuItem('타이머 닫기', () => { Toolbar.closePop(); this.close(); }) : null);
  },

  build() {
    const btn = (cls, text, fn, label) => h('button', {
      type: 'button', class: cls, text, 'aria-label': label || null, onclick: (e) => { fn(); e.currentTarget.blur(); this.changed(); },
    });
    const face = h('output', { class: 'ch-timer-face', 'aria-live': 'off' });
    const t = { el: null, total: 60, left: 60, face, run: null, reset: null, timer: 0, end: 0 };
    t.run = btn('ch-timer-run', '', () => Timer.toggle(t));
    t.reset = btn('ch-reset', '다시', () => Timer.reset(t));
    this.el = h('div', { class: 'ch-ptimer', 'data-no-ink': '', role: 'group', 'aria-label': '타이머' },
      face, h('span', { class: 'ch-timer-btns' }, t.run, t.reset,
        btn('ch-reset', '+1분', () => Timer.add(t, 60), '1분 늘리기'),
        btn('ch-ptimer-x', '×', () => this.close(), '타이머 닫기')));
    t.el = this.el;
    this.t = t;
    this.bindDrag();
    document.body.append(this.el);
    on('resize', () => { this.place(); emit('pop-timer-moved'); });
  },

  // sec초로 맞추고 바로 시작한다
  open(sec) {
    if (!this.el) this.build();
    const t = this.t;
    clearInterval(t.timer);
    t.timer = 0;
    t.total = sec;
    t.left = sec;
    t.face.setAttribute('aria-live', 'off');
    this.el.hidden = false;
    this.place();
    Timer.toggle(t);
    this.changed();
  },

  close() {
    if (!this.el || this.el.hidden) return;
    clearInterval(this.t.timer);
    this.t.timer = 0;
    this.el.hidden = true;
    this.changed();
  },

  shown() { return !!this.el && !this.el.hidden; },
  wire() { return this.shown() ? Timer.wire(this.t) : null; },
  changed() { emit('pop-timer', this.wire()); },

  // 처음에는 위 가운데. 왼쪽을 0에 두고 너비를 잰 뒤 옮긴다(left: 50%면 화면 절반 너비에서 줄이 바뀐다).
  place() {
    if (!this.shown()) return;
    const s = this.el.style;
    s.left = '0px';
    const r = this.el.getBoundingClientRect();
    const at = this.pos || { x: (window.innerWidth - r.width) / 2, y: 16 };
    s.left = `${clamp(at.x, 0, Math.max(0, window.innerWidth - r.width))}px`;
    s.top = `${clamp(at.y, 0, Math.max(0, window.innerHeight - r.height))}px`;
  },

  // 단추가 아닌 곳을 끌면 옮긴다(펜을 든 채로도: data-no-ink)
  bindDrag() {
    let d = null;
    this.el.addEventListener('pointerdown', (e) => {
      if (e.target.closest('button') || (e.pointerType === 'mouse' && e.button !== 0)) return;
      const r = this.el.getBoundingClientRect();
      d = { id: e.pointerId, x: e.clientX - r.left, y: e.clientY - r.top };
      try { this.el.setPointerCapture(e.pointerId); } catch (err) { /* 합성 이벤트 */ }
    });
    this.el.addEventListener('pointermove', (e) => {
      if (!d || e.pointerId !== d.id) return;
      e.preventDefault();
      this.pos = { x: e.clientX - d.x, y: e.clientY - d.y };
      this.place();
    });
    const end = (e) => {
      if (!d || e.pointerId !== d.id) return;
      d = null;
      emit('pop-timer-moved');   // 응답 현황처럼 위에 붙은 것이 자리를 다시 잡는다
    };
    this.el.addEventListener('pointerup', end);
    this.el.addEventListener('pointercancel', end);
  },
};

/* ---- 63-classroom.js ---- */
// 교실 도구: 뽑기(.picker), 모둠 점수판(.score), 체크리스트(ul.checklist), 그림 핫스팟(figure.hotspots).
// 상태는 그 화면 안에만 둔다(저장하지 않는다). 펜을 든 채로 톡 누르면 작동한다.

// 뽑기: <div class="picker" data-range="1-30"></div> 또는 data-items="가|나|다". 한 번 뽑힌 것은 모두 뽑을 때까지 다시 안 나온다.
const Picker = {
  list: [],

  init() {
    this.list = [];
    for (const el of qsa('.picker', Stage.deck)) {
      let items = String(el.dataset.items || '').split('|').map((s) => s.trim()).filter(Boolean);
      if (!items.length) {
        const m = /^\s*(-?\d+)\s*-\s*(-?\d+)\s*$/.exec(el.dataset.range || '1-30');
        const [a, b] = m ? [Number(m[1]), Number(m[2])].sort((x, y) => x - y) : [1, 30];
        items = Array.from({ length: Math.min(500, b - a + 1) }, (_, i) => String(a + i));
      }
      const face = h('output', { class: 'ch-picker-face', text: '?' });
      const go = h('button', { type: 'button', class: 'ch-picker-go', text: '뽑기' });
      const reset = h('button', { type: 'button', class: 'ch-reset', text: '다시' });
      const log = h('p', { class: 'ch-picker-log' });
      const p = { el, items, left: items.slice(), face, go, reset, log, drawn: [], rolling: 0 };
      el.replaceChildren(face, h('span', { class: 'ch-row' }, go, reset), log);
      go.addEventListener('click', (e) => { this.draw(p); e.currentTarget.blur(); });
      reset.addEventListener('click', (e) => { this.reset(p); e.currentTarget.blur(); });
      this.list.push(p);
    }
  },

  // 0.6초 동안 후보를 빠르게 바꿔 보이고(글자만 바뀐다) 하나를 고른다. 결과는 바로 p.drawn에 들어간다.
  draw(p) {
    if (!p.left.length) p.left = p.items.slice();
    const pick = p.left.splice(Math.floor(Math.random() * p.left.length), 1)[0];
    p.drawn.push(pick);
    clearInterval(p.rolling);
    const motion = !document.documentElement.classList.contains('ch-motion-off');
    let n = motion ? 8 : 0;
    const show = () => {
      if (n-- > 0) { p.face.textContent = p.items[Math.floor(Math.random() * p.items.length)]; return; }
      clearInterval(p.rolling);
      p.rolling = 0;
      p.face.textContent = pick;
      p.face.classList.remove('is-new');
      void p.face.offsetWidth;
      p.face.classList.add('is-new');
      p.log.textContent = `뽑은 순서: ${p.drawn.join(', ')}`;
    };
    if (motion) p.rolling = setInterval(show, 75);
    show();
    return pick;
  },

  reset(p) {
    clearInterval(p.rolling);
    p.left = p.items.slice();
    p.drawn = [];
    p.face.textContent = '?';
    p.log.textContent = '';
  },
};

// 모둠 점수판: <div class="score" data-teams="1모둠|2모둠|3모둠"></div> (숫자만 쓰면 1모둠~N모둠)
const Score = {
  list: [],

  init() {
    this.list = [];
    for (const el of qsa('.score', Stage.deck)) {
      const raw = String(el.dataset.teams || '4');
      const names = /^\d+$/.test(raw.trim()) ? Array.from({ length: clamp(Number(raw), 1, 12) }, (_, i) => `${i + 1}모둠`)
        : raw.split('|').map((s) => s.trim()).filter(Boolean).slice(0, 12);
      const s = { el, teams: names.map((name) => ({ name, n: 0 })), cards: [] };
      const grid = h('div', { class: 'ch-score-grid', style: `--cols:${Math.min(names.length, 6)}` });
      s.teams.forEach((t) => {
        const num = h('output', { class: 'ch-score-n', text: '0' });
        const card = h('div', { class: 'ch-score-card' }, h('b', { text: t.name }), num,
          h('span', { class: 'ch-score-btns' },
            h('button', { type: 'button', 'aria-label': `${t.name} 1점 빼기`, text: '−1', onclick: (e) => { this.add(s, t, -1); e.currentTarget.blur(); } }),
            h('button', { type: 'button', 'aria-label': `${t.name} 1점 더하기`, text: '+1', onclick: (e) => { this.add(s, t, 1); e.currentTarget.blur(); } })));
        t.num = num;
        t.card = card;
        grid.append(card);
      });
      el.replaceChildren(grid, h('button', { type: 'button', class: 'ch-reset', text: '모두 0점', onclick: (e) => { this.reset(s); e.currentTarget.blur(); } }));
      this.list.push(s);
      this.render(s);
    }
  },

  add(s, t, d) { t.n = Math.max(0, t.n + d); this.render(s); },
  reset(s) { for (const t of s.teams) t.n = 0; this.render(s); },

  render(s) {
    const top = Math.max(...s.teams.map((t) => t.n));
    for (const t of s.teams) {
      t.num.textContent = String(t.n);
      t.card.classList.toggle('is-top', top > 0 && t.n === top);
    }
  },
};

// 체크리스트: <ul class="checklist"><li>보안경</li>…</ul>. 누르면 ✓, 아래에 몇 개 했는지.
const Checklist = {
  init() {
    for (const ul of qsa('ul.checklist', Stage.deck)) {
      const items = qsa(':scope > li', ul);
      const count = h('p', { class: 'ch-check-count' });
      const render = () => {
        const done = items.filter((li) => li.getAttribute('aria-pressed') === 'true').length;
        count.textContent = `${done} / ${items.length}`;
        ul.classList.toggle('is-all', done === items.length);
      };
      for (const li of items) {
        li.setAttribute('role', 'button');
        li.setAttribute('aria-pressed', 'false');
        li.setAttribute('data-tap', '');
        li.tabIndex = 0;
        const flip = () => { li.setAttribute('aria-pressed', String(li.getAttribute('aria-pressed') !== 'true')); render(); };
        li.addEventListener('click', flip);
        li.addEventListener('keydown', (e) => {
          if (e.key !== 'Enter' && e.key !== ' ') return;
          e.preventDefault();
          e.stopPropagation();
          flip();
        });
      }
      ul.after(count);
      render();
    }
  },
};

// 그림 핫스팟: <figure class="hotspots"><img …><span class="hs" style="--x:30%; --y:40%">설명</span>…</figure>
// 번호 동그라미를 누르면 그 설명이 열린다(하나만). 다시 누르거나 그림 빈 곳을 누르면 닫힌다.
const Hotspots = {
  init() {
    for (const fig of qsa('figure.hotspots', Stage.deck)) {
      const spots = qsa(':scope > .hs', fig);
      spots.forEach((hs, i) => {
        const tip = h('span', { class: 'ch-hs-tip' }, ...Array.from(hs.childNodes));
        const dot = h('button', { type: 'button', class: 'ch-hs-dot', 'aria-expanded': 'false', 'aria-label': `설명 ${hs.dataset.label || i + 1}`, text: hs.dataset.label || String(i + 1) });
        hs.replaceChildren(dot, tip);
        dot.addEventListener('click', (e) => {
          e.stopPropagation();
          const open = dot.getAttribute('aria-expanded') !== 'true';
          for (const other of spots) other.firstChild.setAttribute('aria-expanded', 'false');
          dot.setAttribute('aria-expanded', String(open));
          dot.blur();
        });
      });
      fig.addEventListener('click', () => { for (const s of spots) s.firstChild.setAttribute('aria-expanded', 'false'); });
    }
    on('show', () => { for (const d of qsa('.ch-hs-dot[aria-expanded="true"]', Stage.deck)) d.setAttribute('aria-expanded', 'false'); });
  },
};

/* ---- 64-anim.js ---- */
// 모션 어휘(설계서 5.5): <h2 data-anim="fade-up">, <ul data-stagger><li data-anim="pop">…, <b data-anim="count">86</b>
// 슬라이드가 보일 때마다 다시 재생한다. ⚙ 「움직임 끄기」면 재생하지 않고 끝 상태로 둔다.
// fade-up·fade·pop·wipe·type·highlight는 transform·opacity만, draw는 SVG 선 그리기(stroke-dashoffset), count는 숫자 세어 올리기.
const ANIM_KINDS = ['fade-up', 'fade', 'pop', 'wipe', 'draw', 'count', 'highlight', 'type'];
const ANIM_STAGGER = 0.06;

// 자동 등장: 장이 보이면 제목 → 문단 → 그림이 차례로 나타난다(PPT의 '나타내기'처럼).
// data-anim이 없는 덩어리에 엔진이 fade-up을 붙인다. 끄기: 요소·장에 data-enter="off", 문서 전체는 body[data-enter="off"].
// 테두리·바탕이 없는 격자·flex 틀은 안으로 들어가 칸마다, 꾸미지 않은 목록은 항목마다 나타난다.
// 단계(.step)·단계 막대에 묶인 요소는 자기 방식으로 나타나므로 건너뛴다.
const ENTER_STEP = 0.12;
const ENTER_MAX = 1.2;
const ENTER_SKIP = '.step, .ch-at, .ch-only, [data-at], [data-only], script, style, template, [hidden], [data-enter="off"], [data-anim]';
const ENTER_WHOLE = '.calc, .quiz, .sort, .reveal, .switch, figure, svg, table, .ch-order, ol.order, ol.yearline, ol.timeline, .answer, .timer, .picker, .score, .checklist';

const Enter = {
  // 바탕·테두리가 없어 눈에 보이지 않는 틀인가
  plain(el) {
    const cs = getComputedStyle(el);
    return cs.backgroundImage === 'none' && /rgba\(0, 0, 0, 0\)|transparent/.test(cs.backgroundColor)
      && !parseFloat(cs.borderTopWidth) && !parseFloat(cs.borderLeftWidth) && !parseFloat(cs.borderBottomWidth);
  },

  blocks(root) {
    const out = [];
    for (const el of root.children) {
      if (el.matches(ENTER_SKIP)) continue;
      if (el.matches(ENTER_WHOLE)) out.push(el);
      else if (el.matches('ul, ol') && this.plain(el)) out.push(...[...el.children].filter((li) => !li.matches(ENTER_SKIP)));
      else if (el.children.length > 1 && /grid|flex/.test(getComputedStyle(el).display) && this.plain(el)) out.push(...this.blocks(el));
      else out.push(el);
    }
    return out;
  },

  init() {
    if (document.body.dataset.enter === 'off') return;
    for (const slide of Stage.slides) {
      if (slide.dataset.enter === 'off') continue;
      this.blocks(slide).forEach((el, i) => {
        el.dataset.anim = 'fade-up';
        el.dataset.enterAuto = '';
        el.style.setProperty('--ch-delay', `${Math.min(i * ENTER_STEP, ENTER_MAX).toFixed(2)}s`);
      });
    }
  },
};

const Anim = {
  els: [],

  init() {
    Enter.init();
    this.els = qsa('[data-anim]', Stage.deck).filter((el) => ANIM_KINDS.includes(el.dataset.anim));
    for (const box of qsa('[data-stagger]', Stage.deck)) {
      const step = Number(box.dataset.stagger) || ANIM_STAGGER;
      qsa('[data-anim]', box).forEach((el, i) => { if (!el.dataset.delay) el.style.setProperty('--ch-delay', `${(i * step).toFixed(2)}s`); });
    }
    for (const el of this.els) {
      if (el.dataset.delay) el.style.setProperty('--ch-delay', `${Number(el.dataset.delay) || 0}s`);
      if (el.dataset.anim === 'draw') {
        // 선의 길이를 1로 맞춰 길이와 상관없이 같은 시간에 그린다
        for (const p of [el, ...qsa('path, line, polyline, polygon, circle, ellipse, rect', el)]) if (p.matches('path, line, polyline, polygon, circle, ellipse, rect')) p.setAttribute('pathLength', '1');
      }
      if (el.dataset.anim === 'count') {
        const m = /^(\D*?)(-?[\d,]*\.?\d+)(.*)$/s.exec(el.textContent.replace(/⁠/g, '').trim());
        if (m) el.chCount = { pre: m[1], to: Number(m[2].replace(/,/g, '')), digits: (m[2].split('.')[1] || '').length, comma: m[2].includes(','), post: m[3] };
      }
    }
    on('show', (slide) => this.play(slide));
    this.play(Stage.slides[Nav.state.slide]);
  },

  off() { return document.documentElement.classList.contains('ch-motion-off'); },

  play(slide) {
    if (!slide) return;
    const list = this.els.filter((el) => slide.contains(el));
    for (const el of list) el.classList.remove('ch-anim-on');
    if (this.off()) { for (const el of list) if (el.chCount) this.setCount(el, 1); return; }
    void slide.offsetWidth;   // 같은 장을 다시 보여 줄 때도 처음부터
    for (const el of list) {
      el.classList.add('ch-anim-on');
      if (el.chCount) this.count(el);
    }
  },

  setCount(el, f) {
    const c = el.chCount;
    let v = (c.to * f).toFixed(c.digits);
    if (c.comma) v = Number(v).toLocaleString('ko-KR', { minimumFractionDigits: c.digits, maximumFractionDigits: c.digits });
    el.textContent = `${c.pre}${v}${c.post}`;
  },

  // 0.8초 동안 이즈 아웃으로 세어 올린다(글자만 바뀐다).
  count(el) {
    cancelAnimationFrame(el.chRaf);
    const delay = parseFloat(getComputedStyle(el).getPropertyValue('--ch-delay')) || 0;
    const t0 = performance.now() + delay * 1000;
    const tick = (now) => {
      if (this.off()) { this.setCount(el, 1); return; }
      const f = clamp((now - t0) / 800, 0, 1);
      this.setCount(el, 1 - (1 - f) ** 3);
      if (f < 1) el.chRaf = requestAnimationFrame(tick);
    };
    this.setCount(el, 0);
    el.chRaf = requestAnimationFrame(tick);
  },
};

/* ---- 65-math.js ---- */
// 수식: $…$(줄 안), $$…$$(가운데 한 줄), \( … \), \[ … \]. 수식이 있는 수업에서만 KaTeX를 CDN에서 불러온다.
// 어절 보정보다 먼저 수식 자리(span.ch-math)를 잡아 두고, KaTeX가 오면 그 자리에 그린다.
// '$5와 $10'처럼 $ 바로 안쪽이 빈칸이면 수식으로 보지 않는다. 글자 그대로 $를 쓰려면 \$.
const KATEX_URL = 'https://cdn.jsdelivr.net/npm/katex@0.16.11/dist/';
const MATH_RE = /\$\$([\s\S]+?)\$\$|\\\[([\s\S]+?)\\\]|\\\(([\s\S]+?)\\\)|(?<!\\)\$(?=\S)((?:\\\$|[^$\n])+?)(?<=\S)\$(?!\d)/g;

const MathTex = {
  spans: [],
  ready: Promise.resolve(),

  // 수식 기호가 든 글 조각. 화면(Stage.deck)과 원본 문서(Source.model()) 모두에 쓴다.
  textNodes(root) {
    const walker = root.ownerDocument.createTreeWalker(root, NodeFilter.SHOW_TEXT, {
      acceptNode: (n) => (n.parentElement && !n.parentElement.closest('script, style, pre, code, textarea, svg, .ch-math, [data-no-math]')
        && /\$|\\[([]/.test(n.nodeValue) ? NodeFilter.FILTER_ACCEPT : NodeFilter.FILTER_REJECT),
    });
    const nodes = [];
    while (walker.nextNode()) nodes.push(walker.currentNode);
    return nodes;
  },

  init() {
    this.spans = [];
    for (const node of this.textNodes(Stage.deck)) this.mark(node);
    if (!this.spans.length) return;
    this.ready = this.load().then(() => this.render(), (err) => {
      console.warn('[exploragram] 수식 글꼴·스크립트를 불러오지 못했어요', err);
      for (const s of this.spans) s.classList.add('ch-math-raw');
    });
  },

  // 편집으로 바뀐 곳에 새로 생긴 $…$를 수식으로 그린다.
  refresh(root) {
    if (!root || !root.isConnected) return Promise.resolve();
    const made = this.textNodes(root).flatMap((node) => this.mark(node));
    if (!made.length) return Promise.resolve();
    return this.load().then(() => { for (const s of made) this.draw(s); }, () => { for (const s of made) s.classList.add('ch-math-raw'); });
  },

  draw(span) {
    if (!window.katex) { span.classList.add('ch-math-raw'); span.textContent = span.dataset.tex; return; }
    span.classList.remove('ch-math-raw');
    try {
      window.katex.render(span.dataset.tex, span, { displayMode: span.classList.contains('is-display'), throwOnError: false, output: 'htmlAndMathml' });
    } catch (err) { span.classList.add('ch-math-raw'); span.textContent = span.dataset.tex; }
  },

  // 화면 수식 span을 원래 글($…$, $$…$$)로
  source(span) {
    return span.classList.contains('is-display') ? `$$${span.dataset.tex}$$` : `$${span.dataset.tex}$`;
  },

  // root 안 n번째 수식(문서 순서)의 내용을 tex로 바꾼다. 감싼 기호($, $$, \( \), \[ \])는 그대로 둔다.
  replaceNth(root, n, tex) {
    let k = 0;
    for (const node of this.textNodes(root)) {
      const text = node.nodeValue;
      MATH_RE.lastIndex = 0;
      let m;
      while ((m = MATH_RE.exec(text))) {
        if (k++ !== n) continue;
        const wrap = m[1] != null ? ['$$', '$$'] : m[2] != null ? ['\\[', '\\]'] : m[3] != null ? ['\\(', '\\)'] : ['$', '$'];
        node.nodeValue = text.slice(0, m.index) + wrap[0] + tex + wrap[1] + text.slice(m.index + m[0].length);
        return true;
      }
    }
    return false;
  },

  count(root) {
    let k = 0;
    for (const node of this.textNodes(root)) {
      MATH_RE.lastIndex = 0;
      while (MATH_RE.exec(node.nodeValue)) k++;
    }
    return k;
  },

  mark(node) {
    const text = node.nodeValue;
    MATH_RE.lastIndex = 0;
    let m;
    let last = 0;
    const made = [];
    const frag = document.createDocumentFragment();
    while ((m = MATH_RE.exec(text))) {
      if (m.index > last) frag.append(text.slice(last, m.index).replace(/\\\$/g, '$'));
      const display = m[1] != null || m[2] != null;
      const tex = [m[1], m[2], m[3], m[4]].find((v) => v !== undefined).replace(/\\\$/g, '\\$');
      const span = h('span', { class: `ch-math${display ? ' is-display' : ''}`, 'data-tex': tex, text: tex });
      this.spans.push(span);
      made.push(span);
      frag.append(span);
      last = MATH_RE.lastIndex;
    }
    if (last === 0) {   // 이 글에는 수식이 없다
      if (text.includes('\\$')) node.nodeValue = text.replace(/\\\$/g, '$');
      return made;
    }
    if (last < text.length) frag.append(text.slice(last).replace(/\\\$/g, '$'));
    node.replaceWith(frag);
    return made;
  },

  load() {
    if (window.katex) return Promise.resolve();
    return new Promise((resolve, reject) => {
      document.head.append(h('link', { rel: 'stylesheet', href: `${KATEX_URL}katex.min.css`, crossorigin: 'anonymous' }));
      const s = h('script', { src: `${KATEX_URL}katex.min.js`, crossorigin: 'anonymous' });
      s.addEventListener('load', () => resolve());
      s.addEventListener('error', () => reject(new Error('katex')));
      document.head.append(s);
    });
  },

  render() {
    for (const span of this.spans) this.draw(span);
  },
};

/* ---- 66-particles.js ---- */
// 입자 상자(과학): 확산·삼투·기체 운동. 입자 종류마다 왼쪽·오른쪽 처음 개수, 막 통과 확률을 정한다.
// 작성 모양: <figure class="particles" data-membrane="0.5" data-labels="세포 밖|세포 안" data-height="300">
//   <i data-kind="물" data-left="40" data-right="10" data-pass="1" data-color="#5AA9E6" data-size="4"></i>
//   <i data-kind="설탕" data-left="20" data-right="0" data-pass="0" data-color="#C04F15" data-size="8"></i></figure>
// 값은 식이다. .calc 안에 있으면 그 변수를 쓰고, 값이 바뀌면 처음부터 다시 놓는다. 입자는 모두 300개까지.
// 개수 내보내기: <i data-kind="물" … data-count="wl, wr">이면 셀 때마다(움직이는 동안 0.25초마다) 왼쪽·오른쪽 개수를
//   계산 상자 변수 wl, wr로 넣고 다시 계산한다. 거시 값(수·막대·그래프)을 입자 상태에서 셈하게 한다.
const PARTICLE_MAX = 300;

const Particles = {
  list: [],

  init() {
    this.list = [];
    qsa('figure.particles', Stage.deck).forEach((fig, n) => {
      const calc = Calc.of(fig);
      const errors = [];
      const c = (src, def, label) => {
        const r = Expr.compile(src == null || src === '' ? String(def) : src);
        if (!r.ok) { errors.push({ el: fig, msg: `${label}: ${r.error}` }); return () => def; }
        return r.fn;
      };
      const kinds = qsa(':scope > i[data-kind]', fig).map((el, k) => {
        el.hidden = true;
        if (el.dataset.count != null && !calc) errors.push({ el: fig, msg: `입자 상자 ${el.dataset.kind}의 data-count: 계산 상자(.calc) 안의 입자 상자에서만 쓸 수 있어요` });
        return {
          name: el.dataset.kind, color: el.dataset.color || PLOT_COLORS[k % PLOT_COLORS.length], size: clamp(Number(el.dataset.size) || 6, 2, 16),
          left: c(el.dataset.left, 20, 'data-left'), right: c(el.dataset.right, 0, 'data-right'), pass: c(el.dataset.pass, 1, 'data-pass'),
          counter: calc ? calc.counts.find((x) => x.el === el) || null : null,   // 계산 상자가 이름을 읽어 두었다(58-calc)
        };
      });
      const canvas = h('canvas', { class: 'ch-particles-cv', 'aria-hidden': 'true' });
      const run = h('button', { type: 'button', class: 'ch-particles-run', text: '▶ 움직이기' });
      const reset = h('button', { type: 'button', class: 'ch-reset', text: '다시' });
      const counts = h('p', { class: 'ch-particles-counts', 'aria-live': 'off' });
      const labels = String(fig.dataset.labels || '왼쪽|오른쪽').split('|');
      const labelsShown = fig.dataset.labels != null && fig.dataset.labels !== '';   // 이름을 주면 상자 안 위에도 쓴다
      const item = {
        fig, calc, kinds, errors, canvas, run, reset, counts, labels, labelsShown, n,
        membrane: fig.dataset.membrane != null && fig.dataset.membrane !== '' ? clamp(Number(fig.dataset.membrane), 0.05, 0.95) : null,
        speed: c(fig.dataset.speed, 1, 'data-speed'), h: Math.round(Number(fig.dataset.height) || 280), w: 0,
        parts: [], running: false, raf: 0, last: 0, rnd: seededRandom(`${fig.closest('section.slide')?.dataset.key}#particles${n}`), sig: '',
      };
      fig.append(canvas, h('div', { class: 'ch-row' }, run, reset), counts);
      run.addEventListener('click', (e) => { item.auto = false; this.toggle(item); e.currentTarget.blur(); });
      reset.addEventListener('click', (e) => { this.place(item); this.draw(item); e.currentTarget.blur(); });
      if (calc) calc.listeners.push(() => this.changed(item));
      this.list.push(item);
      this.layout(item);
      this.place(item);
      this.draw(item);
    });
    on('show', (slide) => {
      for (const item of this.list) {
        if (!slide.contains(item.fig)) { this.stop(item); continue; }
        this.layout(item);
        this.draw(item);
        if (!document.documentElement.classList.contains('ch-motion-off')) { this.start(item); item.auto = true; }   // 움직임 끄기면 「움직이기」를 눌러야 움직인다
      }
    });
    on('hide', (slide) => { for (const item of this.list) if (slide.contains(item.fig)) this.stop(item); });
    // 움직임 끄기가 켜지면(저장값을 늦게 읽었거나 운영체제 설정이 바뀜) 저절로 움직이던 상자를 멈춘다. 선생님이 누른 것은 그대로.
    on('motion', (off) => { if (off) for (const item of this.list) if (item.running && item.auto) this.stop(item); });
  },

  scope(item) { return item.calc ? item.calc.scope : {}; },
  val(fn, item) { try { return Number(fn(this.scope(item))); } catch (err) { return NaN; } },

  layout(item) {
    const slide = item.fig.closest('section.slide');
    const hidden = slide && getComputedStyle(slide).display === 'none';
    if (hidden) slide.classList.add('ch-measure');
    const w = Math.round(item.fig.clientWidth);
    if (hidden) slide.classList.remove('ch-measure');
    if (!w || w === item.w) return;
    const sx = item.w ? w / item.w : 1;
    for (const p of item.parts) p.x *= sx;
    item.w = w;
    const ratio = Math.max(1, INK_DPR() * Stage.scale);
    item.canvas.width = Math.round(w * ratio);
    item.canvas.height = Math.round(item.h * ratio);
    item.canvas.style.width = `${w}px`;
    item.canvas.style.height = `${item.h}px`;
    item.canvas.getContext('2d').setTransform(ratio, 0, 0, ratio, 0, 0);
  },

  // 입자를 처음 개수대로 양쪽에 고르게 흩어 놓는다.
  // 막이 없을 때 처음에 오른쪽 개수를 준 입자가 있으면 가운데를 기준으로 나눠 놓고 센다(확산의 시작).
  split(item) {
    if (item.membrane != null) return item.membrane;
    return item.kinds.some((k) => this.val(k.right, item) > 0) ? 0.5 : null;
  },

  place(item) {
    const w = item.w || 560;
    const sp = this.split(item);
    const mx = sp == null ? w : w * sp;
    const parts = [];
    let total = 0;
    for (const [k, kind] of item.kinds.entries()) {
      for (const side of ['left', 'right']) {
        let count = Math.round(this.val(kind[side], item));
        if (!Number.isFinite(count) || count < 0) count = 0;
        if (sp == null && side === 'right') count = 0;
        count = Math.min(count, PARTICLE_MAX - total);
        total += count;
        const [x0, x1] = side === 'left' ? [0, mx] : [mx, w];
        for (let i = 0; i < count; i++) {
          const a = item.rnd() * Math.PI * 2;
          parts.push({ k, x: x0 + kind.size + item.rnd() * Math.max(1, x1 - x0 - kind.size * 2), y: kind.size + item.rnd() * (item.h - kind.size * 2), vx: Math.cos(a), vy: Math.sin(a) });
        }
      }
    }
    item.parts = parts;
    item.sig = this.signature(item);
    this.count(item);
  },

  signature(item) { return item.kinds.map((k) => [k.left, k.right].map((f) => this.val(f, item)).join(',')).join(';'); },

  // 계산 상자 값이 바뀌면 개수가 달라졌을 때만 다시 놓는다(통과 확률·속도는 움직이는 중에 바로 반영).
  // 이 상자가 개수를 알려 다시 계산한 것이면 건너뛴다(처음 개수에 개수 변수를 쓰면 끝없이 다시 놓게 된다).
  changed(item) {
    if (item.telling) return;
    if (this.signature(item) !== item.sig) { this.place(item); this.draw(item); }
  },

  // dt초만큼 움직인다. 벽에서 튕기고, 막에 닿으면 통과 확률(pass)만큼 지나간다.
  // 삼투 모형: 막을 못 지나는 입자(pass 0, 용질)는 자기 쪽 막 구멍을 가린다. 그쪽에서 오는 입자의 통과 확률이
  // (그쪽 입자 가운데 용질의 비율)만큼 줄어, 물은 용질이 많은 쪽으로 더 많이 모인다.
  step(item, dt) {
    const w = item.w || 560;
    const mx = item.membrane == null ? null : w * item.membrane;
    const v = 90 * clamp(this.val(item.speed, item) || 0, 0, 5);
    const pass = item.kinds.map((k) => clamp(this.val(k.pass, item) || 0, 0, 1));
    const block = [0, 0];
    if (mx != null) {
      const all = [0, 0];
      for (const p of item.parts) {
        const s = p.x < mx ? 0 : 1;
        all[s] += 1;
        if (pass[p.k] === 0) block[s] += 1;
      }
      for (const s of [0, 1]) block[s] = all[s] ? block[s] / all[s] : 0;
    }
    for (const p of item.parts) {
      const r = item.kinds[p.k].size;
      // 조금씩 방향이 흔들린다(브라운 운동)
      const a = Math.atan2(p.vy, p.vx) + (item.rnd() - 0.5) * 0.8;
      p.vx = Math.cos(a);
      p.vy = Math.sin(a);
      let nx = p.x + p.vx * v * dt;
      let ny = p.y + p.vy * v * dt;
      if (nx < r) { nx = r; p.vx = Math.abs(p.vx); }
      if (nx > w - r) { nx = w - r; p.vx = -Math.abs(p.vx); }
      if (ny < r) { ny = r; p.vy = Math.abs(p.vy); }
      if (ny > item.h - r) { ny = item.h - r; p.vy = -Math.abs(p.vy); }
      if (mx != null && (p.x - mx) * (nx - mx) < 0 && item.rnd() >= pass[p.k] * (1 - block[p.x < mx ? 0 : 1])) {
        nx = p.x < mx ? mx - r * 0.5 : mx + r * 0.5;   // 막에 막혀 되돌아간다
        p.vx = -p.vx;
      }
      p.x = nx;
      p.y = ny;
    }
  },

  count(item) {
    const w = item.w || 560;
    const sp = this.split(item);
    const mx = sp == null ? null : w * sp;
    item.tally = item.kinds.map((k, i) => {
      const mine = item.parts.filter((p) => p.k === i);
      const left = mx == null ? mine.length : mine.filter((p) => p.x < mx).length;
      return { left, right: mine.length - left };
    });
    item.counts.replaceChildren(...item.kinds.map((k, i) => h('span', { class: 'ch-particles-kind', style: `--c:${k.color}` },
      h('b', { text: k.name }), mx == null ? ` ${item.tally[i].left}개` : ` ${item.labels[0]} ${item.tally[i].left} · ${item.labels[1] || ''} ${item.tally[i].right}`)));
    this.tell(item);
  },

  // data-count가 있는 입자의 개수가 바뀌었으면 계산 상자 변수에 넣고 다시 계산한다.
  tell(item) {
    let changed = false;
    item.kinds.forEach((k, i) => {
      const c = k.counter;
      if (!c || (c.left === item.tally[i].left && c.right === item.tally[i].right)) return;
      c.left = item.tally[i].left;
      c.right = item.tally[i].right;
      changed = true;
    });
    if (!changed) return;
    item.telling = true;
    try { Calc.update(item.calc); } finally { item.telling = false; }
  },

  draw(item) {
    const ctx = item.canvas.getContext('2d');
    const w = item.w || 560;
    ctx.clearRect(0, 0, w, item.h);
    if (item.membrane != null) {
      const mx = w * item.membrane;
      ctx.save();
      ctx.strokeStyle = '#8F8F8F';
      ctx.lineWidth = 4;
      ctx.setLineDash([10, 8]);
      ctx.beginPath();
      ctx.moveTo(mx, 0);
      ctx.lineTo(mx, item.h);
      ctx.stroke();
      ctx.restore();
    }
    const sp = this.split(item);
    if (sp != null && item.labelsShown) {
      ctx.save();
      ctx.font = '700 20px Pretendard Variable, Pretendard, Malgun Gothic, sans-serif';
      ctx.fillStyle = 'rgba(31, 35, 40, .55)';
      ctx.textBaseline = 'top';
      ctx.textAlign = 'left';
      ctx.fillText(item.labels[0] || '', 10, 8);
      ctx.textAlign = 'right';
      ctx.fillText(item.labels[1] || '', w - 10, 8);
      ctx.restore();
    }
    for (const p of item.parts) {
      const k = item.kinds[p.k];
      ctx.fillStyle = k.color;
      ctx.beginPath();
      ctx.arc(p.x, p.y, k.size, 0, Math.PI * 2);
      ctx.fill();
    }
  },

  start(item) {
    if (item.running) return;
    item.running = true;
    item.run.textContent = '❚❚ 멈추기';
    item.last = performance.now();
    let tally = 0;
    const tick = (now) => {
      if (!item.running) return;
      const dt = Math.min(0.05, (now - item.last) / 1000);
      item.last = now;
      this.step(item, dt);
      this.draw(item);
      if ((tally += dt) > 0.25) { tally = 0; this.count(item); }
      item.raf = requestAnimationFrame(tick);
    };
    item.raf = requestAnimationFrame(tick);
  },

  stop(item) {
    item.running = false;
    cancelAnimationFrame(item.raf);
    item.run.textContent = '▶ 움직이기';
    this.count(item);
  },

  toggle(item) { if (item.running) this.stop(item); else this.start(item); },
};

/* ---- 67-edit.js ---- */
// 편집 모드: 수업 HTML 안에서 글·상자·그림·SVG 도형을 골라 고치고 HTML로 저장한다.
// 시작할 때(원본 보관 전) 슬라이드의 모든 요소에 data-eid 번호를 붙인다. 고칠 때는 화면 요소와
// 원본 문서(Source.model())의 같은 번호 요소를 함께 고친다. 저장은 원본 문서만 쓰므로
// 툴바·어절 감싸기·계산값 같은 실행 흔적이 섞이지 않는다. 번호는 저장할 때 지운다(PptFill.serialize).
// 슬라이더·입력칸·단추·끌 수 있는 점은 편집 중에도 작동한다. 상태를 바꿔 숨은 글(data-only, data-show)도 고칠 수 있다.
const EDIT_ISLAND = 'input, select, textarea, button, output, svg, img, video, iframe, canvas, .blank, .gap, .space, [data-expr], .ch-math';
// 수식 칸의 도움 단추: [보이는 이름, 넣을 글, 넣은 뒤 커서를 앞에서 몇 글자 뒤에 둘지]
const EDIT_TEX = [
  ['분수', '\\frac{}{}', 6], ['√', '\\sqrt{}', 6], ['ⁿ√', '\\sqrt[]{}', 6], ['xⁿ', '^{}', 2], ['xₙ', '_{}', 2],
  ['×', '\\times ', 7], ['÷', '\\div ', 5], ['±', '\\pm ', 4], ['≠', '\\neq ', 5], ['≤', '\\le ', 4], ['≥', '\\ge ', 4],
  ['π', '\\pi ', 4], ['log', '\\log_{}', 6], ['( )', '\\left(  \\right)', 7],
  ['□ 빈칸', '\\boxed{\\phantom{00}}', 20], ['＿ 빈칸', '\\underline{\\hspace{3em}}', 24],
];
const EDIT_NOTEXT = 'img, svg, input, select, textarea, button, output, video, iframe, canvas, br, hr, section.slide';
const EDIT_LIVE = 'input, select, textarea, .ch-plot-drag';   // 그래프 위 끌 수 있는 점도 슬라이더처럼 편집 중에 움직인다
const EDIT_KIND = {
  h1: '제목', h2: '제목', h3: '제목', h4: '제목', h5: '제목', h6: '제목', p: '문단', li: '목록 줄', ul: '목록', ol: '목록',
  table: '표', tr: '표 줄', td: '표 칸', th: '표 칸', img: '그림', svg: '그림(SVG)', figure: '그림 상자', figcaption: '그림 설명',
  button: '단추', label: '이름표', a: '링크', header: '머리 띠', blockquote: '인용', video: '영상',
};
const EDIT_SVG_KIND = { text: '그림 속 글자', g: '도형 묶음', image: '그림' };

const Editor = {
  on: false,
  seq: 0,
  sel: null,       // 고른 요소(화면 쪽). 여러 개를 골랐으면 마지막에 누른 것(기준)
  sels: [],        // 고른 요소 모두(PPT처럼 Shift·Ctrl+누르기, 빈 곳에서 끌어 고르기)
  marq: null,      // 끌어서 고르는 중: { id, x, y, base, moved }
  clip: [],        // Ctrl+C로 복사한 원본 요소들
  snapOn: true,    // 끌 때 옆 요소·슬라이드 가운데 선에 붙기
  hoverEl: null,
  text: null,      // 슬라이드에서 바로 고치는 중: { el, before, liveBefore, islands }
  drag: null,
  size: null,
  dragged: false,  // 끌기 끝의 click은 단추를 누르지 않게
  undo: [],
  redo: [],
  bar: null,
  panel: null,

  // 99-boot에서 원본을 보관하기 전에 부른다. 같은 번호가 화면과 원본 문서에 함께 남는다.
  tag() {
    for (const s of qsa('section.slide')) for (const el of [s, ...s.querySelectorAll('*')]) el.setAttribute('data-eid', String(++this.seq));
  },

  init() {
    Toolbar.slots.misc.prepend(Toolbar.btn('edit', '편집', () => this.toggle(true)));
    const b = (text, title, fn) => h('button', { type: 'button', text, title, onclick: (e) => { fn(); e.currentTarget.blur(); } });
    this.count = h('span', { class: 'ch-ed-count' });
    this.status = h('span', { class: 'ch-ed-status', role: 'status', 'aria-live': 'polite' });
    this.undoBtn = b('↶ 되돌리기', 'Ctrl+Z', () => this.history(false));
    this.redoBtn = b('↷ 다시', 'Ctrl+Y', () => this.history(true));
    this.bar = h('div', { class: 'ch-ed-bar ch-ed-ui', role: 'toolbar', 'aria-label': '편집 모드' },
      h('b', { text: '편집 모드' }),
      b('◀', '이전 장 (PageUp)', () => this.go(-1)), this.count, b('▶', '다음 장 (PageDown)', () => this.go(1)),
      this.undoBtn, this.redoBtn,
      b('＋ 글상자', '새 글상자 넣기 (글을 복사해 Ctrl+V로도)', () => this.addText()),
      b('＋ 그림', '그림 파일 넣기 (캡처를 Ctrl+V, 파일을 끌어다 놓아도)', () => this.imgPick.click()),
      this.snapBtn = b('', '끌 때 옆 개체·가운데 선에 붙기 (끌면서 Alt: 잠깐 끄기)', () => { this.snapOn = !this.snapOn; this.syncBar(); }),
      this.status,
      h('button', { type: 'button', class: 'is-main', text: 'HTML 저장', title: 'Ctrl+S', onclick: () => this.save() }),
      b('편집 끝내기', '수업 화면으로', () => this.toggle(false)));
    this.imgPick = h('input', { type: 'file', accept: 'image/*', multiple: true, hidden: true, onchange: (e) => { this.addImages([...e.target.files]); e.target.value = ''; } });
    this.panel = h('aside', { class: 'ch-ed-panel ch-ed-ui', 'aria-label': '고른 요소 고치기' });
    this.hover = h('div', { class: 'ch-ed-box is-hover', hidden: true });
    this.label = h('span', { class: 'ch-ed-tag' });
    this.grip = h('i', { class: 'ch-ed-grip', title: '끌어서 크기 바꾸기' });
    this.box = h('div', { class: 'ch-ed-box', hidden: true }, this.label, this.grip);
    this.also = [];   // 함께 고른 것들의 상자
    this.marqBox = h('div', { class: 'ch-ed-marq', hidden: true });
    this.guideX = h('div', { class: 'ch-ed-guide is-v', hidden: true });
    this.guideY = h('div', { class: 'ch-ed-guide is-h', hidden: true });
    document.body.append(this.imgPick, this.bar, this.panel, this.hover, this.box, this.marqBox, this.guideX, this.guideY);
    window.addEventListener('pointerdown', (e) => this.down(e), true);
    window.addEventListener('pointermove', (e) => this.move(e), true);
    window.addEventListener('pointerup', (e) => this.up(e), true);
    window.addEventListener('pointercancel', (e) => this.up(e), true);
    window.addEventListener('click', (e) => this.click(e), true);
    window.addEventListener('dblclick', (e) => this.dbl(e), true);
    window.addEventListener('keydown', (e) => this.key(e), true);
    window.addEventListener('paste', (e) => {
      if (this.text && this.text.el.contains(e.target)) {
        e.preventDefault();   // 다른 곳의 글꼴·색이 따라 들어오지 않게 글만 붙인다
        document.execCommand('insertText', false, e.clipboardData.getData('text/plain'));
        return;
      }
      if (!this.on || this.text || this.typing(e.target)) return;
      e.preventDefault();
      clearTimeout(this.pasteWait);
      this.pasteFrom(e.clipboardData);
    }, true);
    // Ctrl+C·X: 고른 개체를 복사했다는 표시를 시스템 클립보드에도 둔다(붙일 때 캡처 그림·다른 글과 구별)
    const mark = (e) => {
      if (!this.on || this.text || this.typing(e.target) || !this.clip.length) return;
      e.preventDefault();
      e.clipboardData.setData('text/plain', this.clipMark);
    };
    window.addEventListener('copy', mark, true);
    window.addEventListener('cut', mark, true);
    // 그림 파일을 슬라이드에 끌어다 놓기
    window.addEventListener('dragover', (e) => { if (this.on && [...(e.dataTransfer.types || [])].includes('Files')) e.preventDefault(); }, true);
    window.addEventListener('drop', (e) => {
      if (!this.on) return;
      const files = [...e.dataTransfer.files].filter((f) => /^image\//.test(f.type));
      if (!files.length) return;
      e.preventDefault();
      e.stopImmediatePropagation();
      this.addImages(files, e.clientX, e.clientY);
    }, true);
    window.addEventListener('resize', () => requestAnimationFrame(() => this.draw()));
    on('show', () => { if (this.on) { this.select(null); this.syncBar(); } });
  },

  toggle(next) {
    if (!!next === this.on) return;
    this.finishText();
    this.on = !!next;
    if (this.on) {
      Panels.close();
      Panels.shade.dataset.mode = '';
      if (Nav.override) Nav.override.close();
      Toolbar.closePop();
      Tools.set('hand');
    }
    document.documentElement.classList.toggle('ch-editing', this.on);
    emit(this.on ? 'audit-expand' : 'audit-restore');   // 정답·이유처럼 풀어야 보이는 글도 열어 둔다
    this.select(null);
    Stage.fit();
    this.syncBar();
    this.say(this.on ? '고칠 것을 누르세요' : '');
  },

  slide() { return Stage.slides[Nav.state.slide]; },
  src(id) { return Source.model().querySelector(`[data-eid="${id}"]`); },
  live(id) { return Stage.deck.querySelector(`[data-eid="${id}"]`); },
  isSvgPart(el) { return !!el.ownerSVGElement; },

  // 고를 수 있는 것: 번호가 있고, 글 속 조각(b, span 같은 인라인)이 아닌 것. SVG 안의 도형·글자는 모두.
  selectable(el) {
    if (!el.hasAttribute || !el.hasAttribute('data-eid')) return false;
    if (this.live(el.dataset.eid) !== el) return false;   // 수업 스크립트가 번호째 복제한 것은 원본이 아니다
    if (el.matches('section.slide, img, svg, video, canvas, iframe')) return true;
    if (this.isSvgPart(el)) return el.tagName.toLowerCase() !== 'tspan';
    const d = getComputedStyle(el).display;
    return d !== 'inline' && d !== 'contents' && d !== 'none';
  },

  // 누른 곳에서 가장 안쪽의 고를 수 있는 요소. 감싼 상자는 오른쪽 창의 경로로 고른다.
  pick(t) {
    const slide = this.slide();
    for (let el = t; el && slide.contains(el); el = el.parentElement) if (this.selectable(el)) return el;
    return null;
  },

  kind(el) {
    if (el.matches('section.slide')) return '슬라이드';
    if (el.matches('.gap')) return el.classList.contains('is-box') ? '빈칸(상자)' : '빈칸(밑줄)';
    const tag = el.tagName.toLowerCase();
    let name = this.isSvgPart(el) ? (EDIT_SVG_KIND[tag] || '도형') : (EDIT_KIND[tag] || '상자');
    const m = this.src(el.dataset.eid);
    const cls = m && m.getAttribute('class');
    if (cls && cls.trim()) name += ` .${cls.trim().split(/\s+/)[0]}`;
    return name;
  },

  select(el) { this.setSels(el ? [el] : []); },

  // 여러 개 고르기. 슬라이드는 혼자만 고른다. 안팎으로 겹친 것(상자와 그 안 문단)은 함께 고르지 않는다.
  setSels(list, primary) {
    let els = [...new Set(list.filter(Boolean))];
    if (els.length > 1) els = els.filter((x) => x !== this.slide());
    els = els.filter((x) => !els.some((y) => y !== x && y.contains(x)));
    if (this.text && !els.includes(this.text.el)) this.finishText();
    this.sels = els;
    this.sel = els.includes(primary) ? primary : (els[els.length - 1] || null);
    this.hoverEl = null;
    this.render();
    this.draw();
  },

  // Shift·Ctrl+누르기: 고른 것에 넣거나 뺀다
  toggleSel(el) {
    if (!el) return;
    const base = this.sels.filter((x) => x !== this.slide());
    if (base.includes(el)) this.setSels(base.filter((x) => x !== el));
    else this.setSels([...base.filter((x) => !x.contains(el) && !el.contains(x)), el], el);
  },

  // 슬라이드에서 가장 바깥의 고를 수 있는 것들(Ctrl+A, 끌어 고르기의 후보)
  tops(root) {
    const out = [];
    const walk = (p) => {
      for (const c of p.children) {
        if (this.selectable(c)) { if (c.getClientRects().length) out.push(c); } else if (!c.matches('svg *')) walk(c);
      }
    };
    walk(root || this.slide());
    return out;
  },

  say(text) { if (this.status) this.status.textContent = text; },

  syncBar() {
    if (!this.bar) return;
    this.count.textContent = `${Nav.state.slide + 1} / ${Stage.slides.length}`;
    this.undoBtn.disabled = !this.undo.length;
    this.redoBtn.disabled = !this.redo.length;
    this.snapBtn.textContent = this.snapOn ? '맞춤선 켬' : '맞춤선 끔';
    this.snapBtn.setAttribute('aria-pressed', String(this.snapOn));
  },

  go(dir) {
    this.finishText();
    Nav.go(clamp(Nav.state.slide + dir, 0, Stage.slides.length - 1));
  },

  // 선택 상자와 마우스가 가리키는 상자
  draw() {
    const place = (box, el) => {
      const ok = this.on && el && el.isConnected && el.getClientRects().length > 0;
      box.hidden = !ok;
      if (!ok) return;
      const r = el.getBoundingClientRect();
      Object.assign(box.style, { left: `${r.left}px`, top: `${r.top}px`, width: `${r.width}px`, height: `${r.height}px` });
    };
    place(this.box, this.sel);
    place(this.hover, this.hoverEl);
    const others = this.sels.filter((x) => x !== this.sel);
    while (this.also.length < others.length) { const b = h('div', { class: 'ch-ed-box is-also', hidden: true }); document.body.append(b); this.also.push(b); }
    this.also.forEach((b, i) => place(b, others[i] || null));
    if (this.sel) this.label.textContent = others.length ? `${this.sels.length}개 고름` : this.kind(this.sel);
    this.grip.hidden = !this.sel || this.sel === this.slide() || others.length > 0;
  },

  // ---- 고치기와 되돌리기. 한 번에 고친 것(ops 배열)이 되돌리기 한 칸이다. ----
  commit(ops, skipLive) {
    ops = ops.filter((op) => op.before !== op.after || op.kind === 'add' || op.kind === 'remove');
    if (!ops.length) { this.render(); this.draw(); return; }
    for (const op of ops) this.apply(op, true, skipLive);
    this.undo.push(ops);
    if (this.undo.length > 200) this.undo.shift();
    this.redo = [];
    this.changed('고쳤어요 · 다 고치면 HTML 저장');
  },

  changed(text) {
    PptFill.dirty = true;   // 저장하지 않고 닫으려 하면 브라우저가 묻는다
    const fresh = (x) => (x && !x.isConnected ? this.live(x.dataset.eid) : x);
    this.sels = this.sels.map(fresh).filter((x) => x && x.isConnected);
    this.sel = fresh(this.sel);
    if (this.sel && !this.sel.isConnected) this.sel = null;
    if (this.sel && !this.sels.includes(this.sel)) this.sels.push(this.sel);
    if (!this.sel) this.sel = this.sels[this.sels.length - 1] || null;
    this.say(text);
    this.render();
    this.draw();
    this.syncBar();
  },

  history(forward) {
    this.finishText();
    const ops = (forward ? this.redo : this.undo).pop();
    if (!ops) return;
    (forward ? ops : [...ops].reverse()).forEach((op) => this.apply(op, forward));
    (forward ? this.undo : this.redo).push(ops);
    this.changed(forward ? '다시 했어요' : '되돌렸어요');
  },

  apply(op, forward, skipLive) {
    const m = this.src(op.id);
    const l = skipLive ? null : this.live(op.id);
    if (op.kind === 'style' || op.kind === 'attr') {
      const v = forward ? op.after : op.before;
      for (const el of [m, l]) {
        if (!el) continue;
        if (op.kind === 'attr') { if (v == null) el.removeAttribute(op.name); else el.setAttribute(op.name, v); continue; }
        if (v) el.style.setProperty(op.name, v); else el.style.removeProperty(op.name);
        if (el.getAttribute('style') === '') el.removeAttribute('style');
      }
      if (l && PptFill.ph.has(l)) PptFill.show(l);   // 비어 있던 그림 자리에 그림을 넣었을 때
    } else if (op.kind === 'html') {
      if (m) this.setInner(m, forward ? op.after : op.before);
      if (l) {
        delete l.chCount;   // 세어 올리기 숫자는 고친 글을 그대로 둔다
        this.setInner(l, forward ? op.liveAfter : op.liveBefore);   // ponytail: 이 안의 계산·단계 연결은 다시 열 때 살아난다
        MathTex.refresh(l).then(() => this.draw());   // 고친 글 속 $…$를 수식으로 그린다
      }
    } else {
      // add·remove: 떼어 낸 요소를 그대로 들고 있다가 앞 형제(prev) 뒤, 없으면 부모 맨 앞에 다시 넣는다
      const put = (op.kind === 'add') === forward;
      for (const [node, find] of [[op.m, (id) => this.src(id)], [op.l, (id) => this.live(id)]]) {
        if (!put) { (find(op.id) || node).remove(); continue; }   // 그사이 조상 글이 다시 만들어졌으면 지금 있는 것을 뗀다
        const prev = op.prev && find(op.prev);
        if (prev) prev.after(node);
        else if (find(op.pid)) find(op.pid).prepend(node);
      }
    }
  },

  // 글(HTML 문자열)을 el의 내용으로. el과 같은 종류의 요소 안에서 읽으므로 표 칸·SVG 안도 제대로 읽힌다.
  setInner(el, html) {
    const doc = Source.model();
    const host = el.ownerDocument === doc ? el : doc.createElementNS(el.namespaceURI, el.localName);
    const r = doc.createRange();
    r.selectNodeContents(host);
    const frag = r.createContextualFragment(html);
    el.replaceChildren(el.ownerDocument === doc ? frag : document.importNode(frag, true));
  },

  styleOps(el, props) {
    const m = this.src(el.dataset.eid);
    return Object.entries(props).map(([name, after]) => ({ kind: 'style', id: el.dataset.eid, name, before: m.style.getPropertyValue(name), after }));
  },

  // 고른 것 모두에 같은 모양을 준다(하나면 그것만)
  style(props) {
    if (!this.sel) return;
    this.finishText();
    this.commit(this.sels.flatMap((el) => this.styleOps(el, props)));
  },

  offset(el) {
    const [x, y] = String(el.style.translate || '0px 0px').split(/\s+/).map(parseFloat);
    return [x || 0, y || 0];
  },

  // 화면 1px이 그 요소의 좌표로 몇인지. SVG 안은 viewBox 배율까지 곱한다.
  unit(el) {
    if (this.isSvgPart(el) && el.parentNode.getScreenCTM) {
      const m = el.parentNode.getScreenCTM();
      if (m) return Math.hypot(m.a, m.b) || Stage.scale;
    }
    return Stage.scale;
  },

  // 고른 것 모두 지우기. 앞 형제는 함께 지우는 것을 건너뛰어 잡아야 되돌릴 때 순서가 맞는다.
  remove() {
    const els = this.sels.filter((x) => x !== this.slide());
    if (!els.length) return;
    const ms = new Set(els.map((x) => this.src(x.dataset.eid)));
    const ops = els.map((el) => {
      const m = this.src(el.dataset.eid);
      let prev = m.previousElementSibling;
      while (prev && ms.has(prev)) prev = prev.previousElementSibling;
      return { kind: 'remove', id: el.dataset.eid, m, l: el, pid: m.parentElement.dataset.eid, prev: prev && prev.dataset.eid };
    });
    this.select(null);
    this.commit(ops);
  },

  duplicate() {
    const els = this.sels.filter((x) => x !== this.slide());
    if (!els.length) return;
    this.finishText();
    const ops = els.map((el) => this.cloneOp(this.src(el.dataset.eid), el, el.dataset.eid, true));
    this.commit(ops);
    this.setSels(ops.map((op) => op.l));
  },

  // 복제 한 개(add 고치기). m: 원본 요소, el: 화면 요소(없으면 원본으로 만든다). after: 이 번호 뒤에 넣는다.
  // shift: 겹쳐 놓이는 것은 조금 비켜 놓아 보이게.
  cloneOp(m, el, after, shift, pid) {
    const mc = m.cloneNode(true);
    const lc = el ? el.cloneNode(true) : document.importNode(m, true);
    const ids = new Map();
    for (const x of [mc, ...mc.querySelectorAll('[data-eid]')]) {
      ids.set(x.dataset.eid, String(++this.seq));
      x.dataset.eid = ids.get(x.dataset.eid);
      x.removeAttribute('id');   // 같은 id가 둘이면 점검 오류
    }
    for (const x of [lc, ...lc.querySelectorAll('[data-eid]')]) {
      x.dataset.eid = ids.get(x.dataset.eid) || String(++this.seq);
      x.removeAttribute('id');
    }
    const ref = el || this.live(m.dataset.eid);
    if (shift && ref && (this.isSvgPart(ref) || /absolute|fixed/.test(getComputedStyle(ref).position))) {
      const [x, y] = this.offset(m);
      for (const c of [mc, lc]) c.style.translate = `${x + 20}px ${y + 20}px`;
    }
    return { kind: 'add', id: mc.dataset.eid, m: mc, l: lc, pid: pid || m.parentElement.dataset.eid, prev: after };
  },

  typing(t) { return !!(t && t.closest && t.closest('input, textarea, select, [contenteditable="true"]')); },

  // 시스템 클립보드에서 붙이기: 우리가 복사한 개체 > 그림 > 글(새 글상자)
  async pasteFrom(cd) {
    const text = cd.getData('text/plain');
    if (this.clip.length && text === this.clipMark) { this.paste(); return; }
    const files = [...cd.files].filter((f) => /^image\//.test(f.type));
    if (files.length) { this.addImages(files); return; }
    if (text.trim()) { this.addText(text.trim()); return; }
    this.paste();
  },

  // 새 요소를 이 장에 놓는다. 장은 절대 위치 무대이므로 PPT처럼 아무 데나 둔다(x, y: 무대 좌표의 가운데).
  insert(m, x, y) {
    this.finishText();
    const slide = this.slide();
    const sm = this.src(slide.dataset.eid);
    for (const e of [m, ...m.querySelectorAll('*')]) e.setAttribute('data-eid', String(++this.seq));
    const l = document.importNode(m, true);
    const last = [...sm.children].reverse().find((c) => c.dataset.eid);
    this.commit([{ kind: 'add', id: m.dataset.eid, m, l, pid: sm.dataset.eid, prev: last && last.dataset.eid }]);
    // 가운데를 (x, y)에 맞춘다(그 장 바깥으로 나가지 않게)
    {
      const r = l.getBoundingClientRect();
      const sw = slide.offsetWidth || 1280;
      const sh = slide.offsetHeight || 720;
      const w = r.width / Stage.scale;
      const hh = r.height / Stage.scale;
      const left = Math.round(clamp((x ?? sw / 2) - w / 2, 0, Math.max(0, sw - w)));
      const top = Math.round(clamp((y ?? sh / 2) - hh / 2, 0, Math.max(0, sh - hh)));
      for (const e of [m, l]) { e.style.left = `${left}px`; e.style.top = `${top}px`; }
      MathTex.refresh(l).then(() => this.draw());
      this.select(l);
    }
    return l;
  },

  // 화면 좌표 → 무대 좌표
  stageXY(cx, cy) {
    if (cx == null) return [undefined, undefined];
    const r = this.slide().getBoundingClientRect();
    return [(cx - r.left) / Stage.scale, (cy - r.top) / Stage.scale];
  },

  addText(text) {
    const m = Source.model().createElement('div');
    const pp = this.slide().classList.contains('pp');
    m.className = pp ? 'pp-t' : 'ch-ed-new';
    m.setAttribute('style', `position:absolute;width:420px;font-size:${pp ? 24 : 22}px;line-height:1.4`);
    for (const line of String(text || '새 글상자').split(/\r?\n/)) {
      const p = Source.model().createElement('p');
      p.setAttribute('style', 'margin:0');
      p.textContent = line;
      m.append(p);
    }
    this.insert(m);
    this.say(text ? '글을 새 글상자로 붙였어요 · 두 번 눌러 고쳐요' : '글상자를 넣었어요 · 두 번 눌러 고쳐요');
  },

  async addImages(files, cx, cy) {
    let [x, y] = this.stageXY(cx, cy);
    for (const f of files) {
      let url;
      let size;
      try {
        url = await PptFill.shrink(new Uint8Array(await f.arrayBuffer()), f.type || 'image/png');
        const bmp = await createImageBitmap(f);
        size = [bmp.width, bmp.height];
        bmp.close();
      } catch (err) { this.say('그 그림 파일을 열지 못했어요'); continue; }
      // 처음 크기: 장의 절반 너비·70% 높이를 넘지 않게
      const k = Math.min(1, 640 / size[0], 500 / size[1]);
      const m = Source.model().createElement('img');
      const pp = this.slide().classList.contains('pp');
      if (pp) m.className = 'pp-img';
      m.setAttribute('src', url);
      m.setAttribute('alt', (f.name || '그림').replace(/\.[^.]+$/, ''));
      m.setAttribute('style', `position:absolute;width:${Math.round(size[0] * k)}px;height:auto;max-width:none;margin:0`);
      this.insert(m, x, y);
      if (x != null) { x += 24; y += 24; }
    }
    if (files.length) this.say('그림을 넣었어요 · 끌어서 옮기고 □로 크기를 바꿔요');
  },

  copy() {
    const els = this.sels.filter((x) => x !== this.slide());
    if (!els.length) return;
    this.clip = els.map((x) => this.src(x.dataset.eid).cloneNode(true));
    this.clipMark = `[수업 HTML 개체 ${els.length}개 · ${Date.now()}]`;
    // copy 이벤트가 오지 않는 경우에도 예전 캡처 그림이 대신 붙지 않게
    if (navigator.clipboard && navigator.clipboard.writeText) navigator.clipboard.writeText(this.clipMark).catch(() => {});
    this.say(`${els.length}개 복사했어요 · Ctrl+V로 붙여 넣어요`);
  },

  // 붙여 넣기: 같은 장이면 원본 바로 뒤에 조금 비켜서, 다른 장이면 그 장 맨 끝에 같은 자리로
  paste() {
    if (!this.clip.length) return;
    this.finishText();
    const slide = this.slide();
    const sm = this.src(slide.dataset.eid);
    const ops = this.clip.map((c) => {
      const orig = this.src(c.dataset.eid);
      const here = orig && sm.contains(orig) && orig.parentElement;
      if (here) return this.cloneOp(c, null, orig.dataset.eid, true, orig.parentElement.dataset.eid);
      const last = [...sm.children].reverse().find((x) => x.dataset.eid);
      return this.cloneOp(c, null, last && last.dataset.eid, false, sm.dataset.eid);
    });
    this.commit(ops);
    for (const op of ops) MathTex.refresh(op.l).then(() => this.draw());
    this.setSels(ops.map((op) => op.l));
    this.say(`${ops.length}개 붙여 넣었어요`);
  },

  // ---- 맞춤(PPT의 정렬). 여러 개면 고른 것끼리, 하나면 슬라이드에 맞춘다. 모두 translate로 옮긴다. ----
  moveOps(el, dxScreen, dyScreen) {
    const k = this.unit(el);
    const [x, y] = this.offset(this.src(el.dataset.eid));
    const nx = Math.round(x + dxScreen / k);
    const ny = Math.round(y + dyScreen / k);
    return this.styleOps(el, { translate: nx || ny ? `${nx}px ${ny}px` : '' });
  },

  bounds(els) {
    const rs = els.map((x) => x.getBoundingClientRect());
    const left = Math.min(...rs.map((r) => r.left));
    const top = Math.min(...rs.map((r) => r.top));
    const right = Math.max(...rs.map((r) => r.right));
    const bottom = Math.max(...rs.map((r) => r.bottom));
    return { left, top, right, bottom, width: right - left, height: bottom - top };
  },

  align(how) {
    const els = this.sels.filter((x) => x !== this.slide());
    if (!els.length) return;
    this.finishText();
    const ref = els.length > 1 ? this.bounds(els) : this.slide().getBoundingClientRect();
    const ops = els.flatMap((el) => {
      const r = el.getBoundingClientRect();
      const dx = { left: ref.left - r.left, center: (ref.left + ref.right) / 2 - (r.left + r.right) / 2, right: ref.right - r.right }[how] || 0;
      const dy = { top: ref.top - r.top, middle: (ref.top + ref.bottom) / 2 - (r.top + r.bottom) / 2, bottom: ref.bottom - r.bottom }[how] || 0;
      return this.moveOps(el, dx, dy);
    });
    this.commit(ops);
    this.say(els.length > 1 ? '고른 것끼리 맞췄어요' : '슬라이드에 맞췄어요');
  },

  // 간격 같게: 맨 앞·맨 뒤는 두고 사이 것들의 간격을 같게(셋 이상)
  distribute(vertical) {
    const els = this.sels.filter((x) => x !== this.slide());
    if (els.length < 3) { this.say('간격 맞추기는 셋 이상 골라야 해요'); return; }
    this.finishText();
    const [a, b, size] = vertical ? ['top', 'bottom', 'height'] : ['left', 'right', 'width'];
    const items = els.map((el) => ({ el, r: el.getBoundingClientRect() })).sort((p, q) => p.r[a] - q.r[a]);
    const span = Math.max(...items.map((i) => i.r[b])) - items[0].r[a];
    const gap = (span - items.reduce((s, i) => s + i.r[size], 0)) / (items.length - 1);
    let at = items[0].r[a];
    const ops = items.flatMap((i) => {
      const d = at - i.r[a];
      at += i.r[size] + gap;
      return vertical ? this.moveOps(i.el, 0, d) : this.moveOps(i.el, d, 0);
    });
    this.commit(ops);
    this.say(vertical ? '세로 간격을 같게 했어요' : '가로 간격을 같게 했어요');
  },

  // 크기 같게: 기준(마지막에 누른 것)의 너비·높이로. SVG 안 도형은 건너뛴다.
  sameSize(w, hgt) {
    const ref = this.sel;
    const els = this.sels.filter((x) => x !== ref && x !== this.slide() && !this.isSvgPart(x));
    if (!ref || !els.length) return;
    this.finishText();
    const r = ref.getBoundingClientRect();
    const W = `${Math.round(r.width / Stage.scale)}px`;
    const H = `${Math.round(r.height / Stage.scale)}px`;
    const ops = els.flatMap((el) => {
      const keep = el.matches('img, svg, video');
      const p = { 'max-width': 'none' };
      if (w) p.width = W;
      if (hgt) p.height = H;
      if (keep && w && !hgt) p.height = 'auto';
      if (keep && hgt && !w) p.width = 'auto';
      if (!keep) p['box-sizing'] = 'border-box';
      return this.styleOps(el, p);
    });
    this.commit(ops);
    this.say('기준(진한 테두리)과 크기를 같게 했어요');
  },

  // ---- 글 고치기 ----
  // 자식이 줄바꿈뿐인 글(단추·SVG 글자 포함)은 오른쪽 창의 글자 칸으로 고친다. 여러 줄 SVG 글자(tspan)는 HTML 직접 고치기로.
  textModel(el) {
    if (el.matches('img, svg, input, select, textarea, output, video, canvas, iframe, hr, br, section.slide')) return null;
    if (this.isSvgPart(el) && el.tagName.toLowerCase() !== 'text') return null;
    const m = this.src(el.dataset.eid);
    if (!m || [...m.children].some((c) => c.tagName.toLowerCase() !== 'br')) return null;
    return m;
  },

  // 슬라이드에서 바로 고칠 수 있나. 엔진이 안을 다시 짠 상자(퀴즈 보기, 분류 칸, 정답 단계, 지도 등)와
  // 수식($)이 든 글은 원본으로 되돌리기 어려우므로 HTML 직접 고치기로 보낸다.
  inlineOk(el) {
    const m = this.src(el.dataset.eid);
    if (!m || m.textContent.includes('\\$')) return false;   // 글자 그대로 쓴 $(\$)는 되돌리기 어렵다
    if (qsa('.ch-math', el).length !== MathTex.count(m)) return false;   // 엔진이 수식을 옮겨 놓은 상자
    return qsa('*', el).every((x) => x.matches('ch-w, ch-wrun, br') || x.closest('.ch-math')
      || (x.hasAttribute('data-eid') && this.live(x.dataset.eid) === x && m.contains(this.src(x.dataset.eid))));
  },

  textOf(m) {
    const c = m.cloneNode(true);
    for (const br of qsa('br', c)) br.replaceWith('\n');
    return c.textContent;
  },

  setText(value) {
    const el = this.sel;
    const m = this.src(el.dataset.eid);
    const esc = value.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
    const after = this.isSvgPart(el) ? esc.replace(/\n/g, ' ') : esc.replace(/\n/g, '<br>');
    this.commit([{ kind: 'html', id: el.dataset.eid, before: m.innerHTML, after, liveBefore: el.innerHTML, liveAfter: after }]);
  },

  // 슬라이드에서 바로 고치기. 계산값·입력칸·그림 같은 부분은 건드리지 못하게 막고 글만 고친다.
  startText(el, x, y) {
    if (!el) return;
    if (this.isSvgPart(el) || el.matches(EDIT_NOTEXT)) {
      this.select(el);
      const f = this.panel.querySelector('[name="text"]');
      if (f) f.focus();
      return;
    }
    this.select(el);
    if (!this.inlineOk(el)) {
      const raw = this.panel.querySelector('.ch-ed-raw');
      raw.open = true;
      raw.querySelector('textarea').focus();
      this.say('엔진이 안을 다시 짠 상자예요 · 오른쪽 HTML 직접 고치기로 고쳐요');
      return;
    }
    for (const x of [el, ...qsa('*', el)]) if (x.chCount) { Anim.setCount(x, 1); delete x.chCount; }   // 세는 중인 숫자는 끝값으로
    const liveBefore = el.innerHTML;
    const islands = qsa(EDIT_ISLAND, el);
    for (const i of islands) i.setAttribute('contenteditable', 'false');
    this.text = { el, before: this.src(el.dataset.eid).innerHTML, liveBefore, islands };
    el.setAttribute('contenteditable', 'true');
    el.setAttribute('spellcheck', 'false');
    el.focus();
    const range = x != null && document.caretRangeFromPoint ? document.caretRangeFromPoint(x, y) : null;
    const s = window.getSelection();
    if (range && el.contains(range.startContainer)) { s.removeAllRanges(); s.addRange(range); } else {
      const r = document.createRange();
      r.selectNodeContents(el);
      r.collapse(false);
      s.removeAllRanges();
      s.addRange(r);
    }
    this.say('글 고치는 중 · Esc나 바깥을 누르면 끝나요');
    this.draw();
  },

  finishText() {
    const t = this.text;
    if (!t) return;
    this.text = null;
    t.el.removeAttribute('contenteditable');
    t.el.removeAttribute('spellcheck');
    for (const i of t.islands) i.removeAttribute('contenteditable');
    if (t.liveBefore === t.el.innerHTML) { this.render(); this.draw(); return; }   // 고친 것이 없으면 원본에 쓰지 않는다
    // 화면은 그대로 두고(계산값 연결 유지) 원본만 고친다
    this.commit([{ kind: 'html', id: t.el.dataset.eid, before: t.before, after: this.clean(t.el), liveBefore: t.liveBefore, liveAfter: t.el.innerHTML }], true);
    MathTex.refresh(t.el).then(() => this.draw());   // 새로 친 $…$를 수식으로 그린다
  },

  // 화면 요소의 내용을 원본 모양으로: 어절 감싸기를 풀고, 엔진이 바꾼 속성·계산값은 원본 것으로 되돌린다.
  // inlineOk()를 통과한 요소만 온다(엔진이 덧붙인 상자·옮겨 온 요소가 없다).
  clean(el) {
    const c = el.cloneNode(true);
    for (const x of qsa('.ch-math', c)) x.replaceWith(MathTex.source(x));   // 그린 수식은 원래 글($…$)로
    for (const x of qsa('ch-w, ch-wrun', c)) x.replaceWith(...x.childNodes);
    for (const x of qsa('[data-eid]', c)) {
      const m = this.src(x.dataset.eid);
      if (!m) continue;
      if (x.matches(EDIT_ISLAND)) { x.replaceWith(document.importNode(m, true)); continue; }
      for (const a of [...x.attributes]) x.removeAttribute(a.name);
      for (const a of m.attributes) x.setAttribute(a.name, a.value);
    }
    for (const x of qsa('[contenteditable], [spellcheck]', c)) { x.removeAttribute('contenteditable'); x.removeAttribute('spellcheck'); }
    const walk = document.createTreeWalker(c, NodeFilter.SHOW_TEXT);
    for (let n = walk.nextNode(); n; n = walk.nextNode()) if (n.nodeValue.includes('⁠')) n.nodeValue = n.nodeValue.replace(/⁠/g, '');
    return c.innerHTML;
  },

  // HTML 직접 고치기: 무엇이든 고칠 수 있는 마지막 수단(수식, SVG 경로 등)
  setHtml(value) {
    const el = this.sel;
    const m = this.src(el.dataset.eid);
    const tmp = m.cloneNode(false);
    this.setInner(tmp, value);
    for (const x of tmp.querySelectorAll('*')) if (!x.hasAttribute('data-eid')) x.setAttribute('data-eid', String(++this.seq));
    this.commit([{ kind: 'html', id: el.dataset.eid, before: m.innerHTML, after: tmp.innerHTML, liveBefore: el.innerHTML, liveAfter: tmp.innerHTML }]);
  },

  // 수식 하나 고치기. 수식을 바로 감싼 요소(번호가 있는 것)의 원본에서 같은 순서의 $…$만 바꾼다.
  setMath(span, tex) {
    tex = tex.trim();
    const owner = span.parentElement && span.parentElement.closest('[data-eid]');
    const m = owner && this.src(owner.dataset.eid);
    if (!m || !tex || tex === span.dataset.tex) { this.render(); return; }
    const spans = qsa('.ch-math', owner);
    const tmp = m.cloneNode(true);
    if (spans.length !== MathTex.count(m) || !MathTex.replaceNth(tmp, spans.indexOf(span), tex)) {
      this.say('이 수식은 오른쪽 HTML 직접 고치기로 고쳐 주세요');
      return;
    }
    this.finishText();
    const liveBefore = owner.innerHTML;
    span.dataset.tex = tex;
    MathTex.draw(span);
    this.commit([{ kind: 'html', id: owner.dataset.eid, before: m.innerHTML, after: tmp.innerHTML, liveBefore, liveAfter: owner.innerHTML }], true);
  },

  // ---- 빈칸 ----
  // 글 고치는 중: 고른 글자를 빈칸으로 바꾼다(고른 것이 없으면 커서 자리에 넣는다). 답 글자는 남기지 않는다.
  makeGap(box) {
    if (!this.text) {
      if (!this.sel || this.sel.matches(EDIT_NOTEXT) || this.isSvgPart(this.sel)) return;
      this.startText(this.sel);
      if (!this.text) return;
      this.say('빈칸으로 바꿀 글자를 끌어 고른 뒤 다시 누르세요 (고르지 않으면 커서 자리에 넣어요)');
      return;
    }
    const el = this.text.el;
    const s = window.getSelection();
    if (!s.rangeCount || !el.contains(s.getRangeAt(0).commonAncestorContainer)) {
      this.say('빈칸을 넣을 자리를 글 안에서 누르거나 글자를 고르세요');
      return;
    }
    const range = s.getRangeAt(0);
    // 넓이: 고른 글자 폭의 1.4배(펜 글씨는 크다), 최소 3em. 고른 것이 없으면 상자 3em, 밑줄 5em.
    const fs = parseFloat(getComputedStyle(el).fontSize) || 22;
    const w = range.collapsed ? (box ? 3 : 5)
      : Math.max(3, Math.round((range.getBoundingClientRect().width / Stage.scale / fs) * 1.4 * 2) / 2);
    const gap = h('span', { class: box ? 'gap is-box' : 'gap', style: `--w:${w}em`, contenteditable: 'false', 'data-eid': String(++this.seq) });
    range.deleteContents();
    range.insertNode(gap);
    this.text.islands.push(gap);
    const after = document.createRange();
    after.setStartAfter(gap);
    after.collapse(true);
    s.removeAllRanges();
    s.addRange(after);
    this.say('빈칸을 넣었어요 · Esc나 바깥을 누르면 끝나요');
    this.draw();
  },

  // 고른 빈칸: 모양(상자·밑줄)과 넓이
  gapFields(el) {
    const m = this.src(el.dataset.eid);
    const w = parseFloat((m.getAttribute('style') || '').match(/--w\s*:\s*([\d.]+)/)?.[1]) || 5;
    const isBox = m.classList.contains('is-box');
    const set = (box, em) => {
      this.finishText();
      const ops = [{ kind: 'attr', id: el.dataset.eid, name: 'class', before: m.getAttribute('class'), after: box ? 'gap is-box' : 'gap' }];
      ops.push(...this.styleOps(el, { '--w': `${em}em`, width: '' }));
      this.commit(ops);
    };
    return h('div', { class: 'ch-ed-gapbox' },
      h('div', { class: 'ch-ed-row' },
        h('label', { class: 'ch-ed-field' }, h('span', { text: '빈칸 넓이(글자 수)' }),
          h('input', { type: 'number', name: 'gap-w', min: '1', max: '40', step: '0.5', value: String(w), onchange: (e) => { const v = Number(e.target.value); if (v > 0) set(isBox, clamp(v, 1, 40)); } })),
        h('label', { class: 'ch-ed-field' }, h('span', { text: '모양' }),
          h('button', { type: 'button', name: 'gap-shape', text: isBox ? '□ 상자 → 밑줄로' : '＿ 밑줄 → 상자로', onclick: () => set(!isBox, w) }))),
      h('p', { class: 'ch-ed-note', text: 'Delete: 빈칸 지우기 · Ctrl+D: 빈칸 복제' }));
  },

  // 화면의 수식을 누르면: 그 수식을 담은 요소를 고르고 오른쪽 창의 수식 칸에 커서를 둔다
  focusMath(span) {
    const el = this.pick(span);
    if (!el) return;
    this.select(el);
    const i = qsa('.ch-math', el).indexOf(span);
    const f = this.panel.querySelector(`[name="math-${i}"]`);
    if (f) { f.focus(); f.select(); }
    this.say('수식 고치는 중 · 고친 뒤 Enter');
  },

  async setImage(img, file) {
    let url;
    try { url = await PptFill.shrink(new Uint8Array(await file.arrayBuffer()), file.type || 'image/png'); } catch (err) {
      this.say('그 그림 파일을 열지 못했어요');
      return;
    }
    // 되돌릴 값은 화면 쪽: 원본 PPT에서 채운 그림은 화면에만 먼저 들어가 있을 수 있다
    this.commit([{ kind: 'attr', id: img.dataset.eid, name: 'src', before: img.getAttribute('src'), after: url }]);
  },

  save() {
    if (this.panel.contains(document.activeElement)) document.activeElement.blur();   // 입력 중인 칸의 change를 먼저 반영
    this.finishText();
    saveText(PptFill.fileName(), PptFill.serialize(PptFill.buildDoc()), 'text/html;charset=utf-8');
    PptFill.dirty = false;
    this.say('저장했어요. 내려받은 파일로 원래 파일을 바꾸면 고친 내용이 남아요');
  },

  // ---- 포인터와 키 ----
  down(e) {
    if (!this.on || e.button !== 0) return;
    const t = e.target;
    if (t === this.grip) { e.preventDefault(); e.stopImmediatePropagation(); this.startSize(e); return; }
    if (t.closest && t.closest('.ch-ed-ui')) return;
    if (this.text) {
      const math = t.closest && t.closest('.ch-math');
      if (math && this.text.el.contains(math)) {   // 글 고치는 중 수식을 누르면 수식 칸으로
        e.preventDefault();
        e.stopImmediatePropagation();
        this.finishText();
        this.focusMath(math);
        return;
      }
      if (this.text.el.contains(t)) { e.stopImmediatePropagation(); return; }   // 글 안을 누르면 글자 사이로 옮긴다
      this.finishText();
    }
    if (!Stage.deck.contains(t) || t.closest(EDIT_LIVE)) return;
    e.preventDefault();
    e.stopImmediatePropagation();
    let el = this.pick(t);
    const add = e.shiftKey || e.ctrlKey || e.metaKey;
    if (e.altKey) {
      // Alt+누르기: 같은 자리에 겹친 것(가려진 글, 감싼 상자)을 위에서부터 차례로 고른다
      const stack = [...new Set(document.elementsFromPoint(e.clientX, e.clientY).map((x) => this.pick(x)).filter(Boolean))];
      const i = stack.indexOf(this.sel);
      if (i >= 0) el = stack[(i + 1) % stack.length];
      this.select(el);
    } else if (!el || el === this.slide()) {
      // 빈 곳: 끌면 사각형 안에 든 것을 모두 고른다(PPT처럼). 그냥 누르면 슬라이드를 고른다.
      if (!add) this.select(el);
      this.marq = { id: e.pointerId, x: e.clientX, y: e.clientY, base: add ? this.sels.filter((x) => x !== this.slide()) : [], moved: false };
      return;
    } else if (add) {
      this.toggleSel(el);
      if (!this.sels.includes(el)) return;
    } else if (this.sels.includes(el)) {
      this.sel = el;   // 여럿 고른 채 하나를 누르면 함께 옮긴다. 끌지 않고 떼면 그것만 고른다.
      this.draw();
    } else this.select(el);
    if (!el || el === this.slide()) return;
    const items = this.sels.map((x) => ({ el: x, from: this.offset(x), k: this.unit(x) }));
    this.drag = { id: e.pointerId, el, items, x: e.clientX, y: e.clientY, moved: false, only: !add && this.sels.length > 1 ? el : null };
  },

  // 끌 때 붙을 선: 슬라이드 가장자리·가운데, 옆 요소들의 가장자리·가운데(화면 좌표)
  snapLines(els) {
    const xs = [];
    const ys = [];
    const addRect = (r) => { xs.push(r.left, (r.left + r.right) / 2, r.right); ys.push(r.top, (r.top + r.bottom) / 2, r.bottom); };
    addRect(this.slide().getBoundingClientRect());
    const near = new Set();
    for (const el of els) for (const c of (el.parentElement ? el.parentElement.children : [])) near.add(c);
    for (const c of this.tops()) near.add(c);
    let n = 0;
    for (const c of near) {
      if (n > 400) break;
      if (els.some((x) => x === c || x.contains(c) || c.contains(x)) || !c.getClientRects().length) continue;
      addRect(c.getBoundingClientRect());
      n++;
    }
    return { xs, ys };
  },

  // 마우스 움직임(dx, dy)을 가까운 선에 붙인다. 붙은 선을 보여 준다.
  snap(d, dx, dy, free) {
    const g = d.box;
    const S = 6;
    const best = (edges, lines) => {
      let out = null;
      for (const e of edges) for (const l of lines) { const v = l - e; if (Math.abs(v) <= S && (!out || Math.abs(v) < Math.abs(out.v))) out = { v, at: l }; }
      return out;
    };
    const bx = free ? null : best([g.left + dx, (g.left + g.right) / 2 + dx, g.right + dx], d.lines.xs);
    const by = free ? null : best([g.top + dy, (g.top + g.bottom) / 2 + dy, g.bottom + dy], d.lines.ys);
    const sr = this.slide().getBoundingClientRect();
    this.guideX.hidden = !bx;
    this.guideY.hidden = !by;
    if (bx) Object.assign(this.guideX.style, { left: `${bx.at}px`, top: `${sr.top}px`, height: `${sr.height}px` });
    if (by) Object.assign(this.guideY.style, { top: `${by.at}px`, left: `${sr.left}px`, width: `${sr.width}px` });
    return [dx + (bx ? bx.v : 0), dy + (by ? by.v : 0)];
  },

  hideGuides() { this.guideX.hidden = true; this.guideY.hidden = true; },

  move(e) {
    if (!this.on) return;
    const d = this.drag;
    if (d && d.id === e.pointerId) {
      e.stopImmediatePropagation();
      if (!d.moved && Math.hypot(e.clientX - d.x, e.clientY - d.y) < 4) return;
      if (!d.moved) { d.moved = true; d.box = this.bounds(d.items.map((i) => i.el)); d.lines = this.snapLines(d.items.map((i) => i.el)); }
      let dx = e.clientX - d.x;
      let dy = e.clientY - d.y;
      if (e.shiftKey) { if (Math.abs(dx) > Math.abs(dy)) dy = 0; else dx = 0; }   // Shift: 가로나 세로로만
      [dx, dy] = this.snap(d, dx, dy, e.altKey || !this.snapOn);   // Alt: 붙지 않게
      for (const i of d.items) i.el.style.translate = `${Math.round(i.from[0] + dx / i.k)}px ${Math.round(i.from[1] + dy / i.k)}px`;
      this.draw();
      return;
    }
    const q = this.marq;
    if (q && q.id === e.pointerId) {
      e.stopImmediatePropagation();
      if (!q.moved && Math.hypot(e.clientX - q.x, e.clientY - q.y) < 4) return;
      q.moved = true;
      q.rect = { left: Math.min(q.x, e.clientX), top: Math.min(q.y, e.clientY), right: Math.max(q.x, e.clientX), bottom: Math.max(q.y, e.clientY) };
      Object.assign(this.marqBox.style, { left: `${q.rect.left}px`, top: `${q.rect.top}px`, width: `${q.rect.right - q.rect.left}px`, height: `${q.rect.bottom - q.rect.top}px` });
      this.marqBox.hidden = false;
      return;
    }
    if (this.size && this.size.id === e.pointerId) { e.stopImmediatePropagation(); this.sizeTo(e); return; }
    if (e.buttons) return;
    const t = e.target;
    const el = t && t.closest && Stage.deck.contains(t) && !t.closest(EDIT_LIVE) ? this.pick(t) : null;
    if (el === this.hoverEl) return;
    this.hoverEl = el && el !== this.sel ? el : null;
    this.draw();
  },

  up(e) {
    const d = this.drag;
    if (d && d.id === e.pointerId) {
      this.drag = null;
      this.hideGuides();
      if (d.moved) {
        this.dragged = true;
        this.commit(d.items.flatMap((i) => this.styleOps(i.el, { translate: i.el.style.translate })));
      } else if (d.only) this.select(d.only);
    }
    const q = this.marq;
    if (q && q.id === e.pointerId) {
      this.marq = null;
      this.marqBox.hidden = true;
      if (q.moved) {
        this.dragged = true;
        // 사각형 안에 다 들어간 것 중 가장 바깥 것. 없으면 그 안쪽 것까지 찾아 내려간다.
        const inside = (r) => r.left >= q.rect.left - 1 && r.top >= q.rect.top - 1 && r.right <= q.rect.right + 1 && r.bottom <= q.rect.bottom + 1;
        const found = [];
        const look = (list) => {
          for (const c of list) {
            const r = c.getBoundingClientRect();
            if (inside(r)) found.push(c);
            else if (!(r.right < q.rect.left || r.left > q.rect.right || r.bottom < q.rect.top || r.top > q.rect.bottom)) look(this.tops(c));
          }
        };
        look(this.tops());
        this.setSels([...q.base, ...found]);
        this.say(found.length ? `${this.sels.length}개 골랐어요 · 오른쪽에서 맞춤` : '사각형 안에 다 들어간 것이 없어요');
      }
    }
    const z = this.size;
    if (z && z.id === e.pointerId) {
      this.size = null;
      if (z.props) this.commit(this.styleOps(z.el, z.props));
    }
  },

  startSize(e) {
    const el = this.sel;
    if (!el) return;
    this.finishText();
    const r = el.getBoundingClientRect();
    this.size = { id: e.pointerId, el, x: e.clientX, y: e.clientY, w: r.width, h: r.height, s: parseFloat(el.style.scale) || 1, props: null };
  },

  // HTML은 너비·높이, 그림은 비율을 지켜 너비만, SVG 안 도형은 배율(scale)로
  sizeTo(e) {
    const z = this.size;
    const dx = e.clientX - z.x;
    const dy = e.clientY - z.y;
    if (this.isSvgPart(z.el)) {
      z.props = { scale: String(Math.max(0.1, Math.round((z.s * (z.w + dx)) / z.w * 100) / 100)), 'transform-box': 'fill-box', 'transform-origin': 'center' };
    } else if (z.el.matches('img, svg, video')) {
      z.props = { width: `${Math.max(20, Math.round((z.w + dx) / Stage.scale))}px`, height: 'auto', 'max-width': 'none' };
    } else {
      z.props = { width: `${Math.max(20, Math.round((z.w + dx) / Stage.scale))}px`, height: `${Math.max(20, Math.round((z.h + dy) / Stage.scale))}px`, 'max-width': 'none', 'box-sizing': 'border-box' };
    }
    for (const [k, v] of Object.entries(z.props)) z.el.style.setProperty(k, v);
    this.draw();
  },

  // 편집 중 슬라이드 클릭: 단추는 그대로 눌린다(상태 바꾸기). 링크 이동·그림 확대 같은 나머지는 막는다.
  click(e) {
    if (!this.on || !Stage.deck.contains(e.target)) return;
    const dragged = this.dragged;
    this.dragged = false;
    if (this.text && this.text.el.contains(e.target)) { e.stopImmediatePropagation(); return; }
    if (!dragged && e.target.closest('button, input, select, textarea, label')) {
      requestAnimationFrame(() => { this.render(); this.draw(); });
      return;
    }
    e.preventDefault();
    e.stopImmediatePropagation();
  },

  dbl(e) {
    if (!this.on || !Stage.deck.contains(e.target) || e.target.closest(EDIT_LIVE)) return;
    if (this.text && this.text.el.contains(e.target)) return;
    e.preventDefault();
    e.stopImmediatePropagation();
    const math = e.target.closest('.ch-math');
    if (math) { this.focusMath(math); return; }
    this.startText(this.pick(e.target), e.clientX, e.clientY);
  },

  key(e) {
    if (!this.on) return;
    const k = keyName(e);
    const mod = e.ctrlKey || e.metaKey;
    if (mod && k === 's') { e.preventDefault(); e.stopImmediatePropagation(); this.save(); return; }
    if (this.text) {
      e.stopImmediatePropagation();   // 글을 치는 동안 넘기기·도구 단축키가 먹지 않게
      if (mod && e.shiftKey && (k === 'b' || k === 'u')) { e.preventDefault(); this.makeGap(k === 'b'); return; }
      if (e.key === 'Escape') { e.preventDefault(); this.finishText(); } else if (e.key === 'Enter' && !e.isComposing) {
        e.preventDefault();
        document.execCommand('insertLineBreak');
      }
      return;
    }
    e.stopImmediatePropagation();
    const t = e.target;
    if (t && t.closest && t.closest('input, textarea, select, [contenteditable="true"]')) return;
    if (mod && k === 'z') { e.preventDefault(); this.history(e.shiftKey); } else if (mod && k === 'y') { e.preventDefault(); this.history(true); } else if (mod && k === 'd') {
      e.preventDefault();
      this.duplicate();
    } else if (mod && k === 'a') { e.preventDefault(); this.setSels(this.tops()); } else if (mod && k === 'c') { this.copy(); } else if (mod && k === 'x') {
      this.copy();
      this.remove();
    } else if (mod && k === 'v') {
      // 브라우저의 paste 이벤트(캡처 그림·글)를 기다리고, 오지 않으면 복사해 둔 개체를 붙인다
      clearTimeout(this.pasteWait);
      this.pasteWait = setTimeout(() => this.paste(), 120);
    } else if (e.key === 'Delete' || e.key === 'Backspace') { e.preventDefault(); this.remove(); } else if (e.key === 'Enter') {
      if (this.sel && !(t.closest && t.closest('button'))) { e.preventDefault(); this.startText(this.sel); }
    } else if (e.key === 'Escape') this.select(null);
    else if (e.key === 'PageDown') { e.preventDefault(); this.go(1); } else if (e.key === 'PageUp') { e.preventDefault(); this.go(-1); } else if (e.key.startsWith('Arrow')) {
      e.preventDefault();
      if (!this.sel || this.sel === this.slide()) { this.go(/Right|Down/.test(e.key) ? 1 : -1); return; }
      const n = e.shiftKey ? 10 : 1;
      const dx = { ArrowLeft: -n, ArrowRight: n }[e.key] || 0;
      const dy = { ArrowUp: -n, ArrowDown: n }[e.key] || 0;
      this.finishText();
      this.commit(this.sels.flatMap((el) => {
        const [x, y] = this.offset(this.src(el.dataset.eid));
        return this.styleOps(el, { translate: `${x + dx}px ${y + dy}px` });
      }));
    }
  },

  // ---- 오른쪽 창 ----
  render() {
    if (!this.panel) return;
    const focused = this.panel.contains(document.activeElement) ? document.activeElement.name : '';
    const el = this.sel;
    const help = h('dl', { class: 'ch-ed-keys' }, ...[
      ['누르기', '고르기 · 끌면 옮기기(선에 붙음, Alt: 안 붙음)'], ['Shift·Ctrl+누르기', '여러 개 고르기·빼기'], ['빈 곳에서 끌기', '사각형 안의 것 모두 고르기'], ['Ctrl+A', '이 장 모두 고르기'],
      ['Alt+누르기', '겹친 것·감싼 상자 차례로 고르기'], ['□ 끌기', '크기 바꾸기'], ['두 번 누르기 · Enter', '글 바로 고치기(Esc로 끝)'], ['수식 두 번 누르기', '수식 고치기'], ['글 속에 $x^2$', '새 수식 넣기'],
      ['방향키', '1px 옮기기(Shift: 10px)'], ['Delete', '지우기'], ['Ctrl+D', '복제'], ['Ctrl+C · Ctrl+V', '복사 · 붙여 넣기(다른 장에도)'], ['Ctrl+Z · Ctrl+Y', '되돌리기 · 다시'],
      ['Ctrl+S', 'HTML 저장'], ['PageUp · PageDown', '장 넘기기'],
    ].flatMap(([a, b]) => [h('dt', { text: a }), h('dd', { text: b })]));
    if (!el) {
      this.panel.replaceChildren(h('h2', { text: '고른 것 없음' }),
        h('p', { class: 'ch-ed-note', text: '글·상자·그림·SVG 도형을 누르면 골라져요. 슬라이더와 단추는 편집 중에도 움직여요. 상태를 바꿔 숨은 글도 고칠 수 있어요.' }), help);
      return;
    }
    if (this.sels.length > 1) { this.panel.replaceChildren(...this.multiPanel(), help); return; }
    const id = el.dataset.eid;
    const m = this.src(id);
    const cs = getComputedStyle(el);
    const svg = this.isSvgPart(el);
    const isSlide = el === this.slide();
    const field = (label, input) => h('label', { class: 'ch-ed-field' }, h('span', { text: label }), input);
    const num = (name, value, set, attrs) => h('input', Object.assign({ type: 'number', name, value: String(value), onchange: (e) => { const v = Number(e.target.value); if (e.target.value !== '' && Number.isFinite(v)) set(v); } }, attrs));
    const color = (name, value, prop) => h('input', { type: 'color', name, value: this.hex(value), onchange: (e) => this.style({ [prop]: e.target.value }) });
    const btn = (text, fn, attrs) => h('button', Object.assign({ type: 'button', text, onclick: fn }, attrs));
    const parts = [h('h2', { text: this.kind(el) }), this.crumbs(el)];

    const tm = this.textModel(el);
    if (tm) {
      const ta = h('textarea', { name: 'text', rows: '3', onchange: (e) => this.setText(e.target.value) });
      ta.value = this.textOf(tm);
      parts.push(field('글자', ta));
    }
    if (!svg && !el.matches(EDIT_NOTEXT)) parts.push(h('p', { class: 'ch-ed-note', text: '두 번 누르거나 Enter: 슬라이드에서 바로 고치기' }));
    if (el.matches('.gap')) parts.push(this.gapFields(el));
    else if (!svg && !el.matches(EDIT_NOTEXT)) {
      const keep = (fn) => ({ onmousedown: (e) => e.preventDefault(), onclick: fn });   // 글에서 고른 글자를 잃지 않게
      parts.push(h('div', { class: 'ch-ed-gaps' },
        h('span', { text: '빈칸 만들기' }),
        h('div', { class: 'ch-ed-actions' },
          h('button', Object.assign({ type: 'button', name: 'gap-box', text: '□ 상자 빈칸', title: 'Ctrl+Shift+B' }, keep(() => this.makeGap(true)))),
          h('button', Object.assign({ type: 'button', name: 'gap-line', text: '＿ 밑줄 빈칸', title: 'Ctrl+Shift+U' }, keep(() => this.makeGap(false)))),
          el.matches('td, th') && m.innerHTML.trim() ? h('button', { type: 'button', text: '칸 비우기', onclick: () => this.setHtml('') }) : null),
        h('p', { class: 'ch-ed-note', text: '글을 두 번 눌러 고치는 중에 빈칸으로 바꿀 글자를 끌어 고르고 누르세요. 고르지 않으면 커서 자리에 들어가요. 수식 안 빈칸은 아래 수식 칸의 □ 빈칸 단추로.' })));
    }
    if (!svg) parts.push(this.mathFields(el));   // 수식은 위쪽에: 고칠 일이 가장 잦다
    if (m.textContent.trim() || el.matches('text')) {
      parts.push(h('div', { class: 'ch-ed-row' },
        field('글자 크기', num('size', Math.round(parseFloat(cs.fontSize)), (v) => this.style({ 'font-size': `${clamp(v, 6, 300)}px` }), { min: '6', max: '300' })),
        field('글자 색', color('color', svg ? cs.fill : cs.color, svg ? 'fill' : 'color')),
        field('굵기', btn(Number(cs.fontWeight) >= 600 ? '굵게 ✓' : '굵게', () => this.style({ 'font-weight': Number(cs.fontWeight) >= 600 ? '400' : '800' }), { name: 'bold' }))));
      if (!svg) {
        const align = h('select', { name: 'align', onchange: (e) => this.style({ 'text-align': e.target.value }) },
          ...[['left', '왼쪽'], ['center', '가운데'], ['right', '오른쪽']].map(([v, t]) => h('option', { value: v, text: t })));
        align.value = ['center', 'right'].includes(cs.textAlign) ? cs.textAlign : 'left';
        parts.push(h('div', { class: 'ch-ed-row' }, field('글 정렬', align), field('줄 간격', this.lineField(el))));
      }
    }
    if (svg && !el.matches('text, g')) {
      parts.push(h('div', { class: 'ch-ed-row' }, field('채우기', color('fill', cs.fill, 'fill')), field('선', color('stroke', cs.stroke, 'stroke'))));
    } else if (!svg && !el.matches('img, svg')) {
      parts.push(h('div', { class: 'ch-ed-row' }, field('바탕', color('bg', cs.backgroundColor, 'background-color')),
        isSlide ? null : field('테두리', color('border', cs.borderTopColor, 'border-color'))));
    }
    if (!isSlide) {
      parts.push(this.alignTools(false));
      const [x, y] = this.offset(m);
      const r = el.getBoundingClientRect();
      const move = (dx, dy) => this.style({ translate: `${dx}px ${dy}px` });
      parts.push(h('div', { class: 'ch-ed-row' },
        field('가로 이동', num('x', x, (v) => move(v, this.offset(m)[1]))),
        field('세로 이동', num('y', y, (v) => move(this.offset(m)[0], v)))));
      if (svg) {
        parts.push(field('배율 %', num('scale', Math.round((parseFloat(m.style.scale) || 1) * 100), (v) => this.style({ scale: String(clamp(v, 10, 1000) / 100), 'transform-box': 'fill-box', 'transform-origin': 'center' }))));
      } else {
        const keep = el.matches('img, svg, video');
        parts.push(h('div', { class: 'ch-ed-row' },
          field('너비', num('w', Math.round(r.width / Stage.scale), (v) => this.style(Object.assign({ width: `${clamp(v, 10, 1280)}px`, 'max-width': 'none' }, keep ? { height: 'auto' } : { 'box-sizing': 'border-box' })))),
          field('높이', num('h', Math.round(r.height / Stage.scale), (v) => this.style(Object.assign({ height: `${clamp(v, 10, 720)}px` }, keep ? { width: 'auto', 'max-width': 'none' } : { 'box-sizing': 'border-box' }))))));
      }
      const img = el.matches('img') ? el : (qsa('img', el).length === 1 ? el.querySelector('img') : null);
      const file = h('input', { type: 'file', accept: 'image/*', hidden: true, onchange: (e) => { if (e.target.files[0]) this.setImage(img, e.target.files[0]); } });
      parts.push(h('div', { class: 'ch-ed-actions' },
        btn('복제', () => this.duplicate(), { title: 'Ctrl+D' }),
        btn('지우기', () => this.remove(), { title: 'Delete' }),
        img ? btn('그림 바꾸기', () => file.click()) : null, file));
    }
    const raw = h('textarea', { name: 'raw', rows: '6', spellcheck: 'false' });
    raw.value = m.innerHTML.replace(/ data-eid="\d+"/g, '');
    parts.push(h('details', { class: 'ch-ed-raw' }, h('summary', { text: 'HTML 직접 고치기' }), raw,
      btn('적용', () => this.setHtml(raw.value))));
    parts.push(help);
    this.panel.replaceChildren(...parts.filter(Boolean));
    if (focused) { const f = this.panel.querySelector(`[name="${focused}"]`); if (f) f.focus(); }
  },

  // 줄 간격(글자 크기의 몇 배). 'normal'이면 1.2로 본다.
  lineField(el) {
    const cs = getComputedStyle(el);
    const v = cs.lineHeight === 'normal' ? 1.2 : parseFloat(cs.lineHeight) / parseFloat(cs.fontSize);
    return h('input', {
      type: 'number', name: 'line', min: '0.8', max: '4', step: '0.1', value: String(Math.round(v * 10) / 10), title: '글자 크기의 몇 배',
      onchange: (e) => { const n = Number(e.target.value); if (n > 0) this.style({ 'line-height': String(clamp(n, 0.5, 5)) }); },
    });
  },

  // 맞춤 단추들(PPT의 정렬). multi면 간격 같게·크기 같게도.
  alignTools(multi) {
    // 아이콘: [x, y, 너비, 높이] 사각형들
    const icon = (rects) => {
      const NS = 'http://www.w3.org/2000/svg';
      const svg = document.createElementNS(NS, 'svg');
      for (const [k, v] of Object.entries({ viewBox: '0 0 20 20', width: '20', height: '20', 'aria-hidden': 'true', fill: 'currentColor' })) svg.setAttribute(k, v);
      for (const [x, y, w, hh] of rects) {
        const r = document.createElementNS(NS, 'rect');
        for (const [k, v] of Object.entries({ x, y, width: w, height: hh, rx: w > 2 && hh > 2 ? 1 : 0 })) r.setAttribute(k, String(v));
        svg.append(r);
      }
      return svg;
    };
    const I = {
      left: [[2, 2, 1.6, 16], [5, 5, 11, 3.5], [5, 11.5, 7, 3.5]],
      center: [[9.2, 2, 1.6, 16], [3.5, 5, 13, 3.5], [6, 11.5, 8, 3.5]],
      right: [[16.4, 2, 1.6, 16], [4, 5, 11, 3.5], [8, 11.5, 7, 3.5]],
      top: [[2, 2, 16, 1.6], [5, 5, 3.5, 11], [11.5, 5, 3.5, 7]],
      middle: [[2, 9.2, 16, 1.6], [5, 3.5, 3.5, 13], [11.5, 6, 3.5, 8]],
      bottom: [[2, 16.4, 16, 1.6], [5, 4, 3.5, 11], [11.5, 8, 3.5, 7]],
      dh: [[1, 3, 1.4, 14], [17.6, 3, 1.4, 14], [4, 6, 3, 8], [8.5, 6, 3, 8], [13, 6, 3, 8]],
      dv: [[3, 1, 14, 1.4], [3, 17.6, 14, 1.4], [6, 4, 8, 3], [6, 8.5, 8, 3], [6, 13, 8, 3]],
    };
    const b = (name, title, fn) => {
      return h('button', { type: 'button', name: `al-${name}`, title, 'aria-label': title, onclick: fn }, icon(I[name]));
    };
    const row1 = [['left', '왼쪽 맞춤'], ['center', '가운데 맞춤'], ['right', '오른쪽 맞춤'], ['top', '위쪽 맞춤'], ['middle', '중간 맞춤'], ['bottom', '아래쪽 맞춤']]
      .map(([n, t]) => b(n, t, () => this.align(n)));
    const kids = [h('span', { text: multi ? '맞춤 (고른 것끼리)' : '맞춤 (슬라이드에)' }), h('div', { class: 'ch-ed-align' }, ...row1)];
    if (multi) {
      kids.push(h('div', { class: 'ch-ed-align' },
        b('dh', '가로 간격 같게 (셋 이상)', () => this.distribute(false)),
        b('dv', '세로 간격 같게 (셋 이상)', () => this.distribute(true)),
        h('button', { type: 'button', name: 'same-w', class: 'is-text', text: '너비 같게', title: '진한 테두리(마지막에 누른 것)와 같게', onclick: () => this.sameSize(true, false) }),
        h('button', { type: 'button', name: 'same-h', class: 'is-text', text: '높이 같게', title: '진한 테두리(마지막에 누른 것)와 같게', onclick: () => this.sameSize(false, true) })));
    }
    return h('div', { class: 'ch-ed-gaps ch-ed-aligns' }, ...kids);
  },

  // 여러 개를 골랐을 때의 오른쪽 창: 맞춤, 함께 바꾸는 글 모양, 복제·지우기
  multiPanel() {
    const el = this.sel;
    const cs = getComputedStyle(el);
    const field = (label, input) => h('label', { class: 'ch-ed-field' }, h('span', { text: label }), input);
    const btn = (text, fn, attrs) => h('button', Object.assign({ type: 'button', text, onclick: fn }, attrs));
    const htmlEls = this.sels.filter((x) => !this.isSvgPart(x) && !x.matches('img, svg, video'));
    const parts = [h('h2', { text: `${this.sels.length}개 고름` }),
      h('p', { class: 'ch-ed-note', text: '진한 테두리가 기준이에요. 끌면 함께 옮겨지고, 아래 값은 모두에 들어가요. Shift·Ctrl+누르기로 넣고 빼요.' }),
      this.alignTools(true)];
    if (htmlEls.length) {
      const size = h('input', { type: 'number', name: 'size', min: '6', max: '300', value: String(Math.round(parseFloat(cs.fontSize))), onchange: (e) => { const v = Number(e.target.value); if (v > 0) this.style({ 'font-size': `${clamp(v, 6, 300)}px` }); } });
      const color = h('input', { type: 'color', name: 'color', value: this.hex(cs.color), onchange: (e) => this.style({ color: e.target.value }) });
      const align = h('select', { name: 'align', onchange: (e) => this.style({ 'text-align': e.target.value }) },
        ...[['left', '왼쪽'], ['center', '가운데'], ['right', '오른쪽']].map(([v, t]) => h('option', { value: v, text: t })));
      align.value = ['center', 'right'].includes(cs.textAlign) ? cs.textAlign : 'left';
      const bold = Number(cs.fontWeight) >= 600;
      parts.push(h('div', { class: 'ch-ed-row' }, field('글자 크기', size), field('글자 색', color),
        field('굵기', btn(bold ? '굵게 ✓' : '굵게', () => this.style({ 'font-weight': bold ? '400' : '800' }), { name: 'bold' }))));
      parts.push(h('div', { class: 'ch-ed-row' }, field('글 정렬', align), field('줄 간격', this.lineField(el))));
    }
    parts.push(h('div', { class: 'ch-ed-actions' },
      btn('복제', () => this.duplicate(), { title: 'Ctrl+D' }),
      btn('복사', () => this.copy(), { title: 'Ctrl+C' }),
      btn('지우기', () => this.remove(), { title: 'Delete' }),
      btn('고르기 풀기', () => this.select(null), { title: 'Esc' })));
    return parts;
  },

  // 오른쪽 창의 수식 칸: 수식마다 글(LaTeX) 칸과 미리보기. Enter를 누르거나 칸을 벗어나면 반영한다.
  mathFields(el) {
    const spans = qsa('.ch-math', el).slice(0, 30);
    if (!spans.length) return null;
    let last = null;   // 도움 단추가 글을 넣을 칸
    const preview = (box, tex) => {
      if (!window.katex) { box.textContent = ''; return; }
      try { window.katex.render(tex || ' ', box, { throwOnError: false, displayMode: false }); } catch (err) { box.textContent = '수식에 틀린 곳이 있어요'; }
    };
    const rows = spans.map((span, i) => {
      const box = h('div', { class: 'ch-ed-math-pv' });
      const input = h('input', {
        type: 'text', name: `math-${i}`, value: span.dataset.tex, spellcheck: 'false', autocomplete: 'off',
        onfocus: (e) => { last = e.target; span.classList.add('is-editing'); },
        onblur: () => span.classList.remove('is-editing'),
        oninput: (e) => preview(box, e.target.value),
        onchange: (e) => this.setMath(span, e.target.value),
        onkeydown: (e) => { if (e.key === 'Enter' && !e.isComposing) { e.preventDefault(); e.target.blur(); } },
      });
      preview(box, span.dataset.tex);
      return h('label', { class: 'ch-ed-field ch-ed-math' }, h('span', { text: `수식 ${i + 1}` }), input, box);
    });
    const tools = h('div', { class: 'ch-ed-math-tools' }, ...EDIT_TEX.map(([label, tex, at]) => h('button', {
      type: 'button', text: label, title: tex.trim(),
      onmousedown: (e) => e.preventDefault(),   // 칸의 커서를 잃지 않게
      onclick: () => {
        const f = last || rows[0].querySelector('input');
        const a = f.selectionStart ?? f.value.length;
        const b = f.selectionEnd ?? a;
        f.value = f.value.slice(0, a) + tex + f.value.slice(b);
        f.focus();
        f.setSelectionRange(a + at, a + at);
        f.dispatchEvent(new Event('input'));
      },
    })));
    return h('details', { class: 'ch-ed-maths', open: true }, h('summary', { text: `수식 고치기 (${spans.length})` }),
      h('p', { class: 'ch-ed-note', text: '고친 뒤 Enter. 화면의 수식을 두 번 눌러도 여기로 와요.' }), tools, ...rows);
  },

  // 감싼 상자 경로: 슬라이드 › 상자 › 문단. 눌러서 바깥 상자를 고른다.
  crumbs(el) {
    const chain = [];
    for (let x = el; x && x !== Stage.deck; x = x.parentElement) if (this.selectable(x)) chain.unshift(x);
    return h('nav', { class: 'ch-ed-crumbs', 'aria-label': '감싼 상자' }, ...chain.map((x) => h('button', {
      type: 'button', text: this.kind(x).split(' ')[0], title: this.kind(x), 'aria-current': x === el ? 'true' : null, onclick: () => this.select(x),
    })));
  },

  hex(c) {
    const v = String(c || '').match(/[\d.]+/g);
    if (!v || v.length < 3 || (v.length > 3 && Number(v[3]) === 0)) return '#ffffff';
    return `#${v.slice(0, 3).map((n) => Math.round(Number(n)).toString(16).padStart(2, '0')).join('')}`;
  },
};

/* ---- 67b-edit-plus.js ---- */
// 편집 모드 더하기(PPT에서 하던 일): 글자 서식, 도형·선·화살표, 표 줄·열, 앞뒤 순서와 묶기, 장 관리.
// 모든 고치기는 Editor.commit(ops)을 거친다(되돌리기와 원본 문서 맞추기). 장 구조(넣기·복제·지우기·순서·크기)만은
// 원본 문서를 고친 뒤 화면을 다시 연다(되돌리기 기록은 비워진다).
// 칠판용 파일(<html data-board="1">)은 수식 프로그램이 없어 고칠 수 없으므로 편집 단추를 두지 않는다.
const EDIT_RELOAD_KEY = `ch-edit-reload:${location.pathname}`;
const EDIT_SHAPES = [
  ['rect', '▭ 사각형'], ['round', '▢ 둥근 사각형'], ['ellipse', '◯ 원'], ['line', '╱ 선'], ['arrow', '→ 화살표'], ['darrow', '↔ 양쪽 화살표'],
];
const EDIT_SIZES = [['', '한 화면'], ['w2', '가로 2화면'], ['w3', '가로 3화면'], ['h2', '세로 2화면'], ['h3', '세로 3화면'], ['w2h2', '가로·세로 2화면']];

const EditPlus = {
  install() {
    const E = Editor;
    const board = document.documentElement.dataset.board === '1';
    const orig = { init: E.init, render: E.render, key: E.key, startText: E.startText, finishText: E.finishText, sizeTo: E.sizeTo, pick: E.pick, draw: E.draw };

    E.init = function init() {
      if (board) return;   // 칠판용: 편집 단추 없음
      orig.init.call(this);
      EditPlus.initUi(this);
    };
    E.render = function render() {
      orig.render.call(this);
      if (this.panel && this.sel) EditPlus.extraPanel(this);
    };
    E.key = function key(e) {
      if (this.on && this.text && (e.ctrlKey || e.metaKey) && !e.shiftKey && !e.altKey) {
        const k = keyName(e);
        const cmd = { b: 'bold', i: 'italic', u: 'underline' }[k];
        if (cmd) { e.preventDefault(); e.stopImmediatePropagation(); EditPlus.format(cmd); return; }
      }
      orig.key.call(this, e);
    };
    E.startText = function startText(el, x, y) {
      orig.startText.call(this, el, x, y);
      EditPlus.showFmt(this);
    };
    E.finishText = function finishText() {
      if (this.text) EditPlus.tagNew(this, this.text.el);   // 서식으로 생긴 b·i·u·span에도 번호를 붙여 다음에 또 고칠 수 있게
      orig.finishText.call(this);
      EditPlus.showFmt(this);
    };
    E.draw = function draw() {
      orig.draw.call(this);
      EditPlus.placeFmt(this);
    };
    // 도형은 비율에 묶지 않고 가로·세로를 따로 늘린다
    E.sizeTo = function sizeTo(e) {
      const z = this.size;
      if (!z || !z.el.matches('svg.ch-shape')) { orig.sizeTo.call(this, e); return; }
      z.props = {
        width: `${Math.max(8, Math.round((z.w + e.clientX - z.x) / Stage.scale))}px`,
        height: `${Math.max(8, Math.round((z.h + e.clientY - z.y) / Stage.scale))}px`,
        'max-width': 'none',
      };
      for (const [k, v] of Object.entries(z.props)) z.el.style.setProperty(k, v);
      this.draw();
    };
    // 묶음 안을 처음 누르면 묶음을 고른다(PPT처럼). 묶음 안을 이미 고른 상태면 안쪽을 고른다.
    E.pick = function pick(t) {
      let el = orig.pick.call(this, t);
      if (!el) return el;
      const shape = el.closest && el.closest('svg.ch-shape');
      if (shape && this.selectable(shape)) el = shape;   // 도형 속 선·화살촉이 아니라 도형 전체를
      let g = null;
      for (let x = el; x && x !== this.slide(); x = x.parentElement) if (x.matches('.ch-group') && this.selectable(x)) g = x;
      if (!g || g === el) return el;
      if (this.sel && (g.contains(this.sel) && this.sel !== g)) return el;
      if (this.sel === g) return el;
      return g;
    };
  },

  // ---- 툴바: ＋ 도형, ☰ 장 ----
  initUi(E) {
    const b = (text, title, fn) => h('button', { type: 'button', text, title, onclick: (e) => { fn(e); e.currentTarget.blur(); } });
    this.shapeMenu = h('div', { class: 'ch-ed-pop ch-ed-ui', hidden: true, role: 'menu' },
      ...EDIT_SHAPES.map(([k, t]) => h('button', { type: 'button', role: 'menuitem', text: t, onclick: () => { this.shapeMenu.hidden = true; this.addShape(k); } })));
    const shapeBtn = b('＋ 도형', '사각형·원·선·화살표 넣기', (e) => this.togglePop(this.shapeMenu, e.currentTarget));
    const slidesBtn = b('☰ 장', '장 목록: 넣기·복제·지우기·순서·크기', () => this.toggleSlides(E));
    const imgBtn = [...E.bar.querySelectorAll('button')].find((x) => x.textContent === '＋ 그림');
    (imgBtn || E.bar.lastChild).after(shapeBtn, slidesBtn);
    this.fmt = h('div', { class: 'ch-ed-fmt ch-ed-ui', role: 'toolbar', 'aria-label': '글자 서식', hidden: true });
    const keep = (fn) => ({ onmousedown: (e) => e.preventDefault(), onclick: fn });
    // 단추 글: 글자 또는 요소(innerHTML 없이 만든다)
    const fb = (face, title, fn) => h('button', Object.assign({ type: 'button', title }, keep(fn)), ...[].concat(face));
    const color = h('input', { type: 'color', value: '#C8352B', title: '글자색', onmousedown: (e) => e.stopPropagation(), onchange: (e) => this.format('foreColor', e.target.value) });
    this.fmt.append(
      fb(h('b', { text: 'B' }), '굵게 (Ctrl+B)', () => this.format('bold')),
      fb(h('i', { text: 'I' }), '기울임 (Ctrl+I)', () => this.format('italic')),
      fb(h('u', { text: 'U' }), '밑줄 (Ctrl+U)', () => this.format('underline')),
      fb(h('s', { text: 'S' }), '가운데줄', () => this.format('strikeThrough')),
      fb(h('span', { text: '형광', style: 'background:#FFE66D;color:#111;padding:0 3px' }), '형광펜', () => this.format('hiliteColor', '#FFE66D')),
      fb(h('span', { text: '빨강', style: 'color:#C8352B' }), '빨간 글자', () => this.format('foreColor', '#C8352B')),
      fb(h('span', { text: '파랑', style: 'color:#2F5FBF' }), '파란 글자', () => this.format('foreColor', '#2F5FBF')),
      color,
      fb('x²', '위 첨자', () => this.format('superscript')),
      fb('x₂', '아래 첨자', () => this.format('subscript')),
      fb(['A', h('small', { text: '+' })], '고른 글자 크게', () => this.fontStep(1.2)),
      fb(['A', h('small', { text: '−' })], '고른 글자 작게', () => this.fontStep(1 / 1.2)),
      fb('지우기', '서식 지우기', () => this.format('removeFormat')));
    this.slidesPanel = h('aside', { class: 'ch-ed-slides ch-ed-ui', 'aria-label': '장 목록', hidden: true });
    document.body.append(this.shapeMenu, this.fmt, this.slidesPanel);
    window.addEventListener('pointerdown', (e) => {
      if (!this.shapeMenu.hidden && !this.shapeMenu.contains(e.target) && e.target !== shapeBtn) this.shapeMenu.hidden = true;
    }, true);
    on('show', () => { if (!this.slidesPanel.hidden) this.renderSlides(E); });
  },

  togglePop(pop, anchor) {
    pop.hidden = !pop.hidden;
    if (pop.hidden) return;
    const r = anchor.getBoundingClientRect();
    Object.assign(pop.style, { left: `${Math.round(r.left)}px`, top: `${Math.round(r.bottom + 4)}px` });
  },

  // ---- 글자 서식(글을 고치는 중, 고른 글자에) ----
  format(cmd, value) {
    const E = Editor;
    if (!E.text) { E.say('글을 두 번 눌러 고치는 중에 글자를 고르고 누르세요'); return; }
    document.execCommand('styleWithCSS', false, /Color$/.test(cmd));
    document.execCommand(cmd, false, value);
    document.execCommand('styleWithCSS', false, false);
    E.draw();
  },

  // 고른 글자의 크기를 배수로: 고른 범위를 span으로 감싼다
  fontStep(k) {
    const E = Editor;
    if (!E.text) return;
    const s = window.getSelection();
    if (!s.rangeCount || s.isCollapsed || !E.text.el.contains(s.getRangeAt(0).commonAncestorContainer)) { E.say('크기를 바꿀 글자를 먼저 고르세요'); return; }
    const range = s.getRangeAt(0);
    const node = range.startContainer.nodeType === 1 ? range.startContainer : range.startContainer.parentElement;
    const base = parseFloat(getComputedStyle(node).fontSize) / Stage.scale || 22;
    const span = h('span', { style: `font-size:${Math.round(base * k)}px` });
    span.append(range.extractContents());
    range.insertNode(span);
    const r = document.createRange();
    r.selectNodeContents(span);
    s.removeAllRanges();
    s.addRange(r);
    E.draw();
  },

  showFmt(E) {
    if (!this.fmt) return;
    this.fmt.hidden = !E.text;
    this.placeFmt(E);
  },

  placeFmt(E) {
    if (!this.fmt || this.fmt.hidden || !E.text) return;
    const r = E.text.el.getBoundingClientRect();
    const top = r.top - 52 > 56 ? r.top - 52 : r.bottom + 8;
    Object.assign(this.fmt.style, { left: `${Math.round(clamp(r.left, 8, innerWidth - 560))}px`, top: `${Math.round(top)}px` });
  },

  // 번호 없는 새 요소(서식 태그)에 편집 번호를 붙인다. 엔진이 감싼 어절과 그린 수식 속은 빼고.
  tagNew(E, root) {
    for (const x of qsa('*', root)) {
      if (x.hasAttribute('data-eid') || x.matches('ch-w, ch-wrun, br') || x.closest('.ch-math')) continue;
      x.setAttribute('data-eid', String(++E.seq));
    }
  },

  // ---- 도형 ----
  shapeSvg(kind) {
    const doc = Source.model();
    const [w, hh] = { line: [300, 24], arrow: [300, 30], darrow: [300, 30], ellipse: [220, 160] }[kind] || [260, 160];
    // viewBox 없이 %로 그린다: 가로·세로를 따로 늘려도 선 굵기가 그대로다
    const svg = doc.createElementNS(SVG_NS, 'svg');
    svg.setAttribute('class', 'ch-shape');
    svg.setAttribute('style', `position:absolute;width:${w}px;height:${hh}px;overflow:visible;margin:0`);
    const add = (parent, tag, attrs) => {
      const el = doc.createElementNS(SVG_NS, tag);
      for (const [k, v] of Object.entries(attrs)) el.setAttribute(k, String(v));
      parent.append(el);
      return el;
    };
    const stroke = 'stroke:#1F3A6E;stroke-width:3px';
    if (kind === 'rect') add(svg, 'rect', { x: 0, y: 0, width: '100%', height: '100%', style: `fill:none;${stroke}` });
    else if (kind === 'round') add(svg, 'rect', { x: 0, y: 0, width: '100%', height: '100%', rx: 18, style: `fill:none;${stroke}` });
    else if (kind === 'ellipse') add(svg, 'ellipse', { cx: '50%', cy: '50%', rx: '50%', ry: '50%', style: `fill:none;${stroke}` });
    else if (kind === 'line') add(svg, 'line', { x1: 0, y1: '50%', x2: '100%', y2: '50%', style: stroke });
    else {
      add(svg, 'line', { x1: 0, y1: '50%', x2: '100%', y2: '50%', style: stroke });
      // 화살촉: 끝점에 붙은 작은 svg(늘려도 모양 그대로)
      const head = (x, pts) => add(add(svg, 'svg', { x, y: '50%', overflow: 'visible' }), 'polygon', { points: pts, style: 'fill:#1F3A6E;stroke:none' });
      head('100%', '2,0 -20,-11 -20,11');
      if (kind === 'darrow') head('0', '-2,0 20,-11 20,11');
    }
    return svg;
  },

  addShape(kind) {
    const E = Editor;
    E.insert(this.shapeSvg(kind));
    E.say('도형을 넣었어요 · 끌어 옮기고 □로 늘려요. 색·굵기는 오른쪽에서');
  },

  // 고른 것이 도형이면 그 svg
  shapeOf(el) { return el && el.closest ? el.closest('svg.ch-shape') : null; },

  // ---- 오른쪽 창에 더하는 부분 ----
  extraPanel(E) {
    const el = E.sel;
    const isSlide = el === E.slide();
    const parts = [];
    const btn = (text, fn, title) => h('button', { type: 'button', text, title: title || null, onclick: fn });
    const field = (label, input) => h('label', { class: 'ch-ed-field' }, h('span', { text: label }), input);
    const group = (title, ...kids) => h('div', { class: 'ch-ed-gaps ch-ed-plus' }, h('span', { text: title }), ...kids);
    const shape = this.shapeOf(el);
    if (shape && E.sels.length === 1) parts.push(this.shapePanel(E, shape, field, group));
    const cell = el.closest && el.closest('td, th');
    const table = el.closest && el.closest('table');
    if (table && E.selectable(table) && E.sels.length === 1) {
      const c = cell && E.selectable(cell) ? cell : null;
      parts.push(group('표', c ? h('div', { class: 'ch-ed-actions' },
        btn('위에 줄', () => this.table(c, 'rowAbove')), btn('아래에 줄', () => this.table(c, 'rowBelow')),
        btn('왼쪽에 열', () => this.table(c, 'colLeft')), btn('오른쪽에 열', () => this.table(c, 'colRight')),
        btn('줄 지우기', () => this.table(c, 'rowDel')), btn('열 지우기', () => this.table(c, 'colDel')),
        btn('오른쪽 칸과 합치기', () => this.table(c, 'mergeRight')), btn('아래 칸과 합치기', () => this.table(c, 'mergeDown')),
        btn('칸 나누기', () => this.table(c, 'split'))) : h('p', { class: 'ch-ed-note', text: '표 칸을 누르면 줄·열 넣기와 칸 합치기를 할 수 있어요' })));
    }
    if (!isSlide) {
      const kids = [h('div', { class: 'ch-ed-actions' },
        btn('맨 앞으로', () => this.order('front')), btn('앞으로', () => this.order('up')),
        btn('뒤로', () => this.order('down')), btn('맨 뒤로', () => this.order('back')))];
      const acts = h('div', { class: 'ch-ed-actions' });
      if (E.sels.length > 1) acts.append(btn('묶기', () => this.group(), '고른 것을 하나로 묶어 함께 옮기기'));
      if (E.sels.length === 1 && el.matches('.ch-group')) acts.append(btn('묶음 풀기', () => this.ungroup(el)));
      if (acts.childElementCount) kids.push(acts);
      parts.push(group('순서 · 묶기', ...kids));
    } else {
      parts.push(group('이 장', h('div', { class: 'ch-ed-actions' }, btn('☰ 장 목록 열기', () => this.toggleSlides(E, true)))));
    }
    const raw = E.panel.querySelector('.ch-ed-raw');
    const keys = E.panel.querySelector('.ch-ed-keys');
    if (keys) keys.append(...[['글 고칠 때 Ctrl+B·I·U', '굵게·기울임·밑줄'], ['＋ 도형', '사각형·원·선·화살표'], ['☰ 장', '장 넣기·복제·지우기·순서']]
      .flatMap(([a, b]) => [h('dt', { text: a }), h('dd', { text: b })]));
    for (const p of parts.filter(Boolean)) (raw || keys) ? (raw || keys).before(p) : E.panel.append(p);
  },

  shapePanel(E, svg, field, group) {
    const kids = qsa('rect, ellipse, line, polygon, path, polyline, circle', svg).filter((x) => x.hasAttribute('data-eid'));
    const lines = kids.filter((x) => !x.matches('polygon'));
    const heads = kids.filter((x) => x.matches('polygon'));
    if (!lines.length) return null;
    const cs = getComputedStyle(lines[0]);
    const op = (els, props) => {
      E.finishText();
      E.commit(els.flatMap((x) => E.styleOps(x, props)));
    };
    const stroke = h('input', { type: 'color', value: E.hex(cs.stroke), onchange: (e) => { op(lines, { stroke: e.target.value }); op(heads, { fill: e.target.value }); } });
    const areas = lines.filter((x) => !x.matches('line'));   // 채울 수 있는 도형(선·화살표는 없음)
    const fill = areas.length ? h('input', { type: 'color', value: getComputedStyle(areas[0]).fill === 'none' ? '#ffffff' : E.hex(getComputedStyle(areas[0]).fill), onchange: (e) => op(areas, { fill: e.target.value }) }) : null;
    const width = h('input', { type: 'number', min: '1', max: '30', value: String(Math.round(parseFloat(cs.strokeWidth) || 3)), onchange: (e) => { const v = Number(e.target.value); if (v > 0) op(lines, { 'stroke-width': `${clamp(v, 1, 30)}px` }); } });
    const dash = h('select', { onchange: (e) => op(lines, { 'stroke-dasharray': e.target.value }) },
      ...[['', '실선'], ['8 6', '점선(긴)'], ['2 6', '점선(짧은)']].map(([v, t]) => h('option', { value: v, text: t })));
    dash.value = lines[0].style.strokeDasharray ? String(lines[0].style.strokeDasharray).replace(/px/g, '').replace(/,\s*/g, ' ') : '';
    const r = svg.getBoundingClientRect();
    const size = (name, v, prop) => h('input', { type: 'number', name, min: '4', value: String(Math.round(v / Stage.scale)), onchange: (e) => { const n = Number(e.target.value); if (n > 0) { E.select(svg); E.style({ [prop]: `${n}px`, 'max-width': 'none' }); } } });
    return group('도형',
      h('div', { class: 'ch-ed-row' }, field('선 색', stroke), fill ? field('채우기', fill) : null),
      h('div', { class: 'ch-ed-row' }, field('선 굵기', width), field('선 모양', dash)),
      h('div', { class: 'ch-ed-row' }, field('도형 너비', size('sw', r.width, 'width')), field('도형 높이', size('sh', r.height, 'height'))),
      areas.length ? h('div', { class: 'ch-ed-actions' }, h('button', { type: 'button', text: '채우기 없음', onclick: () => op(areas, { fill: 'none' }) })) : null);
  },

  // ---- 앞뒤 순서: 같은 부모 안에서 z-index ----
  order(how) {
    const E = Editor;
    const els = E.sels.filter((x) => x !== E.slide());
    if (!els.length) return;
    E.finishText();
    const ops = [];
    for (const el of els) {
      const m = E.src(el.dataset.eid);
      const sibs = [...el.parentElement.children].filter((x) => x !== el && x.dataset.eid).map((x) => parseInt(getComputedStyle(x).zIndex, 10)).filter(Number.isFinite);
      const cur = parseInt(m.style.zIndex, 10) || 0;
      const max = Math.max(0, ...sibs);
      const min = Math.min(0, ...sibs);
      const z = { front: max + 1, back: min - 1, up: cur + 1, down: cur - 1 }[how];
      const props = { 'z-index': String(z) };
      if (!this.isSvgPart(el) && getComputedStyle(el).position === 'static') props.position = 'relative';
      ops.push(...E.styleOps(el, props));
      // 뒤로 보낸 것이 장 바탕 뒤로 숨지 않게: 장을 따로 쌓는 층으로
      const slide = E.slide();
      if (z < 0 && !E.src(slide.dataset.eid).style.isolation) ops.push(...E.styleOps(slide, { isolation: 'isolate' }));
    }
    E.commit(ops);
    E.say({ front: '맨 앞으로 보냈어요', back: '맨 뒤로 보냈어요', up: '한 칸 앞으로', down: '한 칸 뒤로' }[how]);
  },

  isSvgPart(el) { return !!el.ownerSVGElement; },

  // ---- 묶기·풀기 ----
  group() {
    const E = Editor;
    E.finishText();
    let els = E.sels.filter((x) => x !== E.slide() && !this.isSvgPart(x));
    if (els.length < 2) { E.say('묶을 것을 둘 이상 고르세요 (SVG 안 도형은 묶을 수 없어요)'); return; }
    const parent = els[0].parentElement;
    if (els.some((x) => x.parentElement !== parent)) { E.say('같은 상자 안에 있는 것끼리만 묶을 수 있어요'); return; }
    els = els.sort((a, b) => (a.compareDocumentPosition(b) & Node.DOCUMENT_POSITION_FOLLOWING ? -1 : 1));
    const abs = els.map((x) => /absolute|fixed/.test(getComputedStyle(x).position));
    if (abs.some(Boolean) && !abs.every(Boolean)) { E.say('자리를 정해 둔 것(끌어 놓은 글상자·그림·도형)과 흐름에 놓인 것은 함께 묶을 수 없어요'); return; }
    const doc = Source.model();
    const gm = doc.createElement('div');
    gm.className = abs[0] ? 'ch-group is-abs' : 'ch-group';
    gm.setAttribute('data-eid', String(++E.seq));
    const set = new Set(els.map((x) => E.src(x.dataset.eid)));
    let prev = E.src(els[0].dataset.eid).previousElementSibling;
    while (prev && set.has(prev)) prev = prev.previousElementSibling;
    const pid = E.src(parent.dataset.eid).dataset.eid;
    let box = null;
    if (abs[0]) {
      const pr = parent.getBoundingClientRect();
      const b = E.bounds(els);
      box = { x: Math.round((b.left - pr.left) / Stage.scale - parent.clientLeft), y: Math.round((b.top - pr.top) / Stage.scale - parent.clientTop), w: Math.round(b.width / Stage.scale), h: Math.round(b.height / Stage.scale) };
      gm.setAttribute('style', `position:absolute;left:${box.x}px;top:${box.y}px;width:${box.w}px;height:${box.h}px;margin:0`);
    }
    const gl = document.importNode(gm, true);
    const ops = [{ kind: 'add', id: gm.dataset.eid, m: gm, l: gl, pid, prev: prev && prev.dataset.eid }];
    let after = null;
    for (const el of els) {
      const m = E.src(el.dataset.eid);
      let p = m.previousElementSibling;
      while (p && set.has(p)) p = p.previousElementSibling;
      ops.push({ kind: 'remove', id: el.dataset.eid, m, l: el, pid, prev: p ? p.dataset.eid : null });
      ops.push({ kind: 'add', id: el.dataset.eid, m, l: el, pid: gm.dataset.eid, prev: after });
      after = el.dataset.eid;
    }
    if (box) for (const el of els) ops.push(...this.shiftOps(E, el, -box.x, -box.y));
    E.commit(ops);
    E.select(E.live(gm.dataset.eid));
    E.say(`${els.length}개를 묶었어요 · 안쪽은 한 번 더 눌러 골라요`);
  },

  // 묶음 안팎으로 옮길 때 left·top을 바꾼다(자리는 그대로 보이게)
  shiftOps(E, el, dx, dy) {
    const m = E.src(el.dataset.eid);
    const cs = getComputedStyle(el);
    const left = parseFloat(m.style.left) || parseFloat(cs.left) || 0;
    const top = parseFloat(m.style.top) || parseFloat(cs.top) || 0;
    return E.styleOps(el, { left: `${Math.round(left + dx)}px`, top: `${Math.round(top + dy)}px` });
  },

  ungroup(g) {
    const E = Editor;
    E.finishText();
    const gm = E.src(g.dataset.eid);
    const parent = g.parentElement;
    const pid = parent.dataset.eid;
    const kids = [...g.children].filter((x) => x.dataset.eid);
    const abs = g.classList.contains('is-abs');
    const [gx, gy] = abs ? [parseFloat(gm.style.left) || 0, parseFloat(gm.style.top) || 0] : [0, 0];
    const [tx, ty] = E.offset(gm);
    const ops = [];
    let after = g.dataset.eid;
    for (const el of kids) {
      const m = E.src(el.dataset.eid);
      // 되돌릴 때 뒤에서부터 묶음 맨 앞에 다시 넣으므로 순서가 맞는다
      ops.push({ kind: 'remove', id: el.dataset.eid, m, l: el, pid: g.dataset.eid, prev: null });
      ops.push({ kind: 'add', id: el.dataset.eid, m, l: el, pid, prev: after });
      after = el.dataset.eid;
    }
    const gp = gm.previousElementSibling;
    ops.push({ kind: 'remove', id: g.dataset.eid, m: gm, l: g, pid, prev: gp && gp.dataset.eid });
    if (abs) for (const el of kids) ops.push(...this.shiftOps(E, el, gx + tx, gy + ty));
    E.select(null);
    E.commit(ops);
    E.setSels(kids.filter((x) => x.isConnected));
    E.say('묶음을 풀었어요');
  },

  // ---- 표: 줄·열 넣기와 지우기, 칸 합치기와 나누기 ----
  // 표의 칸 배치(합친 칸 포함)를 격자로: grid[r][c] = 칸, info.get(칸) = { r, c, rs, cs }
  layout(table) {
    const rows = [...table.querySelectorAll(':scope > tr, :scope > thead > tr, :scope > tbody > tr, :scope > tfoot > tr')];
    const grid = rows.map(() => []);
    const info = new Map();
    rows.forEach((tr, r) => {
      let c = 0;
      for (const cell of [...tr.children].filter((x) => x.matches('td, th'))) {
        while (grid[r][c]) c++;
        const rs = Math.max(1, parseInt(cell.getAttribute('rowspan'), 10) || 1);
        const cs = Math.max(1, parseInt(cell.getAttribute('colspan'), 10) || 1);
        info.set(cell, { r, c, rs, cs });
        for (let i = 0; i < rs; i++) for (let j = 0; j < cs; j++) if (grid[r + i]) grid[r + i][c + j] = cell;
        c += cs;
      }
    });
    const cols = Math.max(0, ...grid.map((g) => g.length));
    return { rows, grid, info, cols };
  },

  // 줄 tr의 c열 자리에 칸을 넣는다(그 줄에서 c보다 오른쪽에서 시작하는 첫 칸 앞)
  putCell(L, tr, cell, c) {
    const next = [...tr.children].find((x) => L.info.has(x) && L.info.get(x).c > c);
    if (next) next.before(cell); else tr.append(cell);
  },

  setSpan(cell, name, n) { if (n > 1) cell.setAttribute(name, String(n)); else cell.removeAttribute(name); },

  table(cellLive, how) {
    const E = Editor;
    E.finishText();
    const tableLive = cellLive.closest('table');
    const tm = E.src(tableLive.dataset.eid);
    const work = tm.cloneNode(true);
    const cell = work.querySelector(`[data-eid="${cellLive.dataset.eid}"]`);
    if (!cell) return;
    const L = this.layout(work);
    const me = L.info.get(cell);
    const doc = work.ownerDocument;
    const fresh = (like) => {
      const c = doc.createElement(like && like.tagName.toLowerCase() === 'th' ? 'th' : 'td');
      c.setAttribute('data-eid', String(++E.seq));
      return c;
    };
    const dropEmptyRows = () => { for (const tr of qsa('tr', work)) if (!tr.children.length) tr.remove(); };
    let msg = '';
    if (how === 'rowAbove' || how === 'rowBelow') {
      const t = how === 'rowAbove' ? me.r : me.r + me.rs - 1;
      const ref = L.rows[t];
      const tr = doc.createElement('tr');
      tr.setAttribute('data-eid', String(++E.seq));
      const seen = new Set();
      for (let c = 0; c < L.cols; c++) {
        const x = L.grid[t][c];
        if (!x) { tr.append(fresh(null)); continue; }
        const i = L.info.get(x);
        const crossing = how === 'rowAbove' ? i.r < t : i.r + i.rs - 1 > t;
        if (crossing) { if (!seen.has(x)) { seen.add(x); this.setSpan(x, 'rowspan', i.rs + 1); } c = i.c + i.cs - 1; continue; }
        tr.append(fresh(x));
      }
      if (how === 'rowAbove') ref.before(tr); else ref.after(tr);
      msg = '줄을 넣었어요';
    } else if (how === 'colLeft' || how === 'colRight') {
      const t = how === 'colLeft' ? me.c : me.c + me.cs - 1;
      const seen = new Set();
      L.rows.forEach((tr, r) => {
        const x = L.grid[r][t];
        if (!x) { tr.append(fresh(null)); return; }
        const i = L.info.get(x);
        const crossing = how === 'colLeft' ? i.c < t : i.c + i.cs - 1 > t;
        if (crossing) { if (!seen.has(x)) { seen.add(x); this.setSpan(x, 'colspan', i.cs + 1); } return; }
        if (i.r !== r) return;   // 위에서 내려온 칸: 그 칸이 시작하는 줄에서 한 번만
        const n = fresh(x);
        if (i.rs > 1) this.setSpan(n, 'rowspan', i.rs);
        if (how === 'colLeft') x.before(n); else x.after(n);
      });
      msg = '열을 넣었어요';
    } else if (how === 'rowDel') {
      if (L.rows.length < 2) { E.say('줄이 하나뿐이라 지울 수 없어요'); return; }
      const t = me.r;
      const seen = new Set();
      for (let c = 0; c < L.cols; c++) {
        const x = L.grid[t][c];
        if (!x || seen.has(x)) continue;
        seen.add(x);
        const i = L.info.get(x);
        if (i.rs === 1) { x.remove(); continue; }
        this.setSpan(x, 'rowspan', i.rs - 1);
        if (i.r === t) this.putCell(L, L.rows[t + 1], x, i.c);   // 아래로 걸친 칸은 다음 줄로 내려 보낸다
      }
      L.rows[t].remove();
      msg = '줄을 지웠어요';
    } else if (how === 'colDel') {
      if (L.cols < 2) { E.say('열이 하나뿐이라 지울 수 없어요'); return; }
      const seen = new Set();
      L.rows.forEach((tr, r) => {
        const x = L.grid[r][me.c];
        if (!x || seen.has(x)) return;
        seen.add(x);
        const i = L.info.get(x);
        if (i.cs > 1) this.setSpan(x, 'colspan', i.cs - 1); else x.remove();
      });
      dropEmptyRows();
      msg = '열을 지웠어요';
    } else if (how === 'mergeRight' || how === 'mergeDown') {
      const right = how === 'mergeRight';
      const other = right ? (L.grid[me.r] || [])[me.c + me.cs] : (L.grid[me.r + me.rs] || [])[me.c];
      const o = other && L.info.get(other);
      if (!o || (right ? (o.r !== me.r || o.rs !== me.rs) : (o.c !== me.c || o.cs !== me.cs))) { E.say('크기가 맞는 옆 칸이 없어요'); return; }
      if (right) this.setSpan(cell, 'colspan', me.cs + o.cs); else this.setSpan(cell, 'rowspan', me.rs + o.rs);
      if (other.textContent.trim() || other.querySelector('img, svg, .gap')) { cell.append(doc.createTextNode(' ')); cell.append(...other.childNodes); }
      other.remove();
      dropEmptyRows();
      msg = '칸을 합쳤어요';
    } else if (how === 'split') {
      if (me.rs === 1 && me.cs === 1) { E.say('합친 칸만 나눌 수 있어요'); return; }
      this.setSpan(cell, 'rowspan', 1);
      this.setSpan(cell, 'colspan', 1);
      for (let r = me.r; r < me.r + me.rs; r++) {
        for (let c = me.c + me.cs - 1; c >= me.c; c--) {
          if (r === me.r && c === me.c) continue;
          const n = fresh(cell);
          if (r === me.r) cell.after(n); else this.putCell(L, L.rows[r], n, c);
          if (r !== me.r) L.info.set(n, { r, c, rs: 1, cs: 1 });
        }
      }
      msg = '칸을 나눴어요';
    }
    for (const x of qsa('*', work)) if (!x.hasAttribute('data-eid')) x.setAttribute('data-eid', String(++E.seq));   // 저절로 생긴 tbody 등
    const after = work.innerHTML;
    E.commit([{ kind: 'html', id: tableLive.dataset.eid, before: tm.innerHTML, after, liveBefore: tableLive.innerHTML, liveAfter: after }]);
    const keep = E.live(cellLive.dataset.eid);
    if (keep) E.select(keep);
    E.say(msg);
  },

  // ---- 장 관리 ----
  toggleSlides(E, open) {
    this.slidesPanel.hidden = open ? false : !this.slidesPanel.hidden;
    document.documentElement.classList.toggle('ch-ed-slides-on', !this.slidesPanel.hidden);
    if (!this.slidesPanel.hidden) this.renderSlides(E);
    Stage.fit();
    requestAnimationFrame(() => E.draw());
  },

  modelSlides() { return qsa('section.slide', Source.model().body); },

  slideName(s, i) {
    const t = s.getAttribute('data-title') || (s.querySelector('h1, h2, h3') || {}).textContent || '';
    return `${i + 1}. ${t.replace(/\s+/g, ' ').trim().slice(0, 40) || '(제목 없음)'}`;
  },

  renderSlides(E) {
    const list = this.modelSlides();
    const cur = Nav.state.slide;
    const b = (text, title, fn, dis) => h('button', { type: 'button', text, title, disabled: dis || null, onclick: fn });
    const rows = list.map((s, i) => h('li', { class: i === cur ? 'is-cur' : null },
      h('button', { type: 'button', class: 'ch-ed-slide-go', text: this.slideName(s, i), title: s.getAttribute('data-sec') || '', onclick: () => { E.finishText(); Nav.go(i); } }),
      h('span', { class: 'ch-ed-slide-acts' },
        b('↑', '앞으로', () => this.moveSlide(E, i, -1), i === 0),
        b('↓', '뒤로', () => this.moveSlide(E, i, 1), i === list.length - 1))));
    const sm = list[cur];
    const attr = (name, label, ph) => {
      const input = h('input', { type: 'text', value: sm ? sm.getAttribute(name) || '' : '', placeholder: ph, onchange: (e) => this.slideAttr(E, name, e.target.value.trim() || null) });
      return h('label', { class: 'ch-ed-field' }, h('span', { text: label }), input);
    };
    const size = h('select', { onchange: (e) => this.slideSize(E, e.target.value) }, ...EDIT_SIZES.map(([v, t]) => h('option', { value: v, text: t })));
    size.value = sm ? sm.getAttribute('data-size') || '' : '';
    const grow = h('select', { onchange: (e) => this.slideAttr(E, 'data-grow', e.target.value || null) },
      h('option', { value: '', text: '판서하면 늘어남(기본)' }), h('option', { value: 'off', text: '늘어나지 않음' }));
    grow.value = sm && sm.getAttribute('data-grow') === 'off' ? 'off' : '';
    this.slidesPanel.replaceChildren(
      h('div', { class: 'ch-ed-slides-head' }, h('b', { text: `장 ${list.length}개` }), b('닫기', '장 목록 닫기', () => this.toggleSlides(E))),
      h('div', { class: 'ch-ed-actions' },
        b('＋ 새 장', '지금 장 뒤에 빈 장', () => this.addSlide(E, false)),
        b('복제', '지금 장을 복제', () => this.addSlide(E, true)),
        b('지우기', '지금 장 지우기', () => this.deleteSlide(E), list.length < 2)),
      h('ol', { class: 'ch-ed-slide-list' }, ...rows),
      sm ? h('div', { class: 'ch-ed-slide-props' },
        h('span', { class: 'ch-ed-note', text: `${cur + 1}번 장 설정` }),
        attr('data-title', '장 제목(목차에 보임)', '예: 거듭제곱근의 정의'),
        attr('data-sec', '묶음(소단원)', '예: 2. 거듭제곱근'),
        h('label', { class: 'ch-ed-field' }, h('span', { text: '장 크기(긴 종이)' }), size),
        h('label', { class: 'ch-ed-field' }, h('span', { text: '판서 공간' }), grow)) : null,
      h('p', { class: 'ch-ed-note', text: '장 넣기·지우기·순서·크기를 바꾸면 화면을 다시 열어요(되돌리기 기록은 비워져요). 다 고치면 HTML 저장.' }));
    const curLi = this.slidesPanel.querySelector('li.is-cur');
    if (curLi) curLi.scrollIntoView({ block: 'nearest' });
  },

  slideAttr(E, name, value) {
    const s = E.slide();
    E.commit([{ kind: 'attr', id: s.dataset.eid, name, before: E.src(s.dataset.eid).getAttribute(name), after: value }]);
    this.renderSlides(E);
    E.say('장 설정을 바꿨어요 · 목차는 저장한 뒤 다시 열면 바뀌어요');
  },

  slideSize(E, v) {
    const m = this.modelSlides()[Nav.state.slide];
    if (v) m.setAttribute('data-size', v); else m.removeAttribute('data-size');
    this.reload(E, Nav.state.slide, '장 크기를 바꿨어요');
  },

  addSlide(E, copy) {
    const list = this.modelSlides();
    const cur = list[Nav.state.slide];
    let n;
    if (copy) {
      n = cur.cloneNode(true);
      for (const x of [n, ...n.querySelectorAll('[id]')]) x.removeAttribute('id');
    } else {
      n = cur.ownerDocument.createElement('section');
      n.className = cur.classList.contains('pp') ? 'slide pp' : 'slide';
      if (cur.getAttribute('data-sec')) n.setAttribute('data-sec', cur.getAttribute('data-sec'));
      n.setAttribute('data-title', '새 장');
      const h2 = cur.ownerDocument.createElement('h2');
      h2.textContent = '새 장';
      n.append(h2);
    }
    cur.after(n);
    this.reload(E, Nav.state.slide + 1, copy ? '장을 복제했어요' : '새 장을 넣었어요');
  },

  deleteSlide(E) {
    const list = this.modelSlides();
    if (list.length < 2) return;
    // eslint-disable-next-line no-alert
    if (!window.confirm(`${Nav.state.slide + 1}번 장을 지울까요? (다시 열기 때문에 되돌릴 수 없어요)`)) return;
    list[Nav.state.slide].remove();
    this.reload(E, Math.min(Nav.state.slide, list.length - 2), '장을 지웠어요');
  },

  moveSlide(E, i, dir) {
    const list = this.modelSlides();
    const a = list[i];
    const b = list[i + dir];
    if (!a || !b) return;
    if (dir < 0) b.before(a); else b.after(a);
    this.reload(E, i + dir, '장 순서를 바꿨어요');
  },

  // 원본 문서(고친 것 + 채운 그림)를 잠시 맡기고 다시 연다. 다시 열면 restore()가 받아 편집 모드로 돌아온다.
  async reload(E, slide, msg) {
    E.finishText();
    const html = PptFill.serialize(PptFill.buildDoc());
    try {
      await this.stash({ html, slide, msg, panel: !this.slidesPanel.hidden });
    } catch (err) {
      E.say('다시 열 준비를 하지 못했어요. 먼저 HTML 저장을 해 주세요');
      return;
    }
    PptFill.dirty = false;   // 다시 열 때 「저장하지 않고 나가기」를 묻지 않게(고친 것은 맡겨 두었다)
    location.reload();
  },

  db() {
    return new Promise((resolve, reject) => {
      const req = indexedDB.open('ch-edit-reload', 1);
      req.onupgradeneeded = () => req.result.createObjectStore('kv');
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => reject(req.error);
    });
  },

  async stash(value) {
    try {
      const db = await this.db();
      await new Promise((resolve, reject) => {
        const tx = db.transaction('kv', 'readwrite');
        tx.objectStore('kv').put(value, EDIT_RELOAD_KEY);
        tx.oncomplete = resolve;
        tx.onerror = () => reject(tx.error);
      });
      db.close();
    } catch (err) {
      sessionStorage.setItem(EDIT_RELOAD_KEY, JSON.stringify(value));
    }
  },

  async take() {
    try {
      const s = sessionStorage.getItem(EDIT_RELOAD_KEY);
      if (s) { sessionStorage.removeItem(EDIT_RELOAD_KEY); return JSON.parse(s); }
    } catch (err) { /* 없음 */ }
    if (!window.indexedDB) return null;
    try {
      const db = await this.db();
      const v = await new Promise((resolve, reject) => {
        const tx = db.transaction('kv', 'readwrite');
        const st = tx.objectStore('kv');
        const req = st.get(EDIT_RELOAD_KEY);
        req.onsuccess = () => { st.delete(EDIT_RELOAD_KEY); resolve(req.result || null); };
        tx.onerror = () => reject(tx.error);
      });
      db.close();
      return v;
    } catch (err) { return null; }
  },

  // 99-boot에서 편집 번호를 붙이기 전에 부른다: 맡겨 둔 문서가 있으면 그 body로 바꾼다.
  async restore() {
    this.pending = null;
    if (document.documentElement.dataset.board === '1') return;
    const v = await this.take();
    if (!v || !v.html) return;
    const doc = new DOMParser().parseFromString(v.html, 'text/html');
    const body = document.importNode(doc.body, true);
    for (const s of qsa('script', body)) s.remove();   // 본문 안 스크립트는 처음 열 때 이미 돌았다
    document.body.replaceWith(body);
    this.pending = v;
  },

  // 다 준비된 뒤: 편집 모드와 그 장으로
  resume() {
    const v = this.pending;
    if (!v) return;
    this.pending = null;
    Editor.toggle(true);
    Nav.go(clamp(v.slide || 0, 0, Stage.slides.length - 1));
    PptFill.dirty = true;
    if (v.panel) this.toggleSlides(Editor, true);
    Editor.say(`${v.msg || '다시 열었어요'} · 다 고치면 HTML 저장`);
  },
};
EditPlus.install();

/* ---- 69-poll.js ---- */
// 손들기 투표: 의견을 모은다(정답이 없다). 교사는 손을 세며 보기를 누르고(한 번에 1명) −1로 고친다.
// 작성 모양: <div class="poll" data-options="찬성|반대|잘 모르겠다"><p>물음</p></div>
const POLL_MAX = 6;

const Poll = {
  list: [],

  // data-options → 보기 이름들(빈 것은 버리고 POLL_MAX개까지)
  names(box) { return String(box.dataset.options || '').split('|').map((s) => s.trim()).filter(Boolean).slice(0, POLL_MAX); },

  init() {
    this.list = [];
    for (const box of qsa('.poll', Stage.deck)) {
      const names = this.names(box);
      if (names.length < 2) continue;
      const total = h('p', { class: 'ch-poll-total', 'aria-live': 'polite' });
      const item = { box, names, n: names.map(() => 0), rows: [], total, slide: box.closest('section.slide') };
      const list = h('div', { class: 'ch-poll-list' }, names.map((name, k) => {
        const num = h('output', { class: 'ch-poll-n' });
        const add = h('button', { type: 'button', class: 'ch-poll-opt', onclick: (e) => { this.tap(item, k); e.currentTarget.blur(); } },
          h('i', { class: 'ch-poll-bar', 'aria-hidden': 'true' }), h('span', { class: 'ch-poll-t', text: name }), num);
        const minus = h('button', { type: 'button', class: 'ch-poll-minus', 'aria-label': `${name} 1명 빼기`, text: '−1',
          onclick: (e) => { this.add(item, k, -1); e.currentTarget.blur(); } });
        item.rows.push({ add, num });
        return h('div', { class: 'ch-poll-row' }, add, minus);
      }));
      box.append(list, h('div', { class: 'ch-row' }, total,
        h('button', { type: 'button', class: 'ch-reset', text: '다시', onclick: (e) => { this.reset(item); e.currentTarget.blur(); } })));
      this.list.push(item);
      this.render(item);
    }
  },

  // 누를 때마다 1명
  tap(item, k) { this.add(item, k, 1); },

  add(item, k, d) { item.n[k] = clamp(item.n[k] + d, 0, 999); this.render(item); },

  reset(item) { item.n = item.names.map(() => 0); this.render(item); },

  render(item) {
    const top = Math.max(...item.n);
    item.rows.forEach((r, k) => {
      r.num.textContent = `${item.n[k]}명`;
      r.add.style.setProperty('--w', top ? (item.n[k] / top).toFixed(3) : '0');
      r.add.classList.toggle('is-top', top > 0 && item.n[k] === top);
    });
    item.total.textContent = `모두 ${item.n.reduce((a, b) => a + b, 0)}명`;
  },
};

/* ---- 70-labeling.js ---- */
// 라벨 붙이기: 그림 위 번호 자리에 이름표를 끌어다 놓거나, 이름표를 누른 뒤 자리를 누른다.
// 맞으면 그 자리에 붙고 이유, 틀리면 흔들림과 실마리.
// 작성 모양: <figure class="labeling" style="width:560px"><img src="…" alt="…">
//              <span class="lb" style="--x:30%; --y:40%" data-why="맞을 때 이유" data-hint="틀릴 때 실마리">핵</span> …</figure>
// 자리(--x, --y)는 그림의 왼쪽 위에서 잰 비율이다. 펜을 든 채로 끌어도 이름표가 움직인다(data-no-ink).
const LABEL_SNAP = 80;   // 자리 가운데에서 이 거리(무대 px) 안에 놓으면 그 자리로 본다

const Labeling = {
  list: [],

  init() {
    this.list = [];
    qsa('figure.labeling', Stage.deck).forEach((fig, n) => {
      const els = qsa(':scope > .lb', fig);
      if (els.length < 2) return;
      const slide = fig.closest('section.slide');
      // 그림과 자리를 한 상자에 넣어 자리 비율이 그림 크기를 따르게 한다
      const cap = fig.querySelector(':scope > figcaption');
      const art = h('div', { class: 'ch-lb-art' });
      art.append(...Array.from(fig.childNodes).filter((x) => x !== cap));
      fig.prepend(art);
      const pool = h('div', { class: 'ch-pool ch-lb-pool' });
      const fb = h('p', { class: 'ch-fb', 'aria-live': 'polite' });
      const item = { fig, slide, pool, fb, sel: null, spots: [] };
      els.forEach((el, i) => {
        const spot = { el, done: false };
        spot.chip = h('span', { class: 'ch-card ch-lb-chip', 'data-no-ink': '', role: 'button', tabindex: '0' }, ...Array.from(el.childNodes));
        spot.key = spot.chip.textContent.replace(/\s+/g, ' ').trim();
        spot.dot = h('button', { type: 'button', class: 'ch-lb-dot', 'aria-label': `자리 ${i + 1}`, text: String(i + 1),
          onclick: (e) => { if (item.sel) this.drop(item, item.sel, spot); e.currentTarget.blur(); } });
        el.replaceChildren(spot.dot);
        this.bindDrag(item, spot);
        spot.chip.addEventListener('keydown', (e) => {
          if (e.key !== 'Enter' && e.key !== ' ') return;
          e.preventDefault();
          e.stopPropagation();   // 장 넘기기로 가지 않게
          this.select(item, spot);
        });
        item.spots.push(spot);
      });
      item.order = shuffled(item.spots, `${slide ? slide.dataset.key : ''}#label${n}`);
      // 섞었는데도 번호 순서와 같으면 답이 드러나므로 한 칸 돌린다
      if (item.order.every((s, i) => s === item.spots[i])) item.order.push(item.order.shift());
      const row = h('div', { class: 'ch-row' }, fb,
        h('button', { type: 'button', class: 'ch-reset', text: '다시', onclick: (e) => { this.reset(item); e.currentTarget.blur(); } }));
      art.after(pool, row);
      this.reset(item);
      this.list.push(item);
    });
    on('print-before', () => this.open());
    on('print-after', () => this.close());
    // 점검: 다 붙인 상태(이름표가 그림 위에, 가장 긴 이유)로 재고 되돌린다
    on('audit-expand', () => {
      this.open();
      for (const item of this.list) {
        item.fbSnap = [item.fb.textContent, item.fb.className];
        const why = item.spots.map((s) => s.el.dataset.why || '').reduce((a, b) => (b.length > a.length ? b : a), '');
        item.fb.textContent = `모두 맞혔다! ${why}`;
      }
    });
    on('audit-restore', () => {
      for (const item of this.list) if (item.fbSnap) [item.fb.textContent, item.fb.className] = item.fbSnap;
      this.close();
    });
  },

  reset(item) {
    item.sel = null;
    for (const s of item.spots) { s.done = false; s.el.classList.remove('is-done', 'is-hover'); }
    for (const s of item.order) {
      s.chip.classList.remove('is-done', 'is-sel', 'is-drag', 'ch-shake');
      s.chip.style.transform = '';
      item.pool.append(s.chip);
    }
    item.pool.hidden = false;
    item.fb.textContent = '';
    item.fb.className = 'ch-fb';
  },

  select(item, from) {
    if (from.chip.classList.contains('is-done')) return;
    const on = !from.chip.classList.contains('is-sel');
    for (const s of item.spots) s.chip.classList.remove('is-sel');
    from.chip.classList.toggle('is-sel', on);
    item.sel = on ? from : null;
  },

  // from의 이름표를 to 자리에 놓는다. 이름이 같은 자리가 둘이면 어느 쪽에 놓아도 맞다.
  drop(item, from, to) {
    from.chip.classList.remove('is-sel', 'is-drag');
    from.chip.style.transform = '';
    item.sel = null;
    if (to.done) return;
    if (from.key === to.key) {
      to.done = true;
      to.el.classList.add('is-done');
      to.el.append(from.chip);
      from.chip.classList.add('is-done');
      item.fb.textContent = to.el.dataset.why || '맞다.';
      item.fb.className = 'ch-fb is-ok';
      if (item.spots.every((s) => s.done)) this.finish(item, to);
    } else {
      item.fb.textContent = `다시 생각해 보자. ${from.el.dataset.hint || ''}`.trim();
      item.fb.className = 'ch-fb is-bad';
      shake(from.chip);
    }
  },

  // 다 맞히면 같은 장에서 이 부품 뒤의 첫 단계를 연다(조금 뒤에).
  finish(item, last) {
    item.fb.textContent = `모두 맞혔다! ${last.el.dataset.why || ''}`.trim();
    item.pool.hidden = true;
    const next = item.slide && qsa('.step', item.slide).find((s) => item.fig.compareDocumentPosition(s) & Node.DOCUMENT_POSITION_FOLLOWING && !item.fig.contains(s));
    if (next) setTimeout(() => Nav.revealTo(next), 600);
  },

  // 화면 좌표에서 가장 가까운 빈 자리(LABEL_SNAP 안)
  spotAt(item, x, y) {
    let best = null;
    let near = LABEL_SNAP * Stage.scaleAt(item.fig);
    for (const s of item.spots) {
      if (s.done) continue;
      const r = s.el.getBoundingClientRect();
      const d = Math.hypot(x - r.left, y - r.top);
      if (d < near) { best = s; near = d; }
    }
    return best;
  },

  bindDrag(item, from) {
    const chip = from.chip;
    let d = null;
    chip.addEventListener('pointerdown', (e) => {
      if (chip.classList.contains('is-done') || !e.isPrimary || (e.pointerType === 'mouse' && e.button !== 0)) return;
      e.preventDefault();
      d = { x: e.clientX, y: e.clientY, moved: false, id: e.pointerId };
      try { chip.setPointerCapture(e.pointerId); } catch (err) { /* 합성 이벤트 */ }
    });
    chip.addEventListener('pointermove', (e) => {
      if (!d || e.pointerId !== d.id) return;
      const k = Stage.scaleAt(chip);   // 줄여 보인 장(Fit)에서도 카드가 손가락을 따라오게
      const dx = (e.clientX - d.x) / k;
      const dy = (e.clientY - d.y) / k;
      if (!d.moved && Math.hypot(dx, dy) < DRAG_PX) return;
      d.moved = true;
      chip.classList.add('is-drag');
      chip.style.transform = `translate(${dx}px, ${dy}px)`;
      const to = this.spotAt(item, e.clientX, e.clientY);
      for (const s of item.spots) s.el.classList.toggle('is-hover', s === to);
    });
    const end = (e, cancel) => {
      if (!d || e.pointerId !== d.id) return;
      const moved = d.moved;
      d = null;
      for (const s of item.spots) s.el.classList.remove('is-hover');
      if (!moved) { chip.classList.remove('is-drag'); if (!cancel) this.select(item, from); return; }
      const to = cancel ? null : this.spotAt(item, e.clientX, e.clientY);
      if (to) this.drop(item, from, to);
      else { chip.style.transform = ''; chip.classList.remove('is-drag'); }
    };
    chip.addEventListener('pointerup', (e) => end(e, false));
    chip.addEventListener('pointercancel', (e) => end(e, true));
  },

  // 인쇄·점검: 이름표를 모두 제자리에 붙였다가 되돌린다.
  open() {
    this.snap = [];
    for (const item of this.list) {
      this.snap.push({ item, poolHidden: item.pool.hidden,
        places: item.spots.map((s) => [s, s.chip.parentNode, s.chip.nextSibling, s.chip.className, s.done]) });
      for (const s of item.spots) {
        s.el.append(s.chip);
        s.el.classList.add('is-done');
        s.chip.classList.add('is-done');
      }
      item.pool.hidden = true;
    }
  },

  close() {
    for (const { item, places, poolHidden } of (this.snap || []).reverse()) {
      for (const [s, parent, next, cls, done] of places.slice().reverse()) {
        parent.insertBefore(s.chip, next && next.parentNode === parent ? next : null);
        s.chip.className = cls;
        s.el.classList.toggle('is-done', done);
      }
      item.pool.hidden = poolHidden;
    }
    this.snap = null;
  },
};

/* ---- 71-media.js ---- */
// 영상 카드와 링크 카드. 누르기 전에는 바깥 서버에 아무 요청도 보내지 않는다.
// 영상: <div class="video" data-youtube="주소 또는 영상 ID" data-title="제목" data-start="1:20" data-end="3:05"></div>
// 링크: <a class="link-card" href="https://…">제목<small>설명</small></a>
const Media = {
  videos: [],

  // 'https://youtu.be/ID?t=80', '…/watch?v=ID', '…/embed/ID', '…/shorts/ID', 'ID' → { id, start }. 못 읽으면 null.
  parse(raw) {
    const s = String(raw || '').trim();
    if (/^[\w-]{11}$/.test(s)) return { id: s, start: 0 };
    const m = /(?:youtu\.be\/|youtube(?:-nocookie)?\.com\/(?:watch\?(?:[^#]*&)?v=|embed\/|shorts\/|live\/))([\w-]{11})(?![\w-])/.exec(s);
    if (!m) return null;
    const t = /[?&#](?:t|start)=([\dhms:]+)/.exec(s);
    return { id: m[1], start: t ? this.sec(t[1]) : 0 };
  },

  // '80', '1:20', '1:02:03', '1m20s' → 초. 못 읽으면 0.
  sec(v) {
    const s = String(v == null ? '' : v).trim();
    if (/^\d+(:\d{1,2}){0,2}$/.test(s)) return s.split(':').reduce((a, x) => a * 60 + Number(x), 0);
    const m = /^(?:(\d+)h)?(?:(\d+)m)?(?:(\d+)s)?$/.exec(s);
    return m && s ? Number(m[1] || 0) * 3600 + Number(m[2] || 0) * 60 + Number(m[3] || 0) : 0;
  },

  // 80 → '1:20'
  clock(sec) { return `${Math.floor(sec / 60)}:${String(sec % 60).padStart(2, '0')}`; },

  // 끼워 넣은 영상 주소. 쿠키 없는 주소를 쓴다.
  src(item) {
    const q = [`autoplay=1`, `rel=0`, `playsinline=1`];
    if (item.start) q.push(`start=${item.start}`);
    if (item.end > item.start) q.push(`end=${item.end}`);
    return `https://www.youtube-nocookie.com/embed/${item.id}?${q.join('&')}`;
  },

  // 더블클릭으로 연 파일(file://)에서는 유튜브가 끼워 넣은 영상을 막는다(오류 153). 그때는 새 탭으로 연다.
  embedOk() { return /^https?:$/.test(location.protocol); },

  init() {
    this.videos = [];
    for (const box of qsa('.video[data-youtube]', Stage.deck)) {
      const v = this.parse(box.dataset.youtube);
      if (!v) continue;
      const slide = box.closest('section.slide');
      const start = box.dataset.start != null ? this.sec(box.dataset.start) : v.start;
      const end = this.sec(box.dataset.end);
      const title = box.dataset.title || '영상';
      const range = end > start ? `${this.clock(start)}~${this.clock(end)}` : start ? `${this.clock(start)}부터` : '';
      const item = { box, slide, id: v.id, start, end, title, frame: null,
        watch: `https://www.youtube.com/watch?v=${v.id}${start ? `&t=${start}s` : ''}` };
      item.note = h('p', { class: 'ch-video-note', 'aria-live': 'polite' });
      item.play = h('button', { type: 'button', class: 'ch-video-play', onclick: (e) => { this.play(item); e.currentTarget.blur(); } },
        h('i', { class: 'ch-video-tri', 'aria-hidden': 'true' }),
        h('span', { class: 'ch-video-title', text: title }),
        h('small', { text: ['유튜브', range].filter(Boolean).join(' · ') }),
        h('small', { class: 'ch-video-url', text: `youtu.be/${v.id}` }));
      box.setAttribute('data-no-ink', '');   // 펜을 든 채로도 영상 단추가 눌리게
      box.replaceChildren(item.play, item.note);
      this.videos.push(item);
    }
    for (const a of qsa('a.link-card[href]', Stage.deck)) {
      if (!/^https?:\/\//i.test(a.getAttribute('href'))) continue;
      a.target = '_blank';
      a.rel = 'noopener noreferrer';
      let host = '';
      try { host = new URL(a.href).host.replace(/^www\./, ''); } catch (err) { /* 주소 모양이 아니면 비워 둔다 */ }
      const body = h('span', { class: 'ch-link-body' }, ...Array.from(a.childNodes), h('em', { class: 'ch-link-host', text: host }));
      a.replaceChildren(h('i', { class: 'ch-link-ico', 'aria-hidden': 'true', text: '↗' }), body);
    }
    on('show', () => { for (const item of this.videos) this.close(item); });   // 장을 넘기면 영상을 끈다
  },

  play(item) {
    if (item.frame) return;
    if (!this.embedOk()) {
      window.open(item.watch, '_blank', 'noopener');
      item.note.textContent = '새 탭에서 열었어요.';
      return;
    }
    item.frame = h('iframe', { class: 'ch-video-frame', src: this.src(item), title: item.title, allowfullscreen: true,
      allow: 'autoplay; encrypted-media; picture-in-picture; fullscreen', referrerpolicy: 'strict-origin-when-cross-origin' });
    item.box.append(item.frame);
  },

  close(item) {
    item.note.textContent = '';
    if (!item.frame) return;
    item.frame.remove();
    item.frame = null;
  },
};

/* ---- 72-play.js ---- */
// 재생: 슬라이더에 data-play를 붙이면 엔진이 시간을 흘려 준다(최솟값 → 최댓값). 계산 상자 안이든 직접 짠 그림이든 같다.
// 작성 모양: <input type="range" name="t" min="0" max="10" step="0.1" value="0" data-play="6">  (6초 동안, 비우면 6초)
//   data-loop: 끝에 닿으면 처음부터 다시. 「▶ 재생」·「한 칸」·「처음으로」 단추는 엔진이 슬라이더 바로 위에 단다.
// 값이 바뀔 때마다 input 이벤트를 보낸다(e.chPlay = 한 칸에 걸리는 ms, 계산 상자는 그 시간 안에 그림을 옮긴다).
// 「한 칸」과 「처음으로」는 사람이 슬라이더를 민 것처럼 보낸다(chPlay 없음, 계산 상자는 0.6초 동안 흘려 보낸다).
// 손으로 밀면 멈추고, 장을 넘기면 멈춘다. 움직임 끄기여도 재생은 된다(선생님이 누른 것이므로).
const PLAY_SEC = 6;

const Play = {
  list: [],

  init() {
    this.list = [];
    for (const el of qsa('input[type="range"][data-play]', Stage.deck)) {
      if (el.closest('.ch-stops')) continue;   // 단계 막대의 슬라이더는 단계 막대가 다룬다
      const sec = Number(el.dataset.play);
      const run = h('button', { type: 'button', class: 'ch-play-run', text: '▶ 재생' });
      const one = h('button', { type: 'button', class: 'ch-play-step', text: '한 칸' });
      const back = h('button', { type: 'button', class: 'ch-reset', text: '처음으로' });
      el.before(h('div', { class: 'ch-play' }, run, one, back));
      const item = { el, run, one, back, sec: Number.isFinite(sec) && sec > 0 ? clamp(sec, 1, 120) : PLAY_SEC,
        loop: el.hasAttribute('data-loop'), running: false, raf: 0, p: 0, last: 0 };
      run.addEventListener('click', (e) => { this.toggle(item); e.currentTarget.blur(); });
      one.addEventListener('click', (e) => { this.stop(item); this.step(item); e.currentTarget.blur(); });
      back.addEventListener('click', (e) => { this.stop(item); this.seek(item, 0, true, false); e.currentTarget.blur(); });   // 되감기는 손 조작처럼 흘려 보낸다
      el.addEventListener('pointerdown', () => this.stop(item));
      el.addEventListener('input', (e) => { if (e.isTrusted) this.stop(item); this.mark(item); });
      el.addEventListener('change', () => this.mark(item));
      this.list.push(item);
      this.mark(item);
    }
    on('hide', (slide) => { for (const item of this.list) if (slide.contains(item.el)) this.stop(item); });
  },

  range(item) {
    const lo = Number(item.el.min || 0);
    const hi = Number(item.el.max || 100);
    const st = item.el.step === 'any' ? 0 : Number(item.el.step || 1);
    return { lo, hi, st };
  },

  // 0~1 자리로 옮긴다. 값이 바뀌었으면 input(끝이면 change도)을 보낸다. timed가 false면 재생 시간(chPlay)을 붙이지 않는다.
  seek(item, p, end, timed = true) {
    const { lo, hi, st } = this.range(item);
    item.p = clamp(p, 0, 1);
    const before = item.el.value;
    item.el.value = String(lo + (hi - lo) * item.p);   // 브라우저가 step 칸에 맞춘다
    if (item.el.value === before) return;
    const steps = st > 0 && hi > lo ? (hi - lo) / st : 0;
    const ms = steps ? (item.sec * 1000) / steps : 0;
    const send = (type) => { const ev = new Event(type, { bubbles: true }); if (timed) ev.chPlay = ms; item.el.dispatchEvent(ev); };
    send('input');
    if (end) send('change');
  },

  // 「한 칸」: step만큼 나아간다(step이 any면 범위의 20분의 1). 끝에서는 data-loop일 때만 처음으로 돌아간다.
  step(item) {
    const { lo, hi, st } = this.range(item);
    if (!(hi > lo)) return;
    const v = Number(item.el.value);
    if (v >= hi) { if (item.loop) this.seek(item, 0, true, false); return; }
    this.seek(item, (Math.min(hi, v + (st > 0 ? st : (hi - lo) / 20)) - lo) / (hi - lo), true, false);
  },

  // 끝에 닿으면 「한 칸」을 잠근다(되풀이하는 슬라이더는 처음으로 돌아가므로 잠그지 않는다)
  mark(item) {
    item.one.disabled = !item.loop && Number(item.el.value) >= Number(item.el.max || 100);
  },

  start(item) {
    if (item.running) return;
    const { lo, hi } = this.range(item);
    item.p = hi > lo ? clamp((Number(item.el.value) - lo) / (hi - lo), 0, 1) : 0;
    if (item.p >= 1) this.seek(item, 0);   // 끝에 있으면 처음부터
    item.running = true;
    item.run.textContent = '❚❚ 멈춤';
    item.last = performance.now();
    const tick = (now) => {
      if (!item.running) return;
      const dt = Math.min(0.1, Math.max(0, now - item.last) / 1000);
      item.last = now;
      let p = item.p + dt / item.sec;
      if (p >= 1 && !item.loop) { this.seek(item, 1, true); this.stop(item); return; }
      if (p >= 1) p -= 1;
      this.seek(item, p);
      item.raf = requestAnimationFrame(tick);
    };
    item.raf = requestAnimationFrame(tick);
  },

  stop(item) {
    if (!item.running) return;
    item.running = false;
    cancelAnimationFrame(item.raf);
    item.run.textContent = '▶ 재생';
  },

  toggle(item) { if (item.running) this.stop(item); else this.start(item); },
};

/* ---- 99-boot.js ---- */
// 시작 순서. 엔진이 두 번 포함돼도 한 번만 실행한다.
let readyResolve;
Exploragram.ready = new Promise((resolve) => { readyResolve = resolve; });

async function start() {
  await EditPlus.restore();   // 장 관리로 다시 연 경우: 맡겨 둔 문서로 바꾼다(편집 번호를 붙이기 전)
  Editor.tag();       // 원본 보관 전: 화면과 원본에 같은 편집 번호를 붙인다
  Source.capture();   // 엔진이 DOM을 바꾸기 전의 원본(저장할 때 쓴다)
  Stage.init();
  await Compat.loosen();   // 옛 브라우저: 버려진 :where()·:is() 규칙을 풀어 넣는다. 장 모양을 재는 일보다 먼저
  Compat.init();    // 줄이기(Fit)·점검이 재기 전: 옛 브라우저에서 편집으로 옮긴 자리를 맞춘다
  MathTex.init();   // 어절 보정보다 먼저: $…$ 자리를 잡는다
  Parts.init();   // Nav보다 먼저: 정답 상자 내용을 단계로 묶는다
  Panels.init();   // Nav보다 먼저: 첫 show 이벤트로 목차 현재 위치를 표시
  Nav.init();
  KeepWords.apply(Stage.deck);   // 목차 제목을 뽑은 뒤 어절을 감싼다
  Anim.init();     // 어절 보정 뒤: 세어 올리기 숫자를 글자로 다시 쓴다
  Store.persist = document.documentElement.dataset.save !== 'off';   // 누구나 여는 사이트가 방문자 기기에 남기지 않게
  await Store.init();
  await Session.init();
  Paper.init();    // Ink보다 먼저: 두 손가락 확대를 판서보다 먼저 가로챈다
  Ink.init();      // Session.doc이 있어야 한다
  await Toolbar.init();
  Board.init();    // 툴바 자리(slots.board)에 버튼을 넣는다
  Paper.initBar(); // 아래 옮기기·확대 단추줄, 「더보기」의 확대 단추
  await Settings.init();
  Editor.init();   // 툴바(slots.misc)에 편집 단추를 넣는다
  Print.init();
  // 수식이 있으면 그려질 때까지(최대 5초) 기다린다. 그래야 ready 뒤 점검이 그린 수식을 잰다.
  await Promise.race([MathTex.ready, new Promise((r) => setTimeout(r, 5000))]);
  Fit.init();      // 부품·수식이 다 그려진 뒤: 넘친 장을 줄여 보인다
  Audit.init();    // ?audit도 모든 준비가 끝난 다음 실행한다
  EditPlus.resume();   // 장 관리로 다시 열었으면 편집 모드와 그 장으로
}

function boot() {
  if (window.Exploragram && window.Exploragram !== Exploragram) return;
  window.Exploragram = Exploragram;
  Exploragram.go = (n) => Nav.go(n);
  Exploragram.next = () => Nav.next();
  Exploragram.prev = () => Nav.prev();
  Exploragram.audit = () => Audit.run();
  Exploragram._internal = { on, emit, Stage, Fit, Paper, Compat, Nav, Steps, Panels, Ask, InkGeom, InkModel, Store, Session, Tools, Ink, Toolbar, icon, Board, Settings, KeepWords, Print, Audit, Parts, TocSlide, Answer, Blank, Zoom, Expr, Stepper, MapReveal, Yearline, Sort, Quiz, Short, Order, Calc, Plot, Zip, Pptx, Source, PptFill, Timer, PopTimer, Chime, Picker, Score, Checklist, Hotspots, Poll, Labeling, Media, Anim, MathTex, Particles, Play, Editor, EditPlus };
  start().then(() => readyResolve(Exploragram), (err) => {
    console.error('[exploragram]', err);
    readyResolve(Exploragram);
  });
}

if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', boot);
else boot();

})();
