import type { PairingView, SyncHostedAccess, SyncServerCheck } from '@shared/schema';
import { scannedCodeKind, type ScannedCodeKind } from '@/utils/pairing-code';
import { voucherProblem } from '@/utils/hosted-access';
import { paymentArrived } from '@/utils/hosted-plans';
import { isDefaultServer } from '@/utils/sync-server';

/** Where the data syncs: the Moony cloud, or a sync server the person runs. */
export type ServerKind = 'cloud' | 'own';
export type SetupStep = 'server' | 'kit' | 'device';

/**
 * The steps of first-device setup, the same for an own server and Moony cloud since cloud flows
 * part 1: the connection code or the voucher names the account, and nothing is paid in the app.
 */
export const SETUP_STEPS: readonly SetupStep[] = ['server', 'kit', 'device'];

/**
 * Whether the server step may continue: the server answered, and a plain http one only after the
 * person said they understand.
 */
export function serverContinue(check: SyncServerCheck | undefined, acknowledged: boolean): boolean {
  if (!check) return false;
  return !check.insecure || acknowledged;
}

/** The desktop's steps: setup's, plus a plan and a payment when Moony cloud is bought (part 2). */
export type DesktopSetupStep = SetupStep | 'plan' | 'pay';
export const BUYING_STEPS: readonly DesktopSetupStep[] = ['server', 'plan', 'pay', 'kit', 'device'];

export function setupSteps(buying: boolean): readonly DesktopSetupStep[] {
  return buying ? BUYING_STEPS : SETUP_STEPS;
}

/** Access is still being written to the sync server (part 1): the payment wait tries again. */
export const NOT_READY_KEY = 'validation.syncHostedNotReady';
const NO_ACCESS_KEY = 'validation.syncHostedNoAccess';
const ACCESS_ENDED_KEY = 'validation.syncHostedAccessEnded';

/**
 * A kept or half-set-up account without access goes to the plan step instead of the refusal, while
 * payments are offered.
 */
export function planStepAfterRefusal(errorKey: string | null, payments: boolean): boolean {
  return payments && (errorKey === NO_ACCESS_KEY || errorKey === ACCESS_ENDED_KEY);
}

/**
 * Whether setup may read the sync account now: only on the kit and device steps, never on the
 * server step (a resumed setup would contact a stored plain-http server before the warning is
 * acknowledged), nor while a plan is chosen or paid.
 */
export function accountQueryEnabled(step: DesktopSetupStep): boolean {
  return step === 'kit' || step === 'device';
}

/** How the Moony cloud card takes the account: a voucher, or a connection code. */
export type HostedMode = 'buy' | 'voucher' | 'code';

export interface ServerStepState {
  /** A Moony cloud account kept when sync went off is offered ("continue"). */
  kept: boolean;
  /** A setup that was started is resumed with its stored server. */
  resuming: boolean;
  /** That stored server is Moony cloud. */
  resumeHosted: boolean;
  /** A resumed plain-http own server whose warning is not acknowledged yet. */
  resumeBlocked: boolean;
  kind: ServerKind;
  hostedMode: HostedMode;
  voucher: string;
  /** The code field names a server that answered (and, for plain http, was acknowledged). */
  codeReady: boolean;
  /** The plans on sale are known (buy mode). */
  plansReady: boolean;
}

/** Whether the server step's button may go on (design §5). */
export function serverStepReady(s: ServerStepState): boolean {
  if (s.kept || (s.resuming && s.resumeHosted)) return true;
  if (s.resuming) return !s.resumeBlocked;
  if (s.kind === 'cloud' && s.hostedMode === 'buy') return s.plansReady;
  if (s.kind === 'cloud' && s.hostedMode === 'voucher') {
    return s.voucher.trim() !== '' && voucherProblem(s.voucher) === null;
  }
  return s.codeReady;
}

/**
 * Whether the server step may be submitted now (button or Enter): ready, no request running, the
 * kept account looked for (a late answer must not replace what was typed) and, for the Moony cloud
 * choice only, the plans looked for. An own server never waits for them.
 */
export function serverStepSubmittable(
  s: ServerStepState,
  now: { keptLoading: boolean; plansLoading: boolean; busy: boolean }
): boolean {
  const plansWait = s.kind === 'cloud' && now.plansLoading;
  return !now.keptLoading && !plansWait && !now.busy && serverStepReady(s);
}

/**
 * The plain-http acknowledgement belongs to the server that was shown: it holds only while the
 * input is the one it was given for, and typing clears it.
 */
export function acknowledgedAfterEdit(
  previousInput: string,
  nextInput: string,
  acknowledged: boolean
): boolean {
  return nextInput === previousInput && acknowledged;
}

/**
 * Whether joining with the received sync details must first be acknowledged: they name a server
 * reached over plain http, and it is not the one the person already acknowledged in the same
 * dialog (a desktop joiner who typed that http address).
 */
export function needsJoinAcknowledgement(
  view: Pick<PairingView, 'joinServer' | 'joinServerInsecure'>,
  acknowledgedHost: string | null
): boolean {
  return (
    view.joinServerInsecure && view.joinServer !== null && view.joinServer !== acknowledgedHost
  );
}

/**
 * What a Recovery Kit join asks of the server field, by what was typed or pasted: a typed recovery
 * code needs the server typed (`typed`); a Kit QR's text brings its own, which is checked unless it
 * is the Moony cloud (`qr`, with `qrServer` from `payloadServer` / `kitQrSummary`); anything else
 * needs nothing, the backend names what is wrong with it (`none`).
 */
export function kitServerNeed(
  kind: ScannedCodeKind,
  qrServer: string | null
): 'typed' | 'qr' | 'none' {
  if (kind === 'recoveryCode') return 'typed';
  if (kind === 'recover' && qrServer !== null && !isDefaultServer(qrServer)) return 'qr';
  return 'none';
}

/** `host[:port]` of an address, for showing which server is meant; anything else as it is. */
export function hostOf(address: string): string {
  try {
    return new URL(address).host || address;
  } catch {
    return address;
  }
}

/**
 * Whether the address the server answered for (`checked`) is the one this device already uses
 * (`stored`, the status's address): changing to it is no change, so the address step says so and
 * never asks for the password.
 */
export function isUnchangedAddress(checked: string | undefined, stored: string | null): boolean {
  return checked !== undefined && checked !== '' && checked === stored;
}

/**
 * A `deviceSync` key naming what is wrong when `code`, typed or pasted into a Recovery Kit field,
 * is another kind of code: a pairing code or a connection code. Anything else goes to the backend,
 * which says what is wrong with it.
 */
export function kitCodeProblem(code: string): string | null {
  switch (scannedCodeKind(code)) {
    case 'pair':
      return 'phone.notAKitCode';
    case 'connection':
      return 'codes.connectionNotHere';
    default:
      return null;
  }
}

/** The refusal of a first-device setup on a Moony cloud account that already has its profile. */
export const PROFILE_EXISTS_KEY = 'validation.syncHostedProfileExists';

/** The key a failed setup call carries, when it carries one (an `ApiError`'s `key`). */
export function errorKeyOf(error: unknown): string | null {
  const key = (error as { key?: unknown } | null | undefined)?.key;
  return typeof key === 'string' ? key : null;
}

/**
 * Whether the server step offers "join this device" beside its message: the account it was about
 * to continue with (kept, or a voucher on it) has its profile already, so the way back in is
 * joining that profile, never a first-device setup.
 */
export function showJoinOffer(errorKey: string | null | undefined): boolean {
  return errorKey === PROFILE_EXISTS_KEY;
}

/**
 * What the payment wait does with the answer of the setup call made once the payment counts: the
 * account is still being set up (`retry` on the next read), its profile exists (`join`, never a
 * first-device setup), or anything else is said once and not asked again until the person acts
 * (`stop`).
 */
export function afterPaymentOutcome(errorKey: string | null): 'retry' | 'join' | 'stop' {
  if (errorKey === NOT_READY_KEY) return 'retry';
  if (showJoinOffer(errorKey)) return 'join';
  return 'stop';
}

/** The checkout's refusal when the account already has a plan (paid on an earlier page). */
export const ALREADY_SUBSCRIBED_KEY = 'validation.syncHostedAlreadySubscribed';

/**
 * What "continue to payment" does with a refused checkout, given the access read right after the
 * refusal: an account that already has a plan answers `validation.syncHostedAlreadySubscribed`
 * also for a gift without an end, and the wait ends only for a paid plan that runs. So the wait
 * (which sees that plan on its first read) is for a paid plan that already runs; every other
 * answer, an unknown access and a failed read included, is shown.
 */
export function paymentStartOutcome(
  errorKey: string | null,
  access: Pick<SyncHostedAccess, 'source' | 'state'> | null | undefined
): 'wait' | 'show' {
  return errorKey === ALREADY_SUBSCRIBED_KEY && paymentArrived(access) ? 'wait' : 'show';
}

/**
 * The payment step's primary button: the join offer once the profile is known to exist (opening
 * the payment page again would invite a second payment), "check again" after the wait ran out,
 * "try again" after another final answer, else "open the payment page again".
 */
export function payStepPrimary(s: {
  payOutcome: 'join' | 'stop' | null;
  timedOut: boolean;
}): 'join' | 'checkAgain' | 'tryAgain' | 'openAgain' {
  if (s.payOutcome === 'join') return 'join';
  if (s.timedOut) return 'checkAgain';
  return s.payOutcome === 'stop' ? 'tryAgain' : 'openAgain';
}
