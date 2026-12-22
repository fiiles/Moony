import type {
  RecoveryKit,
  RemovalOutcome,
  RemovalPlan,
  SyncCheckReason,
  SyncStatus,
} from '@shared/schema';

/** Devices can be removed from this sync now: phase 5's vault, sync on, no key change of ours still waiting. */
export function removalAvailable(status: SyncStatus | undefined): boolean {
  return status?.removalSupported === true && !status.removalPending;
}

/**
 * The `deviceSync` key of the plan's recovery-kit line, or `null` when the dialog says nothing:
 * the kit stays and is not involved (`no`), or a new one was asked for (`asked`: the new-kit dialog
 * has its own words). `kitNotUpdated` (no kit involved at all) has its own line.
 */
export function kitLineKey(
  plan: Pick<RemovalPlan, 'replacesKit' | 'kitNotUpdated'>
): string | null {
  switch (plan.replacesKit) {
    case 'creatorRemoved':
      return 'remove.kit.creatorRemoved';
    case 'cloud':
      return 'remove.kit.cloud';
    case 'missing':
      return 'remove.kit.missing';
    case 'asked':
      return null;
    case 'no':
      return plan.kitNotUpdated ? 'remove.kit.notUpdated' : null;
  }
}

/** Whether the plan makes a new recovery kit (so the outcome carries one and the Kit step follows). */
export function planMakesKit(plan: Pick<RemovalPlan, 'replacesKit'>): boolean {
  return plan.replacesKit !== 'no';
}

/**
 * The short reason a device drops out of sync with the removal (`deviceSync` key). A copy of a
 * device is never listed as dropping out (the backend does not send `copy` here); it would read
 * as unverified, which is what it is.
 */
export function dropReasonKey(reason: SyncCheckReason): string {
  return `remove.dropReason.${reason === 'copy' ? 'unverified' : reason}`;
}

/** The names of the devices that stop syncing with the removal, in the plan's order: each is named in the open. */
export function droppingNames(plan: Pick<RemovalPlan, 'droppingOut'>): string[] {
  return plan.droppingOut.map(({ device }) => device.name);
}

/**
 * Whether the person can keep one of the devices that drop out by confirming it in the device
 * list first ("Je moje"): only a device added by one that has since left (`lateVouch`).
 */
export function anyDroppingCanBeKept(plan: Pick<RemovalPlan, 'droppingOut'>): boolean {
  return plan.droppingOut.some(({ reason }) => reason === 'lateVouch');
}

/**
 * Whether the dialog says in the open that a new recovery kit follows: the plan replaces it for a
 * reason the person did not choose. Not when they asked for a new one (`asked`), not when it stays.
 */
export function kitReplacedInTheOpen(plan: Pick<RemovalPlan, 'replacesKit'>): boolean {
  return (
    plan.replacesKit === 'creatorRemoved' ||
    plan.replacesKit === 'cloud' ||
    plan.replacesKit === 'missing'
  );
}

/** Ticks or unticks `id`, keeping the order the ticks were made in. */
export function toggleId(ids: readonly string[], id: string): string[] {
  return ids.includes(id) ? ids.filter((x) => x !== id) : [...ids, id];
}

/**
 * The ticks that still name a device the (reloaded) plan lists as added by the removed ones; a
 * stale tick must not be sent. The plan keeps a ticked device listed, so a tick survives a reload.
 */
export function pruneAlsoRemove(
  alsoRemove: readonly string[],
  plan: RemovalPlan | undefined
): string[] {
  if (!plan) return [...alsoRemove];
  const offered = new Set(plan.addedByRemoving.map((device) => device.id));
  return alsoRemove.filter((id) => offered.has(id));
}

/**
 * How many devices the confirmation removes: the ones asked for and the ticks the plan still
 * offers (what `removalRequest` sends). While the plan loads, only the ones asked for.
 */
export function removalCount(
  plan: RemovalPlan | undefined,
  deviceIds: readonly string[],
  alsoRemove: readonly string[]
): number {
  return deviceIds.length + (plan ? pruneAlsoRemove(alsoRemove, plan).length : 0);
}

/**
 * The ticks a dialog starts with: the devices the plan lists as added by the removed ones that this
 * device first verified within the last 30 days. The dialog applies them once, when it opens.
 */
export function defaultAlsoRemove(plan: RemovalPlan): string[] {
  const offered = new Set(plan.addedByRemoving.map((device) => device.id));
  return plan.tickedByDefault.filter((id) => offered.has(id));
}

/** The name the dialog's title uses: the first device asked for, as the plan names it. */
export function removalTitleName(
  plan: RemovalPlan | undefined,
  deviceIds: readonly string[]
): string | null {
  const first = plan?.removing.find((device) => deviceIds.includes(device.id));
  return first?.name ?? null;
}

/** The names of every device asked for, as the plan names them, joined for the title of a removal of several. */
export function removalTitleNames(
  plan: RemovalPlan | undefined,
  deviceIds: readonly string[]
): string | null {
  const names = (plan?.removing ?? [])
    .filter((device) => deviceIds.includes(device.id))
    .map((device) => device.name);
  return names.length > 0 ? names.join(', ') : null;
}

/**
 * The arguments of `sync_remove_devices` for a plan that was confirmed (`password` is added by the
 * caller). `newKit` is the new-kit dialog's: no device asked for, a new recovery kit.
 */
export function removalRequest(
  plan: RemovalPlan,
  deviceIds: readonly string[],
  alsoRemove: readonly string[],
  newKit = false
) {
  return {
    deviceIds: [...deviceIds],
    alsoRemove: pruneAlsoRemove(alsoRemove, plan),
    newKit,
    consent: plan.consent,
  };
}

/** What the dialog does with an outcome. */
export interface OutcomeView {
  /** The toast: removed; the sync server is out of reach and it finishes by itself; someone else removed them; this device was removed. */
  toast: 'removed' | 'pending' | 'alreadyRemoved' | 'removedHere';
  /** `by` for `alreadyRemoved`. */
  by: string | null;
  /** The new recovery kit to show once (the Kit step), when the outcome carries one. */
  kit: RecoveryKit | null;
  /** The Kit step says the kit starts working only once the removal finishes. */
  kitPending: boolean;
}

/** `done` and `pending` show the new kit when they carry one; the other two never do. */
export function outcomeView(outcome: RemovalOutcome): OutcomeView {
  switch (outcome.kind) {
    case 'done':
      return { toast: 'removed', by: null, kit: outcome.kit, kitPending: false };
    case 'pending':
      return { toast: 'pending', by: null, kit: outcome.kit, kitPending: true };
    case 'alreadyRemoved':
      return { toast: 'alreadyRemoved', by: outcome.by, kit: null, kitPending: false };
    case 'removedHere':
      return { toast: 'removedHere', by: outcome.by, kit: null, kitPending: false };
  }
}

/** The backend's answer when the plan the person confirmed no longer holds: reload it and ask again. */
export const PLAN_CHANGED_KEY = 'validation.syncRemovalPlanChanged';

/** The backend's answer when another device changed the list meanwhile: the plan is read again too. */
export const ROTATION_RACED_KEY = 'validation.syncRotationRaced';

/** Whether a failed removal leaves the confirmed plan stale, so the dialog reloads it. */
export function planNeedsReload(key: string | undefined): boolean {
  return key === PLAN_CHANGED_KEY || key === ROTATION_RACED_KEY;
}

/** The sync server could not be reached (`AppError` key). */
export const RELAY_UNREACHABLE_KEY = 'validation.syncRelayUnreachable';

/**
 * The removal dialogs' own message for a failed removal or new kit, or `null` for the common one.
 * An unreachable server fails it before anything changes and nothing retries it by itself, so the
 * common "synchronizace to zkusí znovu" would promise what does not happen.
 */
export function removalErrorKey(key: string | undefined): string | null {
  return key === RELAY_UNREACHABLE_KEY ? 'remove.unreachable' : null;
}

/** The outcome without its new recovery kit: what stays in state once the kit left the screen. */
export function withoutKit(view: OutcomeView): OutcomeView {
  return { ...view, kit: null };
}
