import { describe, expect, it } from 'vitest';
import type { FirstItemDraft } from './first-item';
import {
  canGoBack,
  initialOnboardingState,
  isKeySaved,
  onboardingReducer,
  onboardingSteps,
  type OnboardingEvent,
  type OnboardingState,
  wizardPreviewItem,
} from './onboarding-flow';

const account: FirstItemDraft = {
  kind: 'account',
  name: 'Běžný účet',
  balance: '1200',
  currency: 'CZK',
};
const run = (state: OnboardingState, ...events: OnboardingEvent[]) =>
  events.reduce(onboardingReducer, state);

describe('onboardingSteps', () => {
  it('asks about money first and about security second', () => {
    expect(onboardingSteps('new')).toEqual(['areas', 'firstItem', 'account', 'recovery']);
  });
  it('keeps the join path: device password, key, Připojení', () => {
    expect(onboardingSteps('join')).toEqual(['account', 'recovery', 'connect']);
  });
  it('asks the areas and the first item after a declined join', () => {
    expect(onboardingSteps('declined')).toEqual([
      'account',
      'recovery',
      'connect',
      'areas',
      'firstItem',
    ]);
  });
});

describe('a new profile: remember, then write once the profile exists', () => {
  it('remembers the areas and the first item and writes nothing before the profile', () => {
    const s = run(
      initialOnboardingState(),
      { type: 'toggleArea', area: 'realEstate', on: false },
      { type: 'areasDone' },
      { type: 'firstItemChosen', draft: account },
      { type: 'keyPrepared' }
    );
    expect(s).toMatchObject({
      step: 'recovery',
      profileExists: false,
      writes: 'waiting',
      firstItem: { status: 'chosen', draft: account },
    });
    expect(s.areas.realEstate).toBe(false);
  });
  it('makes the writes due once the profile exists and starts them once', () => {
    const due = run(
      initialOnboardingState(),
      { type: 'areasDone' },
      { type: 'firstItemChosen', draft: account },
      { type: 'keyPrepared' },
      { type: 'profileCreated' }
    );
    expect(due).toMatchObject({ profileExists: true, writes: 'due' });
    const running = onboardingReducer(due, { type: 'writesStarted' });
    expect(running.writes).toBe('running');
    expect(onboardingReducer(running, { type: 'writesStarted' })).toBe(running);
    expect(onboardingReducer(running, { type: 'writesFinished' }).writes).toBe('done');
  });
  it('lets the first step be skipped', () => {
    expect(
      run(initialOnboardingState(), { type: 'areasDone' }, { type: 'firstItemSkipped' })
    ).toMatchObject({ step: 'account', firstItem: { status: 'skipped' } });
  });
  it('refuses an item whose area is off, and drops a remembered one when its area goes', () => {
    const off = run(
      initialOnboardingState(),
      { type: 'toggleArea', area: 'accounts', on: false },
      { type: 'areasDone' },
      { type: 'firstItemChosen', draft: account }
    );
    expect(off).toMatchObject({ step: 'firstItem', firstItem: { status: 'open' } });
    const back = run(
      initialOnboardingState(),
      { type: 'areasDone' },
      { type: 'firstItemChosen', draft: account },
      { type: 'back' },
      { type: 'back' },
      { type: 'toggleArea', area: 'accounts', on: false }
    );
    expect(back).toMatchObject({ step: 'areas', firstItem: { status: 'open' } });
  });
  it('never switches the last area off', () => {
    const s = run(
      initialOnboardingState(),
      { type: 'toggleArea', area: 'accounts', on: false },
      { type: 'toggleArea', area: 'investments', on: false },
      { type: 'toggleArea', area: 'realEstate', on: false },
      { type: 'toggleArea', area: 'liabilities', on: false }
    );
    expect(s.areas.liabilities).toBe(true);
  });
  it('goes back step by step, and not once the profile exists', () => {
    expect(canGoBack(initialOnboardingState())).toBe(false);
    const atKey = run(
      initialOnboardingState(),
      { type: 'areasDone' },
      { type: 'firstItemSkipped' },
      { type: 'keyPrepared' }
    );
    expect(onboardingReducer(atKey, { type: 'back' }).step).toBe('account');
    const created = onboardingReducer(atKey, { type: 'profileCreated' });
    expect(canGoBack(created)).toBe(false);
    expect(onboardingReducer(created, { type: 'back' })).toBe(created);
  });
});

describe('joining by sync', () => {
  it('runs device password, key and Připojení, with nothing to write', () => {
    const s = run(
      initialOnboardingState(),
      { type: 'startJoin' },
      { type: 'keyPrepared' },
      { type: 'profileCreated' }
    );
    expect(s).toMatchObject({
      path: 'join',
      step: 'connect',
      profileExists: true,
      writes: 'waiting',
    });
    expect(onboardingReducer(s, { type: 'joined' })).toMatchObject({
      joined: true,
      writes: 'done',
    });
  });
  it('starts on the device password from the choice screen and goes back to the areas', () => {
    expect(onboardingReducer(initialOnboardingState('join'), { type: 'back' })).toMatchObject({
      path: 'new',
      step: 'areas',
    });
  });
});

describe('a declined join', () => {
  const declined = () =>
    run(
      initialOnboardingState('join'),
      { type: 'keyPrepared' },
      { type: 'profileCreated' },
      { type: 'joinDeclined' }
    );
  it('asks the areas next, the profile existing', () => {
    expect(declined()).toMatchObject({
      path: 'declined',
      step: 'areas',
      profileExists: true,
      writes: 'waiting',
    });
    expect(canGoBack(declined())).toBe(false);
  });
  it('writes as soon as the first step is decided', () => {
    expect(run(declined(), { type: 'areasDone' }, { type: 'firstItemSkipped' })).toMatchObject({
      step: 'firstItem',
      writes: 'due',
    });
  });
});

describe('wizardPreviewItem', () => {
  const stock: FirstItemDraft = {
    kind: 'investment',
    ticker: 'VWCE.DE',
    companyName: '',
    quantity: '10',
    price: '100',
    currency: 'EUR',
    date: '2026-11-02',
  };
  const atFirstItem = run(initialOnboardingState(), { type: 'areasDone' });

  it('shows nothing on Co sledovat and on the join path', () => {
    expect(wizardPreviewItem(initialOnboardingState(), account)).toBeNull();
    expect(wizardPreviewItem(initialOnboardingState('join'), account)).toBeNull();
  });
  it('follows the form while the first step is open', () => {
    expect(wizardPreviewItem(atFirstItem, account)).toEqual({
      slot: 'accounts',
      amount: 1200,
      currency: 'CZK',
    });
    expect(wizardPreviewItem(atFirstItem, stock)).toEqual({
      slot: 'investments',
      amount: 1000,
      currency: 'EUR',
    });
    expect(wizardPreviewItem(atFirstItem, { ...account, balance: '' })).toBeNull();
  });
  it('shows the chosen item on the later steps, nothing after a skip', () => {
    const chosen = run(atFirstItem, { type: 'firstItemChosen', draft: account });
    expect(wizardPreviewItem(chosen, stock)?.slot).toBe('accounts');
    const skipped = run(atFirstItem, { type: 'firstItemSkipped' });
    expect(wizardPreviewItem(skipped, account)).toBeNull();
  });
  it('shows nothing for a form whose area is off', () => {
    const noAccounts = run(
      initialOnboardingState(),
      { type: 'toggleArea', area: 'accounts', on: false },
      { type: 'areasDone' }
    );
    expect(wizardPreviewItem(noAccounts, account)).toBeNull();
  });
});

describe('isKeySaved', () => {
  it('counts a tick only for the key that is shown', () => {
    expect(isKeySaved('AAAA', 'AAAA')).toBe(true);
    expect(isKeySaved('AAAA', 'BBBB')).toBe(false);
    expect(isKeySaved(null, 'AAAA')).toBe(false);
  });
  it('is not saved when no key is shown', () => {
    expect(isKeySaved('AAAA', null)).toBe(false);
    expect(isKeySaved(null, null)).toBe(false);
  });
});
