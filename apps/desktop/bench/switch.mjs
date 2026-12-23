// Page-switch bench: how long the rail's pages take to show when you switch between them, on the renderer built for
// production in mock mode (as renderer.mjs builds it) with a long-used install's data (?heavy=1&roster=many&long=600:
// many bots, a 600-message chat, 63 workflows, 90 Marketplace bots and 80 skills, the Library twenty times over).
//
//   node bench/switch.mjs [--runs 5] [--json out.json] [--no-build] [--film <dir>] [--port 5297] [--build mock-switch]
//
// `--build`: the folder under bench/.out it builds into and serves from, so two builds (before and after a change) can
// be measured one after the other with `--no-build`.
//
// Each run is a fresh tab (on a profile that has opened every page once before, as a used install has) that goes
// chat → Workflows → Marketplace → chat → Library → chat → Usage → chat twice: the first pass is each page's first visit
// since launch (its code already preloaded, as a few seconds after launch), the second its repeat visit. Per switch,
// from the click (a real mouse press over the DevTools protocol):
//   blank      how long neither the old page's content nor the new one's was on screen (a blank or a loading state)
//   content    the new page's own content drawn (messages, board steps, cards, tiles, the usage overview) → painted
//   settled    the last change to the page (DOM or a long frame) before 800 ms without one
//   longest    the longest animation frame meanwhile; blocking, the total time frames ran past 50 ms
// "→ painted" is the start of the frame after the one the content was first in.
// `--film <dir>`: one more run recorded as a screencast (needs ffmpeg): <dir>/switch.mp4 and <dir>/strip.jpg (frames at
// 0, 16, 33, 50, 100, 150, 250, 400 and 700 ms after the click, one row per switch).
import { build } from 'vite';
import react from '@vitejs/plugin-react';
import tailwindcss from '@tailwindcss/vite';
import { pureProtocol } from '../scripts/pureProtocol.mjs';
import { mockPages } from '../scripts/mockPages.mjs';
import { copyFileSync, mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { Cdp, launchChrome, sleep, waitFor } from './lib/cdp.mjs';
import { serveDir } from './lib/serve.mjs';
import { median } from './lib/procs.mjs';

const DESKTOP = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const ROOT = join(DESKTOP, 'src/renderer');
const OUT = join(DESKTOP, 'bench/.out');
const args = process.argv.slice(2);
const opt = (name, dflt) => { const i = args.indexOf(name); return i >= 0 ? args[i + 1] : dflt; };
const RUNS = Number(opt('--runs', '5'));
const PORT = Number(opt('--port', '5297'));
const FILM = opt('--film');
const BUILD = opt('--build', 'mock-switch');
const QUERY = 'theme=dark&bench=1&long=600&roster=many&heavy=1';

if (!args.includes('--no-build')) {
  await build({
    root: ROOT, logLevel: 'error', configFile: false, base: './',
    plugins: [react(), tailwindcss(), pureProtocol(), mockPages(true)],
    resolve: { alias: { '@': join(ROOT, 'src') } },
    define: { 'import.meta.env.VITE_APPUBOT_MOCK': JSON.stringify('1') },
    build: { outDir: join(OUT, BUILD), emptyOutDir: true, minify: true, reportCompressedSize: false, chunkSizeWarningLimit: 1e9 },
  });
}

/** where each switch goes: the rail button that opens it, and what shows it has drawn its own content */
const PAGES = {
  chat: { button: '.app-shell > :first-child [role=tab]', ready: 'shown("[data-message-id]") && shown("textarea[data-composer]")' },
  workflows: { button: 'button[aria-pressed][aria-label="Workflows"]', ready: 'shown(".wf-node")' },
  marketplace: { button: 'button[aria-pressed][aria-label="Marketplace"]', ready: 'shown(".mk-grid > *")' },
  library: { button: 'button[aria-pressed][aria-label="Library"]', ready: 'shown("[data-image-gallery] img", 3)' },
  usage: { button: 'button[aria-pressed][aria-label="Usage"]', ready: 'shown(".usage-canvas section.usage-card.relative")' },
};
/** the page's own content is on screen: at least n of `selector` drawn (not hidden, not see-through) */
const SHOWN = 'const shown = (selector, n = 1) => { let k = 0; for (const el of card.querySelectorAll(selector)) if (el.checkVisibility({ opacityProperty: true, visibilityProperty: true }) && ++k >= n) return true; return false; };';
const readyFn = (page) => `(card) => { ${SHOWN} return !!(${PAGES[page].ready}); }`;
const ROUTE = ['workflows', 'marketplace', 'chat', 'library', 'chat', 'usage', 'chat'];

// In the page: every long animation frame, the last change under the window, and a frame-by-frame watch that a switch
// starts on the click
const INSTRUMENT = `
window.__sw = { loaf: [], lastChange: 0 };
new PerformanceObserver((l) => { for (const e of l.getEntries()) window.__sw.loaf.push({ start: e.startTime, end: e.startTime + e.duration, blocking: e.blockingDuration ?? Math.max(0, e.duration - 50) }); }).observe({ type: 'long-animation-frame', buffered: true });
document.addEventListener('DOMContentLoaded', () => {
  new MutationObserver(() => { window.__sw.lastChange = performance.now(); }).observe(document.body, { childList: true, subtree: true, characterData: true });
});
window.__swWatch = (was, ready) => {
  const sw = window.__sw;
  sw.run = { click: 0, blank: 0, content: 0 };
  addEventListener('click', (e) => { sw.run.click = e.timeStamp; }, { capture: true, once: true });
  let prev = 0;
  const frame = (t) => {
    const run = sw.run;
    if (!run.click) { requestAnimationFrame(frame); return; }
    const card = document.querySelector('section.content-card');
    // a frame with neither page's content on screen counts as blank, until the next one
    if (prev && card && !was(card) && !ready(card)) run.blank += t - prev;
    prev = t;
    if (card && ready(card)) { requestAnimationFrame((t2) => { run.content = t2; }); return; }
    requestAnimationFrame(frame);
  };
  requestAnimationFrame(frame);
};
`;

const server = await serveDir(OUT, PORT);
const chrome = await launchChrome();
const browser = await Cdp.attach((await (await fetch(`http://127.0.0.1:${chrome.port}/json/version`)).json()).webSocketDebuggerUrl);

async function openPage() {
  const { targetId } = await browser.send('Target.createTarget', { url: 'about:blank' });
  const list = await (await fetch(`http://127.0.0.1:${chrome.port}/json/list`)).json();
  const page = await Cdp.attach(list.find((t) => t.id === targetId).webSocketDebuggerUrl);
  await page.send('Page.enable');
  await page.send('Runtime.enable');
  await page.send('Emulation.setDeviceMetricsOverride', { width: 1440, height: 900, deviceScaleFactor: 2, mobile: false });
  await page.send('Page.addScriptToEvaluateOnNewDocument', { source: "try { localStorage.setItem('appubot:language', 'en'); } catch {}" });
  await page.send('Page.addScriptToEvaluateOnNewDocument', { source: INSTRUMENT });
  await page.send('Page.navigate', { url: `http://127.0.0.1:${PORT}/${BUILD}/index.html?${QUERY}` });
  await waitFor(() => page.eval("document.querySelectorAll('[data-message-id]').length > 0"), { what: 'the chat', timeout: 30_000 });
  // first-run screens put away, then a few idle seconds for the pages' code to preload
  await page.eval("(() => { const b = [...document.querySelectorAll('button')].find((x) => x.textContent.trim() === 'Got it'); b?.click(); })()");
  await sleep(5000);
  await quiet(page);
  return { page, close: async () => { page.close(); await browser.send('Target.closeTarget', { targetId }); } };
}

/** waits until nothing under the window has changed for 800 ms (at most 8 s) and returns when the last change was */
async function quiet(page) {
  const end = Date.now() + 8000;
  for (;;) {
    const { now, last } = await page.eval('({ now: performance.now(), last: Math.max(window.__sw.lastChange, ...window.__sw.loaf.map((l) => l.end)) })');
    if (now - last >= 800 || Date.now() > end) return { last, timedOut: now - last < 800 };
    await sleep(100);
  }
}

async function click(page, selector) {
  const box = await page.eval(`(() => { const b = document.querySelector(${JSON.stringify(selector)}); if (!b) return null; const r = b.getBoundingClientRect(); return { x: r.x + r.width / 2, y: r.y + r.height / 2 }; })()`);
  if (!box) throw new Error(`no button ${selector}`);
  await page.send('Input.dispatchMouseEvent', { type: 'mouseMoved', x: box.x, y: box.y });
  await sleep(150);
  await page.send('Input.dispatchMouseEvent', { type: 'mousePressed', x: box.x, y: box.y, button: 'left', clickCount: 1 });
  await page.send('Input.dispatchMouseEvent', { type: 'mouseReleased', x: box.x, y: box.y, button: 'left', clickCount: 1 });
}

/** one switch to `to`: its numbers in ms from the click */
async function switchTo(page, from, to) {
  const p = PAGES[to];
  await page.eval(`window.__swWatch(${readyFn(from)}, ${readyFn(to)})`);
  await click(page, p.button);
  await waitFor(() => page.eval('window.__sw.run.content > 0'), { what: to, timeout: 15_000 });
  // the pointer off the rail, so its tooltip isn't counted as the page still changing
  await page.send('Input.dispatchMouseEvent', { type: 'mouseMoved', x: 900, y: 450 });
  const { last, timedOut } = await quiet(page);
  const r = await page.eval('(() => { const { run, loaf } = window.__sw; const mine = loaf.filter((l) => l.end > run.click && l.start < run.click + 10000); return { click: run.click, blank: run.blank, content: run.content - run.click, longest: Math.max(0, ...mine.map((l) => l.end - l.start)), blocking: mine.reduce((s, l) => s + l.blocking, 0) }; })()');
  return { blank: r.blank, content: r.content, settled: Math.max(r.content, last - r.click), longest: r.longest, blocking: r.blocking, timedOut, click: r.click };
}

// a used install: every page visited once in an earlier session, so what the app keeps between launches (the
// workflows, Usage, the Marketplace's lists) is there, as it is for anyone who has opened them before
{
  const { page, close } = await openPage();
  let from = 'chat';
  for (const to of ROUTE) { await switchTo(page, from, to); from = to; }
  await close();
}

const results = {};
const label = (from, to, pass) => `${from} → ${to} (${pass})`;
for (let run = 0; run < RUNS; run++) {
  const { page, close } = await openPage();
  for (const pass of ['first', 'repeat']) {
    let from = 'chat';
    for (const to of ROUTE) {
      const r = await switchTo(page, from, to);
      (results[label(from, to, pass)] ??= []).push(r);
      from = to;
    }
  }
  await close();
  process.stdout.write(`run ${run + 1}/${RUNS} done\n`);
}

const keys = ['blank', 'content', 'settled', 'longest', 'blocking'];
if (RUNS > 0) {
  const summary = Object.fromEntries(Object.entries(results).map(([k, rs]) => [k, Object.fromEntries(keys.map((x) => [x, Math.round(median(rs.map((r) => r[x])))]))]));
  console.log(`\nmedians of ${RUNS} runs, ms from the click`);
  console.log('switch'.padEnd(36) + keys.map((k) => k.padStart(10)).join(''));
  for (const [k, v] of Object.entries(summary)) console.log(k.padEnd(36) + keys.map((x) => String(v[x]).padStart(10)).join(''));
  const timedOut = Object.entries(results).filter(([, rs]) => rs.some((r) => r.timedOut)).map(([k]) => k);
  if (timedOut.length) console.log(`never quiet within 8 s (settled is a floor): ${timedOut.join(', ')}`);
  const json = opt('--json');
  if (json) writeFileSync(json, JSON.stringify({ query: QUERY, runs: RUNS, summary, results }, null, 2));
}

if (FILM) {
  mkdirSync(FILM, { recursive: true });
  const frames = join(FILM, 'frames');
  rmSync(frames, { recursive: true, force: true });
  mkdirSync(frames);
  const { page, close } = await openPage();
  const shots = [];
  page.on('Page.screencastFrame', (f) => {
    const file = join(frames, `${String(shots.length).padStart(5, '0')}.jpg`);
    writeFileSync(file, Buffer.from(f.data, 'base64'));
    shots.push({ file, at: f.metadata.timestamp * 1000 });
    void page.send('Page.screencastFrameAck', { sessionId: f.sessionId });
  });
  await page.send('Page.startScreencast', { format: 'jpeg', quality: 70, maxWidth: 960, maxHeight: 600, everyNthFrame: 1 });
  await sleep(500);
  const clicks = [];
  for (const pass of ['first', 'repeat']) {
    let from = 'chat';
    for (const to of ROUTE) {
      const r = await switchTo(page, from, to);
      const at = await page.eval(`performance.timeOrigin + ${r.click}`);
      clicks.push({ name: label(from, to, pass), at, ...r });
      from = to;
    }
  }
  await sleep(500);
  await page.send('Page.stopScreencast');
  await close();
  // the video: every frame held until the next one
  const list = shots.map((s, i) => `file '${s.file}'\nduration ${(((shots[i + 1]?.at ?? s.at + 500) - s.at) / 1000).toFixed(3)}`).join('\n') + `\nfile '${shots.at(-1).file}'\n`;
  writeFileSync(join(FILM, 'frames.txt'), list);
  execFileSync('ffmpeg', ['-y', '-loglevel', 'error', '-f', 'concat', '-safe', '0', '-i', join(FILM, 'frames.txt'), '-vf', 'fps=60,format=yuv420p,scale=960:-2', '-c:v', 'libx264', '-crf', '24', join(FILM, 'switch.mp4')]);
  // the strip: per switch, the frame on screen at each offset after the click
  const OFFSETS = [0, 16, 33, 50, 100, 150, 250, 400, 700];
  const tiles = join(FILM, 'tiles');
  rmSync(tiles, { recursive: true, force: true });
  mkdirSync(tiles);
  let n = 0;
  for (const c of clicks) {
    for (const off of OFFSETS) {
      const shot = shots.filter((s) => s.at <= c.at + off).at(-1) ?? shots[0];
      copyFileSync(shot.file, join(tiles, `${String(n++).padStart(4, '0')}.jpg`));
    }
  }
  execFileSync('ffmpeg', ['-y', '-loglevel', 'error', '-i', join(tiles, '%04d.jpg'), '-vf', `scale=320:-2,tile=${OFFSETS.length}x${clicks.length}:padding=4:margin=4`, '-frames:v', '1', '-q:v', '3', join(FILM, 'strip.jpg')]);
  writeFileSync(join(FILM, 'clicks.json'), JSON.stringify({ offsets: OFFSETS, rows: clicks.map((c) => c.name), clicks }, null, 2));
  console.log(`film: ${FILM}/switch.mp4, ${FILM}/strip.jpg (${clicks.length} rows)`);
}

browser.close();
await chrome.stop();
server.close();
