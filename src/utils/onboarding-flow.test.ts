import { describe, expect, it } from 'vitest';
import type { FirstItemDraft } from './first-item';
import {
  canGoBack,
  initialOnboardingState,
  onboardingReducer,
  onboardingSteps,
  type OnboardingEvent,
  type OnboardingState,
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
