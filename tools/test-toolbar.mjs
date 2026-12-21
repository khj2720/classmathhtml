import { launch } from './browser.mjs'; import { pathToFileURL } from 'url'; import { resolve } from 'path';
const b = await launch();
const UA = 'Mozilla/5.0 (Linux; Android 11; T982) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/95.0 Safari/537.36';
for (const [w, h, dpr] of [[960, 540, 4], [1024, 600, 2], [1280, 720, 3], [1366, 768, 1], [1536, 864, 2.5], [1920, 1080, 2]]) {
  const ctx = await b.newContext({ viewport: { width: w, height: h }, deviceScaleFactor: dpr, hasTouch: true, userAgent: UA });
  const p = await ctx.newPage(); await p.goto(pathToFileURL(resolve(process.argv[2])).href);
  await p.waitForFunction(() => window.Exploragram && window.Exploragram._internal); await p.evaluate(() => window.Exploragram.ready); await p.waitForTimeout(400);
  const r = await p.evaluate(() => { const tb = document.querySelector('.ch-toolbar[data-dock="bottom"]'); const tr = tb.getBoundingClientRect();
    const btns = [...tb.querySelectorAll('.ch-tb-btn')].filter((x) => x.getClientRects().length);
    const tops = new Set(btns.map((x) => Math.round(x.getBoundingClientRect().top / 4)));
    const out = btns.filter((x) => { const r = x.getBoundingClientRect(); return r.right > innerWidth + 1 || r.left < -1; }).length;
    return { h: Math.round(tr.height), rows: tops.size, overflow: tb.scrollWidth > tb.clientWidth + 1, offscreen: out, n: btns.length, minBtn: Math.min(...btns.map((x) => Math.round(x.getBoundingClientRect().width))) }; });
  console.log(`${w}x${h}@${dpr}`, JSON.stringify(r));
  if (process.argv[3]) await p.screenshot({ path: `${process.argv[3]}/tb-${w}.png`, clip: { x: 0, y: h - 90, width: w, height: 90 } });
  await ctx.close();
}
await b.close();
