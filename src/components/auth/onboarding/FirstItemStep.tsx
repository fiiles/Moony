import { useId, type ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import { CircleAlert } from 'lucide-react';
import { CurrencyCombobox } from '@/components/common/CurrencyCombobox';
import { StepHead } from '@/components/auth/onboarding/StepHead';
import { StepFrame, StepNav } from '@/components/auth/onboarding/StepFrame';
import { Button } from '@/components/ui/button';
import { Input, InputWrap } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Segmented } from '@/components/ui/segmented';
import { useInstrumentSearch } from '@/hooks/use-instrument-search';
import type { StockSearchResult } from '@/lib/tauri-api';
import { exchangeName, resolveTickerCurrency } from '@/utils/exchange-names';
import {
  instrumentEnter,
  instrumentSearchStatus,
  type FirstItemDraft,
  type FirstItemErrors,
  type FirstItemKind,
} from '@/utils/first-item';
import { todayIsoUtc } from '@/utils/period';

const NAME_MAX = 100;

type ControlProps = { id: string; 'aria-invalid'?: boolean; 'aria-describedby'?: string };

/** Label, control, then the error (which replaces the hint) tied to the control by `aria-describedby`. */
function Field({
  id,
  label,
  error,
  hint,
  children,
}: {
  id: string;
  label: string;
  error?: string;
  hint?: string;
  children: (props: ControlProps) => ReactNode;
}) {
  const noteId = `${id}-note`;
  return (
    <div className="space-y-1.5">
      <Label htmlFor={id}>{label}</Label>
      {children({
        id,
        ...(error ? { 'aria-invalid': true } : {}),
        ...(error || hint ? { 'aria-describedby': noteId } : {}),
      })}
      {error ? (
        <p
          id={noteId}
          className="flex items-center gap-[5px] text-micro font-600 text-loss"
          role="alert"
        >
          <CircleAlert className="size-3 shrink-0" aria-hidden />
          <span>{error}</span>
        </p>
      ) : hint ? (
        <p id={noteId} className="text-micro font-500 text-ink-4">
          {hint}
        </p>
      ) : null}
    </div>
  );
}

interface FirstItemStepProps {
  /** The kinds the chosen areas offer. */
  kinds: FirstItemKind[];
  draft: FirstItemDraft;
  errors: FirstItemErrors;
  onDraftChange: (draft: FirstItemDraft) => void;
  /** Another kind: the wizard shows that kind's own draft, nothing typed is lost. */
  onKindChange: (kind: FirstItemKind) => void;
  onContinue: () => void;
  onSkip: () => void;
  onBack: () => void;
  /** The profile is being written: the buttons wait. */
  pending?: boolean;
}

/** První krok (spec 2026-12-06 D2): one first item from the chosen areas, kept as a draft. */
export function FirstItemStep({
  kinds,
  draft,
  errors,
  onDraftChange,
  onKindChange,
  onContinue,
  onSkip,
  onBack,
  pending = false,
}: FirstItemStepProps) {
  const { t } = useTranslation('auth');
  const { t: tc } = useTranslation('common');
  const prefix = useId();
  const error = (field: string) => {
    const key = errors[field];
    return key ? tc(key) : undefined;
  };
  const amount = (value: string, onChange: (v: string) => void, props: ControlProps) => (
    <Input
      {...props}
      type="number"
      inputMode="decimal"
      step="any"
      value={value}
      onChange={(e) => onChange(e.target.value)}
      placeholder="0"
    />
  );
  const currencyField = (currency: string) => (
    <>
      <Field
        id={`${prefix}-currency`}
        label={t('onboarding.firstItem.currency')}
        error={error('currency')}
      >
        {(props) => (
          <CurrencyCombobox
            {...props}
            value={currency}
            showName={false}
            onChange={(code) => onDraftChange({ ...draft, currency: code })}
          />
        )}
      </Field>
    </>
  );

  let form: ReactNode;
  if (draft.kind === 'account') {
    form = (
      <div className="space-y-4">
        <Field
          id={`${prefix}-name`}
          label={t('onboarding.firstItem.account.name')}
          error={error('name')}
        >
          {(props) => (
            <Input
              {...props}
              data-first-field
              maxLength={NAME_MAX}
              autoComplete="off"
              value={draft.name}
              onChange={(e) => onDraftChange({ ...draft, name: e.target.value })}
              placeholder={t('onboarding.firstItem.account.namePlaceholder')}
            />
          )}
        </Field>
        <div className="grid grid-cols-[1fr_138px] gap-3">
          <Field
            id={`${prefix}-balance`}
            label={t('onboarding.firstItem.account.balance')}
            error={error('balance')}
            hint={t('onboarding.firstItem.account.balanceHint')}
          >
            {(props) => (
              <InputWrap unit={draft.currency}>
                {amount(draft.balance, (balance) => onDraftChange({ ...draft, balance }), props)}
              </InputWrap>
            )}
          </Field>
          {currencyField(draft.currency)}
        </div>
      </div>
    );
  } else if (draft.kind === 'investment') {
    form = (
      <InvestmentFields
        prefix={prefix}
        draft={draft}
        error={error}
        onDraftChange={onDraftChange}
        amount={amount}
      />
    );
  } else if (draft.kind === 'property') {
    form = (
      <div className="space-y-4">
        <Field
          id={`${prefix}-name`}
          label={t('onboarding.firstItem.property.name')}
          error={error('name')}
        >
          {(props) => (
            <Input
              {...props}
              data-first-field
              maxLength={NAME_MAX}
              autoComplete="off"
              value={draft.name}
              onChange={(e) => onDraftChange({ ...draft, name: e.target.value })}
              placeholder={t('onboarding.firstItem.property.namePlaceholder')}
            />
          )}
        </Field>
        <div className="grid grid-cols-[1fr_138px] gap-3">
          <Field
            id={`${prefix}-value`}
            label={t('onboarding.firstItem.property.value')}
            error={error('value')}
            hint={t('onboarding.firstItem.property.hint')}
          >
            {(props) => (
              <InputWrap unit={draft.currency}>
                {amount(draft.value, (value) => onDraftChange({ ...draft, value }), props)}
              </InputWrap>
            )}
          </Field>
          {currencyField(draft.currency)}
        </div>
      </div>
    );
  } else {
    form = (
      <div className="space-y-4">
        <Field
          id={`${prefix}-name`}
          label={t('onboarding.firstItem.loan.name')}
          error={error('name')}
        >
          {(props) => (
            <Input
              {...props}
              data-first-field
              maxLength={NAME_MAX}
              autoComplete="off"
              value={draft.name}
              onChange={(e) => onDraftChange({ ...draft, name: e.target.value })}
              placeholder={t('onboarding.firstItem.loan.namePlaceholder')}
            />
          )}
        </Field>
        <div className="grid grid-cols-[1fr_138px] gap-3">
          <Field
            id={`${prefix}-outstanding`}
            label={t('onboarding.firstItem.loan.outstanding')}
            error={error('outstanding')}
          >
            {(props) => (
              <InputWrap unit={draft.currency}>
                {amount(
                  draft.outstanding,
                  (outstanding) => onDraftChange({ ...draft, outstanding }),
                  props
                )}
              </InputWrap>
            )}
          </Field>
          {currencyField(draft.currency)}
        </div>
        <Field
          id={`${prefix}-payment`}
          label={t('onboarding.firstItem.loan.payment')}
          error={error('payment')}
          hint={t('onboarding.firstItem.loan.hint')}
        >
          {(props) => (
            <InputWrap unit={draft.currency}>
              {amount(draft.payment, (payment) => onDraftChange({ ...draft, payment }), props)}
            </InputWrap>
          )}
        </Field>
      </div>
    );
  }

  return (
    <StepFrame
      testId="onboarding-first-item"
      onSubmit={onContinue}
      nav={
        <>
          <StepNav
            back={
              <Button
                type="button"
                variant="ghost"
                onClick={onBack}
                disabled={pending}
                data-testid="onboarding-first-item-back"
              >
                {tc('buttons.back')}
              </Button>
            }
            forward={
              <Button
                type="submit"
                disabled={pending}
                loading={pending}
                data-testid="onboarding-first-item-continue"
              >
                {tc('buttons.continue')}
              </Button>
            }
          />
          <div className="mt-3 flex justify-end">
            <button
              type="button"
              onClick={onSkip}
              disabled={pending}
              className="text-table font-600 text-ink-3 underline-offset-[3px] hover:text-ink hover:underline disabled:pointer-events-none disabled:opacity-50"
              data-testid="onboarding-first-item-skip"
            >
              {t('onboarding.firstItem.skip')} →
            </button>
          </div>
        </>
      }
    >
      <StepHead title={t('onboarding.firstItem.title')} lead={t('onboarding.firstItem.lead')} />
      {kinds.length > 1 && (
        <Segmented
          size="lg"
          className="mb-5"
          aria-label={t('onboarding.firstItem.kindLabel')}
          value={draft.kind}
          onValueChange={onKindChange}
          options={kinds.map((kind) => ({
            value: kind,
            label: t(`onboarding.firstItem.kinds.${kind}`),
          }))}
        />
      )}
      {form}
    </StepFrame>
  );
}

/** The investment form: the typed text is the ticker, a search result only fills in around it. */
function InvestmentFields({
  prefix,
  draft,
  error,
  onDraftChange,
  amount,
}: {
  prefix: string;
  draft: Extract<FirstItemDraft, { kind: 'investment' }>;
  error: (field: string) => string | undefined;
  onDraftChange: (draft: FirstItemDraft) => void;
  amount: (value: string, onChange: (v: string) => void, props: ControlProps) => ReactNode;
}) {
  const { t } = useTranslation('auth');
  const chosen = draft.companyName !== '';
  // A chosen result closes the search; typing again drops the choice and searches anew
  const { results, searching, failed, tooShort } = useInstrumentSearch(chosen ? '' : draft.ticker);

  const choose = (result: StockSearchResult) =>
    onDraftChange({
      ...draft,
      ticker: result.symbol,
      companyName: result.shortname || result.symbol,
      currency: resolveTickerCurrency(result.exchange).currency,
    });

  const status = instrumentSearchStatus({
    chosen,
    tooShort,
    failed,
    searching,
    resultCount: results.length,
  });
  const statusText =
    status === 'results'
      ? t('onboarding.firstItem.investment.resultsFound')
      : status === 'searching'
        ? t('onboarding.firstItem.investment.searching')
        : status === 'failed'
          ? t('onboarding.firstItem.investment.searchFailed')
          : status === 'noResults'
            ? t('onboarding.firstItem.investment.noResults')
            : '';

  return (
    <div className="space-y-4">
      <div>
        <Field
          id={`${prefix}-instrument`}
          label={t('onboarding.firstItem.investment.instrument')}
          error={error('ticker')}
        >
          {(props) => (
            <Input
              {...props}
              data-first-field
              autoComplete="off"
              spellCheck={false}
              value={draft.ticker}
              onChange={(e) => onDraftChange({ ...draft, ticker: e.target.value, companyName: '' })}
              onKeyDown={(e) => {
                // With results showing Enter picks the first one instead of submitting the step
                if (e.key !== 'Enter' || e.nativeEvent.isComposing) return;
                if (instrumentEnter(status) === 'choose-first') {
                  e.preventDefault();
                  choose(results[0]);
                }
              }}
            />
          )}
        </Field>
        {chosen && (
          <p className="m-0 mt-1.5 truncate text-micro font-500 text-ink-4">{draft.companyName}</p>
        )}
        {/* Announces the search's status, not every row */}
        <p role="status" className="sr-only">
          {statusText}
        </p>
        {status !== 'idle' && (
          <div className="mt-1.5 rounded-r3 border border-line bg-paper">
            {status === 'results' ? (
              <ul className="m-0 max-h-44 list-none overflow-y-auto p-1">
                {results.map((result) => (
                  <li key={`${result.symbol}-${result.exchange}`}>
                    <button
                      type="button"
                      onClick={() => choose(result)}
                      className="flex w-full flex-col items-start rounded-r1 px-2.5 py-1.5 text-left transition-colors duration-fast hover:bg-well focus-visible:bg-well focus-visible:outline-none"
                    >
                      <span className="max-w-full truncate text-table font-600 text-ink">
                        {result.shortname}
                      </span>
                      <span className="text-micro text-ink-4">
                        {result.symbol} · {exchangeName(result.exchange)}
                      </span>
                    </button>
                  </li>
                ))}
              </ul>
            ) : (
              <p className="m-0 px-3 py-2.5 text-micro font-500 text-ink-4">{statusText}</p>
            )}
          </div>
        )}
      </div>
      <div className="grid grid-cols-2 gap-3">
        <Field
          id={`${prefix}-quantity`}
          label={t('onboarding.firstItem.investment.quantity')}
          error={error('quantity')}
        >
          {(props) =>
            amount(draft.quantity, (quantity) => onDraftChange({ ...draft, quantity }), props)
          }
        </Field>
        <Field
          id={`${prefix}-date`}
          label={t('onboarding.firstItem.investment.date')}
          error={error('date')}
        >
          {(props) => (
            <Input
              {...props}
              type="date"
              max={todayIsoUtc()}
              value={draft.date}
              onChange={(e) => onDraftChange({ ...draft, date: e.target.value })}
            />
          )}
        </Field>
      </div>
      <div className="grid grid-cols-[1fr_138px] gap-3">
        <Field
          id={`${prefix}-price`}
          label={t('onboarding.firstItem.investment.price')}
          error={error('price')}
          hint={t('onboarding.firstItem.investment.hint')}
        >
          {(props) => (
            <InputWrap unit={draft.currency}>
              {amount(draft.price, (price) => onDraftChange({ ...draft, price }), props)}
            </InputWrap>
          )}
        </Field>
        <Field
          id={`${prefix}-currency`}
          label={t('onboarding.firstItem.currency')}
          error={error('currency')}
        >
          {(props) => (
            <CurrencyCombobox
              {...props}
              value={draft.currency}
              showName={false}
              onChange={(code) => onDraftChange({ ...draft, currency: code })}
            />
          )}
        </Field>
      </div>
    </div>
  );
}
