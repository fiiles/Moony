import { describe, expect, it } from 'vitest';
import type { SyncHostedAccess, SyncHostedPlan } from '@shared/schema';
import {
  PAY_POLL_MS,
  PAY_WAIT_MS,
  accessPricePart,
  dataEstimateBytes,
  defaultPlanId,
  formatMinorAmount,
  largerPlanExists,
  paymentArrived,
  paymentWaitArrived,
  plansQueryEnabled,
  payWaitOver,
  paymentsOfferedNow,
  waitStartedAt,
  finalReadDue,
  pageReturnStep,
  planAmount,
  planFits,
  canPayFor,
  sortedPlans,
  trialDaysShown,
} from './hosted-plans';

const plan = (p: Partial<SyncHostedPlan> = {}): SyncHostedPlan => ({
  plan: 'basic',
  planId: 'basic',
  bytes: 1_000_000,
  monthly: 100,
  yearly: 1000,
  currency: 'EUR',
  trialDays: 14,
  ...p,
});
const PLANS = [
  plan({ plan: 'plus', planId: 'plus', bytes: 5_000_000, monthly: 200, yearly: 2000 }),
  plan(),
];
const access = (a: Partial<SyncHostedAccess> = {}): SyncHostedAccess => ({
  connected: true,
  source: 'paid',
  plan: 'basic',
  planId: 'basic',
  state: 'active',
  endsAt: null,
  deletesAt: null,
  quotaBytes: 1_000_000,
  interval: 'monthly',
  renewsAt: 2_000_000_000,
  retryUntil: null,
  ...a,
});

describe('the wait', () => {
  it('asks every 4 seconds for at most 15 minutes', () => {
    expect(PAY_POLL_MS).toBe(4_000);
    expect(PAY_WAIT_MS).toBe(15 * 60_000);
    expect(payWaitOver(0, PAY_WAIT_MS - 1)).toBe(false);
    expect(payWaitOver(0, PAY_WAIT_MS)).toBe(true);
  });

  it('ends only on a paid plan that runs, never on a running gift', () => {
    for (const state of ['trialing', 'active', 'pastDue', 'canceling'] as const) {
      expect(paymentArrived(access({ state }))).toBe(true);
    }
    expect(paymentArrived(access({ state: 'ended' }))).toBe(false);
    expect(paymentArrived(access({ source: 'gift', state: 'active' }))).toBe(false);
    expect(paymentArrived(access({ source: 'none', state: 'none' }))).toBe(false);
    expect(paymentArrived(null)).toBe(false);
    expect(paymentArrived(undefined)).toBe(false);
  });
});

describe('plans', () => {
  it('sort by size and pick the smallest that fits', () => {
    expect(sortedPlans(PLANS).map((p) => p.planId)).toEqual(['basic', 'plus']);
    expect(defaultPlanId(PLANS, null)).toBe('basic');
    expect(defaultPlanId(PLANS, 2_000_000)).toBe('plus');
    expect(defaultPlanId(PLANS, 9_000_000)).toBe('plus');
    expect(defaultPlanId([], 1)).toBeNull();
  });

  it('fit when the data are not larger than the plan', () => {
    expect(planFits(plan(), 1_000_000)).toBe(true);
    expect(planFits(plan(), 1_000_001)).toBe(false);
    expect(planFits(plan(), null)).toBe(true);
    expect(canPayFor(plan(), 1_000_000)).toBe(true);
    expect(canPayFor(plan(), 1_000_001)).toBe(false);
    expect(canPayFor(plan(), null)).toBe(true);
    expect(canPayFor(null, null)).toBe(false);
    expect(largerPlanExists(PLANS, 1_000_000)).toBe(true);
    expect(largerPlanExists(PLANS, 5_000_000)).toBe(false);
    expect(largerPlanExists(PLANS, null)).toBe(false);
    expect(largerPlanExists([], 1)).toBe(false);
  });

  it('price by interval in the currency minor unit', () => {
    expect(planAmount(plan(), 'monthly')).toBe(100);
    expect(planAmount(plan(), 'yearly')).toBe(1000);
    expect(formatMinorAmount(100, 'EUR', 'en')).toBe('€1.00');
    expect(formatMinorAmount(1000, 'EUR', 'en')).toBe('€10.00');
    expect(formatMinorAmount(100, 'EUR', 'cs').replace(/\s/g, ' ')).toBe('1,00 €');
    expect(formatMinorAmount(100, 'JPY', 'en')).toBe('¥100');
    expect(formatMinorAmount(100, 'NOT A CODE', 'en')).toBe('100 NOT A CODE');
  });

  it('promise the free period only for a known new account', () => {
    expect(trialDaysShown(plan(), null)).toBe(14);
    expect(trialDaysShown(plan(), { source: 'none' })).toBe(14);
    expect(trialDaysShown(plan(), { source: 'gift' })).toBeNull();
    expect(trialDaysShown(plan(), { source: 'paid' })).toBeNull();
    // Unknown (loading, or the read failed): no promise
    expect(trialDaysShown(plan(), undefined)).toBeNull();
    expect(trialDaysShown(plan({ trialDays: 0 }), null)).toBeNull();
    expect(trialDaysShown(plan({ trialDays: 0 }), { source: 'none' })).toBeNull();
  });

  it('estimate the data from this device without the backups', () => {
    const kind = (bytes: number) => ({ bytes, items: 1, groups: 0 });
    expect(
      dataEstimateBytes({
        databaseBytes: 10,
        photos: kind(20),
        realEstateDocuments: kind(30),
        insuranceDocuments: kind(40),
      })
    ).toBe(100);
    expect(dataEstimateBytes(undefined)).toBeNull();
  });
});

describe('accessPricePart', () => {
  it('names the price of a running paid plan by its interval', () => {
    expect(accessPricePart(access(), PLANS)).toEqual({
      key: 'access.price.monthly',
      minor: 100,
      currency: 'EUR',
    });
    expect(accessPricePart(access({ interval: 'yearly' }), PLANS)).toEqual({
      key: 'access.price.yearly',
      minor: 1000,
      currency: 'EUR',
    });
    expect(accessPricePart(access({ state: 'trialing' }), PLANS)?.key).toBe(
      'access.price.thenMonthly'
    );
    expect(accessPricePart(access({ state: 'trialing', interval: 'yearly' }), PLANS)?.key).toBe(
      'access.price.thenYearly'
    );
  });

  it('says nothing without a running paid plan, an interval or a listed plan', () => {
    expect(accessPricePart(access({ state: 'pastDue' }), PLANS)).toBeNull();
    expect(accessPricePart(access({ state: 'canceling' }), PLANS)).toBeNull();
    expect(accessPricePart(access({ source: 'gift', interval: null }), PLANS)).toBeNull();
    expect(accessPricePart(access({ interval: null }), PLANS)).toBeNull();
    expect(accessPricePart(access({ planId: 'team' }), PLANS)).toBeNull();
    expect(accessPricePart(access(), [])).toBeNull();
  });
});

describe('plansQueryEnabled', () => {
  const on = { featureOn: true, profileOpen: true, isDemo: false, offered: true, enabled: true };
  it('asks only with sync and the hosted flag on, a profile open, outside the demo, where a screen needs it', () => {
    expect(plansQueryEnabled(on)).toBe(true);
    for (const off of ['featureOn', 'profileOpen', 'offered', 'enabled'] as const) {
      expect(plansQueryEnabled({ ...on, [off]: false })).toBe(false);
    }
    expect(plansQueryEnabled({ ...on, isDemo: true })).toBe(false);
  });
});

describe('paymentWaitArrived', () => {
  const paid = { source: 'paid', state: 'active' } as const;
  it('counts only an answer read after the wait began, while waiting', () => {
    expect(
      paymentWaitArrived({ waiting: true, startedAt: 100, updatedAt: 100, access: paid })
    ).toBe(true);
    expect(paymentWaitArrived({ waiting: true, startedAt: 100, updatedAt: 99, access: paid })).toBe(
      false
    );
    expect(
      paymentWaitArrived({ waiting: false, startedAt: 100, updatedAt: 200, access: paid })
    ).toBe(false);
    expect(
      paymentWaitArrived({ waiting: true, startedAt: 100, updatedAt: 200, access: null })
    ).toBe(false);
  });
});

describe('formatMinorAmount with three decimals', () => {
  it('reads a three-decimal currency in thousandths', () => {
    expect(formatMinorAmount(1000, 'KWD', 'en')).toContain('1.000');
  });
});

describe('paymentsOfferedNow', () => {
  it('needs the query enabled now, a checkout and plans', () => {
    expect(paymentsOfferedNow({ queryEnabled: true, checkout: true, planCount: 2 })).toBe(true);
    expect(paymentsOfferedNow({ queryEnabled: false, checkout: true, planCount: 2 })).toBe(false);
    expect(paymentsOfferedNow({ queryEnabled: true, checkout: false, planCount: 2 })).toBe(false);
    expect(paymentsOfferedNow({ queryEnabled: true, checkout: true, planCount: 0 })).toBe(false);
  });
});

describe('waitStartedAt', () => {
  it('starts afresh when waiting turns on, so an earlier timeout does not carry over', () => {
    const old = 1_000;
    const now = old + PAY_WAIT_MS + 5;
    expect(payWaitOver(old, now)).toBe(true);
    const fresh = waitStartedAt(false, true, old, now);
    expect(fresh).toBe(now);
    expect(payWaitOver(fresh, now)).toBe(false);
  });
  it('keeps the start while waiting goes on or is off', () => {
    expect(waitStartedAt(true, true, 5, 99)).toBe(5);
    expect(waitStartedAt(true, false, 5, 99)).toBe(5);
    expect(waitStartedAt(false, false, 5, 99)).toBe(5);
  });
});

describe('finalReadDue', () => {
  it('is due once when a wait runs out, for that start only', () => {
    const base = { waiting: true, timedOut: true, startedAt: 10, lastFinalFor: null };
    expect(finalReadDue(base)).toBe(true);
    expect(finalReadDue({ ...base, lastFinalFor: 10 })).toBe(false);
    expect(finalReadDue({ ...base, startedAt: 20, lastFinalFor: 10 })).toBe(true);
  });
  it('is not due while the wait runs or after it was left', () => {
    expect(finalReadDue({ waiting: true, timedOut: false, startedAt: 1, lastFinalFor: null })).toBe(
      false
    );
    expect(finalReadDue({ waiting: false, timedOut: true, startedAt: 1, lastFinalFor: null })).toBe(
      false
    );
  });
});

describe('pageReturnStep', () => {
  it('does nothing while no page was opened', () => {
    expect(pageReturnStep(false, 'focus', 'visible')).toEqual({ pending: false, refresh: false });
    expect(pageReturnStep(false, 'visibilitychange', 'visible')).toEqual({
      pending: false,
      refresh: false,
    });
  });
  it('refreshes once on the next focus and then rests', () => {
    const first = pageReturnStep(true, 'focus', 'visible');
    expect(first).toEqual({ pending: false, refresh: true });
    expect(pageReturnStep(first.pending, 'focus', 'visible').refresh).toBe(false);
  });
  it('refreshes on becoming visible, never on becoming hidden', () => {
    expect(pageReturnStep(true, 'visibilitychange', 'hidden')).toEqual({
      pending: true,
      refresh: false,
    });
    expect(pageReturnStep(true, 'visibilitychange', 'visible')).toEqual({
      pending: false,
      refresh: true,
    });
  });
});
