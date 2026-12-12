import { useTranslation } from 'react-i18next';
import type { SyncHostedAccess } from '@shared/schema';
import { useFormat } from '@/lib/use-format';
import { formatBytes } from '@/utils/format-bytes';
import {
  accessLine,
  accessLineBesideNotice,
  planLabel,
  utcDay,
  type AccessNotice,
  type AccessPart,
} from '@/utils/hosted-access';
import { formatMinorAmount, type AccessPricePart } from '@/utils/hosted-plans';
import { secondsToDate } from '@/utils/sync-status';

/**
 * Moony cloud's access in words, the same on the desktop and the phone (design §5). The end of
 * access and the deletion are shown as their UTC calendar day in the person's language (ruling
 * H1): the server ends access at the close of a UTC day the admin chose, so the local day of that
 * instant would read a day too late east of Greenwich. Sizes as the storage card shows them.
 */
export function useAccessText() {
  const { t } = useTranslation('deviceSync');
  const fmt = useFormat();

  /** A UTC calendar day ("10 December 2027"); '' for a value that cannot be shown. */
  const day = (seconds: number): string => {
    const utc = secondsToDate(seconds) === null ? null : utcDay(seconds);
    if (utc === null) return '';
    const { year, month, day: dayOfMonth } = utc;
    // `fmt.day` writes a UTC-midnight timestamp in UTC, so the calendar day stays as it is
    return fmt.day(Date.UTC(year, month - 1, dayOfMonth) / 1000, { dateStyle: 'long' });
  };

  /** The plan and its size ("name · size"): the plan (an unknown one by its id) and its size, as far as the server says them. */
  const plan = (access: SyncHostedAccess): string => {
    const label = planLabel(access);
    return [
      label === null ? null : 'key' in label ? t(label.key) : label.text,
      access.quotaBytes !== null ? formatBytes(access.quotaBytes, fmt.locale) : null,
    ]
      .filter((part): part is string => part !== null)
      .join(' · ');
  };

  const part = (p: AccessPart): string => ('at' in p ? t(p.key, { date: day(p.at) }) : t(p.key));

  /**
   * "Given until 10 December 2027", or "Ended … · The server copy is deleted …". `notice`: a
   * notice shows on the same screen and states dates, so the line leaves out those it states (ruling H11, `accessLineBesideNotice`); it may then be empty.
   * `price`: the desktop's price part (`accessPricePart`); the phone never passes one.
   */
  const line = (
    access: SyncHostedAccess,
    options?: { notice?: AccessNotice | null; price?: AccessPricePart | null }
  ): string => {
    const parts = (
      options?.notice ? accessLineBesideNotice(access, options.notice) : accessLine(access)
    ).map(part);
    const price = options?.price;
    if (price) {
      parts.push(
        t(price.key, { price: formatMinorAmount(price.minor, price.currency, fmt.locale) })
      );
    }
    return parts.join(' · ');
  };

  /** The title and body of an access notice, written once for the desktop and the phone. */
  const notice = (n: AccessNotice): { title: string; body: string } => {
    switch (n.kind) {
      case 'endsSoon':
        return {
          title: t('access.endsSoon.title', { date: day(n.endsAt) }),
          body: t('access.endsSoon.body', { deletes: day(n.deletesAt) }),
        };
      case 'ended': {
        const deletes = n.deletesAt === null ? '' : day(n.deletesAt);
        return {
          title: t('access.ended.title'),
          body: deletes ? t('access.ended.body', { date: deletes }) : t('access.ended.bodyNoDate'),
        };
      }
      case 'pastDue':
        return {
          title: t('access.pastDue.title'),
          body:
            n.retryUntil === null
              ? t('access.pastDue.bodyNoDate')
              : t('access.pastDue.body', { date: day(n.retryUntil) }),
        };
      case 'canceling':
        return {
          title: t('access.canceling.title', { date: day(n.endsAt) }),
          body: t('access.endsSoon.body', { deletes: day(n.deletesAt) }),
        };
      case 'deleted':
        return { title: t('access.deleted.title'), body: t('access.deleted.body') };
      default: {
        const unhandled: never = n;
        return unhandled;
      }
    }
  };

  return { day, plan, line, notice };
}
