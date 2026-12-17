import { useTranslation } from 'react-i18next';

/**
 * The payment wait (design §2.7): the payment page is open in the browser and this window moves on
 * by itself; after the wait's limit, that no payment has arrived yet. A refusal of the last step
 * shows under it. Once the wait is `answered` (the payment arrived and the next step gave its final
 * answer), only that answer shows: the page is no longer open and nothing is waited for. The buttons
 * are the caller's (open again, back to plans, check again, join).
 */
export function PaymentWaitPanel({
  timedOut,
  error,
  answered = false,
}: {
  timedOut: boolean;
  error: string | null;
  answered?: boolean;
}) {
  const { t } = useTranslation('deviceSync');
  if (answered && error) {
    return (
      <p className="m-0 text-body text-ink" role="alert">
        {error}
      </p>
    );
  }
  return (
    <div className="grid gap-2">
      <p className="m-0 text-body font-650 text-ink">{t('cloudPay.title')}</p>
      <p className="m-0 text-body text-ink-2" role="status" aria-live="polite">
        {timedOut ? t('cloudPay.stopped') : t('cloudPay.body')}
      </p>
      {error && (
        <p className="m-0 text-micro font-500 text-loss" role="alert">
          {error}
        </p>
      )}
    </div>
  );
}
