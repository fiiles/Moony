import { useTranslation } from 'react-i18next';
import { useSyncText } from '@/hooks/use-sync-state';
import type { SyncText } from '@/utils/sync-state';
import { Disclosure } from '@/components/settings/sync/Disclosure';

/**
 * "Podrobnosti" of the sync state: what stands behind the sentence in the open (the exact text of
 * the problem, the day a round goes on without a held change, the last resort). Nothing without
 * texts, and never a button.
 */
export function SyncDetails({
  texts,
  defaultOpen = false,
  className,
}: {
  texts: readonly SyncText[];
  defaultOpen?: boolean;
  className?: string;
}) {
  const { t } = useTranslation('deviceSync');
  const text = useSyncText();
  if (texts.length === 0) return null;
  return (
    <Disclosure label={t('details.toggle')} defaultOpen={defaultOpen} className={className}>
      {texts.map((line) => (
        <p key={line.key}>{text(line)}</p>
      ))}
    </Disclosure>
  );
}
