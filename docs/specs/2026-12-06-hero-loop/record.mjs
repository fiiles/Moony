#!/usr/bin/env node
/**
 * Record the website hero loop from the running dev app's SAMPLE profile (Alex Meyer) through the
 * browser dev bridge, with headless Chrome over the DevTools protocol (same approach as
 * scripts/screenshots.mjs, no dependencies). For every language it throws the stored sample away,
 * generates it again in that language (its texts do not re-localize later) and records three
 * scenes: Overview (range to the whole history), Stocks (chart, then positions), Projection
 * (20 to 30 years). Each scene is written as numbered JPEG frames with an ffmpeg concat list;
 * meta.json holds the crop that cuts the sidebar off. No UI words are looked up, so it runs in
 * every language.
 *
 *   node record.mjs [--base http://localhost:1423] [--out ./takes] [--langs en,cs,de,es,it,nb,pl,sv,ja,zh]
 *                   [--width 1120] [--height 700] [--scale 2] [--port 9335] [--shots]  (--shots: one PNG still per stage, no cursor, incl. a Cashflow still)
 *   python3 encode.py takes/<lang> <out-dir> <lang>      (crop, 1.3x speed, 0.5 s crossfades, poster)
 *
 * The app must run on a scratch profile folder with NO real profile (the script discards and
 * regenerates the sample): start `tauri dev` with HOME pointing at an empty folder. It stops when
 * the page shows the owner's name, and records only when the page shows "Alex".
 */
import { spawn } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';

const opt = { base: 'http://localhost:1423', out: './frames', width: 1120, height: 700, scale: 2, port: 9335, shots: false, langs: 'cs' };
const argv = process.argv.slice(2);
for (let i = 0; i < argv.length; i++) {
  const k = argv[i].replace(/^--/, '');
  if (k === 'shots') opt.shots = true;
  else if (k in opt) opt[k] = isNaN(Number(argv[i + 1])) ? argv[++i] : Number(argv[++i]);
}
let out = resolve(opt.out);
rmSync(out, { recursive: true, force: true });
mkdirSync(out, { recursive: true });

const chromePath = '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome';
if (!existsSync(chromePath)) throw new Error('Chrome not found');
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const profile = mkdtempSync(join(tmpdir(), 'moony-hero-'));
const chrome = spawn(
  chromePath,
  ['--headless=new', `--force-device-scale-factor=${opt.scale}`, '--hide-scrollbars', '--no-first-run', `--remote-debugging-port=${opt.port}`, `--user-data-dir=${profile}`, `--window-size=${opt.width},${opt.height}`, 'about:blank'],
  { stdio: 'ignore' }
);

let id = 0;
const pending = new Map();
let ws;
const frames = [];
let recording = false;
const send = (method, params = {}) =>
  new Promise((res, rej) => {
    const msgId = ++id;
    pending.set(msgId, { res, rej });
    ws.send(JSON.stringify({ id: msgId, method, params }));
  });
async function evaluate(expression) {
  const r = await send('Runtime.evaluate', { expression, awaitPromise: true, returnByValue: true });
  if (r.exceptionDetails) throw new Error(String(r.exceptionDetails.exception?.description ?? r.exceptionDetails.text).slice(0, 300));
  return r.result?.value;
}
async function waitUntil(predicate, timeoutMs = 15000) {
  const t0 = Date.now();
  while (Date.now() - t0 < timeoutMs) {
    try {
      if (await evaluate(`(() => { try { return !!(${predicate}); } catch { return false; } })()`)) return true;
    } catch {
      /* navigating */
    }
    await sleep(200);
  }
  throw new Error('timeout: ' + predicate);
}
function cleanup() {
  try {
    ws?.close();
  } catch {}
  chrome.kill('SIGKILL');
  try {
    rmSync(profile, { recursive: true, force: true, maxRetries: 3 });
  } catch {}
}

// ---- a visible cursor: headless Chrome draws none, so the page gets one that follows real mouse events
const CURSOR = `(() => {
  if (document.getElementById('__cur')) return true;
  const c = document.createElement('div'); c.id = '__cur';
  c.innerHTML = '<svg width="24" height="24" viewBox="0 0 24 24"><path d="M5 3l13.5 8.2-6.2 1.3-2.9 6z" fill="#16150f" stroke="#fff" stroke-width="1.6" stroke-linejoin="round"/></svg>';
  Object.assign(c.style, { position: 'fixed', left: '-5px', top: '-3px', zIndex: 2147483647, pointerEvents: 'none', transform: 'translate(${Math.round(opt.width * 0.62)}px, ${Math.round(opt.height * 0.7)}px)', filter: 'drop-shadow(0 1px 2px rgba(0,0,0,.35))' });
  document.documentElement.appendChild(c);
  const ring = document.createElement('div'); ring.id = '__ring';
  Object.assign(ring.style, { position: 'fixed', left: '-15px', top: '-15px', width: '30px', height: '30px', borderRadius: '50%', border: '2px solid rgba(22,21,15,.5)', zIndex: 2147483646, pointerEvents: 'none', opacity: 0 });
  document.documentElement.appendChild(ring);
  addEventListener('mousemove', (e) => { c.style.transform = 'translate(' + e.clientX + 'px,' + e.clientY + 'px)'; }, true);
  addEventListener('mousedown', (e) => {
    const at = 'translate(' + e.clientX + 'px,' + e.clientY + 'px) ';
    ring.style.transition = 'none'; ring.style.transform = at + 'scale(.4)'; ring.style.opacity = 1;
    requestAnimationFrame(() => requestAnimationFrame(() => { ring.style.transition = 'transform .4s ease-out, opacity .4s ease-out'; ring.style.transform = at + 'scale(1.25)'; ring.style.opacity = 0; }));
  }, true);
  return true;
})()`;
let mouse = { x: Math.round(opt.width * 0.62), y: Math.round(opt.height * 0.7) };
const ease = (t) => (t < 0.5 ? 2 * t * t : 1 - Math.pow(-2 * t + 2, 2) / 2);
async function moveTo(x, y, ms = 750) {
  const from = { ...mouse }, steps = Math.max(8, Math.round(ms / 16));
  for (let i = 1; i <= steps; i++) {
    const t = ease(i / steps);
    mouse = { x: from.x + (x - from.x) * t, y: from.y + (y - from.y) * t };
    await send('Input.dispatchMouseEvent', { type: 'mouseMoved', x: mouse.x, y: mouse.y });
    await sleep(ms / steps);
  }
}
async function click() {
  await send('Input.dispatchMouseEvent', { type: 'mousePressed', x: mouse.x, y: mouse.y, button: 'left', clickCount: 1 });
  await sleep(70);
  await send('Input.dispatchMouseEvent', { type: 'mouseReleased', x: mouse.x, y: mouse.y, button: 'left', clickCount: 1 });
}
/** Centre of the element a page expression returns (scrolled into view first). */
async function centre(expr) {
  const p = await evaluate(`(async () => { const el = ${expr}; if (!el) return null; const r0 = el.getBoundingClientRect(); let sc = el.parentElement; while (sc && !(sc.scrollHeight > sc.clientHeight + 2 && /auto|scroll/.test(getComputedStyle(sc).overflowY))) sc = sc.parentElement; const box = sc ? sc.getBoundingClientRect() : { top: 0, bottom: innerHeight }; if (r0.top < Math.max(0, box.top) + 4 || r0.bottom > Math.min(innerHeight, box.bottom) - 4) { el.scrollIntoView({ behavior: 'smooth', block: 'center' }); await new Promise((r) => setTimeout(r, 650)); } const r = el.getBoundingClientRect(); return { x: r.left + r.width / 2, y: r.top + r.height / 2, w: r.width, h: r.height, l: r.left, t: r.top }; })()`);
  if (!p) throw new Error('not found: ' + expr);
  return p;
}
const byText = (sel, text) => `Array.from(document.querySelectorAll(${JSON.stringify(sel)})).find((e) => e.textContent.trim() === ${JSON.stringify(text)})`;
async function wheel(dy, ms = 900) {
  const steps = Math.round(ms / 16);
  for (let i = 1; i <= steps; i++) {
    const d = dy * (ease(i / steps) - ease((i - 1) / steps));
    await send('Input.dispatchMouseEvent', { type: 'mouseWheel', x: mouse.x, y: mouse.y, deltaX: 0, deltaY: d });
    await sleep(16);
  }
}
let shotNo = 0;
async function shot(name) {
  // A still for the website: no cursor and nothing hovered (the mouse rests over the sidebar), lossless.
  await send('Input.dispatchMouseEvent', { type: 'mouseMoved', x: 8, y: opt.height - 8 });
  await sleep(400);
  const r = await send('Page.captureScreenshot', { format: 'png' });
  writeFileSync(join(out, `stage-${++shotNo}-${name}.png`), Buffer.from(r.data, 'base64'));
}
const hold = async (ms, name) => {
  if (opt.shots) await shot(name);
  await sleep(opt.shots ? 150 : ms);
};

const loaded = `!!document.querySelector('main h1') && !document.querySelector('.skeleton')`;
const chart = `document.querySelectorAll('main .recharts-surface').length >= 1`;

try {
  for (let i = 0; i < 100; i++) {
    try {
      if ((await fetch(`http://127.0.0.1:${opt.port}/json/version`)).ok) break;
    } catch {}
    await sleep(100);
  }
  const target = await (await fetch(`http://127.0.0.1:${opt.port}/json/new?${opt.base}/`, { method: 'PUT' })).json();
  ws = new WebSocket(target.webSocketDebuggerUrl);
  ws.onmessage = (ev) => {
    const m = JSON.parse(ev.data);
    if (m.method === 'Page.screencastFrame') {
      if (recording) frames.push({ data: m.params.data, ts: m.params.metadata.timestamp });
      ws.send(JSON.stringify({ id: ++id, method: 'Page.screencastFrameAck', params: { sessionId: m.params.sessionId } }));
      return;
    }
    const p = m.id && pending.get(m.id);
    if (!p) return;
    pending.delete(m.id);
    m.error ? p.rej(new Error(m.error.message)) : p.res(m.result);
  };
  await new Promise((r) => (ws.onopen = r));
  await send('Page.enable');
  await send('Runtime.enable');
  await send('Emulation.setDeviceMetricsOverride', { width: opt.width, height: opt.height, deviceScaleFactor: opt.scale, mobile: false });
  await send('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-color-scheme', value: 'light' }] });

  const invoke = (cmd, args = {}) => evaluate(`window.__TAURI_INTERNALS__.invoke(${JSON.stringify(cmd)}, ${JSON.stringify(args)})`);
  const lastRadio = `Array.from(document.querySelectorAll('main button[role=radio]')).pop()`;
  async function waitStable(expr, quietMs, timeoutMs) {
    const t0 = Date.now(); let last = null, since = Date.now();
    while (Date.now() - t0 < timeoutMs) {
      let v = null; try { v = await evaluate(expr); } catch {}
      if (v !== last) { last = v; since = Date.now(); } else if (Date.now() - since >= quietMs) return;
      await sleep(500);
    }
  }
  const root = out;
  for (const lang of String(opt.langs).split(',').filter(Boolean)) {
  out = join(root, lang); mkdirSync(out, { recursive: true }); shotNo = 0;
  // ---- the page must be the sample profile, never a real one
  // Throw the stored sample away and generate it again in this language (its texts do not re-localize later).
  await waitUntil(`document.readyState === "complete" && !!window.__TAURI_INTERNALS__`, 30000);
  if (/Filip/.test(await evaluate('document.body.innerText'))) throw new Error('This app shows a real profile. Nothing touched.');
  await invoke('demo_discard').catch(() => {});
  await invoke('demo_open', { language: lang });
  await evaluate(`(() => { localStorage.setItem('moony-language', ${JSON.stringify(lang)}); Object.keys(localStorage).filter((k) => k.startsWith('moony-chart-range.')).forEach((k) => localStorage.removeItem(k)); return true; })()`);
  // (the charts remember the last range per screen: forget it, so every take opens on the default year)
  await send('Page.navigate', { url: opt.base + '/' });
  await waitUntil(`document.readyState === "complete" && ${loaded}`, 30000);
  const text = await evaluate('document.body.innerText');
  if (/Filip/.test(text) || !/Alex/.test(text)) throw new Error('This is not the sample profile (no "Alex" on the page). Nothing recorded.');
  // the app reopens on the page it was left on: start from the Overview
  await evaluate(`(() => { const l = Array.from(document.querySelectorAll('aside a[href="/"]')).pop(); if (location.pathname !== '/' && l) l.click(); return true; })()`);
  await waitUntil(`location.pathname === '/' && ${loaded}`, 15000);
  await waitUntil(chart, 20000);
  // prices refresh and the history is recalculated after a fresh sample: wait until the page stops changing
  await waitStable(`document.querySelector('main').innerText`, 4000, 120000);
  if (!opt.shots) await evaluate(CURSOR);
  await send('Input.dispatchMouseEvent', { type: 'mouseMoved', x: mouse.x, y: mouse.y });
  await sleep(400);

  // The welcome card is closed for the take, so the chart has the room (the top bar still says "Ukázková data").
  await evaluate(`(() => { const c = document.querySelector('[data-testid=demo-welcome]'); const x = c && Array.from(c.querySelectorAll('button')).find((b) => !b.textContent.trim()); if (x) x.click(); return !!x; })()`);
  await sleep(500);
  const asideRight = await evaluate(`Math.round(document.querySelector('aside').getBoundingClientRect().right)`);
  const meta = { crop: { x: Math.round(asideRight * opt.scale), y: 0, w: Math.round((opt.width - asideRight) * opt.scale), h: Math.round(opt.height * opt.scale) }, clips: [] };
  const park = async (fx, fy) => { mouse = { x: asideRight + (opt.width - asideRight) * fx, y: opt.height * fy }; await send('Input.dispatchMouseEvent', { type: 'mouseMoved', x: mouse.x, y: mouse.y }); };

  /** One scene: frames between start and stop, each lasting until the next one. */
  async function clip(name, run) {
    frames.length = 0;
    if (!opt.shots) {
      await send('Page.startScreencast', { format: 'jpeg', quality: 93, maxWidth: Math.round(opt.width * opt.scale), maxHeight: Math.round(opt.height * opt.scale), everyNthFrame: 1 });
      recording = true;
    }
    await moveTo(mouse.x + 5, mouse.y + 3, 160);
    await run();
    if (opt.shots) return;
    recording = false;
    await send('Page.stopScreencast');
    const dir = join(out, name);
    mkdirSync(dir, { recursive: true });
    let list = '';
    frames.forEach((f, i) => {
      const file = `f${String(i).padStart(5, '0')}.jpg`;
      writeFileSync(join(dir, file), Buffer.from(f.data, 'base64'));
      const next = frames[i + 1];
      list += `file '${file}'\nduration ${(next ? Math.max(0.001, next.ts - f.ts) : 0.9).toFixed(4)}\n`;
    });
    list += `file 'f${String(frames.length - 1).padStart(5, '0')}.jpg'\n`;
    writeFileSync(join(dir, 'frames.txt'), list);
    meta.clips.push({ name, frames: frames.length, seconds: +(frames[frames.length - 1].ts - frames[0].ts + 0.9).toFixed(2) });
  }
  const nav = async (href, ready) => {
    await evaluate(`(() => { const g = document.querySelector('aside a[href="/reports/projection"]') ? null : document.querySelector('aside button[aria-expanded="false"]'); if (g) g.click(); return true; })()`);
    await sleep(300);
    await evaluate(`document.querySelector('aside a[href="${href}"]').click()`);
    await waitUntil(`location.pathname === '${href}' && ${loaded} && (${ready})`, 15000);
    await sleep(1200);
  };

  // 1 · Overview: 30 days → the whole history
  await park(0.55, 0.78);
  await clip('1-overview', async () => {
    await hold(900, 'overview-30d');
    const p = await centre(lastRadio);
    await moveTo(p.x, p.y, 800);
    await sleep(150);
    await click();
    await sleep(1300);
    const c = await centre(`document.querySelector('main .recharts-surface')`);
    await moveTo(c.l + c.w * 0.4, c.t + c.h * 0.55, 600);
    await moveTo(c.l + c.w * 0.88, c.t + c.h * 0.35, 1500);
    await hold(1100, 'overview-all');
  });

  // 2 · Stocks: the value chart, then the positions
  await nav('/stocks', `document.querySelectorAll('main table tbody tr').length >= 3`);
  await park(0.5, 0.7);
  await clip('2-stocks', async () => {
    await hold(900, 'stocks-top');
    await wheel(560, 1000);
    await sleep(250);
    const r = await centre(`document.querySelectorAll('main table tbody tr')[1]`);
    await moveTo(r.l + r.w * 0.45, r.y, 600);
    const r2 = await centre(`document.querySelectorAll('main table tbody tr')[4]`);
    await moveTo(r2.l + r2.w * 0.5, r2.y, 1200);
    await hold(1100, 'stocks-positions');
  });

  // 2b · Cashflow, for the website stills only: the year view of the period switch.
  if (opt.shots) {
    await nav('/reports/cashflow', chart);
    // the page keeps the scroll position of the Stocks scene: back to the top, where the period switch is
    await evaluate(`(() => { document.querySelectorAll('main, main *').forEach((e) => { if (e.scrollTop) e.scrollTop = 0; }); let p = document.querySelector('main'); while (p) { p.scrollTop = 0; p = p.parentElement; } return true; })()`);
    await sleep(600);
    // the period switch (month, quarter, year) is the first group of three radios on the page, the year its last
    const year = await centre(`(Array.from(document.querySelectorAll('main [role=radiogroup]')).find((g) => g.querySelectorAll('[role=radio]').length === 3)?.querySelectorAll('[role=radio]')[2])`);
    await moveTo(year.x, year.y, 300);
    await click();
    await sleep(1500);
    await hold(0, 'cashflow');
  }

  // 3 · Projection: along the curve, then a longer horizon
  await nav('/reports/projection', chart);
  await park(0.3, 0.75);
  await clip('3-projection', async () => {
    await hold(700, 'projection');
    const c = await centre(`document.querySelector('main .recharts-surface')`);
    await moveTo(c.l + c.w * 0.45, c.t + c.h * 0.6, 600);
    await moveTo(c.l + c.w * 0.88, c.t + c.h * 0.3, 1400);
    await sleep(350);
    const h = await centre(lastRadio);
    await moveTo(h.x, h.y, 700);
    await sleep(150);
    await click();
    await hold(1900, 'projection-30');
  });

  // leave the app as it was found
  await evaluate(`(() => { const b = Array.from(document.querySelectorAll('main button[role=radio]'))[2]; if (b) b.click(); return true; })()`);
  writeFileSync(join(out, 'meta.json'), JSON.stringify(meta, null, 2));
  console.log(lang, JSON.stringify(meta));
  }
} catch (e) {
  console.error(e.message);
  process.exitCode = 1;
} finally {
  cleanup();
}
