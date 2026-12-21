#!/usr/bin/env node
// 칠판용 내보내기: 편집용 수업 HTML을 Chromium에서 열어 엔진의 「칠판용 저장」과 똑같은 코드(PptFill.boardHtml)로 만든다.
// 수식을 미리 그려 넣고 KaTeX 스크립트를 빼며 <html data-board="1">을 붙인다.
//   node tools/board.mjs out/X.html [더 많은 파일…]      → out/X-칠판용.html
import { launch } from './browser.mjs';
import { writeFile } from 'node:fs/promises';
import { resolve, dirname, basename, join } from 'node:path';
import { pathToFileURL } from 'node:url';

export async function exportBoard(file, browser) {
  const own = !browser;
  browser = browser || await launch();
  const page = await browser.newPage({ viewport: { width: 1920, height: 1080 } });
  const errors = [];
  page.on('pageerror', (e) => errors.push(String(e)));
  await page.goto(pathToFileURL(resolve(file)).href);
  await page.waitForFunction(() => window.Exploragram && window.Exploragram._internal, null, { timeout: 30000 });
  await page.evaluate(() => window.Exploragram.ready);
  await page.waitForFunction(() => !!window.katex || !document.querySelector('.ch-math'), null, { timeout: 30000 });
  const { html, n } = await page.evaluate(() => window.Exploragram._internal.PptFill.boardHtml());
  const out = join(dirname(file), basename(file).replace(/(\.html?)$/i, '-칠판용$1'));
  await writeFile(out, html, 'utf8');
  await page.close();
  if (own) await browser.close();
  console.log(`칠판용: ${out} (수식 ${n}개를 미리 그림${errors.length ? `, 오류 ${errors.length}개: ${errors[0]}` : ''})`);
  return { out, n, errors };
}

if (import.meta.url === pathToFileURL(process.argv[1]).href) {
  const files = process.argv.slice(2);
  if (!files.length) { console.error('쓰는 법: node tools/board.mjs out/수업.html'); process.exit(1); }
  const browser = await launch();
  let bad = 0;
  for (const f of files) {
    try { const r = await exportBoard(f, browser); if (r.errors.length) bad++; } catch (e) { bad++; console.error(`${f}: ${e.message}`); }
  }
  await browser.close();
  process.exit(bad ? 1 : 0);
}
