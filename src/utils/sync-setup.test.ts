import { describe, expect, it } from 'vitest';
import type { SyncServerCheck } from '@shared/schema';
import {
  BUYING_STEPS,
  NOT_READY_KEY,
  SETUP_STEPS,
  afterPaymentOutcome,
  ALREADY_SUBSCRIBED_KEY,
  paymentStartOutcome,
  payStepPrimary,
  planStepAfterRefusal,
  setupSteps,
  accountQueryEnabled,
  acknowledgedAfterEdit,
  PROFILE_EXISTS_KEY,
  errorKeyOf,
  hostOf,
  isUnchangedAddress,
  kitCodeProblem,
  kitServerNeed,
  needsJoinAcknowledgement,
  serverContinue,
  serverStepReady,
  serverStepSubmittable,
  showJoinOffer,
  type ServerStepState,
} from './sync-setup';

const check = (insecure: boolean): SyncServerCheck => ({
  address: 'http://192.168.1.2:8787',
  host: '192.168.1.2:8787',
  version: '1.0.0',
  hosted: false,
  insecure,
});

describe('SETUP_STEPS', () => {
  it('is the same three steps for an own server and Moony cloud', () => {
    expect(SETUP_STEPS).toEqual(['server', 'kit', 'device']);
  });
});

describe('serverContinue', () => {
  it('waits for a server that answered', () => {
    expect(serverContinue(undefined, true)).toBe(false);
    expect(serverContinue(undefined, false)).toBe(false);
  });

  it('lets a secure server through whatever the checkbox says', () => {
    expect(serverContinue(check(false), false)).toBe(true);
  });

  it('holds a plain http server until it is acknowledged', () => {
    expect(serverContinue(check(true), false)).toBe(false);
    expect(serverContinue(check(true), true)).toBe(true);
  });
});

describe('accountQueryEnabled', () => {
  it('never asks the server on the server step (a plain-http server is acknowledged first)', () => {
    expect(accountQueryEnabled('server')).toBe(false);
    expect(accountQueryEnabled('kit')).toBe(true);
    expect(accountQueryEnabled('device')).toBe(true);
  });
});

describe('serverStepReady', () => {
  const base: ServerStepState = {
    kept: false,
    resuming: false,
    resumeHosted: false,
    resumeBlocked: false,
    kind: 'own',
    hostedMode: 'voucher',
    voucher: '',
    codeReady: false,
    plansReady: false,
  };

  it('goes on with a kept or half-set-up Moony cloud account at once', () => {
    expect(serverStepReady({ ...base, kept: true })).toBe(true);
    expect(serverStepReady({ ...base, resuming: true, resumeHosted: true })).toBe(true);
  });

  it('waits for the plain-http acknowledgement of a resumed own server', () => {
    expect(serverStepReady({ ...base, resuming: true, resumeBlocked: true })).toBe(false);
    expect(serverStepReady({ ...base, resuming: true })).toBe(true);
  });

  it('needs a voucher that can be one, or a server that answered', () => {
    const cloud = { ...base, kind: 'cloud' as const };
    expect(serverStepReady(cloud)).toBe(false);
    expect(serverStepReady({ ...cloud, voucher: 'MOONY-AB23-CD45' })).toBe(true);
    expect(serverStepReady({ ...cloud, voucher: 'MOONY!' })).toBe(false);
    expect(serverStepReady({ ...cloud, hostedMode: 'code', codeReady: true })).toBe(true);
    expect(serverStepReady({ ...base, codeReady: true })).toBe(true);
  });
});

describe('serverStepSubmittable', () => {
  const kept: ServerStepState = {
    kept: false,
    resuming: false,
    resumeHosted: false,
    resumeBlocked: false,
    kind: 'cloud',
    hostedMode: 'voucher',
    voucher: 'MOONY-AB23-CD45',
    codeReady: false,
    plansReady: false,
  };

  it('is the ready state, but never while a kept account is still being looked for or a request runs', () => {
    const idle = { keptLoading: false, plansLoading: false, busy: false };
    expect(serverStepSubmittable(kept, idle)).toBe(true);
    expect(serverStepSubmittable(kept, { ...idle, keptLoading: true })).toBe(false);
    expect(serverStepSubmittable(kept, { ...idle, busy: true })).toBe(false);
    expect(serverStepSubmittable({ ...kept, voucher: '' }, idle)).toBe(false);
  });

  it('waits for the plans only for the Moony cloud choice, never for an own server', () => {
    const loading = { keptLoading: false, plansLoading: true, busy: false };
    expect(serverStepSubmittable(kept, loading)).toBe(false);
    expect(serverStepSubmittable({ ...kept, kind: 'own', codeReady: true }, loading)).toBe(true);
  });
});

describe('acknowledgedAfterEdit', () => {
  it('clears the acknowledgement when the input changes', () => {
    expect(acknowledgedAfterEdit('a', 'ab', true)).toBe(false);
  });

  it('keeps it while the input is the same, and never invents one', () => {
    expect(acknowledgedAfterEdit('a', 'a', true)).toBe(true);
    expect(acknowledgedAfterEdit('a', 'a', false)).toBe(false);
  });
});

describe('needsJoinAcknowledgement', () => {
  const view = (joinServer: string | null, joinServerInsecure: boolean) => ({
    joinServer,
    joinServerInsecure,
  });

  it('asks for a plain http server nobody acknowledged yet', () => {
    expect(needsJoinAcknowledgement(view('192.168.1.2:8787', true), null)).toBe(true);
    expect(needsJoinAcknowledgement(view('192.168.1.2:8787', true), '192.168.1.9:8787')).toBe(true);
  });

  it('does not ask again for the host the same dialog already acknowledged', () => {
    expect(needsJoinAcknowledgement(view('192.168.1.2:8787', true), '192.168.1.2:8787')).toBe(
      false
    );
  });

  it('asks for nothing without credentials or on a secure server', () => {
    expect(needsJoinAcknowledgement(view(null, false), null)).toBe(false);
    expect(needsJoinAcknowledgement(view('sync.example.com', false), null)).toBe(false);
  });
});

describe('kitServerNeed', () => {
  it('asks for the server of a typed recovery code', () => {
    expect(kitServerNeed('recoveryCode', null)).toBe('typed');
  });

  it('checks the server a Kit QR names, unless it is the Moony cloud', () => {
    expect(kitServerNeed('recover', 'http://192.168.1.2:8787')).toBe('qr');
    expect(kitServerNeed('recover', 'https://sync.moonyfinance.com')).toBe('none');
    expect(kitServerNeed('recover', null)).toBe('none');
  });

  it('needs nothing for any other text', () => {
    expect(kitServerNeed('unknown', null)).toBe('none');
    expect(kitServerNeed('pair', null)).toBe('none');
    expect(kitServerNeed('connection', null)).toBe('none');
  });
});

describe('hostOf', () => {
  it('shows host and port of an address', () => {
    expect(hostOf('http://192.168.1.2:8787')).toBe('192.168.1.2:8787');
    expect(hostOf('https://sync.example.com')).toBe('sync.example.com');
  });

  it('leaves what is no address as it is', () => {
    expect(hostOf('nonsense')).toBe('nonsense');
  });
});

describe('isUnchangedAddress', () => {
  it('is true only for the address the device already uses', () => {
    expect(isUnchangedAddress('https://sync.example.org', 'https://sync.example.org')).toBe(true);
    expect(isUnchangedAddress('https://other.example.org', 'https://sync.example.org')).toBe(false);
  });

  it('is false while nothing is checked or the device has no address', () => {
    expect(isUnchangedAddress(undefined, 'https://sync.example.org')).toBe(false);
    expect(isUnchangedAddress('', '')).toBe(false);
    expect(isUnchangedAddress('https://sync.example.org', null)).toBe(false);
  });
});

describe('kitCodeProblem (shared by the desktop and phone Recovery Kit fields)', () => {
  it('names a pairing code and a connection code, nothing else', () => {
    expect(kitCodeProblem('moony-pair:2:a:b')).toBe('phone.notAKitCode');
    expect(kitCodeProblem('ABCDE-')).toBeNull();
    expect(kitCodeProblem('')).toBeNull();
  });
});

describe('showJoinOffer', () => {
  it('is offered only for the refusal of a profile that already exists', () => {
    expect(showJoinOffer('validation.syncHostedProfileExists')).toBe(true);
    expect(showJoinOffer('validation.syncVaultLimitReached')).toBe(false);
    expect(showJoinOffer('validation.syncHostedNoAccess')).toBe(false);
    expect(showJoinOffer(null)).toBe(false);
    expect(showJoinOffer(undefined)).toBe(false);
  });

  it('reads the key off an error that has one', () => {
    expect(errorKeyOf({ key: 'validation.syncHostedProfileExists' })).toBe(PROFILE_EXISTS_KEY);
    expect(errorKeyOf(new Error('plain'))).toBeNull();
    expect(errorKeyOf(null)).toBeNull();
  });
});

describe('setupSteps', () => {
  it('adds the plan and the payment only when buying', () => {
    expect(setupSteps(false)).toEqual(['server', 'kit', 'device']);
    expect(setupSteps(true)).toEqual(['server', 'plan', 'pay', 'kit', 'device']);
    expect(BUYING_STEPS).toEqual(setupSteps(true));
  });
});

describe('accountQueryEnabled on the buying steps', () => {
  it('never asks the account while a plan is chosen or paid', () => {
    expect(accountQueryEnabled('plan')).toBe(false);
    expect(accountQueryEnabled('pay')).toBe(false);
    expect(accountQueryEnabled('kit')).toBe(true);
  });
});

describe('the buy mode of the Moony cloud card', () => {
  it('goes on once the plans are known', () => {
    const buy: ServerStepState = {
      kept: false,
      resuming: false,
      resumeHosted: false,
      resumeBlocked: false,
      kind: 'cloud',
      hostedMode: 'buy',
      voucher: '',
      codeReady: false,
      plansReady: false,
    };
    expect(serverStepReady(buy)).toBe(false);
    expect(serverStepReady({ ...buy, plansReady: true })).toBe(true);
  });
});

describe('planStepAfterRefusal', () => {
  it('turns no access or ended access into the plan step while payments are offered', () => {
    expect(planStepAfterRefusal('validation.syncHostedNoAccess', true)).toBe(true);
    expect(planStepAfterRefusal('validation.syncHostedAccessEnded', true)).toBe(true);
    expect(planStepAfterRefusal('validation.syncHostedNoAccess', false)).toBe(false);
    expect(planStepAfterRefusal('validation.syncHostedProfileExists', true)).toBe(false);
    expect(planStepAfterRefusal(null, true)).toBe(false);
    expect(NOT_READY_KEY).toBe('validation.syncHostedNotReady');
  });
});

describe('afterPaymentOutcome', () => {
  it('retries only while the account is still being set up', () => {
    expect(afterPaymentOutcome(NOT_READY_KEY)).toBe('retry');
  });
  it('leads a profile that exists to joining it', () => {
    expect(afterPaymentOutcome(PROFILE_EXISTS_KEY)).toBe('join');
  });
  it('stops on any other answer, so the wait never loops on an error', () => {
    expect(afterPaymentOutcome('validation.syncHostedNoAccess')).toBe('stop');
    expect(afterPaymentOutcome('validation.somethingElse')).toBe('stop');
    expect(afterPaymentOutcome(null)).toBe('stop');
  });
});

describe('paymentStartOutcome', () => {
  it('goes to the wait when a paid plan already runs', () => {
    expect(paymentStartOutcome(ALREADY_SUBSCRIBED_KEY, { source: 'paid', state: 'active' })).toBe(
      'wait'
    );
  });
  it('shows the refusal for a gift, an ended plan or a failed read', () => {
    expect(paymentStartOutcome(ALREADY_SUBSCRIBED_KEY, { source: 'gift', state: 'active' })).toBe(
      'show'
    );
    expect(paymentStartOutcome(ALREADY_SUBSCRIBED_KEY, { source: 'paid', state: 'ended' })).toBe(
      'show'
    );
    expect(paymentStartOutcome(ALREADY_SUBSCRIBED_KEY, undefined)).toBe('show');
  });
  it('shows every other answer', () => {
    const paid = { source: 'paid', state: 'active' } as const;
    expect(paymentStartOutcome('validation.syncCheckoutUnavailable', paid)).toBe('show');
    expect(paymentStartOutcome(null, paid)).toBe('show');
  });
});

describe('payStepPrimary', () => {
  it('offers the join first when the profile already exists', () => {
    expect(payStepPrimary({ payOutcome: 'join', timedOut: false })).toBe('join');
    expect(payStepPrimary({ payOutcome: 'join', timedOut: true })).toBe('join');
  });
  it('asks the setup again after another final answer, unless the wait ran out', () => {
    expect(payStepPrimary({ payOutcome: 'stop', timedOut: false })).toBe('tryAgain');
    expect(payStepPrimary({ payOutcome: 'stop', timedOut: true })).toBe('checkAgain');
  });
  it('checks again after a timeout and otherwise opens the page again', () => {
    expect(payStepPrimary({ payOutcome: null, timedOut: true })).toBe('checkAgain');
    expect(payStepPrimary({ payOutcome: null, timedOut: false })).toBe('openAgain');
  });
});
