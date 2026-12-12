import { describe, expect, it } from 'vitest';

// The phone never offers a voucher, a purchase, a price or a way to manage or change a plan (owner,
// cloud flows parts 1 and 2): store rules allow a free app that accompanies a cloud service only
// without purchases or calls to buy inside it. The phone shows the access as facts; vouchers and
// plans are handled on the desktop.
//
// The gate checks what a phone file itself imports or names. Shared files the phone imports
// (`hooks/use-access-text.ts`, `hooks/use-hosted-access.ts`,
// `hooks/use-device-sync-mutations.ts`, `utils/storage-overview.ts`) import `utils/hosted-plans`
// themselves; that indirect import is accepted, since no phone screen shows a price.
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
    /keyPrefix\s*:\s*['"`](?:voucher|access\.redeem|setup\.server|storage\.hosted|cloudPlan|cloudPay|cloudChange)/,
  ],
  ['the desktop storage seam', /\bstorageAction(?:Key|s)\b/],
  ['a payment wrapper or mutation', /\b(?:hostedPlans|hostedCheckout|hostedPortal)\b/],
  ['a payment hook', /\b(?:useHostedPlans|usePaymentsOffered|usePaymentWait|usePortal)\b/],
  [
    'a desktop payment screen',
    /\b(?:HostedPlanPicker|PaymentWaitPanel|BuyPlanDialog|ChangePlanDialog)\b/,
  ],
  [
    'a price or a buying rule',
    /\b(?:formatMinorAmount|accessPricePart|accessRowActions(?:BesideNotice)?|accessNoticeActions|mayOpenBuyDialog|mayOpenChangeDialog|canPayFor|trialDaysShown|paymentArrived|canBuy)\b/,
  ],
  [
    'a payment locale key',
    new RegExp(
      `${KEY}(?:cloudPlan\\.|cloudPay\\.|cloudChange\\.|access\\.(?:changePlan|manage|renew|subscribe|price\\.)|setup\\.server\\.choosePlan)`
    ),
  ],
  [
    'the desktop plans modules',
    /['"](?:@\/|(?:\.{1,2}\/)+)(?:src\/)?(?:hooks\/use-hosted-plans|utils\/hosted-plans)(?:\.tsx?)?['"]/,
  ],
];

/**
 * The modules under `components/settings/` the phone may import today. Every other one, and every
 * desktop page, is refused: wrappers such as HostedAccessRow, HostedAccessNotice, ServerChoice,
 * SyncSetupDialog, StorageSeams, SettingsSectionPages or the Settings page render the voucher UI.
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
  'App store rules: the phone must never offer a voucher, a purchase, a price, a way to manage or change a plan, or where a code comes from. ' +
  'Buying and managing are done on the computer. Add a module to ALLOWED_DESKTOP_MODULES only after checking ' +
  'it renders none of that.';

/**
 * The desktop modules a file imports, as `components/settings/` paths (`sync/Name`, `Name`) or
 * `pages/Name`: by alias or relative form, from `from '…'`, a bare `import '…'`, `import('…')` and
 * `require('…')`. `path` is the file's path relative to src/mobile/, to resolve a relative form.
 */
function desktopImports(text: string, path: string): string[] {
  const out: string[] = [];
  const dir = path.split('/').slice(0, -1);
  for (const m of text.matchAll(/\b(?:from|import|require)\s*\(?\s*['"]([^'"]+)['"]/g)) {
    let spec = m[1];
    if (spec.startsWith('.')) {
      // Resolve against src/mobile/; a form that stays inside it cannot name a desktop module
      const parts = [...dir];
      let escaped = false;
      const rest: string[] = [];
      for (const segment of spec.split('/')) {
        if (segment === '..') {
          if (parts.length > 0) parts.pop();
          else escaped = true;
        } else if (segment !== '.') {
          if (escaped || parts.length === 0) rest.push(segment);
          else parts.push(segment);
        }
      }
      if (!escaped) continue;
      spec = `@/${rest.join('/')}`;
    }
    const settings = /^@\/components\/settings\/(.+)$/.exec(spec);
    if (settings) out.push(settings[1]);
    const page = /^@\/pages\/(.+)$/.exec(spec);
    if (page) out.push(`pages/${page[1]}`);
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
    for (const module of desktopImports(text, path)) {
      expect(
        ALLOWED_DESKTOP_MODULES.has(module),
        `${path} imports the desktop module ${module}. ${WHY}`
      ).toBe(true);
    }
  });
});

describe('the gate bites', () => {
  const samples: ReadonlyArray<readonly [string, string]> = [
    ['a payment wrapper or mutation', "await deviceSyncApi.hostedCheckout('basic', 'monthly');"],
    ['a payment wrapper or mutation', 'await deviceSyncApi.hostedPlans();'],
    ['a payment wrapper or mutation', 'await deviceSyncApi.hostedPortal();'],
    ['a payment hook', 'const { payments } = usePaymentsOffered(true);'],
    ['a desktop payment screen', '<BuyPlanDialog kind="subscribe" />'],
    ['a desktop payment screen', '<ChangePlanDialog />'],
    ['a desktop payment screen', '<HostedPlanPicker />'],
    ['a desktop payment screen', '<PaymentWaitPanel />'],
    ['a price or a buying rule', 'formatMinorAmount(100, "EUR", "en")'],
    ['a payment locale key', "t('access.price.monthly', { price })"],
    ['a payment locale key', "t('cloudPlan.title')"],
    ['a payment locale key', "t('cloudPay.title')"],
    ['a payment locale key', "t('cloudChange.title')"],
    [
      'a translation prefix under the voucher keys',
      "useTranslation('deviceSync', { keyPrefix: 'cloudPay' })",
    ],
    ['the desktop plans modules', "import { sortedPlans } from '@/utils/hosted-plans';"],
    ['the desktop plans modules', "import { useHostedPlans } from '@/hooks/use-hosted-plans';"],
    ['the desktop plans modules', "import { x } from '../../utils/hosted-plans';"],
    ['the desktop plans modules', "import { x } from '../hooks/use-hosted-plans';"],
    ['the desktop plans modules', "import { x } from '@/utils/hosted-plans.ts';"],
    ['the desktop plans modules', "import { x } from '../../utils/hosted-plans.tsx';"],
    ['a price or a buying rule', 'accessRowActionsBesideNotice(a, n, o)'],
    ['a price or a buying rule', 'mayOpenBuyDialog(access)'],
    ['a price or a buying rule', 'mayOpenChangeDialog(access)'],
    ['a price or a buying rule', 'canPayFor(plan, 1)'],
    ['the desktop storage seam', 'storageActions({})'],
  ];
  it.each(samples)('%s', (what, sample) => {
    const pattern = FORBIDDEN.find(([name]) => name === what)?.[1];
    expect(pattern, what).toBeDefined();
    expect(pattern?.test(sample), sample).toBe(true);
  });
});
