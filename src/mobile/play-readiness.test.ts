import { describe, expect, it } from 'vitest';
import { PRIVACY_POLICY_URL } from '@/lib/app-links';

// What Google Play needs from the Android project (docs/playbooks/release-android.md), and what the
// answers in the Play Console rest on: no Google services or telemetry in the app, few permissions,
// no backup of the data, a camera that is optional. `scripts/android-store-build.sh` checks the same
// in the finished bundle; this gate fails earlier, on the sources.
//
// The files sit outside src/ and the frontend tsconfig has no Node typings, so fs is imported
// through a variable specifier and typed by hand (the pattern of src/index.test.ts).
type Fs = { readFileSync(url: URL, encoding: 'utf8'): string };
const fsSpecifier = 'node:fs';
const { readFileSync } = (await import(/* @vite-ignore */ fsSpecifier)) as Fs;

const TAURI = new URL('../../src-tauri/', import.meta.url);
const APP = new URL('gen/android/app/', TAURI);
const read = (path: string, base: URL = APP) => readFileSync(new URL(path, base), 'utf8');
const SCANNER = new URL('vendor/tauri-plugin-barcode-scanner/', TAURI);
const LANGUAGES = ['cs', 'de', 'es', 'it', 'ja', 'nb', 'pl', 'sv', 'zh'];

/** Anything new here also needs an answer in the Play Console or at least a line in the playbook. */
const EXPECTED_PERMISSIONS = [
  'android.permission.ACCESS_LOCAL_NETWORK',
  'android.permission.INTERNET',
];

const manifest = read('src/main/AndroidManifest.xml');
const gradle = read('build.gradle.kts');

describe('the Android project, as Google Play needs it', () => {
  it('targets an API level Play accepts for new apps', () => {
    // 36 since 2026-08-31; Play raises it every August
    expect(Number(gradle.match(/targetSdk = (\d+)/)?.[1])).toBeGreaterThanOrEqual(36);
  });

  it('keeps the data out of device backups and refuses plain HTTP in a release build', () => {
    expect(manifest).toContain('android:allowBackup="false"');
    const defaults = gradle.slice(
      gradle.indexOf('defaultConfig {'),
      gradle.indexOf('buildTypes {')
    );
    expect(defaults).toContain('manifestPlaceholders["usesCleartextTraffic"] = "false"');
  });

  it('asks only for permissions the app uses', () => {
    const asked = [...manifest.matchAll(/<uses-permission[^>]*android:name="([^"]+)"/g)].map(
      (m) => m[1]
    );
    expect(asked.sort()).toEqual(EXPECTED_PERMISSIONS);
  });

  it('is offered to devices without a camera too', () => {
    for (const feature of ['android.hardware.camera', 'android.hardware.camera.any']) {
      const tag = [...manifest.matchAll(/<uses-feature[^>]*>/g)].find((m) =>
        m[0].includes(`"${feature}"`)
      )?.[0];
      expect(tag, feature).toContain('android:required="false"');
    }
  });

  it('reads QR codes without Google services', () => {
    // Upstream's ML Kit sends device information and usage to Google
    // (vendor/tauri-plugin-barcode-scanner/MOONY-PATCH.md).
    const lock = read('Cargo.lock', TAURI);
    const scanner = lock.slice(lock.indexOf('name = "tauri-plugin-barcode-scanner"'));
    expect(scanner.slice(0, scanner.indexOf('[[package]]'))).not.toContain('source = ');
    for (const file of [read('android/build.gradle.kts', SCANNER), gradle]) {
      expect(file).not.toMatch(/mlkit|firebase|play-services|com\.google\.android\.gms/);
    }
    expect(read('android/build.gradle.kts', SCANNER)).toContain('com.google.zxing:core');
  });

  it('says in every language that the WebView is too old', () => {
    const names = (xml: string) =>
      [...xml.matchAll(/<string name="(webview_[a-z_]+)">[^<]+</g)].map((m) => m[1]);
    const english = names(read('src/main/res/values/strings.xml'));
    expect(english).toHaveLength(4);
    for (const language of LANGUAGES) {
      expect(names(read(`src/main/res/values-${language}/strings.xml`)), language).toEqual(english);
    }
  });

  it('sets the edges the page reads', () => {
    const native = read('src/main/java/com/moonyfinance/mobile/WebViewSupport.kt');
    const css = read('../src/index.css', TAURI);
    for (const edge of ['--safe-top', '--safe-bottom']) {
      expect(native).toContain(edge);
      expect(css).toContain(`${edge}: env(`);
    }
  });

  it('links the privacy policy from the app', () => {
    expect(PRIVACY_POLICY_URL).toBe('https://moonyfinance.com/privacy/');
    expect(read('../src/mobile/pages/Settings.tsx', TAURI)).toContain('PRIVACY_POLICY_URL');
  });
});
