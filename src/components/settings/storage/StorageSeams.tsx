import type { SyncServerUsage } from '@shared/schema';

/**
 * A named place of the storage card (spec `docs/specs/2026-12-10-storage-overview-design.md` §3):
 * actions a later piece of work may add next to "Co zabírá místo" in the full notice. Renders
 * nothing now; it exists so a later change fills it instead of reshaping the card.
 */
export function StorageFullActions(props: { usage: SyncServerUsage | null | undefined }): null {
  void props;
  return null;
}

/**
 * A named place of the storage card (spec §3): under the sync server's block. Renders nothing now;
 * a later change fills it instead of reshaping the card.
 */
export function StorageServerActions(props: { usage: SyncServerUsage }): null {
  void props;
  return null;
}
