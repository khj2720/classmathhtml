#!/usr/bin/env node
// 전자칠판 조건 검사. 편집용 수업(out/X.html)과 칠판용(out/X-칠판용.html)을 세 환경에서 연다.
//   node tools/verify.mjs out/X.html [--board out/X-칠판용.html] [--shots 폴더]
// 환경: 1280×720 배율 1.5(컴퓨터), 1920×1080 배율 2(컴퓨터), 안드로이드 칠판(1280×720 배율 3, Android userAgent, 터치)
// 검사: 툴바 한 줄·높이 70px 이하 / 판서 캔버스 가로(컴퓨터 2560, 안드로이드 1920 이하) / 리모컨 키(PageDown·MediaTrackNext,
//       F5 새로고침 막기, 「.」 검은 화면) / 손바닥(넓은 터치 무시, pointerup이 빠져도 다음 손가락은 펜) /
//       칠판용(window.katex 없음, 수식 수 같음, 화면 같음, 콘솔 오류 없음)
import { launch } from './browser.mjs';
import { resolve, join, basename } from 'node:path';
import { pathToFileURL } from 'node:url';
import { mkdir, writeFile } from 'node:fs/promises';

const ANDROID_UA = 'Mozilla/5.0 (Linux; Android 11; T982 Build/RP1A) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36';
const PROFILES = [
  { name: '컴퓨터 1280×720 ×1.5', viewport: { width: 1280, height: 720 }, deviceScaleFactor: 1.5, cap: 2560, lite: false },
  { name: '컴퓨터 1920×1080 ×2', viewport: { width: 1920, height: 1080 }, deviceScaleFactor: 2, cap: 2560, lite: false },
  { name: '안드로이드 칠판 1280×720 ×3', viewport: { width: 1280, height: 720 }, deviceScaleFactor: 3, userAgent: ANDROID_UA, hasTouch: true, isMobile: false, cap: 1920, lite: true },
];

const args = process.argv.slice(2);
const opt = (k) => { const i = args.indexOf(k); return i >= 0 ? args.splice(i, 2)[1] : null; };
const shots = opt('--shots');
let boardFile = opt('--board');
const file = args[0];
if (!file) { console.error('쓰는 법: node tools/verify.mjs out/수업.html [--board out/수업-칠판용.html] [--shots 폴더]'); process.exit(1); }
if (!boardFile) boardFile = file.replace(/(\.html?)$/i, '-칠판용$1');

let fails = 0;
const ok = (cond, what, detail = '') => {
  if (!cond) fails++;
  console.log(`  ${cond ? '✔' : '✘'} ${what}${detail ? ` — ${detail}` : ''}`);
};

async function open(browser, prof, path) {
  const ctx = await browser.newContext({ viewport: prof.viewport, deviceScaleFactor: prof.deviceScaleFactor, userAgent: prof.userAgent, hasTouch: !!prof.hasTouch, isMobile: !!prof.isMobile });
  const page = await ctx.newPage();
  const errors = [];
  page.on('pageerror', (e) => errors.push(`pageerror: ${e.message}`));
  page.on('console', (m) => { if (m.type() === 'error') errors.push(`console: ${m.text()}`); });
  await page.goto(pathToFileURL(resolve(path)).href);
  await page.waitForFunction(() => window.Exploragram && window.Exploragram._internal, null, { timeout: 30000 });
  await page.evaluate(() => window.Exploragram.ready);
  await page.waitForTimeout(300);
  return { ctx, page, errors };
}

// 넓은 터치·손가락 터치를 합성 PointerEvent로(Playwright 터치는 닿은 크기를 줄 수 없다)
const touchJs = () => {
  window.__touch = (type, id, x, y, size, primary = true) => {
    const t = document.elementFromPoint(x, y) || document.body;
    t.dispatchEvent(new PointerEvent(type, { bubbles: true, cancelable: true, composed: true, pointerId: id, pointerType: 'touch', isPrimary: primary, clientX: x, clientY: y, width: size, height: size, pressure: type === 'pointerup' ? 0 : 0.5, buttons: type === 'pointerup' ? 0 : 1 }));
  };
  window.__swipe = (id, x0, y0, x1, y1, size, up = true) => {
    window.__touch('pointerdown', id, x0, y0, size);
    for (let i = 1; i <= 12; i++) window.__touch('pointermove', id, x0 + ((x1 - x0) * i) / 12, y0 + ((y1 - y0) * i) / 12, size);
    if (up) window.__touch('pointerup', id, x1, y1, size);
  };
  window.__strokes = () => { const p = window.Exploragram._internal.Ink.page; return Array.isArray(p) ? p.length : -1; };
};

async function checkEdit(browser, prof) {
  const { ctx, page, errors } = await open(browser, prof, file);
  const r = await page.evaluate(() => {
    const I = window.Exploragram._internal;
    const tb = document.querySelector('.ch-toolbar[data-dock="bottom"]');
    const tr = tb ? tb.getBoundingClientRect() : null;
    const btns = tb ? [...tb.querySelectorAll('.ch-tb-btn')].filter((b) => b.getClientRects().length) : [];
    const tops = new Set(btns.map((b) => Math.round(b.getBoundingClientRect().top / 4)));
    const cvs = [...document.querySelectorAll('canvas.ch-ink-live, .ch-ink canvas')].map((c) => c.width);
    return {
      lite: document.documentElement.classList.contains('ch-lite'), tbH: tr ? Math.round(tr.height) : -1, rows: tops.size, overflow: tb ? tb.scrollWidth > tb.clientWidth + 1 : null,
      canvas: Math.max(...cvs), motionOff: I.Settings.values.motionOff, palmErase: I.Settings.values.palmErase,
      slideAnim: getComputedStyle(document.querySelector('.slide.is-active')).animationName,
      hlBlend: getComputedStyle(document.querySelector('.ch-ink-hl')).mixBlendMode,
      laserHidden: getComputedStyle(document.querySelector('.ch-ink-laser')).visibility,
    };
  });
  ok(r.lite === prof.lite, `가벼운 모드(LITE) ${prof.lite ? '켜짐' : '꺼짐'}`, `ch-lite=${r.lite}`);
  ok(r.rows === 1 && r.tbH > 0 && (prof.viewport.width > 1500 || r.tbH <= 70), prof.viewport.width > 1500 ? '툴바 한 줄(넓은 화면은 원래 크기)' : '툴바 한 줄·높이 70px 이하', `높이 ${r.tbH}px, ${r.rows}줄${r.overflow ? ', 가로로 넘침(밀어서 보기)' : ''}`);
  ok(r.canvas > 0 && r.canvas <= prof.cap, `판서 캔버스 가로 ${prof.cap} 이하`, `${r.canvas}px`);
  ok(r.motionOff === prof.lite, '움직임 끄기 기본값 = LITE', String(r.motionOff));
  ok(r.palmErase === false, '손바닥 지우개 기본 꺼짐');
  ok(r.slideAnim === 'none', '장 넘김 애니메이션 없음', r.slideAnim);
  ok(prof.lite ? r.hlBlend === 'normal' : r.hlBlend === 'multiply', `형광펜 합성 ${prof.lite ? 'normal' : 'multiply(컴퓨터 그대로)'}`, r.hlBlend);
  ok(r.laserHidden === 'hidden', '빈 레이저층 숨김');

  // 리모컨 키
  const slide = () => page.evaluate(() => window.Exploragram._internal.Nav.state.slide);
  await page.evaluate(() => { window.__mark = 1; });
  const s0 = await slide();
  await page.keyboard.press('PageDown');
  const s1 = await slide();
  await page.keyboard.press('MediaTrackNext');
  const s2 = await slide();
  await page.keyboard.press('MediaTrackPrevious');
  const s3 = await slide();
  ok(s1 === s0 + 1 && s2 === s1 + 1 && s3 === s1, 'PageDown·MediaTrackNext 다음 장, MediaTrackPrevious 이전 장', `${s0}→${s1}→${s2}→${s3}`);
  const f5 = await page.evaluate(() => new Promise((res) => {
    const seen = (e) => { if (e.key === 'F5') { window.removeEventListener('keydown', seen); setTimeout(() => res(e.defaultPrevented), 0); } };
    window.addEventListener('keydown', seen);
    document.body.dispatchEvent(new KeyboardEvent('keydown', { key: 'F5', code: 'F5', keyCode: 116, bubbles: true, cancelable: true }));
  }));
  await page.keyboard.press('F5').catch(() => {});
  await page.waitForTimeout(300);
  const still = await page.evaluate(() => window.__mark === 1).catch(() => false);
  ok(f5 && still, 'F5: 새로고침 막음(전체 화면 요청)', `preventDefault=${f5}, 그대로=${still}`);
  await page.evaluate(() => document.exitFullscreen && document.fullscreenElement && document.exitFullscreen()).catch(() => {});
  const mode = () => page.evaluate(() => window.Exploragram._internal.Panels.shade.dataset.mode);
  await page.keyboard.press('.');
  const m1 = await mode();
  await page.keyboard.press('.');
  const m2 = await mode();
  ok(m1 === 'black' && m2 === '', '「.」 검은 화면 켜고 끄기', `${m1}→${m2 || '(꺼짐)'}`);

  // 손바닥
  await page.evaluate(() => window.Exploragram.go(0));
  await page.evaluate(touchJs);
  const box = await page.evaluate(() => { const r = document.querySelector('.slide.is-active').getBoundingClientRect(); return { x: r.left, y: r.top, w: r.width, h: r.height }; });
  const X = (f) => box.x + box.w * f;
  const Y = (f) => box.y + box.h * f;
  await page.evaluate(() => window.Exploragram._internal.Tools.set('pen'));
  await page.evaluate(([a, b, c, d]) => window.__swipe(11, a, b, c, d, 8), [X(0.3), Y(0.55), X(0.7), Y(0.55)]);
  await page.waitForTimeout(150);
  const n1 = await page.evaluate(() => window.__strokes());
  await page.evaluate(([a, b, c, d]) => window.__swipe(12, a, b, c, d, 60), [X(0.3), Y(0.5), X(0.7), Y(0.6)]);
  await page.waitForTimeout(150);
  const n2 = await page.evaluate(() => window.__strokes());
  ok(n1 >= 1 && n2 === n1, '넓은 터치(60px)는 판서도 지우기도 안 함', `획 ${n1} → ${n2}`);
  await page.evaluate(() => { const S = window.Exploragram._internal.Settings; S.set('palmErase', true); });
  await page.waitForTimeout(100);
  // 손바닥 지우개를 켜고: 손바닥(40px)으로 닿고 pointerup을 빠뜨린 뒤 손가락으로 그린다
  await page.evaluate(([a, b, c, d]) => window.__swipe(21, a, b, c, d, 40, false), [X(0.1), Y(0.2), X(0.15), Y(0.25)]);
  await page.evaluate(([a, b, c, d]) => window.__swipe(22, a, b, c, d, 8), [X(0.3), Y(0.75), X(0.7), Y(0.75)]);
  await page.waitForTimeout(150);
  const n3 = await page.evaluate(() => window.__strokes());
  ok(n3 === n2 + 1, 'pointerup이 빠져도 다음 손가락 터치는 펜', `획 ${n2} → ${n3}`);
  await page.evaluate(() => { window.Exploragram._internal.Settings.set('palmErase', false); });
  ok(!errors.length, '콘솔 오류 없음', errors.slice(0, 3).join(' | '));
  await ctx.close();
}

async function checkBoard(browser, prof) {
  const a = await open(browser, prof, file);
  const b = await open(browser, prof, boardFile);
  await a.page.waitForFunction(() => !!window.katex, null, { timeout: 30000 });
  const ra = await a.page.evaluate(() => ({ n: document.querySelectorAll('.ch-math').length, raw: document.querySelectorAll('.ch-math-raw').length }));
  const rb = await b.page.evaluate(() => ({
    n: document.querySelectorAll('.ch-math').length, raw: document.querySelectorAll('.ch-math-raw').length, katex: typeof window.katex,
    lite: document.documentElement.classList.contains('ch-lite'), edit: !!document.querySelector('.ch-tb-btn[data-name="edit"]'),
  }));
  ok(rb.katex === 'undefined', '칠판용: window.katex 없음');
  ok(rb.n === ra.n && rb.raw === 0, '칠판용: 수식 수가 원본과 같고 깨진 수식 없음', `원본 ${ra.n}, 칠판용 ${rb.n}, 깨짐 ${rb.raw}`);
  ok(rb.lite, '칠판용: 가벼운 모드');
  ok(!rb.edit, '칠판용: 편집 단추 없음');
  // 장마다 비교: 수식 자리(2px 안: 칠판용은 숨은 MathML이 없어 줄 높이가 1~2px 다를 수 있다)와 화면(글자 가장자리 번짐 말고 다른 곳이 0.5% 이하)
  const count = await a.page.evaluate(() => window.Exploragram._internal.Stage.slides.length);
  const diffPage = await a.ctx.newPage();
  const ratio = (x, y) => diffPage.evaluate(async ([p, q]) => {
    const load = (b64) => new Promise((res) => { const im = new Image(); im.onload = () => res(im); im.src = `data:image/png;base64,${b64}`; });
    const [A, B] = [await load(p), await load(q)];
    if (A.width !== B.width || A.height !== B.height) return 1;
    const px = (im) => { const c = document.createElement('canvas'); c.width = im.width; c.height = im.height; const g = c.getContext('2d'); g.drawImage(im, 0, 0); return g.getImageData(0, 0, c.width, c.height).data; };
    const [da, db] = [px(A), px(B)];
    // 글자 가장자리 번짐(1px 안의 어긋남)은 봐준다: 다른 쪽 그림의 이웃 1px 안에 비슷한 점이 있으면 같다고 본다
    const W = A.width, H = A.height;
    const near = (d, i, e, j) => Math.max(Math.abs(d[i] - e[j]), Math.abs(d[i + 1] - e[j + 1]), Math.abs(d[i + 2] - e[j + 2])) <= 60;
    const miss = (d, e, x, y) => {
      for (let dy = -1; dy <= 1; dy++) for (let dx = -1; dx <= 1; dx++) {
        const X = x + dx, Y = y + dy;
        if (X >= 0 && Y >= 0 && X < W && Y < H && near(d, (y * W + x) * 4, e, (Y * W + X) * 4)) return false;
      }
      return true;
    };
    let bad = 0;
    for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
      const i = (y * W + x) * 4;
      if (!near(da, i, db, i) && (miss(da, db, x, y) || miss(db, da, x, y))) bad++;
    }
    return bad / (W * H);
  }, [x.toString('base64'), y.toString('base64')]);
  const rects = (p) => p.evaluate(() => [...document.querySelectorAll('.slide.is-active .ch-math')].map((m) => { const r = m.getBoundingClientRect(); return [r.left, r.top, r.width, r.height].map(Math.round); }));
  const bad = [];
  for (let i = 0; i < count; i++) {
    const go = async (p) => {
      await p.evaluate((k) => window.Exploragram.go(k), i);
      await p.waitForTimeout(250);
      // 컴퓨터 쪽은 장 들어오는 효과가 남아 있을 수 있다: 끝날 때까지(최대 3초) 기다린 뒤 잰다
      await p.evaluate(() => Promise.race([Promise.all(document.getAnimations().filter((a) => a.effect && a.effect.getTiming().iterations !== Infinity).map((a) => a.finished.catch(() => {}))), new Promise((r) => setTimeout(r, 3000))]));
      await p.waitForTimeout(50);
    };
    await go(a.page); await go(b.page);
    const [ra2, rb2] = [await rects(a.page), await rects(b.page)];
    const same = ra2.length === rb2.length && ra2.every((r, k) => r.every((v, j) => Math.abs(v - rb2[k][j]) <= 2));
    const [sa, sb] = [await a.page.locator('.slide.is-active').screenshot(), await b.page.locator('.slide.is-active').screenshot()];
    const d = await ratio(sa, sb);
    if (!same || d > 0.005) {
      const dmax = ra2.length === rb2.length ? Math.max(0, ...ra2.flatMap((r, k) => r.map((v, j) => Math.abs(v - rb2[k][j])))) : -1;
      bad.push(`${i + 1}장(${same ? '' : `수식 자리 다름(최대 ${dmax}px, 수식 ${ra2.length}/${rb2.length}), `}화소 ${(d * 100).toFixed(2)}%)`);
      if (shots) { await mkdir(shots, { recursive: true }); await writeFile(join(shots, `${i + 1}-원본.png`), sa); await writeFile(join(shots, `${i + 1}-칠판용.png`), sb); }
    }
  }
  ok(!bad.length, '칠판용: 모든 장의 수식 자리·화면이 원본과 같음', bad.length ? bad.join(', ') : `${count}장`);
  ok(!b.errors.length, '칠판용: 콘솔 오류 없음', b.errors.slice(0, 3).join(' | '));
  await a.ctx.close();
  await b.ctx.close();
}

const browser = await launch();
for (const prof of PROFILES) {
  console.log(`\n[${prof.name}] ${basename(file)}`);
  await checkEdit(browser, prof);
}
console.log(`\n[칠판용 비교 · ${PROFILES[1].name}] ${basename(boardFile)}`);
try { await checkBoard(browser, PROFILES[1]); } catch (e) { ok(false, '칠판용 파일 열기', e.message); }
await browser.close();
console.log(fails ? `\n✘ ${fails}개 실패` : '\n✔ 모두 통과');
process.exit(fails ? 1 : 0);
