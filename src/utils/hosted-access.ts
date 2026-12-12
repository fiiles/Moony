/**
 * Moony cloud's access as every surface words it (cloud flows part 1, design §1 B, §4), shared by
 * the desktop and the phone. Pure: callers translate the `deviceSync` keys and format the dates
 * (the end of access and the deletion are shown as their UTC calendar day, `utcDay`, formatted in
 * the person's language with a UTC time zone) and sizes.
 */
import type {
  SyncAccessNoticeKind,
  SyncAccessPlan,
  SyncAccessState,
  SyncHostedAccess,
  SyncStatus,
} from '@shared/schema';

const DAY_SECONDS = 86_400;

/** From this many days before the end of access, a quiet notice says so. */
export const ENDS_SOON_DAYS = 14;
/** The server keeps the copy readable this many days after access ends, then deletes it (Rust `DELETE_AFTER_LAPSE`). */
export const KEEP_DAYS = 90;
/** The most characters a voucher code may have as typed (Rust `MAX_VOUCHER_CHARS`). */
export const MAX_VOUCHER_CHARS = 64;

/** The `deviceSync` key naming a plan; `null` for one the app does not know. */
export function planKey(
  plan: SyncAccessPlan | null
): 'access.plan.basic' | 'access.plan.plus' | null {
  if (plan === 'basic') return 'access.plan.basic';
  if (plan === 'plus') return 'access.plan.plus';
  return null;
}

/**
 * How to name the plan: a known plan is a `deviceSync` key to translate, an unknown one its raw id
 * to show as it is; `null` when there is nothing to name.
 */
export function planLabel(
  access: Pick<SyncHostedAccess, 'plan' | 'planId'>
): { key: 'access.plan.basic' | 'access.plan.plus' } | { text: string } | null {
  const key = planKey(access.plan);
  if (key !== null) return { key };
  return access.planId !== null && access.planId !== '' ? { text: access.planId } : null;
}

/** The UTC calendar day of an instant (unix seconds), by UTC math only: no local time zone; `null` for a value that is no date. */
export interface UtcDay {
  year: number;
  /** 1–12. */
  month: number;
  day: number;
  /** `YYYY-MM-DD`. */
  iso: string;
}

export function utcDay(seconds: number): UtcDay | null {
  if (!Number.isFinite(seconds)) return null;
  const when = new Date(seconds * 1000);
  if (Number.isNaN(when.getTime())) return null;
  const year = when.getUTCFullYear();
  const month = when.getUTCMonth() + 1;
  const day = when.getUTCDate();
  const pad = (n: number, width: number) => String(n).padStart(width, '0');
  return { year, month, day, iso: `${pad(year, 4)}-${pad(month, 2)}-${pad(day, 2)}` };
}

/** One part of the access row's line: a `deviceSync` key, with its date (unix seconds) when it has one. */
export type AccessPart =
  | {
      key: 'access.givenUntil' | 'access.paidUntil' | 'access.endedOn' | 'access.deletesOn';
      at: number;
    }
  | { key: 'access.noEnd' | 'access.none' };

/** When the server deletes the copy: its own date once access ended, else the end plus `KEEP_DAYS`; `null` without an end. */
export function deletionAt(access: Pick<SyncHostedAccess, 'endsAt' | 'deletesAt'>): number | null {
  if (access.deletesAt !== null) return access.deletesAt;
  return access.endsAt === null ? null : access.endsAt + KEEP_DAYS * DAY_SECONDS;
}

/** Access runs (Rust `SyncAccessState::runs`): a free period, active, a failed payment being retried, or cancelled and running out. */
export function runs(state: SyncAccessState): boolean {
  return state === 'trialing' || state === 'active' || state === 'pastDue' || state === 'canceling';
}

/** The access row's line (design §5), in parts the caller joins with " · ". */
export function accessLine(access: SyncHostedAccess): AccessPart[] {
  switch (access.state) {
    case 'none':
      return [{ key: 'access.none' }];
    case 'ended': {
      const parts: AccessPart[] = [];
      if (access.endsAt !== null) parts.push({ key: 'access.endedOn', at: access.endsAt });
      const deletes = deletionAt(access);
      if (deletes !== null) parts.push({ key: 'access.deletesOn', at: deletes });
      return parts;
    }
    case 'trialing':
    case 'active':
    case 'pastDue':
    case 'canceling':
      if (access.endsAt === null) return [{ key: 'access.noEnd' }];
      return [
        {
          key: access.source === 'gift' ? 'access.givenUntil' : 'access.paidUntil',
          at: access.endsAt,
        },
      ];
    default: {
      // An unknown state from a newer server must not throw at run time
      const unhandled: never = access.state;
      void unhandled;
      return [];
    }
  }
}

export type AccessNotice =
  | { kind: 'endsSoon'; endsAt: number; deletesAt: number }
  | { kind: 'ended'; deletesAt: number | null }
  | { kind: 'deleted' };

/**
 * The access row's line on a screen that also shows a notice (each fact once, ruling H11): it
 * drops only the dates THIS notice states and keeps the plan and the state. "Ends soon" states the
 * end of access and the deletion; "ended" states the deletion (when it has a date); "deleted" and
 * no notice state none. A stale answer (the notice says ended, the access still reads active)
 * therefore keeps its "until" date.
 */
export function accessLineBesideNotice(
  access: SyncHostedAccess,
  notice: AccessNotice | null
): AccessPart[] {
  const dropped: ReadonlyArray<AccessPart['key']> =
    notice?.kind === 'endsSoon'
      ? ['access.givenUntil', 'access.paidUntil', 'access.deletesOn']
      : notice?.kind === 'ended' && notice.deletesAt !== null
        ? ['access.deletesOn']
        : [];
  return accessLine(access).filter((p) => !dropped.includes(p.key));
}

/** What the access rules read of the status. */
export type AccessStatus = Pick<
  SyncStatus,
  'phase' | 'problem' | 'ownServer' | 'paidUntil' | 'deletesAt' | 'lastSuccessAt'
>;

/**
 * Whether a Moony cloud profile's access has ended (Rust `access_notice::access_ended`, pinned by
 * `hosted-access-backend-pin.test.ts`): a write met the server's 402 (`lapsed`), or the vault's
 * end as the last round read it is a real end (above 0) and past (a device with nothing to send
 * only reads, which stays allowed, and never meets the 402). An own server: never.
 */
export function accessEnded(
  status: Pick<SyncStatus, 'problem' | 'ownServer' | 'paidUntil'>,
  now: number
): boolean {
  if (status.ownServer) return false;
  const until = status.paidUntil;
  return status.problem === 'lapsed' || (until !== null && until > 0 && until <= now);
}

/**
 * The notice of a Moony cloud profile (design §1 B), by precedence: the server copy was deleted
 * (the engine's `vaultGone`); access ended (`accessEnded`, or the on-demand answer says so; the
 * deletion date from that answer, else the status's, else the vault end plus `KEEP_DAYS`); access
 * ends within `ENDS_SOON_DAYS` (from the on-demand answer); else `null`. An own server, sync off or
 * being set up: `null`.
 */
export function accessNotice(
  status: AccessStatus | undefined,
  access: SyncHostedAccess | null | undefined,
  now: number
): AccessNotice | null {
  if (!status || status.ownServer || status.phase === 'off' || status.phase === 'settingUp') {
    return null;
  }
  if (status.problem === 'vaultGone') return { kind: 'deleted' };
  if (accessEnded(status, now) || access?.state === 'ended') {
    const fromVault =
      status.paidUntil !== null && status.paidUntil > 0
        ? status.paidUntil + KEEP_DAYS * DAY_SECONDS
        : null;
    // One rule for the date: the on-demand answer (`deletionAt`, as the access line reads it),
    // then the status's own, then the vault's end plus `KEEP_DAYS`
    const fromAccess = access ? deletionAt(access) : null;
    return { kind: 'ended', deletesAt: fromAccess ?? status.deletesAt ?? fromVault };
  }
  if (
    access &&
    access.state === 'active' &&
    access.endsAt !== null &&
    access.endsAt > now &&
    access.endsAt - now <= ENDS_SOON_DAYS * DAY_SECONDS
  ) {
    return {
      kind: 'endsSoon',
      endsAt: access.endsAt,
      deletesAt: access.endsAt + KEEP_DAYS * DAY_SECONDS,
    };
  }
  return null;
}

export type AccessNoticeKey = 'off' | 'ended' | `running:${number | 'never'}`;

/**
 * A summary of the status that changes whenever the access edge (`sync_access_notice`) could have
 * moved, so the shells ask Rust only then. Rust decides the edge. The running key carries
 * `lastSuccessAt`: after a restart the vault's end is unknown until a round reads it, so a late
 * successful round must ask again ("sync runs again").
 */
export function accessNoticeKey(
  status: AccessStatus | undefined,
  now: number
): AccessNoticeKey | null {
  if (!status) return null;
  if (status.phase === 'off' || status.phase === 'settingUp' || status.ownServer) return 'off';
  if (accessEnded(status, now)) return 'ended';
  return `running:${status.lastSuccessAt ?? 'never'}`;
}

/** Fixed ids of the two notices (signed 32-bit; the storage notices use …0001 and …0002). */
export const ACCESS_NOTICE_IDS: Record<SyncAccessNoticeKind, number> = {
  ended: 0x5354_0003,
  restored: 0x5354_0004,
};

/**
 * What is wrong with a typed voucher code before it is sent, as the backend's
 * `InsertVoucher::validate` reads it: too long, or anything but letters, digits, spaces and
 * dashes. An empty field is no problem (the button is simply off).
 */
export function voucherProblem(text: string): 'validation.syncVoucherInvalid' | null {
  const code = text.trim();
  if (code === '') return null;
  return [...code].length <= MAX_VOUCHER_CHARS && /^[A-Za-z0-9 -]+$/.test(code)
    ? null
    : 'validation.syncVoucherInvalid';
}

/**
 * Whether the setup must still wait for the Moony cloud account kept from before: sync is off and
 * no answer has come since this screen mounted. A cached answer from the sync screen (taken while
 * sync was on) is not the answer; `isFetching && !isFetchedAfterMount` covers it, `isLoading` the
 * first read. A disabled query fetches nothing, so it never waits.
 */
export function keptAccountPending(state: {
  off: boolean;
  isLoading: boolean;
  isFetching: boolean;
  isFetchedAfterMount: boolean;
}): boolean {
  return state.off && (state.isLoading || (state.isFetching && !state.isFetchedAfterMount));
}
