#!/usr/bin/env node
// 수업 HTML 점검: 엔진 자동 점검(넘친 장, 작은 글자, 수식 오류 등) + 장마다 스크린샷.
// AI가 만든 수업을 눈으로 확인하고 고치는 데 쓴다.
//   node tools/check.mjs out/X.html [--shots 폴더]   (기본 폴더: lessons/work/shots/X/)
import { launch } from './browser.mjs';
import { resolve, join, basename, dirname } from 'node:path';
import { pathToFileURL, fileURLToPath } from 'node:url';
import { mkdir } from 'node:fs/promises';

const args = process.argv.slice(2);
const si = args.indexOf('--shots');
const file = args[0];
if (!file || file.startsWith('--')) { console.error('쓰는 법: node tools/check.mjs out/수업.html [--shots 폴더]'); process.exit(1); }
const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const shots = si >= 0 ? args[si + 1] : join(root, 'lessons', 'work', 'shots', basename(file).replace(/\.html?$/i, ''));
await mkdir(shots, { recursive: true });

const browser = await launch();
const page = await browser.newPage({ viewport: { width: 1600, height: 900 } });
const errors = [];
page.on('pageerror', (e) => errors.push(e.message));
page.on('console', (m) => { if (m.type() === 'error') errors.push(m.text()); });
await page.goto(pathToFileURL(resolve(file)).href);
await page.waitForFunction(() => window.Exploragram && window.Exploragram._internal, null, { timeout: 30000 });
await page.evaluate(() => window.Exploragram.ready);
await page.waitForTimeout(400);
const audit = await page.evaluate(() => {
  const r = window.Exploragram._internal.Audit.run();
  const pick = (x) => ({ page: x.page, code: x.code, msg: x.msg });
  return { errors: r.errors.map(pick), warnings: r.warnings.map(pick) };
});
// 장마다: 모든 단계(.step)를 연 모습으로 찍는다
const n = await page.evaluate(() => window.Exploragram._internal.Stage.slides.length);
const titles = [];
for (let i = 0; i < n; i++) {
  await page.evaluate((k) => { window.Exploragram.go(k); document.documentElement.classList.add('ch-editing'); }, i);
  await page.waitForTimeout(200);
  const t = await page.evaluate(() => { const s = document.querySelector('.slide.is-active'); return s.dataset.title || ''; });
  titles.push(t);
  // 긴 종이(w2·w3·h2…)는 한 화면씩 옮겨 가며 sNN-1.png, sNN-2.png …로 찍는다
  const nn = String(i + 1).padStart(2, '0');
  const parts = await page.evaluate(() => {
    const P = window.Exploragram._internal.Paper;
    const out = [];
    for (let y = 0; y < P.h; y += 720) for (let x = 0; x < P.w; x += 1280) out.push([x, y]);
    return out;
  });
  if (parts.length > 1) {
    for (let k = 0; k < parts.length; k++) {
      await page.evaluate(([x, y]) => window.Exploragram._internal.Paper.set({ x, y, z: 1 }), parts[k]);
      await page.waitForTimeout(250);
      await page.locator('.ch-viewport').screenshot({ path: join(shots, `s${nn}-${k + 1}.png`) });
    }
    await page.evaluate(() => window.Exploragram._internal.Paper.set({ x: 0, y: 0, z: 1 }));
  } else {
    await page.locator('.slide.is-active').screenshot({ path: join(shots, `s${nn}.png`) });
  }
  await page.evaluate(() => document.documentElement.classList.remove('ch-editing'));
}
await browser.close();
console.log(`장 ${n}개 스크린샷: ${shots}/sNN.png`);
titles.forEach((t, i) => console.log(`  ${i + 1}. ${t}`));
const line = (x) => `  ${x.page ? `${x.page}장` : '전체'} [${x.code}] ${x.msg}`;
if (audit.errors.length) { console.log(`\n고칠 곳 ${audit.errors.length}개:`); audit.errors.forEach((x) => console.log(line(x))); }
if (audit.warnings.length) { console.log(`\n살펴볼 곳 ${audit.warnings.length}개:`); audit.warnings.forEach((x) => console.log(line(x))); }
if (errors.length) { console.log(`\n스크립트 오류 ${errors.length}개:`); errors.slice(0, 10).forEach((e) => console.log(`  ${e}`)); }
console.log(audit.errors.length || errors.length ? '\n✘ 고칠 곳이 있어요' : '\n✔ 점검 통과');
process.exit(audit.errors.length || errors.length ? 1 : 0);
