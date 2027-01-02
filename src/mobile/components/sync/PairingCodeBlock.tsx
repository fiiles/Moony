import { useEffect, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { toast } from 'sonner';
import { Check, Copy } from 'lucide-react';
import type { PairingView } from '@shared/schema';
import { Button } from '@/components/ui/button';
import { translateApiError } from '@/lib/translate-api-error';
import { toBase64 } from '@/utils/recovery-kit';

/**
 * The pairing code this phone shows while it adds another phone (`waitingForScan`): the QR, where to
 * scan it, and the same code as text for a device without a camera.
 */
export function PairingCodeBlock({ view }: { view: PairingView }) {
  const { t } = useTranslation('deviceSync');
  const { t: tc } = useTranslation('common');
  const [copied, setCopied] = useState(false);
  const timer = useRef<number | null>(null);
  useEffect(
    () => () => {
      if (timer.current !== null) window.clearTimeout(timer.current);
    },
    []
  );

  const copy = async () => {
    if (!view.pairingCode) return;
    try {
      await navigator.clipboard.writeText(view.pairingCode);
      setCopied(true);
      if (timer.current !== null) window.clearTimeout(timer.current);
      timer.current = window.setTimeout(() => setCopied(false), 2000);
    } catch (failure) {
      toast.error(tc('status.error'), { description: translateApiError(failure as Error, tc) });
    }
  };

  return (
    <div className="grid justify-items-center gap-3">
      {view.qrSvg && (
        <img
          alt={t('pairing.qrAlt')}
          // colour-literal-ok: a QR code is dark on light in both themes, or it does not scan
          className="size-[240px] max-w-full rounded-r2 bg-white p-2"
          src={`data:image/svg+xml;base64,${toBase64(view.qrSvg)}`}
          data-testid="pairing-qr"
        />
      )}
      <p className="m-0 text-center text-m-lead text-ink-2">{t('phone.showHint')}</p>
      <p className="m-0 text-center text-m-sub text-ink-4">{t('pairing.validFor')}</p>
      {view.pairingCode && (
        <>
          <p className="m-0 text-center text-m-sub text-ink-3">{t('pairing.codeHint')}</p>
          <code
            data-testid="pairing-code-text"
            className="m-0 block w-full select-all break-all rounded-r2 bg-well px-3 py-2 text-left font-mono text-m-sub text-ink-2"
          >
            {view.pairingCode}
          </code>
          <Button
            variant="secondary"
            className="h-auto min-h-12 w-full whitespace-normal rounded-[10px] py-2 text-center text-m-row [&_svg]:size-[18px]"
            onClick={() => void copy()}
          >
            {copied ? <Check aria-hidden /> : <Copy aria-hidden />}
            {copied ? t('pairing.copiedCode') : t('pairing.copyCode')}
          </Button>
        </>
      )}
    </div>
  );
}
