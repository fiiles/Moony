import { useId, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { ChevronDown } from 'lucide-react';
import { WHERE_TO_GET_FILE_LINES } from '@/components/bank-accounts/csv-import/where-to-get-file-lines';
import { cn } from '@/lib/utils';

/**
 * "Kde ten soubor vezmu?" on the file step: a full-width row (44 pt) that opens the same five
 * generic lines as the desktop, stacked. The text wraps; nothing is truncated.
 */
export function WhereToGetFileFold() {
  const { t } = useTranslation('bank_accounts');
  const [open, setOpen] = useState(false);
  const panelId = useId();
  return (
    <div className="mt-2">
      <button
        type="button"
        aria-expanded={open}
        aria-controls={panelId}
        onClick={() => setOpen((value) => !value)}
        className="flex min-h-11 w-full items-center justify-between px-1 text-left text-m-body text-ink"
      >
        <span className="min-w-0">{t('csvImport.where.summary')}</span>
        <ChevronDown
          aria-hidden
          className={cn(
            'size-4 flex-none text-ink-3 transition-transform motion-reduce:transition-none',
            open && 'rotate-180'
          )}
        />
      </button>
      {open && (
        <dl id={panelId} className="m-0 px-1 pb-1">
          {WHERE_TO_GET_FILE_LINES.map((line) => (
            <div key={line} className="mb-2">
              <dt className="text-m-caption text-ink-4">{t(`csvImport.where.${line}Label`)}</dt>
              <dd className="m-0 text-m-sub text-ink-2 [overflow-wrap:break-word]">
                {t(`csvImport.where.${line}Text`)}
              </dd>
            </div>
          ))}
        </dl>
      )}
    </div>
  );
}
