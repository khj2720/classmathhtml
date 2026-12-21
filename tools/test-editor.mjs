#!/usr/bin/env node
// 편집 모드 더하기 검사: 서식, 도형, 표, 순서, 묶기, 장 관리. 고친 뒤 되돌리기와 저장 문서(PptFill.buildDoc) 반영을 본다.
//   node tools/test-editor.mjs out/X.html   (표가 있는 장이 하나 이상 있어야 표 검사를 한다)
import { launch } from './browser.mjs';
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';

const file = process.argv[2];
if (!file) { console.error('쓰는 법: node tools/test-editor.mjs out/수업.html'); process.exit(1); }
let fails = 0;
const ok = (c, what, d = '') => { if (!c) fails++; console.log(`  ${c ? '✔' : '✘'} ${what}${d ? ` — ${d}` : ''}`); };

const browser = await launch();
const page = await browser.newPage({ viewport: { width: 1600, height: 900 } });
const errors = [];
page.on('pageerror', (e) => errors.push(e.message));
page.on('dialog', (d) => d.accept());
const ready = async () => {
  await page.waitForFunction(() => window.Exploragram && window.Exploragram._internal);
  await page.evaluate(() => window.Exploragram.ready);
  await page.waitForTimeout(300);
};
await page.goto(pathToFileURL(resolve(file)).href);
await ready();
const E = (fn, arg) => page.evaluate(fn, arg);
// 저장될 문서(번호 지운 것)
const saved = () => E(() => { const I = window.Exploragram._internal; return I.PptFill.serialize(I.PptFill.buildDoc()); });

await E(() => { const I = window.Exploragram._internal; I.Editor.toggle(true); I.Nav.go(0); });
console.log('\n[글자 서식]');
const fmt = await E(() => {
  const { Editor } = window.Exploragram._internal;
  const p = [...document.querySelectorAll('.slide.is-active p')].find((x) => Editor.selectable(x) && Editor.inlineOk(x) && x.textContent.trim().length > 6);
  if (!p) return { skip: true };
  Editor.startText(p);
  const bar = !document.querySelector('.ch-ed-fmt').hidden;
  const tn = [...p.childNodes].concat([...p.querySelectorAll('*')].flatMap((x) => [...x.childNodes])).find((n) => n.nodeType === 3 && n.nodeValue.trim().length > 3 && !n.parentElement.closest('.ch-math'));
  const r = document.createRange();
  r.setStart(tn, 0); r.setEnd(tn, Math.min(3, tn.nodeValue.length));
  const s = getSelection(); s.removeAllRanges(); s.addRange(r);
  window.Exploragram._internal.EditPlus.format('italic');
  Editor.finishText();
  const id = p.dataset.eid;
  const m = Editor.src(id);
  return { bar, live: !!p.querySelector('i'), model: !!m.querySelector('i[data-eid]'), again: Editor.inlineOk(p) };
});
if (fmt.skip) console.log('  - 고칠 문단이 없어 건너뜀');
else {
  ok(fmt.bar, '글 고치는 중 서식 띠가 보임');
  ok(fmt.live && fmt.model, '기울임이 화면·원본 문서에 들어감');
  ok(fmt.again, '서식을 넣은 글도 다시 바로 고칠 수 있음');
  ok((await saved()).includes('<i>'), '저장 문서에 <i> 반영');
  await E(() => window.Exploragram._internal.Editor.history(false));
}

console.log('\n[도형]');
const sh = await E(() => {
  const { Editor, EditPlus } = window.Exploragram._internal;
  const before = document.querySelectorAll('.slide.is-active svg.ch-shape').length;
  EditPlus.addShape('arrow');
  const svg = document.querySelector('.slide.is-active svg.ch-shape:last-of-type');
  const r = svg.getBoundingClientRect();
  const sel = Editor.sel === svg;
  // 선 색 바꾸기
  const line = svg.querySelector('line');
  Editor.commit(Editor.styleOps(line, { stroke: '#ff0000' }));
  const color = getComputedStyle(line).stroke;
  // 속의 선을 눌러도 도형 전체가 골라지는지
  const picked = Editor.pick(line) === svg;
  return { before, after: document.querySelectorAll('.slide.is-active svg.ch-shape').length, w: Math.round(r.width), sel, color, picked };
});
ok(sh.after === sh.before + 1 && sh.w > 50, '화살표 도형 넣기', `너비 ${sh.w}px`);
ok(sh.sel && sh.picked, '넣은 도형이 골라지고, 속 선을 눌러도 도형 전체가 골라짐');
ok(sh.color === 'rgb(255, 0, 0)', '선 색 바꾸기', sh.color);
ok((await saved()).includes('class="ch-shape"'), '저장 문서에 도형 반영');
await E(() => { const { Editor } = window.Exploragram._internal; Editor.history(false); Editor.history(false); });
const shUndo = await E(() => document.querySelectorAll('.slide.is-active svg.ch-shape').length);
ok(shUndo === sh.before, '되돌리기로 도형 없어짐');

console.log('\n[순서 · 묶기]');
const grp = await E(() => {
  const { Editor, EditPlus } = window.Exploragram._internal;
  EditPlus.addShape('rect');
  const a = Editor.sel;
  EditPlus.addShape('ellipse');
  const b = Editor.sel;
  Editor.setSels([a, b]);
  EditPlus.order('front');
  const za = getComputedStyle(a).zIndex;
  const ra = a.getBoundingClientRect();
  EditPlus.group();
  const g = Editor.sel;
  const ra2 = a.getBoundingClientRect();
  const grouped = g && g.classList.contains('ch-group') && g.contains(a) && g.contains(b);
  const stay = Math.abs(ra.left - ra2.left) < 1.5 && Math.abs(ra.top - ra2.top) < 1.5;
  Editor.select(null);
  const picksGroup = Editor.pick(a) === g;   // 처음 누르면 묶음
  Editor.select(g);
  const drills = Editor.pick(a) === a;        // 묶음을 고른 뒤 다시 누르면 안쪽
  Editor.select(g);
  EditPlus.ungroup(g);
  const ra3 = a.getBoundingClientRect();
  const back = !a.closest('.ch-group') && Math.abs(ra.left - ra3.left) < 1.5 && Math.abs(ra.top - ra3.top) < 1.5;
  Editor.history(false);   // 풀기 되돌리기 → 다시 묶음
  const regroup = !!a.closest('.ch-group');
  Editor.history(false);   // 묶기 되돌리기
  const ungrouped = !a.closest('.ch-group') && a.parentElement === b.parentElement;
  for (let i = 0; i < 3; i++) Editor.history(false);   // 순서·도형 둘 되돌리기
  return { za, grouped, stay, picksGroup, drills, back, regroup, ungrouped, left: document.querySelectorAll('.slide.is-active svg.ch-shape').length };
});
ok(Number(grp.za) >= 1, '맨 앞으로(z-index)', grp.za);
ok(grp.grouped && grp.stay, '묶기: 둘이 한 묶음, 자리 그대로');
ok(grp.picksGroup && grp.drills, '묶음 안을 처음 누르면 묶음, 다시 누르면 안쪽');
ok(grp.back, '묶음 풀기: 자리 그대로');
ok(grp.regroup && grp.ungrouped, '묶기·풀기 되돌리기');
ok(grp.left === shUndo, '모두 되돌려 처음 상태', `도형 ${grp.left}`);

console.log('\n[표]');
const tableSlide = await E(() => window.Exploragram._internal.Stage.slides.findIndex((s) => s.querySelector('table td')));
if (tableSlide < 0) console.log('  - 표가 있는 장이 없어 건너뜀');
else {
  const t = await E((k) => {
    const { Editor, EditPlus, Nav } = window.Exploragram._internal;
    Nav.go(k);
    const table = document.querySelector('.slide.is-active table');
    const dims = () => { const L = EditPlus.layout(Editor.src(table.dataset.eid)); return [L.rows.length, L.cols]; };
    const td = table.querySelector('td');
    const d0 = dims();
    Editor.select(td);
    EditPlus.table(td, 'rowBelow');
    const d1 = dims();
    const td2 = document.querySelector('.slide.is-active table td');
    EditPlus.table(td2, 'colRight');
    const d2 = dims();
    const c = document.querySelector('.slide.is-active table td');
    EditPlus.table(c, 'mergeRight');
    const merged = Editor.src(c.dataset.eid).getAttribute('colspan');
    EditPlus.table(document.querySelector(`.slide.is-active [data-eid="${c.dataset.eid}"]`), 'split');
    const split = Editor.src(c.dataset.eid).getAttribute('colspan');
    const d3 = dims();
    EditPlus.table(document.querySelector('.slide.is-active table td'), 'colDel');
    EditPlus.table(document.querySelector('.slide.is-active table td'), 'rowDel');
    const d4 = dims();
    Editor.select(document.querySelector('.slide.is-active table td'));
    const panel = [...document.querySelectorAll('.ch-ed-plus > span')].map((x) => x.textContent).join(',') === '표,순서 · 묶기';
    for (let i = 0; i < 6; i++) Editor.history(false);
    return { d0, d1, d2, merged, split, d3, d4, d5: dims(), panel };
  }, tableSlide);
  ok(t.d1[0] === t.d0[0] + 1, '아래에 줄 넣기', `${t.d0} → ${t.d1}`);
  ok(t.d2[1] === t.d1[1] + 1, '오른쪽에 열 넣기', `${t.d1} → ${t.d2}`);
  ok(t.merged === '2' && t.split === null && t.d3.join() === t.d2.join(), '칸 합치기·나누기', `colspan ${t.merged} → ${t.split}`);
  ok(t.d4[0] === t.d0[0] && t.d4[1] === t.d0[1], '열·줄 지우기', `${t.d4}`);
  ok(t.d5.join() === t.d0.join(), '표 고치기 되돌리기', `${t.d5}`);
  ok(t.panel, '오른쪽 창에 표·순서 단추');
}

console.log('\n[장 관리 · 다시 열기]');
const n0 = await E(() => window.Exploragram._internal.Stage.slides.length);
const t0 = await E(() => window.Exploragram._internal.Stage.slides.map((s) => s.dataset.title || '').join('|'));
// 다시 불러오기는 저장(IndexedDB) 뒤에 비동기로 일어난다: 새 load를 기다린다
await Promise.all([page.waitForEvent('load'), E(() => { const { EditPlus, Editor, Nav } = window.Exploragram._internal; Nav.go(0); EditPlus.toggleSlides(Editor, true); EditPlus.addSlide(Editor, false); })]);
await ready();
const a1 = await E(() => { const I = window.Exploragram._internal; return { n: I.Stage.slides.length, cur: I.Nav.state.slide, on: I.Editor.on, title: I.Stage.slides[1].dataset.title, panel: !document.querySelector('.ch-ed-slides').hidden, dirty: I.PptFill.dirty }; });
ok(a1.n === n0 + 1 && a1.cur === 1 && a1.title === '새 장', '새 장 넣기(다시 연 뒤 그 장)', `장 ${n0} → ${a1.n}, 지금 ${a1.cur + 1}장`);
ok(a1.on && a1.panel && a1.dirty, '다시 열어도 편집 모드·장 목록·저장 안 함 표시 유지');
// 다시 불러오기는 저장(IndexedDB) 뒤에 비동기로 일어난다: 새 load를 기다린다
await Promise.all([page.waitForEvent('load'), E(() => { const { EditPlus, Editor } = window.Exploragram._internal; EditPlus.moveSlide(Editor, 1, 1); })]);
await ready();
const a2 = await E(() => { const I = window.Exploragram._internal; return { cur: I.Nav.state.slide, title: I.Stage.slides[2].dataset.title }; });
ok(a2.cur === 2 && a2.title === '새 장', '장 순서 바꾸기', `새 장이 ${a2.cur + 1}번째`);
// 다시 불러오기는 저장(IndexedDB) 뒤에 비동기로 일어난다: 새 load를 기다린다
await Promise.all([page.waitForEvent('load'), E(() => { const { EditPlus, Editor } = window.Exploragram._internal; EditPlus.slideSize(Editor, 'w2'); })]);
await ready();
const a3 = await E(() => { const s = window.Exploragram._internal.Stage.slides[2]; return { size: s.dataset.size, w: Math.round(s.getBoundingClientRect().width / window.Exploragram._internal.Stage.scale) }; });
ok(a3.size === 'w2' && a3.w > 2000, '장 크기 가로 2화면', `${a3.size}, 너비 ${a3.w}px`);
// 다시 불러오기는 저장(IndexedDB) 뒤에 비동기로 일어난다: 새 load를 기다린다
await Promise.all([page.waitForEvent('load'), E(() => { const { EditPlus, Editor } = window.Exploragram._internal; EditPlus.deleteSlide(Editor); })]);
await ready();
const t1 = await E(() => window.Exploragram._internal.Stage.slides.map((s) => s.dataset.title || '').join('|'));
ok(t1 === t0, '장 지우기 → 처음과 같은 장들');
ok(await E(async () => { const I = window.Exploragram._internal; return new DOMParser().parseFromString(I.PptFill.serialize(I.PptFill.buildDoc()), 'text/html').querySelectorAll('body section.slide').length; }) === n0, '저장 문서의 장 수가 맞음');
ok(!errors.length, '오류 없음', errors.slice(0, 3).join(' | '));
await browser.close();
console.log(fails ? `\n✘ ${fails}개 실패` : '\n✔ 모두 통과');
process.exit(fails ? 1 : 0);
