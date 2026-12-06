import { useTranslation } from 'react-i18next';
import { WHERE_TO_GET_FILE_LINES } from './where-to-get-file-lines';

/**
 * "Kde ten soubor vezmu?": a fold-out under the drop zone's format line. Four generic lines and
 * one tip, no bank names. A native `<details>` gives keyboard and screen-reader support for free.
 */
export function WhereToGetFile() {
  const { t } = useTranslation('bank_accounts');
  return (
    <details className="mt-4 rounded-r3 border border-line bg-paper px-4 py-3 text-caption">
      <summary className="cursor-pointer font-600 text-ink">{t('csvImport.where.summary')}</summary>
      <dl className="mt-2 grid grid-cols-[110px_minmax(0,1fr)] gap-x-3 gap-y-1.5">
        {WHERE_TO_GET_FILE_LINES.map((line) => (
          <div key={line} className="contents">
            <dt className="text-ink-4">{t(`csvImport.where.${line}Label`)}</dt>
            <dd className="m-0 text-ink-2">{t(`csvImport.where.${line}Text`)}</dd>
          </div>
        ))}
      </dl>
    </details>
  );
}
