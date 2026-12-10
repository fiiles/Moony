import type { TakerFilter } from '@/utils/storage-overview';

/** "Co zabírá místo" (a later task of the storage plan fills it). */
export function WhatTakesSpaceDialog(props: {
  filter: TakerFilter | null;
  onFilterChange: (filter: TakerFilter) => void;
  onClose: () => void;
  syncOn: boolean;
}): null {
  void props;
  return null;
}
