import { describe, expect, it } from 'vitest';
import type { FirstItemDraft } from './first-item';
import {
  canGoBack,
  initialOnboardingState,
  isKeySaved,
  mayStartWrites,
  onboardingReducer,
  onboardingStepLabelKey,
  onboardingSteps,
  type OnboardingEvent,
  type OnboardingState,
  wizardPreviewItem,
  wizardSurface,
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

describe('onboardingStepLabelKey', () => {
  it('names the account step by what it asked: name and password, or only the password', () => {
    expect(onboardingStepLabelKey('account', 'new')).toBe('onboarding.steps.account');
    expect(onboardingStepLabelKey('account', 'join')).toBe('onboarding.steps.devicePassword');
  });
  it('keeps the join path label for that step after a declined join (no name was asked there)', () => {
    expect(onboardingStepLabelKey('account', 'declined')).toBe('onboarding.steps.devicePassword');
  });
  it('names the other steps alike on every path', () => {
    for (const path of ['new', 'join', 'declined'] as const)
      for (const step of ['areas', 'firstItem', 'recovery', 'connect'] as const)
        expect(onboardingStepLabelKey(step, path)).toBe(`onboarding.steps.${step}`);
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

describe('never twice: the guards of the reducer', () => {
  // A declined join whose first step is decided: the writes are due, the step stays První krok
  const decided = () =>
    run(
      initialOnboardingState('join'),
      { type: 'keyPrepared' },
      { type: 'profileCreated' },
      { type: 'joinDeclined' },
      { type: 'areasDone' },
      { type: 'firstItemSkipped' }
    );
  const byWrites = () => {
    const due = decided();
    const running = onboardingReducer(due, { type: 'writesStarted' });
    const done = onboardingReducer(running, { type: 'writesFinished' });
    return { due, running, done };
  };

  it('refuses a new first step once the writes are due, running or done', () => {
    for (const [writes, state] of Object.entries(byWrites())) {
      expect(state.writes).toBe(writes);
      expect(state.step).toBe('firstItem');
      expect(onboardingReducer(state, { type: 'firstItemChosen', draft: account })).toBe(state);
      expect(onboardingReducer(state, { type: 'firstItemSkipped' })).toBe(state);
      expect(onboardingReducer(state, { type: 'back' })).toBe(state);
    }
  });
  it('refuses to change the areas once the writes are due, running or done', () => {
    for (const decidedState of Object.values(byWrites())) {
      // Co sledovat is not reachable then; the guard holds even if it were shown
      const state: OnboardingState = { ...decidedState, step: 'areas' };
      expect(onboardingReducer(state, { type: 'toggleArea', area: 'accounts', on: false })).toBe(
        state
      );
      expect(onboardingReducer(state, { type: 'areasDone' })).toBe(state);
      expect(onboardingReducer(state, { type: 'back' })).toBe(state);
    }
  });
  it('refuses profileCreated outside the key step and when it comes again', () => {
    const atAccount = run(
      initialOnboardingState(),
      { type: 'areasDone' },
      { type: 'firstItemSkipped' }
    );
    expect(atAccount.step).toBe('account');
    expect(onboardingReducer(atAccount, { type: 'profileCreated' })).toBe(atAccount);
    const created = run(atAccount, { type: 'keyPrepared' }, { type: 'profileCreated' });
    expect(created).toMatchObject({ step: 'recovery', profileExists: true, writes: 'due' });
    expect(onboardingReducer(created, { type: 'profileCreated' })).toBe(created);
    const joining = run(
      initialOnboardingState('join'),
      { type: 'keyPrepared' },
      { type: 'profileCreated' }
    );
    expect(onboardingReducer(joining, { type: 'profileCreated' })).toBe(joining);
  });
  it('refuses joinDeclined after the join is done, and anywhere but Připojení', () => {
    const joined = run(
      initialOnboardingState('join'),
      { type: 'keyPrepared' },
      { type: 'profileCreated' },
      { type: 'joined' }
    );
    expect(joined).toMatchObject({ step: 'connect', joined: true, writes: 'done' });
    expect(onboardingReducer(joined, { type: 'joinDeclined' })).toBe(joined);
    const atKey = run(initialOnboardingState('join'), { type: 'keyPrepared' });
    expect(onboardingReducer(atKey, { type: 'joinDeclined' })).toBe(atKey);
  });
  it('starts the writes once and finishes only running ones', () => {
    const { due, running, done } = byWrites();
    expect(onboardingReducer(running, { type: 'writesStarted' })).toBe(running);
    expect(onboardingReducer(done, { type: 'writesStarted' })).toBe(done);
    expect(onboardingReducer(due, { type: 'writesFinished' })).toBe(due);
    expect(onboardingReducer(done, { type: 'writesFinished' })).toBe(done);
    const waiting = initialOnboardingState();
    expect(onboardingReducer(waiting, { type: 'writesStarted' })).toBe(waiting);
    expect(onboardingReducer(waiting, { type: 'writesFinished' })).toBe(waiting);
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

describe('mayStartWrites', () => {
  it('starts the due writes only while the app is unlocked', () => {
    expect(mayStartWrites('due', 'unlocked')).toBe(true);
    expect(mayStartWrites('due', 'locked')).toBe(false);
    expect(mayStartWrites('due', 'needs_setup')).toBe(false);
  });
  it('starts nothing that is not due', () => {
    for (const writes of ['waiting', 'running', 'done'] as const)
      expect(mayStartWrites(writes, 'unlocked')).toBe(false);
  });
});

describe('wizardSurface', () => {
  it('shows the wizard while it is active, whatever the app does before a profile exists', () => {
    expect(
      wizardSurface({ wizardActive: true, appStatus: 'needs_setup', profileExists: false })
    ).toBe('wizard');
    expect(wizardSurface({ wizardActive: true, appStatus: 'unlocked', profileExists: true })).toBe(
      'wizard'
    );
  });
  it('shows the unlock form over a wizard whose profile exists once the app is locked', () => {
    expect(wizardSurface({ wizardActive: true, appStatus: 'locked', profileExists: true })).toBe(
      'unlock'
    );
  });
  it('never asks for an unlock where no profile exists, or no wizard is up', () => {
    expect(wizardSurface({ wizardActive: true, appStatus: 'locked', profileExists: false })).toBe(
      'wizard'
    );
    expect(wizardSurface({ wizardActive: false, appStatus: 'locked', profileExists: true })).toBe(
      'none'
    );
  });
});
