import type {
  SyncAfterKitDevice,
  SyncDevice,
  SyncNewDevice,
  SyncRemovalNotDone,
  SyncRemovedNotice,
} from '@shared/schema';

/**
 * The `deviceSync` key of a removal that did not happen: a new recovery kit that never started
 * working, another device that changed the list meanwhile, or the sync server's refusal (`by` is
 * `null`). A removal another device finished meanwhile is no notice: the removed devices' rows
 * say it (the backend leaves it out of the status).
 */
export function removalNotDoneText(
  notice: Pick<SyncRemovalNotDone, 'by' | 'kitReplaced'>
): 'notice.notDone.kit' | 'notice.notDone.changed' | 'notice.notDone.refused' {
  if (notice.kitReplaced) return 'notice.notDone.kit';
  return notice.by === null ? 'notice.notDone.refused' : 'notice.notDone.changed';
}

/**
 * The new devices that get a box: those that joined with the recovery kit (for a stolen kit, the
 * only thing that tells the person). A device added from another device is read from its row in
 * the device list, marked "Nové"; one added by a device that has left carries "Zkontrolujte" there.
 */
export function kitJoins<T extends Pick<SyncNewDevice, 'viaKit'>>(devices: readonly T[]): T[] {
  return devices.filter((device) => device.viaKit);
}

/**
 * The devices a Kit joiner's hold names (`afterKitJoin.devices`) that are still on the list: other
 * devices that are not former, matched by ID (two devices may share a name). Removing them lifts
 * the hold.
 */
export function afterKitJoinDevices(
  held: readonly SyncAfterKitDevice[],
  devices: readonly SyncDevice[] | undefined
): SyncDevice[] {
  const wanted = new Set(held.map((device) => device.id));
  return (devices ?? []).filter(
    (device) => !device.thisDevice && device.status !== 'former' && wanted.has(device.id)
  );
}

/**
 * The names "Data jsou zpět" lists: the held devices still on the list (`afterKitJoinDevices`,
 * `null` while it loads) once it has loaded, so a device removed since the join is not named;
 * every held device before that, or when none is left on it.
 */
export function afterKitJoinNames(
  held: readonly SyncAfterKitDevice[],
  onList: readonly SyncDevice[] | null
): string {
  const named = onList && onList.length > 0 ? onList : held;
  return named.map((device) => device.name).join(', ');
}

/** What the removed-device notice says: its title and body keys, and whether the unsent count follows. */
export function removedNoticeKeys(notice: Pick<SyncRemovedNotice, 'left' | 'unsent'>): {
  titleKey: 'removed.title' | 'removed.titleLeft';
  bodyKey: 'removed.body' | 'removed.bodyLeft';
  showUnsent: boolean;
} {
  return notice.left
    ? { titleKey: 'removed.titleLeft', bodyKey: 'removed.bodyLeft', showUnsent: notice.unsent > 0 }
    : { titleKey: 'removed.title', bodyKey: 'removed.body', showUnsent: notice.unsent > 0 };
}
