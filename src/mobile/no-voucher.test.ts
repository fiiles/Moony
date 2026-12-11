import { describe, expect, it } from 'vitest';

// The phone never offers a voucher (owner, cloud flows part 1): store rules allow a free app that
// accompanies a cloud service only without purchases or calls to buy inside it. The phone shows
// the access; vouchers are redeemed on the desktop.
//
// The frontend tsconfig has no Node typings, so fs is imported through a variable specifier and
// typed by hand (the pattern of src/index.test.ts).
type Dirent = { name: string; isDirectory(): boolean; isFile(): boolean };
type Fs = {
  readdirSync(url: URL, options: { withFileTypes: true }): Dirent[];
  readFileSync(url: URL, encoding: 'utf8'): string;
};
const fsSpecifier = 'node:fs';
const { readdirSync, readFileSync } = (await import(/* @vite-ignore */ fsSpecifier)) as Fs;

const ROOT = new URL('./', import.meta.url);

/** Every non-test `.ts` / `.tsx` file below `dir`, as a path relative to src/mobile/. */
function sources(dir: URL, prefix = ''): string[] {
  const out: string[] = [];
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    if (entry.isDirectory()) {
      out.push(...sources(new URL(`${entry.name}/`, dir), `${prefix}${entry.name}/`));
    } else if (/\.tsx?$/.test(entry.name) && !/\.test\.tsx?$/.test(entry.name)) {
      out.push(`${prefix}${entry.name}`);
    }
  }
  return out.sort();
}

/** A locale key as written in code: after a quote, a backtick or a namespace colon. */
const KEY = String.raw`['"\`:]`;

const FORBIDDEN: ReadonlyArray<readonly [string, RegExp]> = [
  ['a voucher redemption', /\bredeemVoucher\b/],
  ['the desktop voucher field or dialog', /\bVoucherField\b|\bRedeemVoucherDialog\b/],
  ['a voucher passed to setup', /hostedSetup\.(?:mutateAsync|mutate)\((?!undefined\))/],
  [
    'a destructured setup or redeem mutation',
    /\{[^{}]*\b(?:mutateAsync|mutate)\b[^{}]*\}\s*=\s*(?:hostedSetup|redeemVoucher)\b/,
  ],
  ['whether vouchers are offered', /\buseHostedOffered\b/],
  [
    'a voucher locale key',
    new RegExp(
      `${KEY}(?:voucher\\.|access\\.redeem|setup\\.server\\.(?:haveVoucher|voucherLabel|voucherHint)|storage\\.hosted\\.)`
    ),
  ],
  [
    'a translation prefix under the voucher keys',
    /keyPrefix\s*:\s*['"`](?:voucher|access\.redeem|setup\.server|storage\.hosted)/,
  ],
  ['the desktop storage seam', /\bstorageActionKey\b/],
];

/**
 * The modules of the desktop's sync and storage folders the phone may import today. Every other
 * one is refused: desktop wrappers such as HostedAccessRow, HostedAccessNotice, ServerChoice,
 * SyncSetupDialog or StorageSeams render the voucher UI.
 */
const ALLOWED_DESKTOP_MODULES = new Set([
  'storage/StorageMeter',
  'sync/AddedLine',
  'sync/PairingExpiryNote',
  'sync/TypedCodeField',
  'sync/replace-outcome',
  'sync/use-recovery-kit-copy',
]);

const WHY =
  'App store rules: the phone must never offer a voucher, a purchase or where a code comes from. ' +
  'Redeeming is done on the computer. Add a module to ALLOWED_DESKTOP_MODULES only after checking ' +
  'it renders none of that.';

/** The `settings/sync|storage` modules a file imports (alias or relative form), as `sync/Name`. */
function desktopImports(text: string): string[] {
  const out: string[] = [];
  for (const m of text.matchAll(/from\s+['"]([^'"]+)['"]|import\(\s*['"]([^'"]+)['"]\s*\)/g)) {
    const spec = m[1] ?? m[2];
    const hit = /(?:^|\/)components\/settings\/(sync|storage)\/([^/]+)$/.exec(spec);
    if (hit) out.push(`${hit[1]}/${hit[2]}`);
  }
  return out;
}

const FILES = sources(ROOT);

describe('the phone offers no voucher', () => {
  it('finds the phone sources', () => {
    expect(FILES.length).toBeGreaterThan(50);
  });

  it.each(FILES)('%s', (path) => {
    const text = readFileSync(new URL(path, ROOT), 'utf8');
    for (const [what, pattern] of FORBIDDEN) {
      expect(pattern.test(text), `${path} contains ${what}. ${WHY}`).toBe(false);
    }
    for (const module of desktopImports(text)) {
      expect(
        ALLOWED_DESKTOP_MODULES.has(module),
        `${path} imports the desktop module ${module}. ${WHY}`
      ).toBe(true);
    }
  });
});
