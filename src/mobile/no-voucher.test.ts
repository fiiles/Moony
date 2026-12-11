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
  ['a voucher passed to setup', /hostedSetup\.mutateAsync\((?!undefined\))/],
  [
    'a voucher locale key',
    new RegExp(
      `${KEY}(?:voucher\\.|access\\.redeem|setup\\.server\\.(?:haveVoucher|voucherLabel|voucherHint)|storage\\.hosted\\.)`
    ),
  ],
  ['the desktop storage seam', /\bstorageActionKey\b/],
];

describe('the phone offers no voucher', () => {
  it.each(sources(ROOT))('%s', (path) => {
    const text = readFileSync(new URL(path, ROOT), 'utf8');
    for (const [what, pattern] of FORBIDDEN) {
      expect(pattern.test(text), `${path} contains ${what}`).toBe(false);
    }
  });
});
