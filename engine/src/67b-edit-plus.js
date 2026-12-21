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
