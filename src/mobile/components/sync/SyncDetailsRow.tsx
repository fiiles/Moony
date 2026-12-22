import { useTranslation } from 'react-i18next';
import { useSyncText } from '@/hooks/use-sync-state';
import type { SyncText } from '@/utils/sync-state';
import { DetailsRow } from '@/mobile/components/sync/DetailsRow';

/**
 * "Podrobnosti" of the sync state on the phone: a row at least 44 pt high that unfolds in place
 * what stands behind the sentence in the open (the exact text of the problem, the day a round goes
 * on without a held change, the last resort). Nothing without texts, and never a button.
 */
export function SyncDetailsRow({
  texts,
  defaultOpen = false,
}: {
  texts: readonly SyncText[];
  defaultOpen?: boolean;
}) {
  const { t } = useTranslation('deviceSync');
  const text = useSyncText();
  if (texts.length === 0) return null;
  return (
    <div className="mb-2.5 px-1" data-testid="sync-details">
      <DetailsRow label={t('details.toggle')} defaultOpen={defaultOpen}>
        {texts.map((line) => (
          <p key={line.key} className="m-0">
            {text(line)}
          </p>
        ))}
      </DetailsRow>
    </div>
  );
}
