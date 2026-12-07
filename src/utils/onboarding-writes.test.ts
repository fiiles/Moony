import { describe, expect, it } from 'vitest';
import { utcDayStart } from '@/utils/period';
import { ALL_AREAS, preferencesWithAreas } from '@/utils/tracked-areas';
import { firstItemPayload, type FirstItemDraft } from './first-item';
import {
  planOnboardingWrites,
  runOnboardingWrites,
  type OnboardingWriteDeps,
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
