# First impression, package I: the website — implementation plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** moonyfinance.com opens on a silent recording of the real app in the page's language, says
what Moony is in one headline, says out loud that the app opens with a sample profile, and walks
through the three questions the sample answers (where the money goes, how the stocks are doing,
where you will be in twenty years) with large current pictures and a projection the visitor can
move.

**Architecture:** Astro 7 static site, ten languages, strict Content-Security-Policy (no inline
script or style, nothing from another origin, `connect-src 'none'`). The landing page is
re-assembled from section components in `src/components/landing/`. The recording is a same-origin
`<video>` started by the `autoplay` attribute; a classic blocking same-origin script
(`public/js/motion.js`) holds it on its poster under reduced motion, and a CSS rule shows the
poster image instead of the video under reduced motion even without script. The projection
picture is a static screenshot that a deferred same-origin script (`public/js/projection.js`)
replaces with a drawn model and one slider. `scripts/check-dist.mjs` gains a `media` check.

**Tech Stack:** Astro 7, plain CSS (`public/styles/site.css` over the app's synced
`tokens.css`), classic browser scripts without dependencies, `node --test` with `node:vm` fakes,
ffmpeg / sips / cwebp for pictures.

**Spec:** `docs/specs/2026-12-06-first-impression-design.md`, package **I** (I1–I5), Testing (I),
Rollout (I), Open point 13. Prototype: `docs/specs/2026-12-06-first-impression-site-prototype.html`
(the whole landing page: markup lines 486–737, CSS lines 59–396, the projection model lines
800–950, NOTES lines 1054–1107). Recording: `docs/specs/2026-12-06-hero-loop/` (`record.mjs`,
`encode.py`); the ten videos and posters exist only in the main checkout,
`/Users/filipkral/Programování/FinanceApp/Moony-tauri/docs/specs/2026-12-06-hero-loop/` (untracked,
read-only for this work).

## Global Constraints

- **Repository.** All site work happens in `/Users/filipkral/Programování/FinanceApp/Moony-site`
  on a new branch `feat/first-impression` created from its `main`
  (`git -C /Users/filipkral/Programování/FinanceApp/Moony-site switch -c feat/first-impression main`,
  after `git status` shows a clean tree on `main`). Never push, never merge into `main`, never
  deploy, never touch Cloudflare. Task 9 alone also edits one file in the app worktree (see there).
- **One writer at a time** in the site checkout. Commits list explicit paths (`git add <paths>`),
  never `git add -A`, never `--no-verify`.
- **Gates before every commit:** `npm test` and `npm run build` (the build runs `tokens:check`,
  `astro build` and `scripts/check-dist.mjs`). Both must pass. Read the `size-budget` line of the
  build output before committing: today `ja` HTML is 140.1 KB of its 160 KB and the shared CSS, JS
  and fonts are 176 KB of 192 KB, so headroom is small. Never raise a budget; shorten instead.
- **Content-Security-Policy stays exactly as strict.** The `Content-Security-Policy` line in
  `public/_headers` is not edited. No inline `<script>` or `<style>`, no `style=` attribute, no
  `on*=` handler, nothing from another origin, no network API in any script (`fetch`,
  `XMLHttpRequest`, `sendBeacon`, `WebSocket`, `EventSource`, `import()`), and no `//host.tld`
  text in a script (comments always have a space after `//`). Scripts may set CSSOM properties and
  SVG attributes; they never set a `style` attribute.
- **Ten languages.** Every new or changed string lands in all ten dictionaries
  (`src/i18n/{en,cs,de,es,it,nb,pl,sv,ja,zh}.json`); removed keys are deleted from all ten. The
  plan gives `cs` and `en`; the implementer writes the other eight in the same task, naturally and
  in the tone of the existing file. `scripts/i18n-parity.test.mjs` must pass: same keys, same
  `{placeholders}`, same list lengths, no empty string, no exclamation mark (also none in h1–h3).
  In `cs` and `pl`, every one-letter word (cs: k s v z o u a i; pl: a i o u w z) is followed by a
  no-break space U+00A0, never a plain space; the `cs` texts below are written with plain spaces
  for readability. Interface terms use the app's own translation for that language (README,
  "Adding a language", step 1): take them from the app's
  `src/i18n/locales/<code>/common.json` (`nav.cashflow`, `nav.stocks`, `nav.projection`,
  `nav.overview`, `demo.badge`, `demo.topBadge`) and `milestones.json` (`card.title`).
- **Copy rules (spec I):** no speed claim the app cannot keep ("hned po importu", never "za pár
  sekund", "instantly", "in seconds"); nothing that reads as a bank connection (say "export",
  "file", "statement"; never "connects to your bank").
- **Commit messages:** Conventional Commits (`feat(landing): …`, `test(check-dist): …`,
  `chore(screenshots): …`), ending with the line
  `Co-Authored-By: Claude Fable 5.2 <noreply@anthropic.com>`.

## File map

| File (in `Moony-site` unless noted) | Change |
|---|---|
| `src/lib/media-files.mjs` | new: `jpegSize`, `heroFiles` (pure) |
| `scripts/media-files.test.mjs` | new: tests of both, and that all ten recordings exist |
| `scripts/check-dist.mjs` | new `media` check; `video/` excluded from the size budget; `kb` helper at module level |
| `scripts/check-dist.test.mjs` | tests for `media`, for foreign video sources, good-site PASS count 15 → 16 |
| `public/_headers` | cache rule `/video/*` (the CSP line is untouched) |
| `public/js/motion.js` | new: reduced-motion guard for `video[data-motion]` |
| `scripts/motion.test.mjs` | new |
| `src/layouts/Base.astro` | prop `motionGuard`; loads `js/motion.js` in the head |
| `src/pages/index.astro`, `src/pages/[locale]/index.astro` | pass `motionGuard` |
| `public/video/hero-loop-<code>.mp4`, `hero-loop-<code>-poster.jpg` | new, ten pairs |
| `src/lib/media.ts` | new: `heroVideo(locale)` |
| `src/components/landing/Hero.astro` | recording, headline, sample line; facts and preview link gone |
| `public/screenshots/` | new `cashflow`, `stocks`, `projection` per language; old shots deleted |
| `scripts/optimize-shots.mjs` | names and languages from the registry; 720 px copies; no dashboard crop |
| `src/components/landing/Shot.astro` | `layout="hero"` branch removed |
| `src/components/landing/Feature.astro` | eyebrow, small print, `media` slot |
| `src/components/landing/More.astro` | new: "Co dalšího můžete sledovat" |
| `src/components/landing/Open.astro` | new: "Otevřené a vaše" |
| `src/components/landing/Trust.astro` | shorter cards, two side cards (sync, AI) |
| `src/components/landing/Phone.astro` | shorter text, Android as one line |
| `src/components/landing/LandingIcons.astro` | new: the landing page's icon sprite |
| `src/components/Icons.astro` | keeps only the icons every page needs |
| `src/components/landing/{Tracks,Sync,AssistantPreview,McpDiagram}.astro` | deleted |
| `src/components/landing/DownloadTeaser.astro` | Windows notice removed |
| `src/components/landing/GettingStarted.astro` | four steps, the first one "0" |
| `src/components/landing/Faq.astro` | `sample` first, `warning` last |
| `src/components/Landing.astro` | new order |
| `src/components/Nav.astro` | "Features" link → `#money` |
| `public/js/projection.js` | new: the projection model and its slider |
| `scripts/projection.test.mjs` | new |
| `src/data/projection-model.json` | new: the model's numbers |
| `src/components/landing/ProjectionModel.astro` | new |
| `public/styles/site.css` | rules added and removed per task |
| `src/i18n/*.json` (ten) | keys per task |
| `README.md` | public/ files, scripts, screenshots, check-dist list, live-site check |
| `scripts/import-shots.mjs` | new (Task 9): stills → landing pictures |
| app worktree `docs/specs/2026-12-06-hero-loop/record.mjs` | Task 9: `--shots` writes clean PNG stills and a Cashflow still |

## Dependencies

- **Needs nothing from A–H to build Tasks 1–8.** The interim pictures come from today's recording
  and today's screenshots.
- **Task 9 needs A and F merged** (spec: "I's hero recording should be re-made after A ships";
  the Projection picture should show F's inline controls). Run it when the controller says the
  release candidate carrying A and F is in the app worktree.
- **Task 9 edits one app file** (`docs/specs/2026-12-06-hero-loop/record.mjs` in
  `/Users/filipkral/Programování/FinanceApp/Moony-tauri-first-impression`). The app worktree is
  shared with packages A–H: make that edit only when the controller confirms no other writer is
  active there, and commit only that path on `feat/first-impression`.
- **Tokens.** `npm run build` runs `tokens:check` against
  `/Users/filipkral/Programování/FinanceApp/Moony-tauri/docs/design-system/tokens.css` (the main
  checkout). If A's chart-fill token reaches that checkout while this work is open, the build fails
  at its first step: run `npm run tokens:sync` and commit `public/styles/tokens.css` alone as
  `chore: sync design tokens`. The site uses no area fill, so nothing else changes.
- **Shared wording with G.** The three questions are G's sample-card rows. The `cs` wording is the
  spec's; the `en` wording chosen here ("Where the money goes", "How your stocks are doing",
  "Where you'll be in twenty years") should be the one G uses, or be aligned in Task 9.
- The videos are copied (read only) from the main checkout's untracked
  `docs/specs/2026-12-06-hero-loop/`. Nothing is written there.

---

### Task 1: The `media` check in check-dist

**Files:**
- Create: `src/lib/media-files.mjs`, `scripts/media-files.test.mjs`
- Modify: `scripts/check-dist.mjs`, `scripts/check-dist.test.mjs`, `public/_headers`, `README.md`

**Interfaces:**
- Produces: `jpegSize(bytes: Uint8Array): { width: number; height: number }` and
  `heroFiles(locale: string, has: (file: string) => boolean): { locale: string; video: string; poster: string }`
  in `src/lib/media-files.mjs`; the check `media` in `scripts/check-dist.mjs` with
  `VIDEO_FILE_MAX = 3 MiB` and `POSTER_FILE_MAX = 300 KiB`.
- Consumes: nothing.

- [ ] **Step 1: Branch.** In `/Users/filipkral/Programování/FinanceApp/Moony-site`: `git status`
  (clean, on `main`), then `git switch -c feat/first-impression main`. Run `npm test` and
  `npm run build` once to see the baseline pass; note the `size-budget` line.

- [ ] **Step 2: Failing tests for the pure helpers.** Create `scripts/media-files.test.mjs`:

```js
// src/lib/media-files.mjs: the poster size the page declares, and which recording a language shows.
import test from 'node:test';
import assert from 'node:assert/strict';
import { heroFiles, jpegSize } from '../src/lib/media-files.mjs';

/** The smallest bytes jpegSize reads: SOI, a JFIF APP0 segment, a frame header `sof` of width × height, EOI. */
const jpeg = (width, height, sof = 0xc0, before = []) => Buffer.from([
  0xff, 0xd8,
  0xff, 0xe0, 0x00, 0x10, 0x4a, 0x46, 0x49, 0x46, 0x00, 0x01, 0x01, 0x00, 0x00, 0x01, 0x00, 0x01, 0x00, 0x00,
  ...before,
  0xff, sof, 0x00, 0x11, 0x08, height >> 8, height & 255, width >> 8, width & 255, 0x03, 0x01, 0x22, 0x00, 0x02, 0x11, 0x01, 0x03, 0x11, 0x01,
  0xff, 0xd9,
]);

test('jpegSize reads a baseline frame header after an APP0 segment', () => {
  assert.deepEqual(jpegSize(jpeg(1284, 1050)), { width: 1284, height: 1050 });
});

test('jpegSize reads a progressive frame header', () => {
  assert.deepEqual(jpegSize(jpeg(640, 480, 0xc2)), { width: 640, height: 480 });
});

test('jpegSize skips a Huffman table segment, which shares the C0-CF range', () => {
  const dht = [0xff, 0xc4, 0x00, 0x04, 0x00, 0x00];
  assert.deepEqual(jpegSize(jpeg(10, 20, 0xc0, dht)), { width: 10, height: 20 });
});

test('jpegSize throws on a PNG and on a JPEG without a frame header', () => {
  assert.throws(() => jpegSize(Buffer.from('\x89PNG\r\n\x1a\n', 'binary')), /not a JPEG/);
  assert.throws(() => jpegSize(Buffer.from([0xff, 0xd8, 0xff, 0xda, 0x00, 0x02, 0xff, 0xd9])), /no frame header/);
});

test('heroFiles takes the language pair when both files exist', () => {
  assert.deepEqual(heroFiles('cs', () => true), { locale: 'cs', video: 'hero-loop-cs.mp4', poster: 'hero-loop-cs-poster.jpg' });
});

test('heroFiles falls back to English when the video or the poster is missing', () => {
  const only = (files) => (f) => files.includes(f);
  assert.equal(heroFiles('ja', only(['hero-loop-en.mp4', 'hero-loop-en-poster.jpg'])).locale, 'en');
  assert.equal(heroFiles('ja', only(['hero-loop-ja.mp4'])).video, 'hero-loop-en.mp4');
  assert.equal(heroFiles('ja', only(['hero-loop-ja-poster.jpg'])).poster, 'hero-loop-en-poster.jpg');
});
```

  Run `node --test scripts/media-files.test.mjs`. Expected: fails with
  `ERR_MODULE_NOT_FOUND` for `src/lib/media-files.mjs`.

- [ ] **Step 3: Implement** `src/lib/media-files.mjs`:

```js
// Pure helpers for the hero recording, shared by the build (src/lib/media.ts) and scripts/check-dist.mjs.

const u16 = (b, i) => (b[i] << 8) | b[i + 1];

/** Width and height of a JPEG, read from its first frame header (SOF0-SOF15 except DHT C4, JPG C8, DAC CC). */
export function jpegSize(bytes) {
  if (bytes.length < 4 || bytes[0] !== 0xff || bytes[1] !== 0xd8) throw new Error('jpegSize: not a JPEG');
  let i = 2;
  while (i + 3 < bytes.length) {
    if (bytes[i] !== 0xff) throw new Error('jpegSize: corrupt segment');
    const marker = bytes[i + 1];
    if (marker === 0xff) { i += 1; continue; } // fill byte
    if (marker === 0xda || marker === 0xd9) break; // scan data or end of image: no frame header came first
    const length = u16(bytes, i + 2);
    const isFrame = marker >= 0xc0 && marker <= 0xcf && marker !== 0xc4 && marker !== 0xc8 && marker !== 0xcc;
    if (isFrame) return { height: u16(bytes, i + 5), width: u16(bytes, i + 7) };
    i += 2 + length;
  }
  throw new Error('jpegSize: no frame header');
}

/** The recording a language shows: hero-loop-<code>.mp4 with hero-loop-<code>-poster.jpg when both exist, else the English pair. */
export function heroFiles(locale, has) {
  const own = has(`hero-loop-${locale}.mp4`) && has(`hero-loop-${locale}-poster.jpg`);
  const code = own ? locale : 'en';
  return { locale: code, video: `hero-loop-${code}.mp4`, poster: `hero-loop-${code}-poster.jpg` };
}
```

  Run `node --test scripts/media-files.test.mjs`. Expected: 6 passing.

- [ ] **Step 4: Failing tests for the check.** In `scripts/check-dist.test.mjs`:
  - In the first test, change the expected PASS count from `15` to `16`.
  - Append a `// ---- media (the hero recording)` block:

```js
/** A JPEG header jpegSize can read (see scripts/media-files.test.mjs). */
const tinyJpeg = (width, height) => Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10, 0x4a, 0x46, 0x49, 0x46, 0x00, 0x01, 0x01, 0x00, 0x00, 0x01, 0x00, 0x01, 0x00, 0x00, 0xff, 0xc0, 0x00, 0x11, 0x08, height >> 8, height & 255, width >> 8, width & 255, 0x03, 0x01, 0x22, 0x00, 0x02, 0x11, 0x01, 0x03, 0x11, 0x01, 0xff, 0xd9]);
const GOOD_FLAGS = 'autoplay muted loop playsinline preload="metadata" data-motion';
const guardTag = (base, attrs = '') => `<script src="${base}js/motion.js"${attrs}></script>`;
const videoTag = (base, { flags = GOOD_FLAGS, size = 'width="8" height="6"', src = `${base}video/hero-loop-en.mp4`, poster = `${base}video/hero-loop-en-poster.jpg` } = {}) =>
  `<video src="${src}" poster="${poster}" ${size} ${flags}></video>`;

/** The home page with a recording; every part can be swapped for a broken one. */
function withVideo(s, { head = guardTag(s.base), body = `<h1>Home</h1>${videoTag(s.base)}`, video = 'v'.repeat(1024), poster = tinyJpeg(8, 6) } = {}) {
  s.put('js/motion.js', '(function () { document.title = "m"; })();');
  s.put('video/hero-loop-en.mp4', video);
  s.put('video/hero-loop-en-poster.jpg', poster);
  s.put('index.html', page({ base: s.base, extra: head, body }));
}

test('media passes a well-formed recording and counts it', () => {
  for (const base of ['/', '/preview/']) {
    const s = site(base);
    try {
      withVideo(s);
      const r = run(s);
      assert.equal(r.status, 0, r.out);
      assert.match(r.out, /PASS media: 1 video/, r.out);
    } finally { rmSync(s.root, { recursive: true, force: true }); }
  }
});

test('media fires on a video without autoplay, muted, loop, playsinline or data-motion, or with another preload', () => {
  for (const drop of ['autoplay ', 'muted ', 'loop ', 'playsinline ', ' data-motion']) {
    assertFires('media', (s) => withVideo(s, { body: `<h1>Home</h1>${videoTag(s.base, { flags: GOOD_FLAGS.replace(drop, '') })}` }));
  }
  assertFires('media', (s) => withVideo(s, { body: `<h1>Home</h1>${videoTag(s.base, { flags: GOOD_FLAGS.replace('metadata', 'auto') })}` }));
});

test('media fires when width and height are missing or differ from the poster', () => {
  assertFires('media', (s) => withVideo(s, { body: `<h1>Home</h1>${videoTag(s.base, { size: '' })}` }));
  assertFires('media', (s) => withVideo(s, { body: `<h1>Home</h1>${videoTag(s.base, { size: 'width="10" height="6"' })}` }));
});

test('media fires when js/motion.js is missing, twice, deferred, async, a module or after the video', () => {
  assertFires('media', (s) => withVideo(s, { head: '' }));
  assertFires('media', (s) => withVideo(s, { head: guardTag(s.base) + guardTag(s.base) }));
  assertFires('media', (s) => withVideo(s, { head: guardTag(s.base, ' defer') }));
  assertFires('media', (s) => withVideo(s, { head: guardTag(s.base, ' async') }));
  assertFires('media', (s) => withVideo(s, { head: guardTag(s.base, ' type="module"') }));
  assertFires('media', (s) => withVideo(s, { head: '', body: `<h1>Home</h1>${videoTag(s.base)}${guardTag(s.base)}` }));
});

test('media fires on a video over 3 MB and on a poster over 300 KB, and names the file', () => {
  assertFires('media', (s) => withVideo(s, { video: 'v'.repeat(3 * 1024 * 1024 + 1) }));
  assertFires('media', (s) => withVideo(s, { poster: Buffer.concat([tinyJpeg(8, 6), Buffer.alloc(300 * 1024)]) }));
});

test('external-requests fires on a recording or a poster from another host', () => {
  assertFires('external-requests', (s) => withVideo(s, { body: `<h1>Home</h1>${videoTag(s.base, { src: 'https://cdn.example.org/a.mp4' })}` }));
  assertFires('external-requests', (s) => withVideo(s, { body: `<h1>Home</h1>${videoTag(s.base, { poster: 'https://cdn.example.org/a.jpg' })}` }));
});

test('size-budget leaves the video folder out, like screenshots', () => {
  const s = site();
  try {
    withVideo(s, { video: 'v'.repeat(2900 * 1024) });
    s.put('video/notes.js', '/* ' + 'x'.repeat(200 * 1024) + ' */');
    const r = run(s);
    assert.equal(r.status, 0, r.out);
  } finally { rmSync(s.root, { recursive: true, force: true }); }
});
```

  Run `npm test`. Expected: the new tests fail (`media` is not a check yet; the good-site test
  counts 15 PASS lines).

- [ ] **Step 5: Implement the check** in `scripts/check-dist.mjs`:
  - Import: `import { jpegSize } from '../src/lib/media-files.mjs';`
  - `const BUDGET_EXCLUDED = ['screenshots/', 'video/', 'og/'];` and update the comment above
    the budgets ("the screenshot, video and social images do not count").
  - Move `const kb = (n) => \`${(n / 1024).toFixed(1)} KB\`;` from inside `size-budget` to the
    helpers section (size-budget keeps using it).
  - Add the constants and register the check right after `local-assets`:

```js
/** Per-file caps for the hero recording in video/: the spec's "about 1.5 MB" with room, and a poster that is a picture, not a second video. */
const VIDEO_FILE_MAX = 3 * 1024 * 1024;
const POSTER_FILE_MAX = 300 * 1024;

check('media', () => {
  // The hero recording: muted, looping, inline, started by the autoplay attribute, held on its poster by js/motion.js
  // (a classic script that runs before the video can start) when the visitor asks for reduced motion, and sized by its
  // poster so the page does not shift. Where the files come from is external-requests' job; that they exist, local-assets'.
  const problems = [];
  const guard = `${basePath}js/motion.js`;
  let videos = 0;
  for (const p of pages) {
    const list = p.tags.filter((t) => t.name === 'video');
    if (list.length === 0) continue;
    const order = [...p.raw.matchAll(/<(script|video)\b([^>]*)>/gi)].map((m) => ({ name: m[1].toLowerCase(), attrs: parseAttrs(m[2]) }));
    const isGuard = (t) => t.name === 'script' && t.attrs.src === guard;
    const guards = order.filter(isGuard);
    if (guards.length !== 1) problems.push(`${p.rel}: ${guards.length} <script src="${guard}"> tags, expected 1 on a page with a video`);
    else {
      if (order.findIndex(isGuard) > order.findIndex((t) => t.name === 'video')) problems.push(`${p.rel}: js/motion.js is loaded after the video`);
      for (const bad of ['defer', 'async']) if (bad in guards[0].attrs) problems.push(`${p.rel}: js/motion.js has ${bad}, it must run before the video can start`);
      if (guards[0].attrs.type !== undefined) problems.push(`${p.rel}: js/motion.js has type="${guards[0].attrs.type}", it must be a classic script`);
    }
    for (const { attrs } of list) {
      videos++;
      for (const flag of ['autoplay', 'muted', 'loop', 'playsinline', 'data-motion']) if (!(flag in attrs)) problems.push(`${p.rel}: <video> lacks ${flag}`);
      if (attrs.preload !== 'metadata') problems.push(`${p.rel}: <video> has preload="${attrs.preload ?? ''}", expected "metadata"`);
      if (!attrs.src) problems.push(`${p.rel}: <video> has no src`);
      const width = Number(attrs.width);
      const height = Number(attrs.height);
      const sized = Number.isInteger(width) && Number.isInteger(height) && width > 0 && height > 0;
      if (!sized) problems.push(`${p.rel}: <video> needs width and height`);
      if (!attrs.poster) { problems.push(`${p.rel}: <video> has no poster`); continue; }
      const poster = resolveLocal(attrs.poster, p.rel);
      if (!poster.file || !sized) continue; // a missing poster is local-assets' finding, a foreign one external-requests'
      let size;
      try { size = jpegSize(readFileSync(join(dist, poster.file))); } catch (error) { problems.push(`${p.rel}: poster ${poster.file}: ${error.message}`); continue; }
      if (size.width !== width || size.height !== height) problems.push(`${p.rel}: <video> says ${width} × ${height}, its poster ${poster.file} is ${size.width} × ${size.height}`);
    }
  }
  for (const f of files) {
    const rel = posixRel(f);
    if (!rel.startsWith('video/')) continue;
    const size = statSync(f).size;
    if (/\.mp4$/i.test(rel) && size > VIDEO_FILE_MAX) problems.push(`${rel} is ${kb(size)}, over the ${kb(VIDEO_FILE_MAX)} a video may take`);
    if (/\.jpe?g$/i.test(rel) && size > POSTER_FILE_MAX) problems.push(`${rel} is ${kb(size)}, over the ${kb(POSTER_FILE_MAX)} a poster may take`);
  }
  return {
    problems,
    summary: `${videos} video(s) muted, looping, inline, autoplay, preload=metadata, sized by their poster and behind js/motion.js; videos within ${kb(VIDEO_FILE_MAX)}, posters within ${kb(POSTER_FILE_MAX)}`,
  };
});
```

  Run `npm test`. Expected: all pass, including the 16 PASS lines of the good site.

- [ ] **Step 6: Cache rule.** In `public/_headers`, after the `/screenshots/*` rule, add (the CSP
  line stays byte-for-byte the same):

```
/video/*
  Cache-Control: public, max-age=604800
```

- [ ] **Step 7: README.** In "Build", extend the list of what the checks fail on with "a
  `<video>` without `autoplay`, `muted`, `loop`, `playsinline`, `preload="metadata"`, `data-motion`
  and a JPEG poster of its own width and height, a page with a video that does not load
  `js/motion.js` once as a classic script before it, or a video file over 3 MB or a poster over
  300 KB", and "(screenshots, videos and social images excluded)" in the budget sentence. In
  "What lives in `public/`", in the `_headers` item, name the cache rule for `video/`.

- [ ] **Step 8: Gates and commit.** `npm test && npm run build`, then

```bash
git add src/lib/media-files.mjs scripts/media-files.test.mjs scripts/check-dist.mjs scripts/check-dist.test.mjs public/_headers README.md
git commit -m "test(check-dist): media check for the hero recording

A video must be muted, looping, inline, started by the autoplay attribute,
sized by its poster and guarded by js/motion.js; video files are capped at
3 MB and posters at 300 KB, and the video folder stays out of the HTML,
CSS and JS budgets like screenshots.

Co-Authored-By: Claude Fable 5.2 <noreply@anthropic.com>"
```

---

### Task 2: The reduced-motion guard `js/motion.js`

**Files:**
- Create: `public/js/motion.js`, `scripts/motion.test.mjs`
- Modify: `src/layouts/Base.astro`, `src/pages/index.astro`, `src/pages/[locale]/index.astro`, `README.md`

**Interfaces:**
- Produces: the contract "a `video[data-motion]` never starts while `(prefers-reduced-motion: reduce)` matches; it starts when the preference is turned off"; `Base` prop `motionGuard?: boolean` that emits `<script src="{base}js/motion.js">` (classic, blocking) right after `js/lang.js`.
- Consumes: the `media` check (Task 1) enforces the script's place.

Why a script and not pure markup: a `<video>` cannot pick a media query the way `<picture>` does
(only Safari plays MP4 inside `<img>`), so markup alone cannot keep the video from starting. A
classic blocking same-origin script in the `<head>` registers its `play` listener before the
video element exists, passes `check-dist` (no inline code, no network API) and needs no CSP
change. Task 3 adds a CSS rule that shows the poster image instead of the video under reduced
motion, so a visitor without script sees no motion either.

- [ ] **Step 1: Failing tests.** Create `scripts/motion.test.mjs`:

```js
// public/js/motion.js keeps video[data-motion] on its poster while the visitor asks for reduced motion.
// The script runs in node:vm against fakes of window.matchMedia, document and two videos (one guarded, one not).
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';

const source = readFileSync(new URL('../public/js/motion.js', import.meta.url), 'utf8');

function fakeVideo(guarded) {
  const attrs = new Set(['autoplay']);
  return {
    guarded, autoplay: true, paused: false, loads: 0, plays: 0, dataset: {},
    hasAttribute: (n) => attrs.has(n), removeAttribute: (n) => attrs.delete(n),
    pause() { this.paused = true; }, load() { this.loads += 1; },
    play() { this.plays += 1; this.paused = false; return Promise.resolve(); },
    matches(selector) { return selector === 'video[data-motion]' && this.guarded; },
  };
}

function visit({ reduce = false, legacy = false, withMatchMedia = true } = {}) {
  const listeners = {};
  const query = { matches: reduce, handlers: [] };
  if (legacy) query.addListener = (fn) => query.handlers.push(fn);
  else query.addEventListener = (type, fn) => { if (type === 'change') query.handlers.push(fn); };
  const videos = [fakeVideo(true), fakeVideo(false)];
  const document = {
    addEventListener(type, fn, capture) { (listeners[type] ||= []).push({ fn, capture }); },
    querySelectorAll: (selector) => (selector === 'video[data-motion]' ? videos.filter((v) => v.guarded) : []),
  };
  const window = withMatchMedia ? { matchMedia: (q) => (q === '(prefers-reduced-motion: reduce)' ? query : null) } : {};
  vm.runInNewContext(source, { window, document });
  const fire = (type, event) => (listeners[type] || []).forEach((l) => l.fn(event));
  const change = (matches) => { query.matches = matches; query.handlers.forEach((fn) => fn({ matches })); };
  return { videos, fire, change, listeners };
}

const held = (v) => !v.hasAttribute('autoplay') && v.autoplay === false && v.paused && v.loads === 1 && v.dataset.motionHeld === '1';

test('with reduced motion the guarded video is held on its poster when the page is parsed; others are left alone', () => {
  const { videos: [guarded, other], fire } = visit({ reduce: true });
  fire('DOMContentLoaded');
  assert.ok(held(guarded));
  assert.ok(other.hasAttribute('autoplay') && other.loads === 0 && !other.paused);
});

test('a play event under reduced motion is held at once, and only once', () => {
  const { videos: [guarded], fire } = visit({ reduce: true });
  fire('play', { target: guarded });
  fire('DOMContentLoaded');
  assert.ok(held(guarded));
});

test('the play listener sits in the capture phase, because play does not bubble', () => {
  const { listeners } = visit({ reduce: true });
  assert.equal(listeners.play.length, 1);
  assert.equal(listeners.play[0].capture, true);
});

test('without reduced motion nothing changes', () => {
  const { videos: [guarded], fire } = visit({ reduce: false });
  fire('DOMContentLoaded');
  fire('play', { target: guarded });
  assert.ok(guarded.hasAttribute('autoplay') && guarded.loads === 0 && !guarded.paused);
});

test('turning reduced motion on holds the video, turning it off starts it again', () => {
  const { videos: [guarded], change } = visit({ reduce: false });
  change(true);
  assert.ok(held(guarded));
  change(false);
  assert.equal(guarded.plays, 1);
  assert.equal(guarded.autoplay, true);
  assert.equal(guarded.dataset.motionHeld, undefined);
});

test('older Safari (addListener) is followed too', () => {
  const { videos: [guarded], change } = visit({ reduce: false, legacy: true });
  change(true);
  assert.ok(held(guarded));
});

test('a browser without matchMedia: nothing registered, nothing thrown', () => {
  let r;
  assert.doesNotThrow(() => { r = visit({ withMatchMedia: false }); });
  assert.deepEqual(Object.keys(r.listeners), []);
});
```

  Run `node --test scripts/motion.test.mjs`. Expected: fails with `ENOENT` for
  `public/js/motion.js`.

- [ ] **Step 2: Implement** `public/js/motion.js`:

```js
// Keeps the landing page's recording (video[data-motion]) on its poster while the visitor asks for reduced motion.
// A classic blocking script in the head, so its listener exists before the video can start; the CSP allows no inline code.
// It makes no request: it only pauses, resets and restarts the element.
(function () {
  if (typeof window.matchMedia !== 'function') return;
  var query = window.matchMedia('(prefers-reduced-motion: reduce)');
  if (!query) return;
  var SELECTOR = 'video[data-motion]';

  function hold(video) {
    if (video.dataset.motionHeld === '1') return;
    video.dataset.motionHeld = '1';
    video.removeAttribute('autoplay');
    video.autoplay = false;
    video.pause();
    video.load(); // back to the poster
  }
  function resume(video) {
    delete video.dataset.motionHeld;
    video.autoplay = true;
    var started = video.play();
    if (started && typeof started.catch === 'function') started.catch(function () {});
  }
  function each(fn) {
    var list = document.querySelectorAll(SELECTOR);
    for (var i = 0; i < list.length; i++) fn(list[i]);
  }

  // A start by the autoplay attribute arrives as a play event; it does not bubble, so it is caught on the way down.
  document.addEventListener('play', function (event) {
    var video = event.target;
    if (query.matches && video && typeof video.matches === 'function' && video.matches(SELECTOR)) hold(video);
  }, true);
  document.addEventListener('DOMContentLoaded', function () {
    if (query.matches) each(hold);
  });
  function changed() {
    each(query.matches ? hold : resume);
  }
  if (typeof query.addEventListener === 'function') query.addEventListener('change', changed);
  else if (typeof query.addListener === 'function') query.addListener(changed);
})();
```

  Run `node --test scripts/motion.test.mjs`. Expected: 7 passing.

- [ ] **Step 3: Load it on the landing pages.** In `src/layouts/Base.astro` add to `Props`:

```ts
  /** The page shows the hero recording: load js/motion.js (blocking, before the stylesheets), which holds it on its poster under reduced motion. */
  motionGuard?: boolean;
```

  destructure `motionGuard = false`, and right after the `js/lang.js` script tag emit
  `{motionGuard && <script is:inline src={asset('js/motion.js')}></script>}`. Pass `motionGuard`
  from `src/pages/index.astro` and `src/pages/[locale]/index.astro` (`<Base … path="" motionGuard>`).
  No other page gets it.

- [ ] **Step 4: README.** In "What lives in `public/`", replace the `js/os.js` item's claim "the
  only script on the site" with a list of the scripts: `js/lang.js` (language, every page),
  `js/os.js` (download links, every page), `js/motion.js` ("the landing page only: holds the hero
  recording on its poster while the visitor's system asks for reduced motion; a classic blocking
  script in the head so it is in place before the video can start"). Each is a file of its own
  because the CSP allows no inline script, and none may use a network API (check-dist scans them).

- [ ] **Step 5: Gates and commit.** `npm test && npm run build`; open `dist/cs/index.html` and
  confirm `<script src="/js/motion.js"></script>` directly after the `lang.js` tag and absent from
  `dist/cs/download/index.html`.

```bash
git add public/js/motion.js scripts/motion.test.mjs src/layouts/Base.astro src/pages/index.astro "src/pages/[locale]/index.astro" README.md
git commit -m "feat(landing): reduced-motion guard for the hero recording

Co-Authored-By: Claude Fable 5.2 <noreply@anthropic.com>"
```

---

### Task 3: Hero with the recording and the sample line (I2, first part of I4)

**Files:**
- Create: `public/video/hero-loop-{en,cs,de,es,it,nb,pl,sv,ja,zh}.mp4` and `…-poster.jpg`, `src/lib/media.ts`
- Modify: `src/components/landing/Hero.astro`, `public/styles/site.css`, `scripts/media-files.test.mjs`, `src/i18n/*.json` (ten), `README.md`

**Interfaces:**
- Produces: `heroVideo(locale: Locale): { src: string; poster: string; width: number; height: number }` in `src/lib/media.ts`.
- Consumes: `heroFiles`, `jpegSize` (Task 1); `motionGuard` on the landing pages (Task 2).

- [ ] **Step 1: Copy the recordings.**

```bash
mkdir -p public/video
SRC=/Users/filipkral/Programování/FinanceApp/Moony-tauri/docs/specs/2026-12-06-hero-loop
for l in en cs de es it nb pl sv ja zh; do cp "$SRC/hero-loop-$l.mp4" "$SRC/hero-loop-$l-poster.jpg" public/video/; done
ls -l public/video   # 20 files; videos 1.4–1.7 MB, posters 77–92 KB
```

  These are the recordings of 6 December (today's app: 30-day start, gradient fill). Task 9
  replaces all twenty files.

- [ ] **Step 2: Test that every language has its pair.** Append to `scripts/media-files.test.mjs`:

```js
import { existsSync, readFileSync } from 'node:fs';
const registry = JSON.parse(readFileSync(new URL('../src/locales.json', import.meta.url), 'utf8'));
const video = (f) => new URL(`../public/video/${f}`, import.meta.url);

test('every registered language has its own recording and poster, all of one size', () => {
  const sizes = new Set();
  for (const { code } of registry) {
    const files = heroFiles(code, (f) => existsSync(video(f)));
    assert.equal(files.locale, code, `${code} falls back to English: public/video/hero-loop-${code}.mp4 or its poster is missing`);
    const { width, height } = jpegSize(readFileSync(video(files.poster)));
    sizes.add(`${width}x${height}`);
  }
  assert.equal(sizes.size, 1, `posters differ in size: ${[...sizes].join(', ')}`);
});
```

  (Move the two new imports to the top of the file.) Run `node --test scripts/media-files.test.mjs`:
  passes with the files from Step 1; it fails if Step 1 is skipped.

- [ ] **Step 3: `src/lib/media.ts`.**

```ts
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { asset, type Locale } from '../i18n';
import { heroFiles, jpegSize } from './media-files.mjs';

/** The hero recordings: public/video/hero-loop-<code>.mp4 with hero-loop-<code>-poster.jpg. */
const dir = join(process.cwd(), 'public', 'video');

/** The recording and poster a locale shows (English when it has none), with the poster's size for width and height. */
export function heroVideo(locale: Locale): { src: string; poster: string; width: number; height: number } {
  const files = heroFiles(locale, (file: string) => existsSync(join(dir, file)));
  const { width, height } = jpegSize(readFileSync(join(dir, files.poster)));
  return { src: asset(`video/${files.video}`), poster: asset(`video/${files.poster}`), width, height };
}
```

- [ ] **Step 4: Hero markup.** `src/components/landing/Hero.astro` becomes (structure; class names
  are the site's and the prototype's):

```astro
<section class="hero-section">
  <div class="wrap hero-grid">
    <div class="hero-copy">
      <div class="eyebrow">{t(locale, 'hero.eyebrow')}</div>
      <h1>{t(locale, 'site.tagline')}</h1>
      <p class="lead">{t(locale, 'hero.lead')}</p>
      <div class="cta">
        <!-- today's #dl-primary download button, unchanged (data-platform-link and data-* labels) -->
        <a class="hero-preview link" href="#iphone">{t(locale, 'hero.ctaPhone')}</a>
      </div>
      <p class="sample-note"><span class="badge badge--outline">{t(locale, 'hero.sampleBadge')}</span><span><b>{t(locale, 'hero.sampleStrong')}</b> {t(locale, 'hero.sampleRest')}</span></p>
      <p class="cta-note">{t(locale, 'hero.noteStrong')} · {tf(locale, 'hero.noteRest', { version: release.version })}</p>
    </div>
    <figure class="hero-visual">
      <div class="frame hero-video">
        <video src={video.src} poster={video.poster} width={video.width} height={video.height} autoplay muted loop playsinline preload="metadata" data-motion aria-label={t(locale, 'hero.alt')}></video>
        <img src={video.poster} width={video.width} height={video.height} alt={t(locale, 'hero.alt')} loading="lazy" decoding="async" />
      </div>
      <figcaption class="frame-caption">{t(locale, 'hero.caption')}</figcaption>
    </figure>
  </div>
</section>
```

  with `const video = heroVideo(locale);` in the frontmatter. The `facts` list, the
  `hero.ctaPreview` link ("Take a look inside ↓", which pointed at the removed `#overview`) and the
  `Shot` import go. The `<img>` is the same file as the poster (no extra bytes): it is hidden by CSS
  and shown instead of the video under reduced motion, which covers a visitor without script.

- [ ] **Step 5: CSS** (`public/styles/site.css`, hero block):

```css
/* The sample profile is said under the download button (spec I4); the dashed badge is the app's "sample" mark. */
.sample-note { display: flex; gap: 10px; align-items: flex-start; margin-top: 14px; max-width: 390px; color: var(--ink-2); font-size: 13.5px; line-height: 1.45; }
.sample-note .badge { flex: none; }
.sample-note b { color: var(--ink); font-weight: 650; }
/* The recording; under reduced motion its poster is shown instead (js/motion.js also keeps the video from starting). */
.hero-video video, .hero-video img { display: block; width: 100%; height: auto; background: var(--paper); }
.hero-video img { display: none; }
@media (prefers-reduced-motion: reduce) { .hero-video video { display: none; } .hero-video img { display: block; } }
```

  In the `max-width: 1000px` block add `.sample-note { max-width: 560px; }`; add
  `@media (max-width: 560px) { .hero-copy h1 { font-size: 34px; } }`. Delete the `.facts`,
  `.facts li` and `.facts .ic` rules.

- [ ] **Step 6: Strings** (namespace = top-level key in `src/i18n/<code>.json`):

| Key | cs | en |
|---|---|---|
| `site.tagline` (changed; h1 and `<title>`) | Celé vaše čisté jmění. Jen na vašich zařízeních. | Your whole net worth. Only on your devices. |
| `hero.lead` (changed) | Moony ukládá vaše finanční data šifrovaně a jen u vás. Bez registrace a bez sledování. | Moony stores your financial data encrypted and only with you. No sign-up and no tracking. |
| `hero.alt` (changed; video label and poster alt) | Záznam z aplikace: Přehled, Akcie a Projekce v ukázkovém profilu | A recording of the app: Overview, Stocks and Projection in the sample profile |
| `hero.sampleBadge` (new; = app `common:demo.badge`) | Ukázka | Sample |
| `hero.sampleStrong` (new) | Otevře se s ukázkovým profilem. | It opens with a sample profile. |
| `hero.sampleRest` (new) | Bez registrace a bez hesla, se čtyřmi roky historie. Vlastní profil si založíte, až budete chtít. | No sign-up and no password, with four years of history. You create your own profile when you are ready. |
| `hero.facts` (object), `hero.ctaPreview` | removed | removed |

  `hero.eyebrow` ("Osobní finance pro váš počítač a iPhone") and `hero.caption` ("Skutečná
  aplikace, ukázková data") already say what the spec asks; unchanged. In `hero.alt`, the three
  screen names are the app's `nav.overview`, `nav.stocks`, `nav.projection` in each language.

- [ ] **Step 7: README.** In "What lives in `public/`", add `video/`: "the hero recording, one
  `hero-loop-<code>.mp4` (about 20 s, silent, 1284 × 1050, about 1.5 MB) and one
  `hero-loop-<code>-poster.jpg` per language; a language without its pair shows the English one.
  Made with `docs/specs/2026-12-06-hero-loop/record.mjs` and `encode.py` in the app repository;
  re-record after a release that changes the Overview, Stocks or Projection screens." In
  "5. Check the live site", add
  `curl -sI -H 'Range: bytes=0-1' https://moonyfinance.com/video/hero-loop-en.mp4 | grep -iE '^HTTP|content-range'`
  with "must answer `206` and a `content-range`: Safari plays a video only from a server that
  answers byte ranges".

- [ ] **Step 8: Gates and commit.** `npm test && npm run build` (the `media` check now reports
  `10 video(s)`: the English root and nine locale home pages).

```bash
git add public/video src/lib/media.ts src/components/landing/Hero.astro public/styles/site.css scripts/media-files.test.mjs src/i18n README.md
git commit -m "feat(landing): hero with the app recording in the page's language

Headline B, a shorter lead, the sample profile said under the download
button, and a silent looping recording per language (English fallback)
with its poster; under reduced motion the poster stands in.

Co-Authored-By: Claude Fable 5.2 <noreply@anthropic.com>"
```

---

### Task 4: Interim pictures: Cashflow, the stocks list, Projection (I3, interim)

**Files:**
- Create: `public/screenshots/{stocks,projection}{,-cs,-de,-es,-it,-nb,-pl,-sv,-ja,-zh}{,-720}.{png,webp}`
- Replace: `public/screenshots/cashflow{,-cs}{,-720}.png`, create their `.webp`
- Delete: `public/screenshots/dashboard*` (unused since Task 3)
- Modify: `scripts/optimize-shots.mjs`, `src/components/landing/Shot.astro`, `README.md`

**Interfaces:**
- Produces: landing pictures named `cashflow`, `stocks`, `projection` (`<name>.png` English,
  `<name>-<code>.png` other languages, each with `-720.png` and `.webp` twins), read by
  `shot(name, locale)` in `src/lib/shots.ts` (unchanged: a language without its file shows the
  English one).
- Consumes: the recordings in `public/video/` (Task 3).

Interim origin, replaced in Task 9: Stocks and Projection are stills from each language's
recording (already cropped to the content, 1284 px wide); Cashflow is today's English and Czech
screenshot with the sidebar cut off (other languages show the English one until Task 9).

- [ ] **Step 1: Stills from the recordings.** The stocks list is on screen at about 57.5 % of each
  recording and the 20-year Projection, before the cursor reaches the chart, at about 70 %:

```bash
cd /Users/filipkral/Programování/FinanceApp/Moony-site
for l in en cs de es it nb pl sv ja zh; do
  v=public/video/hero-loop-$l.mp4
  d=$(ffprobe -v error -show_entries format=duration -of csv=p=0 "$v")
  suffix=$([ "$l" = en ] && echo "" || echo "-$l")
  ffmpeg -loglevel error -y -ss "$(echo "$d * 0.575" | bc -l)" -i "$v" -frames:v 1 "public/screenshots/stocks$suffix.png"
  ffmpeg -loglevel error -y -ss "$(echo "$d * 0.70" | bc -l)" -i "$v" -frames:v 1 "public/screenshots/projection$suffix.png"
done
```

  Look at all twenty PNGs (Read tool). Each stocks still must show the "Pozice" table (several
  rows, no cross-fade with another screen); each projection still must show the 20-year view
  (the "20" option selected) with no second screen fading in. For any still that misses, move its
  time by 0.3 s (stocks: earlier while the table is not yet in view, later while fading; projection:
  later while fading in, earlier once the "30" option is active) and extract it again. The fake
  cursor of the recording may show; that is accepted for the interim pictures.

- [ ] **Step 2: Cashflow without the sidebar.** The sidebar of today's 1440 × 900 shots ends at
  x = 263 (border); confirm on both files with
  `magick public/screenshots/cashflow.png -crop 60x1+230+450 -depth 8 txt:- | sed -n '34,36p'`
  (the colour changes between x = 32 and 33 of the crop), then:

```bash
for f in cashflow cashflow-cs; do
  ffmpeg -loglevel error -y -i public/screenshots/$f.png -vf crop=1176:900:264:0 public/screenshots/$f.content.png && mv public/screenshots/$f.content.png public/screenshots/$f.png
done
```

- [ ] **Step 3: `scripts/optimize-shots.mjs`.** Rewrite it so the landing pictures come from one
  list and every registered language:

```js
// Run after replacing a landing picture (public/screenshots/<name>.png for English, <name>-<code>.png for another language).
// Writes each picture's 720 px wide copy (<name>[-<code>]-720.png) and a WebP twin of both. Requires cwebp, and sips or ImageMagick.
// PNG files stay as fallbacks. A language without its own picture shows the English one (src/lib/shots.ts).
import { existsSync, readFileSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const dir = fileURLToPath(new URL('../public/screenshots/', import.meta.url));
const registry = JSON.parse(readFileSync(new URL('../src/locales.json', import.meta.url), 'utf8'));
const NAMES = ['cashflow', 'stocks', 'projection', 'phone-overview'];

function copy720(stem) {
  try {
    execFileSync('sips', ['--resampleWidth', '720', `${stem}.png`, '--out', `${stem}-720.png`], { stdio: 'ignore' });
  } catch {
    execFileSync('magick', [`${stem}.png`, '-resize', '720x', `${stem}-720.png`]);
  }
}

let count = 0;
for (const name of NAMES) {
  for (const { code } of registry) {
    const stem = dir + name + (code === 'en' ? '' : `-${code}`);
    if (!existsSync(`${stem}.png`)) continue;
    copy720(stem);
    for (const size of ['', '-720']) execFileSync('cwebp', ['-quiet', '-q', '88', '-m', '6', `${stem}${size}.png`, '-o', `${stem}${size}.webp`]);
    count++;
  }
}
console.log(`screenshots: ${count} pictures, each with a 720 px copy and WebP twins`);
```

  Run `npm run shots:optimize`. Expected: `screenshots: 23 pictures …` (stocks 10, projection 10,
  cashflow 2, phone-overview 1).

- [ ] **Step 4: Shot without the hero crop.** In `src/components/landing/Shot.astro` remove the
  `layout` prop, the `hero` sizes and the `<source media="(max-width: 600px)" … -mobile.webp>`
  line; keep the `single` sizes as the only `sizes` value.

- [ ] **Step 5: Delete the dashboard shots.** `git rm public/screenshots/dashboard*` (PNG, WebP,
  720 px and `-mobile.webp`, English and Czech). `account-detail*`, `stocks-analysis*`, `loans*` and
  `planning*` stay until Task 5 switches the sections.

- [ ] **Step 6: README.** Rewrite the screenshot paragraphs of "What lives in `public/`": the
  landing pictures are `cashflow`, `stocks` and `projection` per language plus the English
  `phone-overview`; English is `<name>.png`, another language `<name>-<code>.png`; after replacing
  one run `npm run shots:optimize` (it writes the 720 px copies and the WebP twins); the pictures
  come from the sample profile through `record.mjs --shots` and `scripts/import-shots.mjs` (Task 9
  adds that script; until then the README says the current pictures are interim stills from the
  recording and today's Cashflow shot). Drop the sips loop, the "four screenshots" sentence and the
  dashboard close-up sentence.

- [ ] **Step 7: Gates and commit.** `npm test && npm run build`.

```bash
git add public/screenshots scripts/optimize-shots.mjs src/components/landing/Shot.astro README.md
git commit -m "chore(screenshots): interim Cashflow, stocks and Projection pictures per language

Stocks and Projection are stills from each language's recording; Cashflow
is today's shot without the sidebar. The dashboard shots go with the old
hero.

Co-Authored-By: Claude Fable 5.2 <noreply@anthropic.com>"
```

  (`git add public/screenshots` also stages the deletions from Step 5.)

---

### Task 5: Page order and sections (I1)

**Files:**
- Create: `src/components/landing/More.astro`, `src/components/landing/Open.astro`, `src/components/landing/LandingIcons.astro`
- Modify: `src/components/Landing.astro`, `src/components/landing/Feature.astro`, `src/components/landing/Trust.astro`, `src/components/landing/Phone.astro`, `src/components/landing/DownloadTeaser.astro`, `src/components/Icons.astro`, `src/components/Nav.astro`, `public/styles/site.css`, `src/i18n/*.json`, `README.md`
- Delete: `src/components/landing/{Tracks,Sync,AssistantPreview,McpDiagram}.astro`, `public/screenshots/{account-detail,stocks-analysis,loans,planning}*`

**Interfaces:**
- Produces: `Feature` props `{ locale, k, id, shot, flip? }` reading `${k}.eyebrow`, `.title`,
  `.text`, `.bullets`, `.small`, `.alt`, with a named slot `media` whose fallback is today's
  `<figure class="shot feature__media"><Shot …/></figure>`; section ids `money`, `stocks`,
  `projection`, `more`, `iphone`, `open`, `privacy` (side cards `sync`, `assistant`), `download`,
  `start`, `faq`.
- Consumes: the pictures of Task 4.

- [ ] **Step 1: Icon sprites.** Create `src/components/landing/LandingIcons.astro`, an
  `<svg class="sprite" width="0" height="0" aria-hidden="true">` with the symbols the landing page
  uses: `i-check`, `i-lock`, `i-shield`, `i-info`, `i-home`, `i-card`, `i-coin`, `i-doc`, `i-grid`
  (moved from `Icons.astro`, same paths) and the new `i-calendar`, `i-code`, `i-folder`, `i-server`,
  `i-upload` (paths from the prototype, lines 404, 415, 418–420). `src/components/Icons.astro`
  keeps only `i-download`, `i-github`, `i-globe`, `i-chevron` (Nav, 404); `i-arrow`, `i-bank`,
  `i-trend`, `i-pig`, `i-chart`, `i-settings` go (nothing uses them after this task; confirm with
  `grep -rn "#i-" src`). This keeps the per-locale HTML budget: the sprite is on every page, the
  landing icons only on the landing page.

- [ ] **Step 2: Feature.** In `Feature.astro`: an `<div class="eyebrow">{p('eyebrow')}</div>` above
  the `h2`; after the ticks `<p class="feature__small">{p('small')}</p>` (before the default slot,
  which stays); the picture becomes
  `<slot name="media"><figure class="shot feature__media"><Shot locale={locale} name={shot} alt={p('alt')} /></figure></slot>`.

- [ ] **Step 3: More, Open, Trust, Phone, Download.**
  - `More.astro`: `<section class="block" id="more">`, `.block-head` with `more.title` (h2.title)
    and `more.text`, a `ul.more-grid` of six `li.more` (ids and icons: `realEstate` i-home, `loans`
    i-card, `insurance` i-shield, `crypto` i-coin, `assets` i-doc, `deadlines` i-calendar), each a
    `span.logo.logo--soft` icon, `h3` name, `p` line and (with `rich` from `../../lib/rich`)
    `<div class="more__datum" set:html={rich(t(locale, \`more.items.${id}.datum\`))} />` (bold
    through `**…**`), then `p.more-foot` with `more.foot`.
  - `Open.astro`: `<section class="block open-band" id="open">`, `.block-head` with `open.title`
    and `open.text`, `ul.open-list` of eight `li.open-item` (ids and icons: `source` i-code,
    `folder` i-folder, `mcp` i-grid, `server` i-server, `imports` i-download, `export` i-upload,
    `languages` i-globe, `currencies` i-coin; `b` name, `small` line), and `div.open-foot` with two
    `LanguageLink`s, `hreflang="en"`: `repoUrl` → `open.code`, `${repoUrl}/discussions` →
    `open.feedback`.
  - `Trust.astro`: the three cards stay with shorter texts; after `p.trust__link` a
    `div.side-cards` with `div.side-card#sync` (`h3`: `trust.sync.title` +
    `span.badge` `trust.sync.badge`; `p` `trust.sync.text`; `a.link` to
    `href(locale, 'help/#sync')` with `trust.sync.link`) and `div.side-card#assistant` (`h3`:
    `trust.assistant.title` + `span.badge` `assistant.badge`; `p` `trust.assistant.text`; `a.link`
    to `href(locale, 'ai-integration/')` with `trust.assistant.link`). The id `sync` must stay on
    the landing page: check-dist's `release-links` check keys on it.
  - `Phone.astro`: `phone__android` becomes `<p class="phone__android">{t(locale, 'phone.android')}</p>`
    (no badge).
  - `DownloadTeaser.astro`: remove `p.download-invite__notice` (the Windows warning stays in the
    FAQ and on the download page).

- [ ] **Step 4: Landing order.** `src/components/Landing.astro`:

```astro
<LandingIcons />
<Hero locale={locale} />
<Feature locale={locale} k="features.money" id="money" shot="cashflow" />
<Feature locale={locale} k="features.stocks" id="stocks" shot="stocks" flip />
<Feature locale={locale} k="features.projection" id="projection" shot="projection" />
<More locale={locale} />
<Phone locale={locale} />
<Open locale={locale} />
<Trust locale={locale} />
<DownloadTeaser locale={locale} />
<GettingStarted locale={locale} />
<Faq locale={locale} />
```

  The inline `#overview` section, the `aside.maker` and the imports of `Tracks`, `Sync`,
  `AssistantPreview`, `LanguageLink`, `repoUrl`, `tList` go; delete the four component files.
  In `Nav.astro` the "Features" link becomes `home + '#money'`.

- [ ] **Step 5: CSS.** Add (from the prototype, converted to the site's media queries):
  - `.feature__copy .eyebrow { margin-bottom: 12px; }` and
    `.feature__body .feature__small { margin-top: 16px; color: var(--ink-4); font-size: 13px; line-height: 1.5; }`
    (it must beat `.feature__body p`).
  - The more grid: prototype lines 270–279 (`.more-grid` … `.more-foot`).
  - The open band: prototype lines 303–310.
  - The side cards: prototype lines 318–322.
  - Responsive: in `@media (max-width: 1000px)` `.open-list, .more-grid { grid-template-columns: repeat(2, minmax(0, 1fr)); }`;
    in `@media (max-width: 820px)` `.side-cards { grid-template-columns: minmax(0, 1fr); }`;
    a new `@media (max-width: 560px) { .open-list, .more-grid { grid-template-columns: minmax(0, 1fr); } }`.
  - Delete the rules that only the removed markup used: `section.overview`, `.overview__*`,
    `.feature-details*` (and `.track-details summary` in the shared selector), `.tracks`, `.track*`,
    `.track-section`, `.tracks-foot`, `.sync .block-head*`, `.sync__note*`, `.trust--two` (keep
    `.dl-grid--two`), `.trust__card h3 .badge`, `.maker*`, `.download-invite__notice` (both),
    `.assistant-preview*`, `.mcp-flow*`, `.phone-sync*` if unused. Before deleting a selector run
    `grep -rn "<class>" src` and keep it if anything still uses it.

- [ ] **Step 6: Strings.** New, changed and removed keys (all ten languages):

| Key | cs | en |
|---|---|---|
| `features.money.eyebrow` | Cashflow | Cashflow |
| `features.money.title` | Kam mizí peníze | Where the money goes |
| `features.money.text` | Přetáhněte do Moony výpisy za celý rok a hned po importu uvidíte, kam peníze odešly: po měsících i po kategoriích. | Drop a whole year of statements into Moony and see right after the import where the money went: by month and by category. |
| `features.money.bullets` (4) | Import z exportu vaší banky: CSV, CAMT.053, MT940, OFX/QFX a QIF · Platby se řadí do kategorií podle pravidel, která si upravíte · Duplicitní platby se přeskočí, nepovedený import vrátíte · Limity a výdajové plány na dovolenou nebo dárky | Import your bank’s export: CSV, CAMT.053, MT940, OFX/QFX and QIF · Payments are sorted into categories by rules you can edit · Duplicate payments are skipped, and an import can be undone · Limits and spending plans for holidays or gifts |
| `features.money.small` | Přímé napojení na banku Moony nemá: importujete soubor, který si z banky stáhnete. | Moony does not connect to your bank: you import a file you download from it. |
| `features.money.alt` | Cashflow ukázkového profilu: příjmy a výdaje po měsících a výdaje podle kategorií | Cashflow of the sample profile: income and spending by month, and spending by category |
| `features.stocks.eyebrow` | Akcie | Stocks |
| `features.stocks.title` | Jak si vedou akcie | How your stocks are doing |
| `features.stocks.text` | Každá pozice s aktuální cenou, hodnotou a výnosem. Akcie, ETF i krypto, vlastní vklady oddělené od výnosu. | Every position with its current price, value and return. Stocks, ETFs and crypto, with what you put in kept apart from what it earned. |
| `features.stocks.bullets` (3) | Aktuální ceny akcií a kryptoměn · Přijaté dividendy a výsledek každého prodeje · Import z XTB, Trading 212, Degiro a IBKR | Up-to-date stock and crypto prices · Dividends received and the result of every sale · Import from XTB, Trading 212, Degiro and IBKR |
| `features.stocks.small` | Hlubší rozbor je o klik dál: časově vážený výnos, dividendy, propad od maxima. | A deeper analysis is one click away: time-weighted return, dividends, drawdown from the peak. |
| `features.stocks.alt` | Seznam akcií ukázkového profilu s hodnotou a výnosem každé pozice | The sample profile’s stock list with the value and return of each position |
| `features.projection.eyebrow` | Projekce | Projection |
| `features.projection.title` | Co bude za dvacet let | Where you’ll be in twenty years |
| `features.projection.text` | Moony vezme to, co dnes vlastníte a dlužíte, a ukáže, kam to může dojít: s výnosy, které zvolíte, a s tím, co měsíčně odložíte. | Moony takes what you own and owe today and shows where it could lead: with the returns you choose and what you put aside each month. |
| `features.projection.bullets` (3) | Rozpětí horšího a lepšího scénáře · Kolik přinesou vklady a kolik složené úročení · Kdy splatíte úvěry | A range between a worse and a better scenario · How much comes from deposits and how much from compounding · When your loans are paid off |
| `features.projection.small` | Není to předpověď, je to model. | It is not a forecast, it is a model. |
| `features.projection.alt` | Projekce čistého jmění ukázkového profilu na 20 let s rozpětím scénářů | The sample profile’s net worth projected over 20 years with the scenario range |
| `more.title` | Co dalšího můžete sledovat | What else you can track |
| `more.text` | Všechno, co patří k vašemu majetku, v jednom přehledu. | Everything that belongs to what you own, in one overview. |
| `more.items.realEstate.{name,line,datum}` | Nemovitosti · Ocenění, nájem a náklady. · Byt, 62 m² · \*\*334 000 €\*\* | Real estate · Valuations, rent and costs. · Flat, 62 m² · \*\*€334,000\*\* |
| `more.items.loans.{name,line,datum}` | Úvěry a hypotéky · Splátkový kalendář, mimořádné splátky, zbývající dluh. · Hypotéka · zbývá \*\*141 800 €\*\* do 2044 | Loans and mortgages · Repayment schedule, extra payments, the debt that remains. · Mortgage · \*\*€141,800\*\* left until 2044 |
| `more.items.insurance.{name,line,datum}` | Pojištění · Platby, termíny a dokumenty ke smlouvám. · Domácnost · \*\*214 €\*\* ročně | Insurance · Payments, dates and documents for your policies. · Home · \*\*€214\*\* a year |
| `more.items.crypto.{name,line,datum}` | Krypto · Držby a jejich historie. · BTC, ETH · \*\*11 380 €\*\* | Crypto · Holdings and their history. · BTC, ETH · \*\*€11,380\*\* |
| `more.items.assets.{name,line,datum}` | Dluhopisy a další aktiva · Kupóny a splatnosti. · Spořicí dluhopis · splatnost \*\*2029\*\* | Bonds and other assets · Coupons and maturities. · Savings bond · matures \*\*2029\*\* |
| `more.items.deadlines.{name,line,datum}` | Co vás čeká · Termíny, které by se snadno přehlédly, na jednom místě. · Pojištění auta: výpovědní lhůta končí \*\*za 18 dní\*\* | What's coming up · Dates that are easy to miss, in one place. · Car insurance: the notice period ends \*\*in 18 days\*\* |
| `more.foot` | A k tomu bankovní účty, výdajové plány a sledované akcie. | Plus bank accounts, spending plans and a stock watchlist. |
| `open.title` | Otevřené a vaše. | Open, and yours. |
| `open.text` | Pro ty, kdo chtějí vědět, jak věci fungují, a mít je ve svých rukou. | For people who want to know how things work and keep them in their own hands. |
| `open.items.source.{name,line}` | Open source · Celý kód na GitHubu pod licencí AGPL-3.0. | Open source · All the code on GitHub under the AGPL-3.0 licence. |
| `open.items.folder.{name,line}` | Data v jedné složce · Šifrovaná databáze ve vašem počítači, záloha v jednom souboru. | Data in one folder · An encrypted database on your computer, a backup in one file. |
| `open.items.mcp.{name,line}` | Mluví s vaším AI agentem · Přes MCP s Claudem nebo jiným klientem, když ho zapnete. | Talks to your AI agent · Through MCP with Claude or another client, when you turn it on. |
| `open.items.server.{name,line}` | Synchronizace přes váš server · Open-source server doma, na NAS nebo pronajatém stroji. | Sync through your own server · An open-source server at home, on a NAS or on a rented machine. |
| `open.items.imports.{name,line}` | Import výpisů · Exporty z banky: CSV, CAMT.053, MT940, OFX/QFX, QIF. Od brokerů: XTB, Trading 212, Degiro, IBKR. | Statement import · Bank exports: CSV, CAMT.053, MT940, OFX/QFX, QIF. Brokers: XTB, Trading 212, Degiro, IBKR. |
| `open.items.export.{name,line}` | Export · Data si kdykoli vyexportujete do souboru. | Export · Export your data to a file at any time. |
| `open.items.languages.{name,line}` | 10 jazyků · Světlý i tmavý režim. | 10 languages · Light and dark mode. |
| `open.items.currencies.{name,line}` | 45 měn · Součty a grafy v hlavní měně, kterou si zvolíte. | 45 currencies · Totals and charts in the main currency you choose. |
| `open.code` | Kód na GitHubu → | Code on GitHub → |
| `open.feedback` | Napsat zpětnou vazbu → | Share your feedback → |
| `trust.cards.requests.text` (changed) | Žádná analytika ani statistiky používání. | No analytics or usage statistics. |
| `trust.cards.disk.text` (changed) | Záznamy i přílohy jsou na vašem zařízení šifrované. | Records and attachments are encrypted on your device. |
| `trust.cards.keys.text` (changed) | Zálohu uložíte do souboru, obnovovací klíč pomůže při ztrátě hesla. | Save a backup to a file; the recovery key helps if you lose your password. |
| `trust.sync.title` | Synchronizace mezi zařízeními | Sync between devices |
| `trust.sync.badge` | Experimentální | Experimental |
| `trust.sync.text` | Šifrovaná synchronizace počítačů a iPhonu přes server, který provozujete vy nebo někdo, komu důvěřujete. Hostovaný Moony Cloud připravujeme. | Encrypted sync of your computers and iPhone through a server that you, or someone you trust, run. A hosted Moony Cloud is on its way. |
| `trust.sync.link` | Jak synchronizace funguje → | How sync works → |
| `trust.assistant.title` | AI asistent přes MCP | AI assistant through MCP |
| `trust.assistant.text` | Propojte Moony s Claudem nebo jiným AI agentem a proberte s ním své finance. Klient data zpracovává, obvykle v cloudu svého poskytovatele. | Connect Moony to Claude or another AI agent and talk your finances through with it. The client processes the data, usually in its provider’s cloud. |
| `trust.assistant.link` | AI propojení → | AI integration → |
| `phone.text` (changed) | Samostatná aplikace s vlastními šifrovanými daty. Zkontrolujte čisté jmění, importujte výpis z nabídky Sdílet a vyfoťte smlouvu, kdekoli jste. | A separate app with its own encrypted data. Check your net worth, import a statement from the share sheet and photograph a contract, wherever you are. |
| `phone.android` (changed) | Verzi pro Android připravujeme. | An Android version is on its way. |

  In the `.{name,line,datum}` rows the three values are separated by " · " here only; each is its
  own key. Amounts in `datum` are written the way that language writes euros (de `334.000 €`,
  ja `€334,000`). In every language `features.*.eyebrow` is the app's `nav.cashflow`,
  `nav.stocks`, `nav.projection`, and `more.items.deadlines.name` is the app's
  `milestones:card.title`. Removed from all ten: `features.overview`, `features.import`,
  `features.investments`, `features.otherInstruments`, `tracks`, `sync`, `assistantPreview`,
  `about`, `download.notice`, `phone.soon`. Kept: `assistant` (AI page, footer), `trust.link`.

- [ ] **Step 7: Old pictures.** `git rm public/screenshots/account-detail* public/screenshots/stocks-analysis* public/screenshots/loans* public/screenshots/planning*`.

- [ ] **Step 8: README.** Replace the paragraph on "A short AI integration section on the home
  page" with one sentence on the "Your finances stay yours" section's two cards (sync, AI) linking
  to the Help and `/ai-integration/`.

- [ ] **Step 9: Gates and commit.** `npm test && npm run build`; compare the `size-budget` line
  with Task 1's baseline (the per-locale HTML must stay under 160 KB; `ja` is the tightest).
  `grep -c 'id="money"\|id="sync"' dist/cs/index.html` prints 2.

```bash
git add src/components src/i18n public/styles/site.css public/screenshots README.md
git commit -m "feat(landing): three questions, everything else, open and yours

New order: hero, the three questions (Cashflow, stocks, Projection) with
large pictures, what else you can track, iPhone, open and yours, privacy
with two compact cards for sync and the AI assistant, download, getting
started, FAQ. The caveats become those two cards and one line under
Cashflow.

Co-Authored-By: Claude Fable 5.2 <noreply@anthropic.com>"
```

---

### Task 6: The sample profile in "Getting started" and the FAQ (I4)

**Files:**
- Modify: `src/components/landing/GettingStarted.astro`, `src/components/landing/Faq.astro`, `public/styles/site.css`, `src/i18n/*.json`

**Interfaces:**
- Produces: `gettingStarted.steps` with four entries (index 0 is the sample); FAQ id `sample`.
- Consumes: nothing.

- [ ] **Step 1: Markup.** `GettingStarted.astro` maps `[0, 1, 2, 3]` and gives the first `li`
  `class="is-zero"`. `Faq.astro`: `const ids = ['sample', 'free', 'data', 'password', 'devices', 'sync', 'cloud', 'bank', 'warning'];`
  (the sample question first, the Windows one last).

- [ ] **Step 2: CSS.** `.start-steps { grid-template-columns: repeat(4, minmax(0, 1fr)); gap: 32px; counter-reset: start -1; }`
  (numbers 0–3), `.start-steps li.is-zero::before { border-style: dashed; color: var(--ink); }`
  (the "sample" motif), and in `@media (max-width: 1000px)`
  `.start-steps { grid-template-columns: repeat(2, minmax(0, 1fr)); }` (the 760 px rule already
  makes it one column).

- [ ] **Step 3: Strings.**

| Key | cs | en |
|---|---|---|
| `gettingStarted.steps.0.title` (new, inserted first; the old 0–2 become 1–3 unchanged) | Nejdřív se rozhlédněte | Look around first |
| `gettingStarted.steps.0.text` | Ukázkový profil se čtyřmi roky historie je součástí aplikace. | A sample profile with four years of history comes with the app. |
| `faq.items.sample.q` | Můžu si Moony vyzkoušet bez zadávání svých dat? | Can I try Moony without entering my own data? |
| `faq.items.sample.a` | Ano. Při prvním spuštění můžete otevřít ukázkový profil smyšlené osoby se čtyřmi roky historie: účty, akcie, krypto, byt s hypotékou a pojištění. Bez hesla a bez nastavování. Cokoli v něm můžete měnit, přidávat i mazat. Až budete chtít začít se svými daty, založíte si vlastní profil; z ukázky se do něj nic nepřenese. | Yes. On first launch you can open the sample profile of a made-up person with four years of history: accounts, stocks, crypto, a flat with a mortgage, and insurance. No password and no setup. You can change, add and delete anything in it. When you want to start with your own data, you create your own profile; nothing from the sample is carried over. |

- [ ] **Step 4: Gates and commit.** `npm test && npm run build`.

```bash
git add src/components/landing/GettingStarted.astro src/components/landing/Faq.astro public/styles/site.css src/i18n
git commit -m "feat(landing): say the sample profile out loud in getting started and the FAQ

Co-Authored-By: Claude Fable 5.2 <noreply@anthropic.com>"
```

---

### Task 7: The projection picture with a handle (I5)

**Files:**
- Create: `public/js/projection.js`, `scripts/projection.test.mjs`, `src/data/projection-model.json`, `src/components/landing/ProjectionModel.astro`
- Modify: `src/components/Landing.astro`, `public/styles/site.css`, `src/i18n/*.json`, `README.md`

**Interfaces:**
- Produces: global `MoonyProjection` in `public/js/projection.js` with
  `fvDeposits(deposit, rate, months): number`, `impliedRate(start, target, years): number`,
  `series(model, deposit): { year, mid, low, high, base }[]`,
  `summary(model, deposit): { end, low, high, gain, contributions, growth }`,
  `niceStep(span, parts): number`,
  `geometry(points, width, height, padRight): { band, mid, base, end: { x, y }, ticks: { value, y }[], gridEnd, labelX }`,
  where `model = { start, target, years, band }`; the data file `src/data/projection-model.json`
  `{ source, asOf, currency, netWorth, netWorth20, years, band, deposit, depositMax, depositStep }`.
- Consumes: `Feature`'s `media` slot and the `projection` pictures (Tasks 4, 5).

**The model.** A model of the sample profile, not the app's per-class calculation. Today's net
worth `N0` and the app's own 20-year net worth with no deposits `N20` (both read off the sample
profile's Projection screen) give one yearly rate `r = (N20 / N0)^(1/20) − 1`. For a monthly
deposit `d` and year `y`:
`N(y) = N0 · (1 + r)^y + d · ((1 + r/12)^(12y) − 1) / (r/12)` (the second term is the app's
`contribution_future_value`, `src-tauri/src/services/projection_math.rs`), the scenarios use
`r − 0.02` and `r + 0.02` (the app's ± 2 percentage points), and the dashed line is
`N0 + 12 · y · d`. At `d = 0` the model lands exactly on the app's 20-year number. Starting numbers
(6 December 2026, `hero-loop-cs.mp4` at 13.6 s): `N0 = 319 909 €`, `N20 = 975 336 €`, so
`r = 5.732 %`; at 300 € a month the 20-year value is 1 109 630 €. Task 9 refreshes both numbers.

- [ ] **Step 1: Data.** Create `src/data/projection-model.json`:

```json
{
  "source": "Sample profile (Alex Meyer, EUR), Projection screen, 20 years, no monthly deposits: today's and the 20-year net worth.",
  "asOf": "2026-12-06",
  "currency": "EUR",
  "netWorth": 319909,
  "netWorth20": 975336,
  "years": 20,
  "band": 0.02,
  "deposit": 300,
  "depositMax": 2000,
  "depositStep": 50
}
```

- [ ] **Step 2: Failing tests.** Create `scripts/projection.test.mjs`:

```js
// public/js/projection.js: the projection model on the landing page. The pure part runs in node:vm without a document;
// the page part runs against a fake of the model's markup.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';

const source = readFileSync(new URL('../public/js/projection.js', import.meta.url), 'utf8');
const data = JSON.parse(readFileSync(new URL('../src/data/projection-model.json', import.meta.url), 'utf8'));
const load = (context = {}) => { vm.runInNewContext(source, context); return context.MoonyProjection; };
const P = load();
// A fixed reference: the sample profile of 6 December 2026. The data file may move on (Task 9); these tests do not.
const model = { start: 319909, target: 975336, years: 20, band: 0.02 };
const near = (a, b, tol = 0.01) => assert.ok(Math.abs(a - b) <= tol, `${a} is not ${b}`);

test('deposits compound monthly as in the app (contribution_future_value)', () => {
  near(P.fvDeposits(1000, 0.07, 12), 12392.59);
  near(P.fvDeposits(1000, 0.07, 120), 173084.81);
  assert.equal(P.fvDeposits(1000, 0, 120), 120000);
  assert.equal(P.fvDeposits(1000, 0.07, 0), 0);
});

test("with no deposit the model lands on the app's own 20-year figure", () => {
  near(P.impliedRate(319909, 975336, 20), 0.05731986, 1e-8);
  near(P.summary(model, 0).end, 975336);
});

test("a deposit adds exactly its own future value", () => {
  const r = P.impliedRate(model.start, model.target, model.years);
  near(P.summary(model, 300).end, 975336 + P.fvDeposits(300, r, 240));
  near(P.summary(model, 300).end, 1109630.28);
});

test('deposits and growth add up to the gain', () => {
  const s = P.summary(model, 300);
  assert.equal(s.contributions, 72000);
  near(s.gain, s.end - model.start);
  near(s.contributions + s.growth, s.gain);
});

test('the band is ± 2 percentage points: equal today, low below and high above later', () => {
  const points = P.series(model, 300);
  assert.equal(points.length, 21);
  for (const k of ['low', 'mid', 'high']) near(points[0][k], model.start);
  for (const p of points.slice(1)) assert.ok(p.low < p.mid && p.mid < p.high, `year ${p.year}`);
  assert.equal(points[20].base, model.start + 300 * 240);
});

test('grid steps are 1, 2, 2.5 or 5 times a power of ten', () => {
  assert.equal(P.niceStep(1000000, 4), 250000);
  assert.equal(P.niceStep(2100000, 4), 1000000);
  assert.equal(P.niceStep(1800000, 4), 500000);
});

test('geometry spans the plot, closes the band and keeps the ticks inside', () => {
  const g = P.geometry(P.series(model, 300), 600, 210, 54);
  assert.ok(g.mid.startsWith('M0.0 '));
  assert.ok(g.band.endsWith('Z'));
  assert.deepEqual([g.end.x, g.labelX, g.gridEnd], [546, 556, 552]);
  assert.ok(g.ticks.length >= 3 && g.ticks.every((t) => t.y >= 0 && t.y <= 210));
});

test('the embedded model is complete and starts at 300 € a month', () => {
  for (const k of ['asOf', 'currency', 'netWorth', 'netWorth20', 'years', 'band', 'deposit', 'depositMax', 'depositStep']) assert.ok(k in data, k);
  assert.deepEqual([data.deposit, data.years, data.band, data.currency], [300, 20, 0.02, 'EUR']);
  assert.ok(data.netWorth20 > data.netWorth && data.deposit <= data.depositMax && data.deposit % data.depositStep === 0);
});

function fakePage() {
  const el = (extra = {}) => ({ attrs: {}, textContent: '', hidden: false, setAttribute(n, v) { this.attrs[n] = v; }, ...extra });
  const roles = {};
  for (const r of ['value', 'delta', 'out', 'contrib', 'contribNote', 'growth', 'svg', 'band', 'mid', 'base', 'end', 'grid']) roles[r] = el();
  const listeners = {};
  roles.deposit = el({ value: '300', addEventListener(type, fn) { listeners[type] = fn; } });
  roles.box = el({ clientWidth: 600 });
  const ticks = [0, 1, 2, 3, 4].map(() => el());
  const fallback = el();
  const root = el({
    hidden: true,
    dataset: { start: '319909', target: '975336', years: '20', band: '0.02', currency: 'EUR', locale: 'cs-CZ', delta: '{gain} oproti dnešku · scénáře {low} až {high}', perMonth: '{amount} měsíčně' },
    querySelector: (selector) => roles[/data-role="(\w+)"/.exec(selector)[1]],
    querySelectorAll: (selector) => (selector === '[data-role="tick"]' ? ticks : []),
    parentNode: { querySelector: (selector) => (selector === '[data-projection-fallback]' ? fallback : null) },
  });
  const document = { querySelectorAll: (selector) => (selector === '[data-projection]' ? [root] : []) };
  return { document, root, roles, fallback, listeners };
}

test('on a page the model replaces the screenshot, starts at 300 € and follows the slider', () => {
  const page = fakePage();
  load({ document: page.document });
  assert.equal(page.root.hidden, false);
  assert.equal(page.fallback.hidden, true);
  const money = new Intl.NumberFormat('cs-CZ', { style: 'currency', currency: 'EUR', maximumFractionDigits: 0 });
  assert.equal(page.roles.value.textContent, money.format(P.summary(model, 300).end));
  assert.equal(page.roles.out.textContent, money.format(300));
  assert.match(page.roles.delta.textContent, /^\+.+ oproti dnešku · scénáře .+ až .+$/);
  assert.ok(page.roles.mid.attrs.d.startsWith('M0.0 '));
  page.roles.deposit.value = '0';
  page.listeners.input();
  assert.equal(page.roles.value.textContent, money.format(975336));
});
```

  Run `node --test scripts/projection.test.mjs`. Expected: fails with `ENOENT` for
  `public/js/projection.js`.

- [ ] **Step 3: Implement** `public/js/projection.js`:

```js
// The projection picture on the landing page: one slider for the monthly deposit moves the number and the line.
// A model of the sample profile, not the app's calculation: net worth grows at the one yearly rate that turns today's
// figure into the app's own 20-year figure without deposits, and deposits compound monthly as in the app.
// No request, no storage. The screenshot next to it stays for visitors without script.
var MoonyProjection = (function () {
  'use strict';

  /** Future value of equal monthly deposits paid at the end of each month; `rate` is yearly (0.07 for 7 %). */
  function fvDeposits(deposit, rate, months) {
    if (months <= 0) return 0;
    if (rate === 0) return deposit * months;
    var monthly = rate / 12;
    return (deposit * (Math.pow(1 + monthly, months) - 1)) / monthly;
  }

  /** The yearly rate that grows `start` into `target` in `years`. */
  function impliedRate(start, target, years) {
    return Math.pow(target / start, 1 / years) - 1;
  }

  function value(model, deposit, rate, year) {
    return model.start * Math.pow(1 + rate, year) + fvDeposits(deposit, rate, year * 12);
  }

  /** One point a year from today (year 0) to the horizon: expected, worse, better, and today's net worth plus deposits. */
  function series(model, deposit) {
    var rate = impliedRate(model.start, model.target, model.years);
    var points = [];
    for (var year = 0; year <= model.years; year++) {
      points.push({
        year: year,
        mid: value(model, deposit, rate, year),
        low: value(model, deposit, rate - model.band, year),
        high: value(model, deposit, rate + model.band, year),
        base: model.start + deposit * year * 12,
      });
    }
    return points;
  }

  /** The figures around the chart: the horizon's value and scenarios, the gain, the deposits and the growth. */
  function summary(model, deposit) {
    var points = series(model, deposit);
    var end = points[points.length - 1];
    var contributions = deposit * model.years * 12;
    return { end: end.mid, low: end.low, high: end.high, gain: end.mid - model.start, contributions: contributions, growth: end.mid - model.start - contributions };
  }

  /** A grid step of 1, 2, 2.5 or 5 times a power of ten that cuts `span` into about `parts`. */
  function niceStep(span, parts) {
    var raw = span / parts;
    var magnitude = Math.pow(10, Math.floor(Math.log10(raw)));
    var steps = [1, 2, 2.5, 5, 10];
    for (var i = 0; i < steps.length; i++) if (steps[i] * magnitude >= raw) return steps[i] * magnitude;
    return 10 * magnitude;
  }

  /** SVG geometry of the chart in a `width` × `height` box, with `padRight` px kept for the tick labels. */
  function geometry(points, width, height, padRight) {
    var padTop = 12;
    var padBottom = 5;
    var n = points.length;
    var top = 0;
    for (var i = 0; i < n; i++) top = Math.max(top, points[i].high);
    top *= 1.06;
    var x = function (k) { return ((k / (n - 1)) * (width - padRight)).toFixed(1); };
    var y = function (v) { return (padTop + (1 - v / top) * (height - padTop - padBottom)).toFixed(1); };
    var line = function (key) {
      var d = '';
      for (var k = 0; k < n; k++) d += (k ? 'L' : 'M') + x(k) + ' ' + y(points[k][key]);
      return d;
    };
    var back = '';
    for (var k = n - 1; k >= 0; k--) back += 'L' + x(k) + ' ' + y(points[k].low);
    var step = niceStep(top, 4);
    var ticks = [];
    for (var v = step; v <= top; v += step) ticks.push({ value: v, y: Number(y(v)) });
    return {
      band: line('high') + back + 'Z',
      mid: line('mid'),
      base: line('base'),
      end: { x: Number(x(n - 1)), y: Number(y(points[n - 1].mid)) },
      ticks: ticks,
      gridEnd: width - padRight + 6,
      labelX: width - padRight + 10,
    };
  }

  return { fvDeposits: fvDeposits, impliedRate: impliedRate, series: series, summary: summary, niceStep: niceStep, geometry: geometry };
})();

(function () {
  if (typeof document === 'undefined') return;
  var roots = document.querySelectorAll('[data-projection]');
  for (var i = 0; i < roots.length; i++) start(roots[i]);

  function start(root) {
    var data = root.dataset;
    var model = { start: Number(data.start), target: Number(data.target), years: Number(data.years), band: Number(data.band) };
    var money = new Intl.NumberFormat(data.locale, { style: 'currency', currency: data.currency, maximumFractionDigits: 0 });
    var signed = new Intl.NumberFormat(data.locale, { style: 'currency', currency: data.currency, maximumFractionDigits: 0, signDisplay: 'always' });
    var compact = new Intl.NumberFormat(data.locale, { style: 'currency', currency: data.currency, notation: 'compact', maximumFractionDigits: 1 });
    var role = function (name) { return root.querySelector('[data-role="' + name + '"]'); };
    var input = role('deposit');
    var box = role('box');
    var svg = role('svg');
    var ticks = root.querySelectorAll('[data-role="tick"]');
    var fallback = root.parentNode && root.parentNode.querySelector('[data-projection-fallback]');

    function render() {
      var deposit = Number(input.value);
      var s = MoonyProjection.summary(model, deposit);
      role('value').textContent = money.format(s.end);
      role('delta').textContent = data.delta.replace('{gain}', signed.format(s.gain)).replace('{low}', compact.format(s.low)).replace('{high}', compact.format(s.high));
      role('out').textContent = money.format(deposit);
      role('contrib').textContent = money.format(s.contributions);
      role('contribNote').textContent = data.perMonth.replace('{amount}', money.format(deposit));
      role('growth').textContent = signed.format(s.growth);
      var width = Math.max(240, Math.floor(box.clientWidth));
      var height = width < 420 ? 170 : 210;
      var g = MoonyProjection.geometry(MoonyProjection.series(model, deposit), width, height, 54);
      svg.setAttribute('viewBox', '0 0 ' + width + ' ' + height);
      svg.setAttribute('width', String(width));
      svg.setAttribute('height', String(height));
      role('band').setAttribute('d', g.band);
      role('mid').setAttribute('d', g.mid);
      role('base').setAttribute('d', g.base);
      role('end').setAttribute('cx', String(g.end.x));
      role('end').setAttribute('cy', String(g.end.y));
      role('grid').setAttribute('d', g.ticks.map(function (t) { return 'M0 ' + t.y + 'H' + g.gridEnd; }).join(''));
      for (var k = 0; k < ticks.length; k++) {
        var tick = g.ticks[k];
        ticks[k].textContent = tick ? compact.format(tick.value) : '';
        ticks[k].setAttribute('x', String(g.labelX));
        ticks[k].setAttribute('y', tick ? String(tick.y + 3) : '0');
      }
    }

    root.hidden = false;
    if (fallback) fallback.hidden = true;
    input.addEventListener('input', render);
    if (typeof ResizeObserver === 'function') new ResizeObserver(render).observe(box);
    render();
  }
})();
```

  Run `node --test scripts/projection.test.mjs`. Expected: 9 passing.

- [ ] **Step 4: Component.** `src/components/landing/ProjectionModel.astro` (props `{ locale }`;
  frontmatter imports `Shot`, `model from '../../data/projection-model.json'`, `localeInfo`, `t`;
  `const p = (k) => t(locale, \`projectionModel.${k}\`)`;
  `const year = Number(model.asOf.slice(0, 4))`;
  `const axis = [p('axisToday'), ...[5, 10, 15, 20].map((n) => String(year + n))]`):

```astro
<figure class="shot feature__media projection-figure" aria-label={p('figureLabel')}>
  <div class="crop" data-projection hidden
    data-start={model.netWorth} data-target={model.netWorth20} data-years={model.years} data-band={model.band}
    data-currency={model.currency} data-locale={localeInfo(locale).intl}
    data-delta={p('delta')} data-per-month={p('contribNote')}>
    <div class="c-top"><b>{t(locale, 'features.projection.eyebrow')}</b><span class="badge badge--outline">{p('badge')}</span></div>
    <div class="c-card c-hero">
      <div class="c-label">{p('label')}</div>
      <output class="c-value" data-role="value" for="projection-deposit"></output>
      <div class="c-delta gain" data-role="delta"></div>
      <div class="c-chart" data-role="box">
        <svg data-role="svg" aria-hidden="true">
          <path class="c-grid" data-role="grid" /><path class="c-band" data-role="band" /><path class="c-base" data-role="base" />
          <path class="c-mid" data-role="mid" /><circle class="c-end" r="4.5" data-role="end" />
          {[0, 1, 2, 3, 4].map(() => <text class="c-tick" data-role="tick"></text>)}
        </svg>
      </div>
      <div class="c-axis">{axis.map((a) => <span>{a}</span>)}</div>
      <div class="c-legend"><span><i class="sw"></i>{p('legendExpected')}</span><span><i class="sw sw--band"></i>{p('legendBand')}</span><span><i class="sw sw--dash"></i>{p('legendBase')}</span></div>
    </div>
    <div class="c-control">
      <label for="projection-deposit">{p('deposit')}</label>
      <input type="range" id="projection-deposit" min="0" max={model.depositMax} step={model.depositStep} value={model.deposit} data-role="deposit" />
      <output for="projection-deposit" data-role="out"></output>
      <small>{p('depositNote')}</small>
    </div>
    <div class="c-stats c-stats--2">
      <div class="c-stat"><small>{p('contrib')}</small><b data-role="contrib"></b><i data-role="contribNote"></i></div>
      <div class="c-stat"><small>{p('growth')}</small><b data-role="growth"></b><i>{p('growthNote')}</i></div>
    </div>
  </div>
  <div data-projection-fallback><Shot locale={locale} name="projection" alt={t(locale, 'features.projection.alt')} /></div>
</figure>
```

  In `Landing.astro` the projection Feature becomes
  `<Feature locale={locale} k="features.projection" id="projection" shot="projection"><ProjectionModel slot="media" locale={locale} /></Feature>`,
  and the end of `Landing.astro` gets `<script is:inline src={asset('js/projection.js')} defer></script>`
  (`asset` imported from `../i18n`).

- [ ] **Step 5: CSS.** Copy the prototype's crop rules into `site.css` under
  `/* ---- Projection model (landing, section 3) ---- */`: lines 195 (`.crop`, without
  `cursor`), 198–211, 215–217, 218–226 (`.c-stats` … `.sw--band`; `.sw--a`/`.sw--b` are not
  needed; skip `.c-hero__head` and `.c-seg`, which this markup does not use), 263–267
  (`.c-control`), and from the `@container (max-width: 520px)` block (lines 371–393) the rules for
  `.crop`, `.c-hero`, `.c-value`, `.c-stats`, `.c-stat`, `.c-stat b`, `.c-stat i`, `.c-control`,
  `.c-control input[type=range]` and `.c-control small`. Then add:

```css
.projection-figure .crop { border: 0; }
.crop[hidden], [data-projection-fallback][hidden] { display: none; }
.c-top { display: flex; justify-content: space-between; align-items: center; }
.c-axis { padding-right: 54px; }
.c-chart svg { display: block; width: 100%; height: auto; }
.c-grid { fill: none; stroke: var(--chart-grid); }
.c-band { fill: var(--s4); fill-opacity: .38; }
.c-base { fill: none; stroke: var(--chart-cost); stroke-width: 1.5; stroke-dasharray: 3 4; }
.c-mid { fill: none; stroke: var(--chart-line); stroke-width: 2.25; stroke-linecap: round; stroke-linejoin: round; }
.c-end { fill: var(--paper); stroke: var(--chart-line); stroke-width: 2; }
.c-tick { fill: var(--chart-axis); font-size: 10px; font-weight: 500; }
```

  (`hidden` needs its own rule because `.crop { display: block }` outranks the browser's
  `[hidden]`. Colours come from classes, never from SVG attributes or `style`.)

- [ ] **Step 6: Strings** (`projectionModel.*`, new):

| Key | cs | en |
|---|---|---|
| `figureLabel` | Model projekce ukázkového profilu s posuvníkem měsíčního vkladu | A projection model of the sample profile with a monthly deposit slider |
| `badge` (= app `common:demo.topBadge`) | Ukázková data | Sample data |
| `label` | Čisté jmění za 20 let | Net worth in 20 years |
| `delta` | {gain} oproti dnešku · scénáře {low} až {high} | {gain} compared with today · scenarios {low} to {high} |
| `axisToday` | Dnes | Today |
| `legendExpected` | Očekávaný vývoj | Expected path |
| `legendBand` | Rozpětí scénářů ± 2 p. b. | Scenario range ± 2 percentage points |
| `legendBase` | Dnešní jmění + vklady bez růstu | Today’s net worth + deposits without growth |
| `deposit` | Měsíční vklad | Monthly deposit |
| `depositNote` | Složené úročení s měsíčními vklady. V aplikaci nastavíte vklad a výnos u každé třídy majetku. | Compound growth with monthly deposits. In the app you set the deposit and the return for each asset class. |
| `contrib` | Vklady za 20 let | Deposits over 20 years |
| `contribNote` | {amount} měsíčně | {amount} a month |
| `growth` | Růst z výnosů | Growth from returns |
| `growthNote` | složené úročení | compound growth |

  The label "Není to předpověď, je to model." is `features.projection.small` (Task 5), under the
  section's text, where a visitor without script also reads it.

- [ ] **Step 7: README.** In the scripts list of "What lives in `public/`", add `js/projection.js`
  ("the landing page's projection model: one slider for the monthly deposit; its numbers come from
  `src/data/projection-model.json`, read off the sample profile's Projection screen; without script
  the Projection screenshot stays"), and under "After each app release" a line: refresh
  `src/data/projection-model.json` when the sample profile's numbers change.

- [ ] **Step 8: Gates and commit.** `npm test && npm run build`; `grep -c 'data-projection-fallback' dist/cs/index.html` prints 1.

```bash
git add public/js/projection.js scripts/projection.test.mjs src/data/projection-model.json src/components/landing/ProjectionModel.astro src/components/Landing.astro public/styles/site.css src/i18n README.md
git commit -m "feat(landing): projection picture with a monthly deposit slider

A small same-origin script replaces the Projection screenshot with a model
of the sample profile that starts at 300 € a month; without script the
screenshot stays.

Co-Authored-By: Claude Fable 5.2 <noreply@anthropic.com>"
```

---

### Task 8: Live check

**Files:** none changed unless the walk finds a defect (fix it in the task it belongs to, with
its gates, as a new commit).

- [ ] **Step 1: Build.** `npm test && npm run build`. Record the `size-budget` and `media` lines.
  Expected: all 16 checks pass; `media: 10 video(s)` (the English root and nine locale home
  pages); every locale's HTML under 160 KB; shared
  CSS, JS and fonts under 192 KB.

- [ ] **Step 2: Preview.** `npm run preview` (run in the background; it prints the address, by
  default `http://localhost:4321/`). Walk `/cs/`, `/` (English) and `/ja/` at desktop width
  (1280 px) and at 390 px (Browser pane `resize_window` with width 390, or Playwright
  `browser_resize`). The site has one theme: also walk each page with the system set to dark
  (`resize_window` `colorScheme: "dark"` or Playwright `browser_emulate_media` `colorScheme: "dark"`).
  Then turn reduced motion on and off (Playwright `browser_emulate_media` `reducedMotion: "reduce"`
  / `"no-preference"`, or Chrome DevTools → Rendering).

  Expected on every page:
  - Hero: eyebrow, headline "Celé vaše čisté jmění. Jen na vašich zařízeních." (cs) / "Your whole
    net worth. Only on your devices." (en) / the ja translation; the lead; the download button
    labelled for the visitor's system ("Stáhnout pro macOS" on this Mac); "Také pro iPhone" jumps
    to the iPhone section; the dashed "Ukázka" badge with "Otevře se s ukázkovým profilem. …"
    directly under the buttons; then "Zdarma a open source · Verze 1.5.0".
  - The recording plays at once, silently, loops, in the page's language (cs: Czech app; ja:
    Japanese app; en: English app), shows the poster before it starts, and the page does not move
    when it loads. Caption "Skutečná aplikace, ukázková data" under it.
  - Sections in this order: Kam mizí peníze (picture right, the line "Přímé napojení na banku Moony
    nemá …" under the ticks), Jak si vedou akcie (picture left), Co bude za dvacet let, Co dalšího
    můžete sledovat (six cards), Moony na vašem iPhonu ("Verzi pro Android připravujeme." as one
    line), Otevřené a vaše (eight items, two links with "(EN)" on cs and ja), Vaše finance zůstávají
    vaše (three cards, then the sync card with "Experimentální" and the AI card with "Ve výchozím
    stavu vypnuto"), Stáhněte si Moony zdarma (no Windows notice), Můžete začít s jedním účtem
    (four steps numbered 0–3, the 0 in a dashed ring, "Nejdřív se rozhlédněte"), Časté otázky (first
    question "Můžu si Moony vyzkoušet bez zadávání svých dat?", last the Windows one).
  - Nav "Funkce" scrolls to "Kam mizí peníze"; "Jak začít", "Soukromí", "Časté otázky" scroll to
    their sections, below the sticky bar.
  - Pictures: Stocks and Projection in the page's language; Cashflow Czech on cs, English on en
    and ja (interim, until Task 9). No sidebar in any picture.
  - Projection model: shows instead of the screenshot; slider at 300 €; the number reads
    "1 109 630 €" (cs), "€1,109,630" (en), "€1,109,630" (ja); at 0 € it reads "975 336 €" and
    "Vklady za 20 let" 0 €; at 2 000 € it reads "1 870 631 €" and "Vklady za 20 let" "480 000 €";
    the line, band and dashed line move with the slider; tick labels in compact form
    ("1,5 mil. €" cs, "€150万" ja).
  - 390 px: one column everywhere, the hero h1 at 34 px, no horizontal scroll
    (`document.documentElement.scrollWidth === 390` in the console), the model's slider on its own
    row, the language menu shows the code ("CS").
  - Dark system setting: the page stays in its light theme (the site declares
    `color-scheme: light`); nothing turns dark-on-dark; the recording and pictures look the same.
  - Reduced motion on: the poster image shows, the video is not visible and does not play
    (`document.querySelector('video').paused === true` and its `autoplay === false`). Turned off
    again without reloading: the video shows and plays.
  - Console: no errors.

- [ ] **Step 3: CSP at runtime.** `npm run preview` does not send the `_headers`. Save this
  server in the scratchpad (not in the repository) as `serve-dist.mjs` and run
  `node <scratchpad>/serve-dist.mjs dist 4322`:

```js
// Serves dist/ with the site's Content-Security-Policy and byte ranges, for a local check only.
import { createServer } from 'node:http';
import { createReadStream, existsSync, readFileSync, statSync } from 'node:fs';
import { extname, join, normalize } from 'node:path';

const root = process.argv[2] ?? 'dist';
const port = Number(process.argv[3] ?? 4322);
// upgrade-insecure-requests would send every request of an http://localhost page to https; it is the only directive dropped here.
const csp = /Content-Security-Policy:\s*(.+)/.exec(readFileSync(join(root, '_headers'), 'utf8'))[1].replace(/;\s*upgrade-insecure-requests/, '');
const types = { '.html': 'text/html; charset=utf-8', '.css': 'text/css', '.js': 'text/javascript', '.mp4': 'video/mp4', '.jpg': 'image/jpeg', '.png': 'image/png', '.webp': 'image/webp', '.svg': 'image/svg+xml', '.woff2': 'font/woff2', '.ico': 'image/x-icon', '.xml': 'application/xml', '.txt': 'text/plain' };
createServer((req, res) => {
  let file = join(root, normalize(decodeURIComponent(new URL(req.url, 'http://local').pathname)).replace(/^(\.\.[/\\])+/, ''));
  if (existsSync(file) && statSync(file).isDirectory()) file = join(file, 'index.html');
  if (!existsSync(file)) { res.writeHead(404, { 'Content-Security-Policy': csp }); res.end(); return; }
  const size = statSync(file).size;
  const headers = { 'Content-Security-Policy': csp, 'Content-Type': types[extname(file)] ?? 'application/octet-stream', 'Accept-Ranges': 'bytes' };
  const range = /bytes=(\d*)-(\d*)/.exec(req.headers.range ?? '');
  if (range) {
    const start = range[1] ? Number(range[1]) : size - Number(range[2]);
    const end = range[1] && range[2] ? Math.min(Number(range[2]), size - 1) : size - 1;
    res.writeHead(206, { ...headers, 'Content-Range': `bytes ${start}-${end}/${size}`, 'Content-Length': end - start + 1 });
    createReadStream(file, { start, end }).pipe(res);
    return;
  }
  res.writeHead(200, { ...headers, 'Content-Length': size });
  createReadStream(file).pipe(res);
}).listen(port, () => console.log(`http://localhost:${port}/  CSP: ${csp}`));
```

  Open `http://localhost:4322/cs/` and `/ja/`. Expected: the recording plays, the projection
  slider works, the language and download scripts work, and the console shows no
  "Content Security Policy" violation. Stop the server afterwards.

- [ ] **Step 4: Without script.** In the built HTML: `dist/cs/index.html` holds the model with
  `hidden` and the `data-projection-fallback` screenshot, and the video carries `autoplay`. If the
  browser tool can open a page with JavaScript disabled (Playwright `browser_run_code_unsafe` with
  a context created with `javaScriptEnabled: false`), open `/cs/`: the Projection screenshot shows,
  no slider, the recording plays; with reduced motion as well, the poster image shows.

- [ ] **Step 5: Report.** List what was checked, the size-budget numbers, and anything that
  differed. No commit unless a fix was needed.

---

### Task 9: Final capture (after A and F ship)

**Files:**
- Modify (app worktree `/Users/filipkral/Programování/FinanceApp/Moony-tauri-first-impression`): `docs/specs/2026-12-06-hero-loop/record.mjs`
- Create (site): `scripts/import-shots.mjs`
- Replace (site): `public/video/hero-loop-<code>.mp4` and `hero-loop-<code>-poster.jpg` for all ten languages (20 files); `public/screenshots/cashflow{,-<code>}{,-720}.{png,webp}`, `stocks…`, `projection…` for all ten languages (120 files; Cashflow gains the eight languages it lacked); `src/data/projection-model.json` (`asOf`, `netWorth`, `netWorth20`)
- Modify (site): `README.md`

**Interfaces:**
- Produces: `node scripts/import-shots.mjs <stills-dir>` (the `--out` folder of `record.mjs --shots`, one sub-folder per language with `meta.json`).
- Consumes: the app with A and F, on a scratch HOME holding only the sample profile.

- [ ] **Step 1: Wait for the go-ahead.** The controller confirms that A and F are in the app
  worktree and that no other writer is active there.

- [ ] **Step 2: `record.mjs` stills** (app worktree). Three changes, nothing else:
  - `shot()` makes a clean, lossless still:

```js
async function shot(name) {
  // A still for the website: no cursor and nothing hovered (the mouse rests over the sidebar), lossless.
  await send('Input.dispatchMouseEvent', { type: 'mouseMoved', x: 8, y: opt.height - 8 });
  await sleep(400);
  const r = await send('Page.captureScreenshot', { format: 'png' });
  writeFileSync(join(out, `stage-${++shotNo}-${name}.png`), Buffer.from(r.data, 'base64'));
}
```

  - The drawn cursor is for the video only: `if (!opt.shots) await evaluate(CURSOR);`.
  - Between the stocks clip and the projection clip, a Cashflow still in `--shots` mode only (the
    video keeps its three scenes):

```js
  // 2b · Cashflow, for the website stills only: the year view of the period switch.
  if (opt.shots) {
    await nav('/reports/cashflow', chart);
    const year = await centre(lastRadio);
    await moveTo(year.x, year.y, 300);
    await click();
    await sleep(1500);
    await hold(0, 'cashflow');
  }
```

  Update the header comment: `--shots` writes one PNG still per stage (no cursor), including a
  Cashflow still. Check with `node --check docs/specs/2026-12-06-hero-loop/record.mjs`. Commit in
  the app worktree, only this path:

```bash
git -C /Users/filipkral/Programování/FinanceApp/Moony-tauri-first-impression add docs/specs/2026-12-06-hero-loop/record.mjs
git -C /Users/filipkral/Programování/FinanceApp/Moony-tauri-first-impression commit -m "docs(hero-loop): clean PNG stills and a Cashflow still for the website

Co-Authored-By: Claude Fable 5.2 <noreply@anthropic.com>"
```

- [ ] **Step 3: Start the app on a scratch HOME** (app worktree; the record script refuses any page
  that is not the sample profile and aborts on the owner's name):

```bash
S=<scratchpad>/hero; mkdir -p "$S/home"
cd /Users/filipkral/Programování/FinanceApp/Moony-tauri-first-impression
HOME="$S/home" RUSTUP_HOME="${RUSTUP_HOME:-$HOME/.rustup}" CARGO_HOME="${CARGO_HOME:-$HOME/.cargo}" npm run tauri dev -- --config '{"build":{"devUrl":"http://localhost:1423","beforeDevCommand":"npm run dev -- --port 1423 --strictPort"},"app":{"windows":[{"title":"Moony","width":1400,"height":850,"minWidth":1024,"minHeight":700,"backgroundThrottling":"disabled"}]}}'
```

  (run in the background; keep the Tauri window visible; wait until `http://localhost:1423` answers).

- [ ] **Step 4: Record and encode the videos.**

```bash
cd /Users/filipkral/Programování/FinanceApp/Moony-tauri-first-impression/docs/specs/2026-12-06-hero-loop
node record.mjs --base http://localhost:1423 --out "$S/takes" --langs en,cs,de,es,it,nb,pl,sv,ja,zh
for l in en cs de es it nb pl sv ja zh; do python3 encode.py "$S/takes/$l" "$S/video" "$l"; done
```

  Each `encode.py` line prints the duration (about 20 s) and the size (under 3 MB, check-dist's
  cap). Watch two of them (cs, ja): Overview opens on the year (A2) and widens to the whole
  history, the line has the even fill (A4), Stocks scrolls to the positions, Projection shows F's
  controls beside the chart and moves from 20 to 30 years. Then
  `cp "$S"/video/hero-loop-*.mp4 "$S"/video/hero-loop-*-poster.jpg /Users/filipkral/Programování/FinanceApp/Moony-site/public/video/`.

- [ ] **Step 5: Record the stills.**
  `node record.mjs --base http://localhost:1423 --out "$S/stills" --langs en,cs,de,es,it,nb,pl,sv,ja,zh --shots`.
  Look at `stage-*-stocks-positions.png`, `stage-*-projection.png` and `stage-*-cashflow.png` for
  cs and ja: no cursor, no tooltip, no hover highlight; the Cashflow still shows the year with its
  monthly chart. If the Cashflow still shows another period, the last radio of the page is not the
  period switch's year: print the radios with
  `Array.from(document.querySelectorAll('main button[role=radio]')).map((b, i) => i + ' ' + b.textContent)`
  in the app page, change `lastRadio` in the Cashflow stage to that index
  (`Array.from(document.querySelectorAll('main button[role=radio]'))[<index>]`), commit that
  change of `record.mjs` as a second commit of that path only (never amend in the shared
  worktree), and record the stills again. Stop the app afterwards.

- [ ] **Step 6: `scripts/import-shots.mjs`** (site):

```js
// Turns the stills of record.mjs --shots (app repository, docs/specs/2026-12-06-hero-loop/) into the landing pictures:
// crops the sidebar off with the crop in each language's meta.json, scales to 1440 px wide and names them per language.
//   node scripts/import-shots.mjs <stills-dir>     then: npm run shots:optimize
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

const registry = JSON.parse(readFileSync(new URL('../src/locales.json', import.meta.url), 'utf8'));
const target = fileURLToPath(new URL('../public/screenshots/', import.meta.url));
const source = process.argv[2];
if (!source || !existsSync(source)) {
  console.error('usage: node scripts/import-shots.mjs <stills-dir>');
  process.exit(1);
}
/** Landing picture name → the record.mjs stage it comes from. */
const STAGES = { cashflow: 'cashflow', stocks: 'stocks-positions', projection: 'projection' };
for (const { code } of registry) {
  const dir = join(source, code);
  if (!existsSync(join(dir, 'meta.json'))) { console.log(`${code}: no stills, skipped (the English pictures stand in)`); continue; }
  const { crop } = JSON.parse(readFileSync(join(dir, 'meta.json'), 'utf8'));
  const files = readdirSync(dir);
  for (const [name, stage] of Object.entries(STAGES)) {
    const still = files.find((f) => new RegExp(`^stage-\\d+-${stage}\\.png$`).test(f));
    if (!still) throw new Error(`${code}: no ${stage} still in ${dir}`);
    const out = join(target, `${name}${code === 'en' ? '' : `-${code}`}.png`);
    execFileSync('ffmpeg', ['-y', '-loglevel', 'error', '-i', join(dir, still), '-vf', `crop=${crop.w}:${crop.h}:${crop.x}:${crop.y},scale=1440:-2:flags=lanczos`, out]);
    console.log('wrote', out);
  }
}
```

  Run `node scripts/import-shots.mjs "$S/stills"` (30 files written), then `npm run shots:optimize`
  (expected `screenshots: 31 pictures …`).

- [ ] **Step 7: Model numbers** (`src/data/projection-model.json` only). Read today's and the 20-year net worth off
  `$S/stills/en/stage-*-projection.png` (the Projection screen at 20 years, with the sample's
  deposits at 0 €; if F's controls show a non-zero deposit for a class, set it to 0 € through the
  app before Step 5 and say so in the commit). Put them into `src/data/projection-model.json`
  (`netWorth`, `netWorth20`) with today's date in `asOf`. The tests keep their fixed reference
  model and need no change; `node --test scripts/projection.test.mjs` still passes. Compute the
  new figures for the walk in Step 9:
  `node -e "const vm=require('node:vm'),fs=require('node:fs'),d=require('./src/data/projection-model.json'),c={};vm.runInNewContext(fs.readFileSync('public/js/projection.js','utf8'),c);const m={start:d.netWorth,target:d.netWorth20,years:d.years,band:d.band};for(const x of [0,300,2000])console.log(x,Math.round(c.MoonyProjection.summary(m,x).end))"`.

- [ ] **Step 8: README.** The screenshot paragraph now says how the pictures are made:
  `record.mjs --shots` in the app repository (scratch HOME, sample profile only), then
  `node scripts/import-shots.mjs <stills-dir>` and `npm run shots:optimize`; the videos with
  `record.mjs` and `encode.py`; both after a release that changes the Overview, Stocks, Cashflow or
  Projection screens. Remove the "interim" sentence of Task 4.

- [ ] **Step 9: Gates, walk, commit.** `npm test && npm run build`. Repeat Task 8 Step 2 for the
  pictures only: every language shows its own Cashflow, Stocks and Projection pictures and its own
  recording; the projection model's numbers match the new data. Then:

```bash
git add public/video public/screenshots scripts/import-shots.mjs src/data/projection-model.json README.md
git commit -m "chore(screenshots): recording and pictures from the release with the new navigation

Ten recordings, and Cashflow, stocks and Projection pictures in every
language, captured from the sample profile with record.mjs; the projection
model follows the sample's new numbers.

Co-Authored-By: Claude Fable 5.2 <noreply@anthropic.com>"
```

---

## Self-review

- I1 (order, components kept, reworked, merged, removed; the caveats as two cards and one line):
  Task 5. Kept: Hero (reworked, Task 3), Feature (reworked), Phone (shorter), Trust (shorter plus
  the two cards), DownloadTeaser (notice removed), GettingStarted and Faq (Task 6), Shot. New:
  More, Open, LandingIcons, ProjectionModel. Removed: Tracks (into More), Sync (into the sync card),
  AssistantPreview and McpDiagram (into the AI card; the full text stays on `/ai-integration/`),
  the inline overview block and the "independent project" aside (its feedback link moves into
  Open).
- I2: Tasks 1–3 (files, markup, fallback, reduced motion within the CSP, cache rule, check-dist
  and its tests, caption).
- I3: Task 4 (interim, placeholder-free) and Task 9 (final capture; files replaced listed there).
- I4: Task 3 (line under the buttons), Task 6 (step 0, first FAQ entry).
- I5: Task 7 (formula, source of the numbers, static picture without script).
- Copy rules: "hned po importu"; "Import z exportu vaší banky", "Přímé napojení na banku Moony
  nemá"; Open point 13's 300 €.
- Left out, on purpose: a per-language phone picture (I3 names only Cashflow, the stocks list,
  Projection and the hero poster; the iPhone section keeps the English `phone-overview.png`); the
  Help page's "First start" does not mention the sample profile (I4 names three places, all done);
  a dark theme for the site (the site has one light theme; the walk only checks that a dark system
  setting breaks nothing).
