import { useId, useState, type FormEvent } from 'react';
import { useTranslation } from 'react-i18next';
import { CircleAlert } from 'lucide-react';
import { currencyName, type CurrencyCode } from '@shared/currencies';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { useInstrumentSearch } from '@/hooks/use-instrument-search';
import type { StockSearchResult } from '@/lib/tauri-api';
import { useFormat } from '@/lib/use-format';
import { cn } from '@/lib/utils';
import { exchangeName, resolveTickerCurrency } from '@/utils/exchange-names';
import {
  validateFirstItem,
  type FirstItemDraft,
  type FirstItemErrors,
  type FirstItemKind,
  instrumentEnter,
  instrumentSearchStatus,
} from '@/utils/first-item';
import { todayIsoUtc } from '@/utils/period';
import { AmountField } from '@/mobile/components/AmountField';
import { DateField } from '@/mobile/components/DateField';
import { KeyValueRow } from '@/mobile/components/KeyValueRow';
import { Segment } from '@/mobile/components/Segment';
import type { FirstRunFlow } from '@/mobile/hooks/use-first-run';
import { amountFromText, amountToText } from '@/mobile/lib/first-run';
import { CurrencyPickerSheet } from '@/mobile/sheets/CurrencyPickerSheet';
import { StepHead } from './StepHead';
import { caption, field48, fieldLabel, primaryButton, rowCard, textLink } from './styles';

const NAME_MAX = 100;
/** The search offers a handful of rows, not a scrolling list inside a scrolling screen. */
const MAX_RESULTS = 6;

/** What a field needs from the step: its draft's value, an error and the change. */
interface FormProps {
  draft: FirstItemDraft;
  errors: FirstItemErrors;
  error: (field: string) => string | undefined;
  onDraftChange: (draft: FirstItemDraft) => void;
  currencyRow: React.ReactNode;
}

/**
 * První krok on the phone (spec 2026-12-06 D2): one first item from the chosen areas, kept as a
 * draft per kind in the flow, so going back or switching the kind loses nothing. Errors show under
 * their field once "Pokračovat" has been tried for that kind, and go as soon as the field reads
 * right. "Zatím přeskočit" goes on without an item; the checklist on the Přehled asks again.
 */
export function FirstItemStep({ flow }: { flow: FirstRunFlow }) {
  const { t } = useTranslation('auth');
  const { t: tc } = useTranslation('common');
  const fmt = useFormat();
  const { draft, kinds, dispatch } = flow;
  const [tried, setTried] = useState<ReadonlySet<FirstItemKind>>(new Set());
  const [currencyOpen, setCurrencyOpen] = useState(false);
  const pending = flow.pending.creating || flow.pending.finishing;

  // Like every dialog of the app: "not in the future" is the UTC day, the write's day too
  const today = todayIsoUtc();
  const errors: FirstItemErrors = tried.has(draft.kind) ? validateFirstItem(draft, today) : {};
  const error = (field: string) => {
    const key = errors[field];
    return key ? tc(key) : undefined;
  };

  const submit = (event: FormEvent) => {
    event.preventDefault();
    if (pending) return;
    setTried((set) => new Set(set).add(draft.kind));
    if (Object.keys(validateFirstItem(draft, today)).length === 0)
      dispatch({ type: 'firstItemChosen', draft });
  };

  const currencyRow = (
    <div className={cn(rowCard, 'mb-0 mt-3')}>
      <KeyValueRow
        label={t('onboarding.firstItem.currency')}
        value={`${draft.currency} · ${currencyName(draft.currency, fmt.locale)}`}
        onClick={() => setCurrencyOpen(true)}
        wrap
      />
    </div>
  );
  const props: FormProps = {
    draft,
    errors,
    error,
    onDraftChange: flow.changeDraft,
    currencyRow,
  };

  return (
    <div data-testid="first-run-first-item">
      <StepHead
        title={t('onboarding.firstItem.title')}
        lead={t('onboarding.firstItem.leadPhone')}
      />
      {kinds.length === 2 && (
        <Segment
          className="mb-4"
          label={t('onboarding.firstItem.kindLabel')}
          value={draft.kind}
          onChange={flow.setWantedKind}
          options={kinds.map((kind) => ({
            value: kind,
            label: t(`onboarding.firstItem.kinds.${kind}`),
          }))}
        />
      )}
      {kinds.length > 2 && (
        // Three or four kinds with long labels do not fit one row at 320 pt: two columns, every
        // kind in view, the label wraps
        <div
          role="group"
          aria-label={t('onboarding.firstItem.kindLabel')}
          className="mb-4 grid grid-cols-2 gap-2"
        >
          {kinds.map((kind) => (
            <button
              key={kind}
              type="button"
              aria-pressed={draft.kind === kind}
              onClick={() => flow.setWantedKind(kind)}
              className={cn(
                'min-h-11 hyphens-auto break-words rounded-r2 px-2 py-2 text-center text-m-sub font-semibold [-webkit-touch-callout:none] focus-visible:outline-none focus-visible:shadow-focus',
                draft.kind === kind
                  ? 'bg-paper text-ink shadow-seg ring-1 ring-line-strong'
                  : 'bg-well-2 text-ink-3 active:bg-well'
              )}
            >
              {t(`onboarding.firstItem.kinds.${kind}`)}
            </button>
          ))}
        </div>
      )}
      <form noValidate onSubmit={submit} aria-busy={pending}>
        {/* One form per kind: its amount fields start from that kind's draft */}
        {draft.kind === 'account' && <AccountFields key="account" {...props} draft={draft} />}
        {draft.kind === 'investment' && (
          <InvestmentFields key="investment" {...props} draft={draft} />
        )}
        {draft.kind === 'property' && <PropertyFields key="property" {...props} draft={draft} />}
        {draft.kind === 'loan' && <LoanFields key="loan" {...props} draft={draft} />}

        <Button
          type="submit"
          className={cn(primaryButton, 'mt-5')}
          disabled={pending}
          loading={pending}
        >
          {tc('buttons.continue')}
        </Button>
      </form>
      <button
        type="button"
        className={textLink}
        disabled={pending}
        onClick={() => dispatch({ type: 'firstItemSkipped' })}
        data-testid="first-run-first-item-skip"
      >
        {t('onboarding.firstItem.skip')}
      </button>
      <button
        type="button"
        className={cn(textLink, 'mt-0')}
        disabled={pending}
        onClick={flow.goBack}
        data-testid="first-run-first-item-back"
      >
        {tc('buttons.back')}
      </button>

      <CurrencyPickerSheet
        open={currencyOpen}
        onOpenChange={setCurrencyOpen}
        value={draft.currency as CurrencyCode}
        onPick={(currency) => flow.changeDraft({ ...draft, currency })}
        title={t('onboarding.firstItem.currency')}
      />
    </div>
  );
}

/** A name or ticker field: 48 pt, the label above, the error (or nothing) under it. */
function TextField({
  label,
  value,
  onChange,
  error,
  placeholder,
  ...rest
}: {
  label: string;
  value: string;
  onChange: (value: string) => void;
  error?: string;
  placeholder?: string;
} & Omit<React.ComponentProps<typeof Input>, 'value' | 'onChange' | 'id' | 'className'>) {
  const id = useId();
  const errorId = `${id}-error`;
  return (
    <div className="mb-3">
      <label htmlFor={id} className={fieldLabel}>
        {label}
      </label>
      <Input
        {...rest}
        id={id}
        value={value}
        onChange={(event) => onChange(event.target.value)}
        placeholder={placeholder}
        aria-invalid={error ? true : undefined}
        aria-describedby={error ? errorId : undefined}
        className={field48}
      />
      {error && <FieldError id={errorId}>{error}</FieldError>}
    </div>
  );
}

function FieldError({ id, children }: { id: string; children: React.ReactNode }) {
  return (
    <p
      id={id}
      role="alert"
      className="mx-0.5 mb-0 mt-1.5 flex items-start gap-1.5 text-m-sub font-semibold text-loss"
    >
      <CircleAlert className="mt-0.5 size-3.5 shrink-0" aria-hidden />
      <span>{children}</span>
    </p>
  );
}

/**
 * An amount field whose text the person types as the keypad gives it ("1 234,5"); the draft holds
 * the dot-decimal reading (`amountFromText`). `signed` adds the ± toggle (an overdrawn balance).
 */
function DraftAmount({
  label,
  unit,
  value,
  onValue,
  error,
  hint,
  signed = false,
}: {
  label: string;
  unit: string;
  value: string;
  onValue: (value: string) => void;
  error?: string;
  hint?: string;
  signed?: boolean;
}) {
  const { t: tm } = useTranslation('mobile');
  const fmt = useFormat();
  const initial = amountToText(value, fmt.locale, signed);
  const [text, setText] = useState(initial.text);
  const [negative, setNegative] = useState(initial.negative);
  const change = (nextText: string, nextNegative: boolean) => {
    setText(nextText);
    setNegative(nextNegative);
    onValue(amountFromText(nextText, nextNegative));
  };
  return (
    <AmountField
      label={label}
      unit={unit}
      value={text}
      onChange={(event) => change(event.target.value, negative)}
      placeholder="0"
      error={error}
      hint={hint}
      enterKeyHint="done"
      {...(signed
        ? {
            negative,
            negativeLabel: tm('recordBalances.negative'),
            onNegativeChange: (next: boolean) => change(text, next),
          }
        : {})}
    />
  );
}

function AccountFields({
  draft,
  error,
  onDraftChange,
  currencyRow,
}: FormProps & { draft: Extract<FirstItemDraft, { kind: 'account' }> }) {
  const { t } = useTranslation('auth');
  return (
    <>
      <TextField
        label={t('onboarding.firstItem.account.name')}
        value={draft.name}
        onChange={(name) => onDraftChange({ ...draft, name })}
        error={error('name')}
        placeholder={t('onboarding.firstItem.account.namePlaceholder')}
        maxLength={NAME_MAX}
        autoComplete="off"
        autoCapitalize="sentences"
        enterKeyHint="next"
      />
      <DraftAmount
        label={t('onboarding.firstItem.account.balance')}
        unit={draft.currency}
        value={draft.balance}
        onValue={(balance) => onDraftChange({ ...draft, balance })}
        error={error('balance')}
        hint={t('onboarding.firstItem.account.balanceHint')}
        signed
      />
      {currencyRow}
    </>
  );
}

function PropertyFields({
  draft,
  error,
  onDraftChange,
  currencyRow,
}: FormProps & { draft: Extract<FirstItemDraft, { kind: 'property' }> }) {
  const { t } = useTranslation('auth');
  return (
    <>
      <TextField
        label={t('onboarding.firstItem.property.name')}
        value={draft.name}
        onChange={(name) => onDraftChange({ ...draft, name })}
        error={error('name')}
        placeholder={t('onboarding.firstItem.property.namePlaceholder')}
        maxLength={NAME_MAX}
        autoComplete="off"
        autoCapitalize="sentences"
        enterKeyHint="next"
      />
      <DraftAmount
        label={t('onboarding.firstItem.property.value')}
        unit={draft.currency}
        value={draft.value}
        onValue={(value) => onDraftChange({ ...draft, value })}
        error={error('value')}
        hint={t('onboarding.firstItem.property.hint')}
      />
      {currencyRow}
    </>
  );
}

function LoanFields({
  draft,
  error,
  onDraftChange,
  currencyRow,
}: FormProps & { draft: Extract<FirstItemDraft, { kind: 'loan' }> }) {
  const { t } = useTranslation('auth');
  return (
    <>
      <TextField
        label={t('onboarding.firstItem.loan.name')}
        value={draft.name}
        onChange={(name) => onDraftChange({ ...draft, name })}
        error={error('name')}
        placeholder={t('onboarding.firstItem.loan.namePlaceholder')}
        maxLength={NAME_MAX}
        autoComplete="off"
        autoCapitalize="sentences"
        enterKeyHint="next"
      />
      <DraftAmount
        label={t('onboarding.firstItem.loan.outstanding')}
        unit={draft.currency}
        value={draft.outstanding}
        onValue={(outstanding) => onDraftChange({ ...draft, outstanding })}
        error={error('outstanding')}
      />
      <DraftAmount
        label={t('onboarding.firstItem.loan.payment')}
        unit={draft.currency}
        value={draft.payment}
        onValue={(payment) => onDraftChange({ ...draft, payment })}
        error={error('payment')}
        hint={t('onboarding.firstItem.loan.hint')}
      />
      {currencyRow}
    </>
  );
}

/**
 * The investment form: the typed text is the ticker (it works with no search result, offline
 * too), a search result only fills in the name and the currency around it.
 */
function InvestmentFields({
  draft,
  error,
  onDraftChange,
  currencyRow,
}: FormProps & { draft: Extract<FirstItemDraft, { kind: 'investment' }> }) {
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
  const shown = results.slice(0, MAX_RESULTS);

  return (
    <>
      <TextField
        label={t('onboarding.firstItem.investment.instrument')}
        value={draft.ticker}
        onChange={(ticker) => onDraftChange({ ...draft, ticker, companyName: '' })}
        error={error('ticker')}
        autoComplete="off"
        autoCapitalize="none"
        autoCorrect="off"
        spellCheck={false}
        inputMode="search"
        enterKeyHint="search"
        onKeyDown={(e) => {
          // With results showing Enter picks the first one instead of submitting the step
          if (e.key !== 'Enter' || e.nativeEvent.isComposing) return;
          if (instrumentEnter(status) === 'choose-first') {
            e.preventDefault();
            choose(results[0]);
          }
        }}
      />
      {chosen && <p className={cn(caption, '-mt-1.5 mb-3 break-words')}>{draft.companyName}</p>}
      {/* Announces the search's status, not every row */}
      <p role="status" className="sr-only">
        {statusText}
      </p>
      {status !== 'idle' && (
        <div className="-mt-1 mb-3">
          {status === 'results' ? (
            <ul className={cn(rowCard, 'm-0 mb-0 list-none py-0')}>
              {shown.map((result) => (
                <li key={`${result.symbol}-${result.exchange}`}>
                  <button
                    type="button"
                    onClick={() => choose(result)}
                    className="flex min-h-12 w-full flex-col items-start justify-center px-1 py-2 text-left [-webkit-touch-callout:none] active:bg-well focus-visible:outline-none focus-visible:shadow-focus"
                  >
                    <span className="max-w-full break-words text-m-row text-ink">
                      {result.shortname || result.symbol}
                    </span>
                    <span className="max-w-full break-words text-m-sub text-ink-3">
                      {result.symbol} · {exchangeName(result.exchange)}
                    </span>
                  </button>
                </li>
              ))}
            </ul>
          ) : (
            <p className={caption}>{statusText}</p>
          )}
        </div>
      )}
      <DraftAmount
        label={t('onboarding.firstItem.investment.quantity')}
        unit=""
        value={draft.quantity}
        onValue={(quantity) => onDraftChange({ ...draft, quantity })}
        error={error('quantity')}
      />
      <div className="mb-3">
        <DateField
          label={t('onboarding.firstItem.investment.date')}
          value={draft.date}
          max={todayIsoUtc()}
          onChange={(date) => onDraftChange({ ...draft, date })}
          error={error('date')}
          emptyText=""
        />
      </div>
      <DraftAmount
        label={t('onboarding.firstItem.investment.price')}
        unit={draft.currency}
        value={draft.price}
        onValue={(price) => onDraftChange({ ...draft, price })}
        error={error('price')}
        hint={t('onboarding.firstItem.investment.hint')}
      />
      {currencyRow}
    </>
  );
}
