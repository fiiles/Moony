import { useTranslation } from 'react-i18next';
import type { SpaceTaker } from '@shared/schema';
import { useFormat } from '@/lib/use-format';

/** How a "Co zabírá místo" row names its item, its place and its date. */
export function useTakerText(): {
  name: (taker: SpaceTaker) => string;
  place: (taker: SpaceTaker) => string;
  date: (taker: SpaceTaker) => string;
} {
  const { t } = useTranslation('settings');
  const fmt = useFormat();
  return {
    name: (taker) => taker.name ?? t('storage.what.batch', { date: fmt.day(taker.date) }),
    place: (taker) =>
      taker.kind === 'photos'
        ? `${taker.ownerName} · ${t('storage.photos', { count: taker.photos })}`
        : taker.ownerName,
    // A photo group has a day; a document the moment it was added
    date: (taker) =>
      taker.kind === 'photos'
        ? fmt.day(taker.date)
        : fmt.dateTime(taker.date, { dateStyle: 'medium' }),
  };
}
