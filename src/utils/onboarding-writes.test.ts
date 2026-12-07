import { describe, expect, it, vi } from 'vitest';
import { utcDayStart } from '@/utils/period';
import { ALL_AREAS, preferencesWithAreas } from '@/utils/tracked-areas';
import { firstItemPayload, type FirstItemDraft } from './first-item';
import {
  planOnboardingWrites,
  runOnboardingWrites,
  settleOnboardingWrites,
  type OnboardingWriteDeps,
  type OnboardingWritesOutcome,
} from './onboarding-writes';

const today = utcDayStart('2026-12-06');
const account: FirstItemDraft = {
  kind: 'account',
  name: 'Běžný účet',
  balance: '1200',
  currency: 'CZK',
};
const base = { areas: ALL_AREAS, country: null, firstItem: { status: 'skipped' as const }, today };

describe('planOnboardingWrites', () => {
  it('writes the menu preferences, then the rule pack, then the first item', () => {
    const writes = planOnboardingWrites({
      ...base,
      country: 'cz',
      firstItem: { status: 'chosen', draft: account },
    });
    expect(writes).toEqual([
      {
        kind: 'profile',
        update: { menuPreferences: preferencesWithAreas(null, ALL_AREAS), country: 'CZ' },
      },
      { kind: 'rulePack', packId: 'cz' },
      { kind: 'firstItem', draft: account, payload: firstItemPayload(account, today) },
    ]);
  });
  it('writes only the preferences without a country and with the first step skipped', () => {
    expect(planOnboardingWrites(base).map((w) => w.kind)).toEqual(['profile']);
  });
  it('carries the name asked after a declined join, and the switched-off accounts', () => {
    const [profile] = planOnboardingWrites({
      ...base,
      name: 'Alex',
      areas: { ...ALL_AREAS, accounts: false },
    });
    expect(profile).toMatchObject({
      kind: 'profile',
      update: { name: 'Alex', menuPreferences: { bankAccounts: false } },
    });
  });
  it('writes the chosen main currency with the profile only on the declined path', () => {
    const declined = planOnboardingWrites({
      ...base,
      path: 'declined',
      name: 'Alex',
      currency: 'EUR',
    });
    expect(declined[0]).toMatchObject({
      kind: 'profile',
      update: { name: 'Alex', currency: 'EUR' },
    });
    for (const path of ['new', undefined] as const) {
      const [profile] = planOnboardingWrites({ ...base, path, currency: 'EUR' });
      expect((profile as { update: object }).update).not.toHaveProperty('currency');
    }
  });
});

function fakeDeps(fail: Partial<Record<'profile' | 'rulePack' | 'firstItem', boolean>> = {}) {
  const calls: string[] = [];
  const step = (kind: 'profile' | 'rulePack' | 'firstItem') => async () => {
    calls.push(kind);
    if (fail[kind]) throw new Error(`${kind} failed`);
  };
  const deps: OnboardingWriteDeps = {
    updateProfile: step('profile'),
    enableRulePack: step('rulePack'),
    writeFirstItem: step('firstItem'),
  };
  return { calls, deps };
}

describe('runOnboardingWrites', () => {
  const writes = planOnboardingWrites({
    ...base,
    country: 'cz',
    firstItem: { status: 'chosen', draft: account },
  });
  it('runs every write in order', async () => {
    const { calls, deps } = fakeDeps();
    expect(await runOnboardingWrites(writes, deps)).toEqual({
      failed: [],
      firstItem: { status: 'written' },
    });
    expect(calls).toEqual(['profile', 'rulePack', 'firstItem']);
  });
  it('hands back a first item that failed, the profile and its settings staying written', async () => {
    const { calls, deps } = fakeDeps({ firstItem: true });
    const outcome = await runOnboardingWrites(writes, deps);
    expect(calls).toEqual(['profile', 'rulePack', 'firstItem']);
    expect(outcome.failed).toEqual([]);
    expect(outcome.firstItem).toMatchObject({ status: 'failed', draft: account });
  });
  it('goes on after a failed preference write and says which one failed', async () => {
    const { calls, deps } = fakeDeps({ profile: true });
    const outcome = await runOnboardingWrites(writes, deps);
    expect(calls).toEqual(['profile', 'rulePack', 'firstItem']);
    expect(outcome).toEqual({ failed: ['profile'], firstItem: { status: 'written' } });
  });
  it('reports no first item when none was chosen', async () => {
    const { deps } = fakeDeps();
    expect((await runOnboardingWrites(planOnboardingWrites(base), deps)).firstItem).toEqual({
      status: 'none',
    });
  });
});

describe('settleOnboardingWrites', () => {
  const fakeReport = () => {
    const heard: string[] = [];
    const offered: FirstItemDraft[] = [];
    const errors: unknown[] = [];
    return {
      heard,
      offered,
      errors,
      report: {
        partFailed: () => heard.push('partFailed'),
        firstItemFailed: (error: unknown) => {
          heard.push('firstItemFailed');
          errors.push(error);
        },
        offerRetry: (draft: FirstItemDraft) => {
          heard.push('offerRetry');
          offered.push(draft);
        },
      },
    };
  };
  const settled = (outcome: OnboardingWritesOutcome) => () => Promise.resolve(outcome);

  it('says nothing when everything was written', async () => {
    const { heard, report } = fakeReport();
    await settleOnboardingWrites(
      settled({ failed: [], firstItem: { status: 'written' } }),
      ALL_AREAS,
      report
    );
    expect(heard).toEqual([]);
  });
  it('reports a failed preference or rule pack once, the person still getting in', async () => {
    const { heard, report } = fakeReport();
    await settleOnboardingWrites(
      settled({ failed: ['profile', 'rulePack'], firstItem: { status: 'none' } }),
      ALL_AREAS,
      report
    );
    expect(heard).toEqual(['partFailed']);
  });
  it('offers a failed first item again and reports it with its error', async () => {
    const { heard, offered, errors, report } = fakeReport();
    const error = new Error('validation.accountNameTooLong');
    await settleOnboardingWrites(
      settled({ failed: [], firstItem: { status: 'failed', draft: account, error } }),
      ALL_AREAS,
      report
    );
    expect(heard).toEqual(['offerRetry', 'firstItemFailed']);
    expect(offered).toEqual([account]);
    expect(errors).toEqual([error]);
  });
  it('never offers an account again with the accounts area off, but still reports it', async () => {
    const { heard, report } = fakeReport();
    await settleOnboardingWrites(
      settled({ failed: [], firstItem: { status: 'failed', draft: account, error: 'x' } }),
      { ...ALL_AREAS, accounts: false },
      report
    );
    expect(heard).toEqual(['firstItemFailed']);
  });
  it('turns a run that throws into one message, never a rejection', async () => {
    const quiet = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    const { heard, report } = fakeReport();
    await expect(
      settleOnboardingWrites(() => Promise.reject(new Error('locked')), ALL_AREAS, report)
    ).resolves.toBeUndefined();
    await expect(
      settleOnboardingWrites(
        () => {
          throw new Error('plan');
        },
        ALL_AREAS,
        report
      )
    ).resolves.toBeUndefined();
    expect(heard).toEqual(['partFailed', 'partFailed']);
    quiet.mockRestore();
  });
});
