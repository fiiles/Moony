import type { ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { cn } from '@/lib/utils';
import { MAX_VOUCHER_CHARS, voucherProblem } from '@/utils/hosted-access';

/**
 * A voucher code field: its label, the hint or what is wrong with the code, and `after` under it.
 * Desktop only: the phone never offers one (`src/mobile/no-voucher.test.ts`). The code lives only
 * in the state of the dialog that owns the field: never in storage, a URL or a query key.
 */
export function VoucherField({
  id,
  value,
  onChange,
  after,
  errorId,
}: {
  id: string;
  value: string;
  onChange: (value: string) => void;
  after?: ReactNode;
  /** The id of the paragraph that shows a refusal of this code, while there is one. */
  errorId?: string;
}) {
  const { t } = useTranslation('deviceSync');
  const { t: tc } = useTranslation('common');
  const hintId = `${id}-hint`;
  const problem = voucherProblem(value);
  return (
    <div className="grid gap-1.5">
      <Label htmlFor={id}>{t('setup.server.voucherLabel')}</Label>
      <Input
        id={id}
        className="font-mono"
        value={value}
        maxLength={MAX_VOUCHER_CHARS}
        onChange={(event) => onChange(event.target.value)}
        aria-invalid={problem || errorId ? true : undefined}
        aria-describedby={errorId ? `${hintId} ${errorId}` : hintId}
        autoCapitalize="characters"
        autoCorrect="off"
        autoComplete="off"
        spellCheck={false}
      />
      <p
        id={hintId}
        className={cn('m-0 text-micro font-500', problem ? 'text-loss' : 'text-ink-4')}
        role={problem ? 'alert' : undefined}
      >
        {problem ? tc(problem) : t('setup.server.voucherHint')}
      </p>
      {after}
    </div>
  );
}
