/**
 * The storage card's rules (spec `docs/specs/2026-12-10-storage-overview-design.md`), shared by the
 * desktop card and the phone's section. Pure: callers translate the keys and format the sizes.
 */
import type {
  SpaceTaker,
  SpaceTakerKind,
  StorageOverview,
  SyncAttachments,
  SyncHostedAccess,
  SyncHostedPlan,
  SyncServerUsage,
  SyncStatus,
  SyncStorageNoticeKind,
} from '@shared/schema';
import { canBuy, runs, type AccessOffers } from '@/utils/hosted-access';
import { largerPlanExists } from '@/utils/hosted-plans';
import { shownProblem } from '@/utils/sync-attachments';

/** From this share of the limit the card shows a quiet notice (spec §3). */
export const NEAR_PERCENT = 80;

export type ServerLevel = 'ok' | 'near' | 'full';

/** Whole percent of the limit used, floored (100 % only when it is reached), within 0–100. */
export function usagePercent(usedBytes: number, limitBytes: number): number {
  if (limitBytes <= 0) return 100;
  return Math.min(100, Math.max(0, Math.floor((usedBytes * 100) / limitBytes)));
}

/**
 * `full` when the engine says documents and photos wait for room (`shownProblem`, whatever the
 * server reports or whether it reports anything); `near` from `NEAR_PERCENT` of a known limit;
 * else `ok`.
 */
export function serverLevel(
  usage: SyncServerUsage | null | undefined,
  attachments: SyncAttachments | undefined
): ServerLevel {
  if (attachments && shownProblem(attachments) === 'noRoom') return 'full';
  if (usage && usage.limitBytes !== null) {
    if (usagePercent(usage.usedBytes, usage.limitBytes) >= NEAR_PERCENT) return 'near';
  }
  return 'ok';
}

/**
 * The sync status while the storage card has a server part to show (feature on, sync set up),
 * else `undefined`.
 */
export function activeSyncStatus(
  featureOn: boolean,
  status: SyncStatus | undefined
): SyncStatus | undefined {
  const key = storageNoticeKey(featureOn ? status : undefined);
  return key !== null && key !== 'off' ? status : undefined;
}

export type ServerFigureKey =
  'storage.server.noLimit' | 'storage.server.full' | 'storage.server.used';

/** The `settings` key of the server block's figure and its percentage (`null` without a limit). */
export function serverFigure(
  usage: SyncServerUsage,
  level: ServerLevel
): { key: ServerFigureKey; percent: number | null } {
  if (usage.limitBytes === null) return { key: 'storage.server.noLimit', percent: null };
  if (level === 'full') return { key: 'storage.server.full', percent: 100 };
  return { key: 'storage.server.used', percent: usagePercent(usage.usedBytes, usage.limitBytes) };
}

/** What the limit counts; `null` when the server reports no limit. */
export function serverNoteKey(
  usage: SyncServerUsage
): 'storage.server.personNote' | 'storage.server.profileNote' | null {
  if (usage.limitBytes === null) return null;
  return usage.limitScope === 'person' ? 'storage.server.personNote' : 'storage.server.profileNote';
}

/**
 * How the full notice ends (spec §3): decided by the kind of server, not by whose limit it is.
 * On an own server the limit is set by whoever runs it, so the notice also says to ask them for
 * more room; on any other server it says only how much to free.
 */
export function freeKey(
  ownServer: boolean
): 'storage.full.freePerson' | 'storage.full.freeProfile' {
  return ownServer ? 'storage.full.freeProfile' : 'storage.full.freePerson';
}

export type StorageAction = 'redeem' | 'subscribe' | 'changePlan';

/**
 * Moony cloud's line and actions under the server block near or at the limit (design §5): a
 * running paid plan gets "change plan" when a larger plan is on sale, else only the line to free
 * space; anything else part 1's voucher line, plus "subscribe" where buying is possible. Nothing on
 * an own server, below the notice, without the hosted flag, or on the phone. Nothing that buys
 * while the plans or the access are unknown.
 */
export function storageActions(input: {
  ownServer: boolean;
  level: ServerLevel;
  offers: AccessOffers;
  shell: 'desktop' | 'phone';
  access: SyncHostedAccess | null | undefined;
  plans: readonly SyncHostedPlan[];
}): {
  key: 'storage.hosted.more' | 'storage.hosted.larger' | 'storage.hosted.free';
  actions: StorageAction[];
} | null {
  const { ownServer, level, offers, shell, access, plans } = input;
  if (ownServer || shell !== 'desktop' || level === 'ok' || !offers.vouchers) return null;
  const payments = offers.payments && plans.length > 0;
  if (access && access.source === 'paid' && runs(access.state)) {
    const larger =
      payments &&
      (access.state === 'trialing' || access.state === 'active') &&
      largerPlanExists(plans, access.quotaBytes);
    return larger
      ? { key: 'storage.hosted.larger', actions: ['changePlan'] }
      : { key: 'storage.hosted.free', actions: [] };
  }
  const buy = payments && access !== null && access !== undefined && canBuy(access);
  return { key: 'storage.hosted.more', actions: buy ? ['redeem', 'subscribe'] : ['redeem'] };
}

export type StorageSegmentKey =
  'photos' | 'realEstateDocuments' | 'insuranceDocuments' | 'database' | 'backups';

export interface StorageSegment {
  key: StorageSegmentKey;
  bytes: number;
  /** Share of `totalBytes`, 0–1. */
  share: number;
}

/** The series colour of each part (design system §2: `s1`–`s4`, the tint of `s4`). */
export const SEGMENT_CLASS: Record<StorageSegmentKey, string> = {
  photos: 'bg-s1',
  realEstateDocuments: 'bg-s2',
  insuranceDocuments: 'bg-s3',
  database: 'bg-s4',
  backups: 'bg-s4-tint',
};

/** The `settings` key naming each part. */
export const SEGMENT_LABEL_KEY: Record<StorageSegmentKey, string> = {
  photos: 'storage.kind.photos',
  realEstateDocuments: 'storage.kind.realEstateDocuments',
  insuranceDocuments: 'storage.kind.insuranceDocuments',
  database: 'storage.database',
  backups: 'storage.backups',
};

/** Every part of the device's figure, in the card's order. */
export function storageParts(o: StorageOverview): { key: StorageSegmentKey; bytes: number }[] {
  return [
    { key: 'photos', bytes: o.photos.bytes },
    { key: 'realEstateDocuments', bytes: o.realEstateDocuments.bytes },
    { key: 'insuranceDocuments', bytes: o.insuranceDocuments.bytes },
    { key: 'database', bytes: o.databaseBytes },
    { key: 'backups', bytes: o.backupBytes },
  ];
}

/** The bar's segments: the parts with bytes, each with its share of the total. */
export function storageSegments(o: StorageOverview): StorageSegment[] {
  return storageParts(o)
    .filter((part) => part.bytes > 0)
    .map((part) => ({ ...part, share: o.totalBytes > 0 ? part.bytes / o.totalBytes : 0 }));
}

export type TakerFilter = 'all' | SpaceTakerKind;

/** The `settings` key of each kind's chip in "Co zabírá místo". */
export const TAKER_CHIP_KEY: Record<SpaceTakerKind, string> = {
  photos: 'storage.what.photos',
  realEstateDocument: 'storage.kind.realEstateDocuments',
  insuranceDocument: 'storage.kind.insuranceDocuments',
};

const TAKER_KINDS: readonly SpaceTakerKind[] = [
  'photos',
  'realEstateDocument',
  'insuranceDocument',
];

export function filterTakers(takers: readonly SpaceTaker[], filter: TakerFilter): SpaceTaker[] {
  return filter === 'all' ? [...takers] : takers.filter((taker) => taker.kind === filter);
}

/** "Vše" with the whole sum, then one chip per kind present, in a fixed order. */
export function takerChips(
  takers: readonly SpaceTaker[]
): { filter: TakerFilter; bytes: number }[] {
  const sum = (list: readonly SpaceTaker[]) => list.reduce((total, t) => total + t.bytes, 0);
  const kinds = TAKER_KINDS.map((kind) => ({
    filter: kind as TakerFilter,
    bytes: sum(takers.filter((taker) => taker.kind === kind)),
  })).filter((chip) => chip.bytes > 0);
  return [{ filter: 'all', bytes: sum(takers) }, ...kinds];
}

/** The desktop page where the item is deleted as usual (the property's tab, or the policy). */
export function takerPath(taker: SpaceTaker): string {
  const owner = encodeURIComponent(taker.ownerId);
  switch (taker.kind) {
    case 'photos':
      return `/real-estate/${owner}?tab=gallery`;
    case 'realEstateDocument':
      return `/real-estate/${owner}?tab=documents`;
    case 'insuranceDocument':
      return `/insurance/${owner}`;
  }
}

export type StorageNoticeKey = 'off' | 'full' | 'clear' | 'waiting';

/**
 * A summary of the status that changes whenever the storage edge (`sync_storage_notice`) could
 * have moved, so the shells ask Rust only then. Rust decides the edge.
 */
export function storageNoticeKey(
  status: Pick<SyncStatus, 'phase' | 'attachments'> | undefined
): StorageNoticeKey | null {
  if (!status) return null;
  if (status.phase === 'off' || status.phase === 'settingUp') return 'off';
  if (shownProblem(status.attachments) === 'noRoom') return 'full';
  return status.attachments.waitingUpload === 0 ? 'clear' : 'waiting';
}

/** Fixed ids of the two notices (signed 32-bit, as the plugin wants): a new one replaces the old. */
export const STORAGE_NOTICE_IDS: Record<SyncStorageNoticeKind, number> = {
  filled: 0x5354_0001,
  cleared: 0x5354_0002,
};
