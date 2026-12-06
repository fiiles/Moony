import { useTranslation } from 'react-i18next';
import { useLocation } from 'wouter';
import { Upload } from 'lucide-react';
import { Button } from '@/components/ui/button';

/**
 * The Overview chart's place while there is no history (spec B3, prototype scene 3): says the chart
 * starts today and how to fill the past. The import button shows only when money is tracked.
 */
export function NoHistoryNote({ importHref }: { importHref: string | null }) {
  const { t } = useTranslation('dashboard');
  const [, setLocation] = useLocation();
  return (
    <div
      className="mt-[18px] grid min-h-[150px] place-items-center rounded-r3 bg-well px-6 py-5 text-center"
      data-testid="overview-no-history"
    >
      <div className="max-w-[420px]">
        <div className="text-table font-650 text-ink">{t('noHistory.title')}</div>
        {importHref !== null && (
          <>
            <p className="m-0 mt-1 text-table leading-[1.5] text-ink-3">{t('noHistory.text')}</p>
            <Button
              variant="outline"
              size="sm"
              className="mt-3"
              onClick={() => setLocation(importHref)}
            >
              <Upload />
              {t('gettingStarted.importStatementAction')}
            </Button>
          </>
        )}
      </div>
    </div>
  );
}
