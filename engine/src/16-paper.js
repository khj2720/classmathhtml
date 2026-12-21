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
