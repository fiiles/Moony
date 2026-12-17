/**
 * Moony cloud's plans as the desktop shows and sells them (cloud flows part 2, design §2–5). Pure.
 * The app holds no price, size or free period: all come from `sync_hosted_plans`. The phone never
 * imports this module (`src/mobile/no-voucher.test.ts`).
 */
import type {
  StorageOverview,
  SyncBillingInterval,
  SyncHostedAccess,
  SyncHostedPlan,
} from '@shared/schema';
import { runs } from '@/utils/hosted-access';

/** While the payment wait shows, the access is asked this often (the server allows 60 lookups a minute). */
export const PAY_POLL_MS = 4_000;
/** The wait asks at most this long, then offers "Check again". */
export const PAY_WAIT_MS = 15 * 60_000;

export function sortedPlans(plans: readonly SyncHostedPlan[]): SyncHostedPlan[] {
  return [...plans].sort((a, b) => a.bytes - b.bytes || a.planId.localeCompare(b.planId));
}

export function planAmount(plan: SyncHostedPlan, interval: SyncBillingInterval): number {
  return interval === 'yearly' ? plan.yearly : plan.monthly;
}

/** An amount in the currency's minor unit, in the person's language (`€1.00`, `1,00 €`, `¥100`). */
export function formatMinorAmount(minor: number, currency: string, locale: string): string {
  let format: Intl.NumberFormat;
  try {
    // eslint-disable-next-line no-restricted-syntax -- the currency's own minor unit and a code the runtime may refuse; the locale comes from useFormat
    format = new Intl.NumberFormat(locale, { style: 'currency', currency });
  } catch {
    return `${minor} ${currency}`;
  }
  const digits = format.resolvedOptions().maximumFractionDigits ?? 2;
  return format.format(minor / 10 ** digits);
}

/** The data fit the plan; unknown data fit any. */
export function planFits(plan: Pick<SyncHostedPlan, 'bytes'>, usedBytes: number | null): boolean {
  return usedBytes === null || usedBytes <= plan.bytes;
}

/** A plan may be bought: one is chosen and the data fit it (unknown data fit any). One rule for both dialogs. */
export function canPayFor(
  plan: Pick<SyncHostedPlan, 'bytes'> | null | undefined,
  usedBytes: number | null
): boolean {
  return plan !== null && plan !== undefined && planFits(plan, usedBytes);
}

/** The smallest plan the data fit, else the largest; `null` without plans. */
export function defaultPlanId(
  plans: readonly SyncHostedPlan[],
  usedBytes: number | null
): string | null {
  const sorted = sortedPlans(plans);
  const fitting = sorted.find((plan) => planFits(plan, usedBytes));
  return (fitting ?? sorted[sorted.length - 1])?.planId ?? null;
}

/** A plan larger than the one the account has (its `quotaBytes`) is on sale. */
export function largerPlanExists(
  plans: readonly SyncHostedPlan[],
  quotaBytes: number | null
): boolean {
  return quotaBytes !== null && plans.some((plan) => plan.bytes > quotaBytes);
}

/**
 * The free days the plan step may promise (design §2.4): only to a brand-new person (`access` is
 * `null`: the read succeeded and there is no account) or to an account whose access was read and
 * has no source yet, and only when the plan has some. `undefined` is unknown (still loading, or the
 * read failed): nothing is promised, the payment page states the terms.
 */
export function trialDaysShown(
  plan: Pick<SyncHostedPlan, 'trialDays'>,
  access: Pick<SyncHostedAccess, 'source'> | null | undefined
): number | null {
  const fresh = access === null || access?.source === 'none';
  return fresh && plan.trialDays > 0 ? plan.trialDays : null;
}

/** What this device's data will take on the server, at most: the database, documents and photos (backups stay here). */
export function dataEstimateBytes(
  overview:
    | Pick<
        StorageOverview,
        'databaseBytes' | 'photos' | 'realEstateDocuments' | 'insuranceDocuments'
      >
    | undefined
): number | null {
  if (!overview) return null;
  return (
    overview.databaseBytes +
    overview.photos.bytes +
    overview.realEstateDocuments.bytes +
    overview.insuranceDocuments.bytes
  );
}

/** The wait ends (design §2.7): a paid plan that runs; a gift that already ran never ends it. */
export function paymentArrived(
  access: Pick<SyncHostedAccess, 'source' | 'state'> | null | undefined
): boolean {
  return access !== null && access !== undefined && access.source === 'paid' && runs(access.state);
}

export function payWaitOver(startedAtMs: number, nowMs: number): boolean {
  return nowMs - startedAtMs >= PAY_WAIT_MS;
}

export type AccessPricePart = {
  key:
    | 'access.price.monthly'
    | 'access.price.yearly'
    | 'access.price.thenMonthly'
    | 'access.price.thenYearly';
  minor: number;
  currency: string;
};

/** The price beside a trial or an active paid plan, from the list the server sells now; `null` when unknown. */
export function accessPricePart(
  access: SyncHostedAccess,
  plans: readonly SyncHostedPlan[]
): AccessPricePart | null {
  if (access.source !== 'paid' || access.interval === null) return null;
  if (access.state !== 'trialing' && access.state !== 'active') return null;
  const plan = plans.find((p) => p.planId === access.planId);
  if (!plan) return null;
  const yearly = access.interval === 'yearly';
  const key =
    access.state === 'trialing'
      ? yearly
        ? 'access.price.thenYearly'
        : 'access.price.thenMonthly'
      : yearly
        ? 'access.price.yearly'
        : 'access.price.monthly';
  return { key, minor: planAmount(plan, access.interval), currency: plan.currency };
}

/** Whether the plans may be asked for now (a network call; never in the demo, never without the hosted flag). */
export function plansQueryEnabled(s: {
  featureOn: boolean;
  profileOpen: boolean;
  isDemo: boolean;
  offered: boolean;
  enabled: boolean;
}): boolean {
  return s.featureOn && s.profileOpen && !s.isDemo && s.offered && s.enabled;
}

/** The wait has its answer: waiting, the access read after the wait began (`updatedAt`, ms), and a paid plan that runs. */
export function paymentWaitArrived(s: {
  waiting: boolean;
  startedAt: number;
  updatedAt: number;
  access: Pick<SyncHostedAccess, 'source' | 'state'> | null | undefined;
}): boolean {
  return s.waiting && s.updatedAt >= s.startedAt && paymentArrived(s.access);
}

/** Buying is offered now: the plans may be asked for at this moment, and the server lists a checkout with plans on sale. */
export function paymentsOfferedNow(s: {
  queryEnabled: boolean;
  checkout: boolean;
  planCount: number;
}): boolean {
  return s.queryEnabled && s.checkout && s.planCount > 0;
}

/** When the wait begins: a fresh start the moment `waiting` turns on, else the start it had. */
export function waitStartedAt(
  wasWaiting: boolean,
  waiting: boolean,
  startedAtMs: number,
  nowMs: number
): number {
  return waiting && !wasWaiting ? nowMs : startedAtMs;
}

/**
 * Whether the one last read of the wait is due: the wait just ran out, and none was made for this
 * start yet. A person returning after throttled timers must not see "nothing arrived" for a payment
 * that did.
 */
export function finalReadDue(s: {
  waiting: boolean;
  timedOut: boolean;
  startedAt: number;
  lastFinalFor: number | null;
}): boolean {
  return s.waiting && s.timedOut && s.lastFinalFor !== s.startedAt;
}

/**
 * The window's return after a payment or subscription page was opened from it: the next focus (or
 * the window becoming visible) reads the access once, then rests until another page is opened.
 */
export function pageReturnStep(
  pending: boolean,
  event: 'focus' | 'visibilitychange',
  visibility: 'visible' | 'hidden' | 'prerender'
): { pending: boolean; refresh: boolean } {
  if (!pending) return { pending: false, refresh: false };
  if (event === 'visibilitychange' && visibility !== 'visible') {
    return { pending: true, refresh: false };
  }
  return { pending: false, refresh: true };
}

let pagePending = false;

/** A payment or subscription page was opened from this window. */
export function markPaymentPageOpened(): void {
  pagePending = true;
}

/** Feeds a focus or visibility event to the one-shot return rule; true when the access is to be read. */
export function takePageReturn(
  event: 'focus' | 'visibilitychange',
  visibility: 'visible' | 'hidden' | 'prerender'
): boolean {
  const step = pageReturnStep(pagePending, event, visibility);
  pagePending = step.pending;
  return step.refresh;
}
