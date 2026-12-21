import { launch } from './browser.mjs'; import { pathToFileURL } from 'url'; import { resolve } from 'path';
const file = process.argv[2];
const b = await launch();
const ctx = await b.newContext({ viewport: { width: 1280, height: 720 }, deviceScaleFactor: 1.5, hasTouch: true, userAgent: 'Mozilla/5.0 (Linux; Android 11; T982) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/95.0 Safari/537.36' });
const p = await ctx.newPage();
await p.goto(pathToFileURL(resolve(file)).href);
await p.waitForFunction(() => window.Exploragram && window.Exploragram._internal); await p.evaluate(() => window.Exploragram.ready); await p.waitForTimeout(500);
await p.evaluate(() => {
  const deck = document.querySelector('.ch-deck') || document.body;
  window.__touch = (type, id, x, y) => { const t = document.elementFromPoint(x, y) || deck; t.dispatchEvent(new PointerEvent(type, { bubbles: true, cancelable: true, composed: true, pointerId: id, pointerType: 'touch', isPrimary: true, clientX: x, clientY: y, width: 8, height: 8, pressure: type === 'pointerup' ? 0 : 0.5, buttons: type === 'pointerup' ? 0 : 1 })); };
  window.__swipe = (id, x0, y0, x1, y1, up = true) => { __touch('pointerdown', id, x0, y0); for (let i = 1; i <= 12; i++) __touch('pointermove', id, x0 + (x1 - x0) * i / 12, y0 + (y1 - y0) * i / 12); if (up) __touch('pointerup', id, x1, y1); };
  window.__n = () => window.Exploragram._internal.Ink.page.length;
  window.__tool = (t) => window.Exploragram._internal.Tools.set(t);
});
const E = (f, a) => p.evaluate(f, a);
const undoBtn = async () => { await p.locator('.ch-tb-btn[data-name="undo"]').first().tap().catch(async () => { await E(() => window.Exploragram._internal.Ink.undo()); }); await p.waitForTimeout(150); };
const lines = async (base) => { await E(() => __tool('pen')); for (let k = 0; k < 3; k++) { await E(([id, y]) => __swipe(id, 300, y, 900, y), [base + k, 250 + k * 80]); await p.waitForTimeout(60); } };
let id = 100; const res = [];
// A. 보통: 지우고 되돌리기
await lines(id); id += 10;
const a0 = await E(() => __n());
await E(() => __tool('eraser')); await E((i) => __swipe(i, 600, 200, 600, 450), id++); await p.waitForTimeout(100);
const a1 = await E(() => __n()); await undoBtn(); const a2 = await E(() => __n());
res.push(['A 보통 지우기→되돌리기', a0, a1, a2, a2 === a0 && a1 < a0]);
await E(() => window.Exploragram._internal.Ink.clear()); 
// B. 뗌 신호를 빠뜨린 지우기 → 되돌리기
await lines(id); id += 10;
const b0 = await E(() => __n());
await E(() => __tool('eraser')); await E((i) => __swipe(i, 600, 200, 600, 450, false), id++); await p.waitForTimeout(100);
const b1 = await E(() => __n()); await undoBtn(); const b2 = await E(() => __n()); await undoBtn(); const b3 = await E(() => __n());
res.push(['B 뗌 빠진 지우기→되돌리기 두 번', b0, b1, b2, b3, b2 === b0 && b3 === b0 - 1]);
await E(() => window.Exploragram._internal.Ink.clear());
// C. 뗌 빠진 지우기 → 다음 손가락으로 쓰기 → 되돌리기 두 번
await lines(id); id += 10;
const c0 = await E(() => __n());
await E(() => __tool('eraser')); await E((i) => __swipe(i, 600, 200, 600, 450, false), id++); await p.waitForTimeout(100);
const c1 = await E(() => __n());
await E(() => __tool('pen')); await E((i) => __swipe(i, 300, 600, 900, 600), id++); await p.waitForTimeout(100);
const c2 = await E(() => __n()); await undoBtn(); const c3 = await E(() => __n()); await undoBtn(); const c4 = await E(() => __n());
res.push(['C 뗌 빠진 지우기→쓰기→되돌리기 두 번', c0, c1, c2, c3, c4, c3 === c1 && c4 === c0]);
for (const r of res) console.log(r.at(-1) ? '✔' : '✘', r.slice(0, -1).join(' | '));
await b.close();
