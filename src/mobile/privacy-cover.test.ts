import { describe, expect, it } from 'vitest';

// The cover the phone shows while the app is in the background is drawn three times: by the page
// (`BackgroundLock` in MobileApp.tsx), by the keychain plugin over the native window (Swift and
// Kotlin), and by the iOS launch screen. The native ones cannot read the CSS tokens, so they carry
// copies of four colours and of the mark's size. This gate keeps the copies equal to the tokens
// and the three drawings the same size: a cover that differs from the one under it shows as a
// flash when one hands over to the other.
//
// The files sit outside src/ and the frontend tsconfig has no Node typings, so fs is imported
// through a variable specifier and typed by hand (the pattern of src/index.test.ts).
type Fs = { readFileSync(url: URL, encoding: 'utf8'): string };
const fsSpecifier = 'node:fs';
const { readFileSync } = (await import(/* @vite-ignore */ fsSpecifier)) as Fs;

const ROOT = new URL('../../', import.meta.url);
const read = (path: string) => readFileSync(new URL(path, ROOT), 'utf8');

const APPLE = 'src-tauri/gen/apple/';
const PLUGIN = 'src-tauri/plugins/moony-keychain/';
const PLUGIN_RES = `${PLUGIN}android/src/main/res/`;
const APP_RES = 'src-tauri/gen/android/app/src/main/res/';

type Theme = 'light' | 'dark';

/** A token's value in one theme block of src/index.css, lower-cased (`#eeece7`). */
function token(name: string, theme: Theme): string {
  const css = read('src/index.css');
  const selector = theme === 'light' ? ':root {' : ":root[data-theme='dark'] {";
  const start = css.indexOf(selector);
  expect(start, `${selector} block`).toBeGreaterThanOrEqual(0);
  const block = css.slice(start, css.indexOf('\n}', start));
  const value = block.match(new RegExp(`--${name}:\\s*(#[0-9a-fA-F]{6})\\s*;`))?.[1];
  expect(value, `--${name} in the ${theme} block`).toBeDefined();
  return (value ?? '').toLowerCase();
}

/** `<color name="…">#RRGGBB</color>` of an Android values file, lower-cased. */
function androidColor(xml: string, name: string): string | undefined {
  return xml
    .match(new RegExp(`<color name="${name}">(#[0-9a-fA-F]{6})</color>`))?.[1]
    .toLowerCase();
}

/** The colours of an asset-catalog colour set, by appearance, as `#rrggbb`. */
function colorSet(path: string): Record<Theme, string | undefined> {
  type Entry = {
    appearances?: { appearance: string; value: string }[];
    color: { components: { red: string; green: string; blue: string } };
  };
  const entries = (JSON.parse(read(path)) as { colors: Entry[] }).colors;
  const hex = (entry: Entry | undefined) => {
    if (!entry) return undefined;
    const { red, green, blue } = entry.color.components;
    return `#${[red, green, blue].map((part) => part.replace(/^0x/i, '')).join('')}`.toLowerCase();
  };
  const isDark = (entry: Entry) =>
    entry.appearances?.some((a) => a.appearance === 'luminosity' && a.value === 'dark') ?? false;
  return {
    light: hex(entries.find((entry) => !entry.appearances)),
    dark: hex(entries.find(isDark)),
  };
}

/** The fills of an SVG's circles, in document order, lower-cased. */
const svgFills = (svg: string) =>
  [...svg.matchAll(/fill="(#[0-9a-fA-F]{6})"/g)].map((m) => m[1].toLowerCase());

describe('the colours of the native covers are the design tokens', () => {
  it('iOS: the cover and the launch screen stand on the canvas', () => {
    const canvas = colorSet(`${APPLE}Assets.xcassets/MoonyCanvas.colorset/Contents.json`);
    expect(canvas.light).toBe(token('canvas', 'light'));
    expect(canvas.dark).toBe(token('canvas', 'dark'));
  });

  it('iOS: the mark is the dark material with the glow circle, in both appearances', () => {
    const set = `${APPLE}Assets.xcassets/MoonyMark.imageset/`;
    type Image = { filename: string; appearances?: { value: string }[] };
    const images = (JSON.parse(read(`${set}Contents.json`)) as { images: Image[] }).images;
    const light = images.find((image) => !image.appearances);
    const dark = images.find((image) => image.appearances?.some((a) => a.value === 'dark'));
    expect(svgFills(read(set + (light?.filename ?? '')))).toEqual([
      token('dark', 'light'),
      token('canvas-glow', 'light'),
    ]);
    expect(svgFills(read(set + (dark?.filename ?? '')))).toEqual([
      token('dark', 'dark'),
      token('canvas-glow', 'dark'),
    ]);
  });

  it('Android: the mark is the dark material with the glow circle, day and night', () => {
    const day = read(`${PLUGIN_RES}values/colors.xml`);
    const night = read(`${PLUGIN_RES}values-night/colors.xml`);
    expect(androidColor(day, 'moony_keychain_mark_disc')).toBe(token('dark', 'light'));
    expect(androidColor(day, 'moony_keychain_mark_glow')).toBe(token('canvas-glow', 'light'));
    expect(androidColor(night, 'moony_keychain_mark_disc')).toBe(token('dark', 'dark'));
    expect(androidColor(night, 'moony_keychain_mark_glow')).toBe(token('canvas-glow', 'dark'));
  });

  it("Android: the cover's colour, the app theme's background, is the canvas", () => {
    expect(androidColor(read(`${APP_RES}values/colors.xml`), 'moony_canvas')).toBe(
      token('canvas', 'light')
    );
    expect(androidColor(read(`${APP_RES}values-night/colors.xml`), 'moony_canvas')).toBe(
      token('canvas', 'dark')
    );
    for (const folder of ['values', 'values-night']) {
      expect(read(`${APP_RES}${folder}/themes.xml`), folder).toContain(
        '<item name="android:colorBackground">@color/moony_canvas</item>'
      );
    }
  });
});

describe('the covers are one picture', () => {
  it('the launch screen takes the same colour and mark as the native cover', () => {
    const storyboard = read(`${APPLE}LaunchScreen.storyboard`);
    expect(storyboard).toContain('<color key="backgroundColor" name="MoonyCanvas"/>');
    expect(storyboard).toMatch(/<imageView [^>]*image="MoonyMark"/);
    const swift = read(`${PLUGIN}ios/Sources/MoonyKeychainPlugin.swift`);
    expect(swift).toContain('coverColorName = "MoonyCanvas"');
    expect(swift).toContain('coverMarkName = "MoonyMark"');
  });

  it('the mark has one size everywhere', () => {
    const page = read('src/mobile/MobileApp.tsx').match(/<MoonMark size=\{(\d+)\}/)?.[1];
    const swift = read(`${PLUGIN}ios/Sources/MoonyKeychainPlugin.swift`).match(
      /coverMarkSide: CGFloat = (\d+)/
    )?.[1];
    const kotlin = read(
      `${PLUGIN}android/src/main/java/com/moonyfinance/keychain/KeychainPlugin.kt`
    ).match(/COVER_MARK_DP = (\d+)/)?.[1];
    const storyboard = read(`${APPLE}LaunchScreen.storyboard`);
    const launch = ['width', 'height'].map(
      (side) => storyboard.match(new RegExp(`firstAttribute="${side}" constant="(\\d+)"`))?.[1]
    );
    expect(page).toBeDefined();
    expect([swift, kotlin, ...launch]).toEqual([page, page, page, page]);
  });
});
