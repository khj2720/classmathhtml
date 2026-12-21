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
