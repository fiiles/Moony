import { useCallback, useEffect, useId, useRef, useState } from 'react';
import { invalidateAfterPriceRefresh } from '@/lib/price-refresh';
import { useForm } from 'react-hook-form';
import { zodResolver } from '@hookform/resolvers/zod';
import { z } from 'zod';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useRefreshAfterStockTransaction } from '@/hooks/use-investment-mutations';
import { useTranslation } from 'react-i18next';
import { toast } from 'sonner';
import { Loader2, Search, Upload } from 'lucide-react';
import { cn } from '@/lib/utils';
import { requiredNumber, optionalFee, feeForCreate } from '@/utils/form-schemas';
import { investmentsApi, priceApi, type StockSearchResult } from '@/lib/tauri-api';
import { useInstrumentSearch } from '@/hooks/use-instrument-search';
import { useDebouncedValue } from '@/hooks/use-debounced-value';
import { useFormat } from '@/lib/use-format';
import { resolveTickerCurrency } from '@/utils/exchange-names';
import { todayIsoUtc } from '@/utils/period';
import { isoDayToUnix } from '@/utils/stock-splits';
import { instrumentEnter, instrumentSearchStatus } from '@/utils/first-item';
import {
  currencyMoveAfter,
  currencyMoveAfterEdit,
  instrumentDetail,
  instrumentSearchText,
  isProposedPrice,
  openingDate,
  pickedFromResult,
  pickedRowCurrency,
  priceOwnership,
  proposalHint,
  proposalHintView,
  proposalTarget,
  purchaseSummary,
  resolveInstrument,
  shouldResetOnOpen,
  instrumentIssue,
  type AddInvestmentInitial,
  type CurrencyMove,
  type OwnershipEvent,
  type PriceOwnership,
  suggestionDetail,
  type PickedInstrument,
} from '@/utils/add-investment';
import { currencyCodeSchema, type CurrencyCode } from '@shared/currencies';
import type { PurchasePriceProposal } from '@shared/schema';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import {
  Form,
  FormControl,
  FormDescription,
  FormField,
  FormItem,
  FormLabel,
  FormMessage,
} from '@/components/ui/form';
import { Input, InputWrap } from '@/components/ui/input';
import { Button } from '@/components/ui/button';
import { CurrencyCombobox } from '@/components/common/CurrencyCombobox';
import { ChangeBadge } from '@/components/common/ChangeBadge';

const formSchema = z
  .object({
    /** The instrument field's text while nothing is chosen. */
    query: z.string(),
    /** Set by choosing a search result (or `initial`); empty while only typed. */
    ticker: z.string(),
    companyName: z.string(),
    quantity: requiredNumber('validation.quantityRequired').positive('validation.quantityPositive'),
    pricePerUnit: requiredNumber('validation.priceRequired').positive('validation.pricePositive'),
    currency: currencyCodeSchema,
    fee: optionalFee(),
    // Input type="date" returns 'YYYY-MM-DD', or '' until a day is chosen
    date: z
      .string()
      .min(1, 'validation.dateRequired')
      .refine((iso) => iso <= todayIsoUtc(), 'validation.purchaseDateInFuture'),
  })
  .superRefine((values, ctx) => {
    const issue = instrumentIssue(values);
    if (issue) ctx.addIssue({ code: 'custom', path: ['query'], message: issue });
  });

interface AddInvestmentModalProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  /**
   * The instrument is already chosen ("Koupit do portfolia", a retried first item); the date is
   * today unless given. Read when the dialog opens; a later change does nothing.
   */
  initial?: AddInvestmentInitial;
  /** Opens the page's broker import; the link is shown only when given. */
  onOpenImport?: () => void;
}

/**
 * "Přidat investici" (design system §6 Modal): one "Název nebo ticker" field that searches Yahoo
 * Finance as you type, then the purchase date and quantity, price and currency in paired rows.
 */
export function AddInvestmentModal({
  open,
  onOpenChange,
  initial,
  onOpenImport,
}: AddInvestmentModalProps) {
  const { t } = useTranslation('stocks');
  const { t: tc } = useTranslation('common');
  const queryClient = useQueryClient();
  const refreshAfterChange = useRefreshAfterStockTransaction();
  const fmt = useFormat();

  const form = useForm<z.infer<typeof formSchema>>({
    resolver: zodResolver(formSchema),
    defaultValues: {
      query: '',
      ticker: '',
      companyName: '',
      quantity: 0,
      pricePerUnit: 0,
      currency: 'USD',
      fee: '',
      date: '',
    },
  });

  const [picked, setPicked] = useState<PickedInstrument | null>(null);
  /** What this dialog last wrote into the price field (null: the person owns it). */
  const owned = useRef<PriceOwnership | null>(null);
  /** The currency the dialog moved to a held ticker's under the person's own price, for the hint. */
  const [moved, setMoved] = useState<CurrencyMove | null>(null);
  /** Forwards an event to the "whose price is it" rule and writes what it returns. */
  const ownership = useCallback(
    (event: OwnershipEvent) => {
      const before = {
        price: form.getValues('pricePerUnit'),
        currency: form.getValues('currency'),
      };
      const outcome = priceOwnership(owned.current, event, before);
      owned.current = outcome.owned;
      const { write } = outcome;
      setMoved((previous) => currencyMoveAfter(previous, event, write, before));
      if (write.action === 'set') {
        form.setValue('pricePerUnit', write.price, { shouldValidate: true });
        form.setValue('currency', write.currency, { shouldValidate: true });
      } else if (write.action === 'clear') {
        form.setValue('pricePerUnit', 0);
        if (write.currency) form.setValue('currency', write.currency, { shouldValidate: true });
      } else if (write.action === 'currency') {
        form.setValue('currency', write.currency, { shouldValidate: true });
      }
    },
    [form]
  );

  // What a caller that already knows the instrument hands in (a watched stock, a retried first
  // item) is read once, when the dialog opens: a caller's re-render while it is open (a price
  // refresh, a query settling) must never undo what the person has entered since.
  const initialRef = useRef(initial);
  useEffect(() => {
    initialRef.current = initial;
  });
  // The chosen row is set while the opening renders, so the empty search field never flashes (and
  // its autoFocus never fires) before it.
  const [wasOpen, setWasOpen] = useState(false);
  // False from the render that opens with `initial` until the effect below has put it into the
  // form: until then the form still holds the previous opening's instrument and day, which must
  // never be asked about.
  const [formReady, setFormReady] = useState(true);
  if (open !== wasOpen) {
    setWasOpen(open);
    setFormReady(!(open && initial));
    // Every opening ends the "currency changed" note (as `currencyMoveAfter` does on `opened`),
    // also one without `initial`, whose draft otherwise stays as it was left
    if (shouldResetOnOpen(wasOpen, open)) setMoved(null);
    if (shouldResetOnOpen(wasOpen, open) && initial) {
      setPicked({
        symbol: initial.ticker,
        name: initial.companyName || initial.ticker,
        exchange: null,
        currency: initial.currency ?? null,
      });
    }
  }
  useEffect(() => {
    const known = initialRef.current;
    if (!open || !known) return;
    form.reset({
      query: '',
      ticker: known.ticker,
      companyName: known.companyName || known.ticker,
      quantity: known.quantity ?? 0,
      pricePerUnit: known.pricePerUnit ?? 0,
      currency: (known.currency as CurrencyCode | null) ?? 'USD',
      fee: '',
      // a purchase made now, unless the caller knows the day
      date: openingDate(known.date, todayIsoUtc()),
    });
    // a price handed in is the person's own; nothing of an earlier opening carries over
    ownership({ type: 'opened' });
    setFormReady(true);
  }, [open, form, ownership]);

  // The same search and status rules as the first-item wizard's instrument field
  const query = form.watch('query');
  // Nothing is searched while the dialog is closed: a text left by Cancel is never sent again
  const { results, searching, failed, tooShort } = useInstrumentSearch(
    instrumentSearchText({ open, picked: picked !== null, query })
  );
  const searchStatus = instrumentSearchStatus({
    chosen: picked !== null,
    tooShort,
    failed,
    searching,
    resultCount: results.length,
  });

  const statusText =
    searchStatus === 'results'
      ? t('modal.add.resultsFound')
      : searchStatus === 'searching'
        ? t('modal.add.searching')
        : searchStatus === 'failed'
          ? t('modal.add.searchError')
          : searchStatus === 'noResults'
            ? t('modal.add.noResults')
            : '';
  const instrumentLabelId = useId();

  const selectTicker = (result: StockSearchResult) => {
    // a price the dialog wrote for the earlier text or instrument goes before the new one is set
    ownership({ type: 'instrumentChanged' });
    form.setValue('ticker', result.symbol, { shouldValidate: true });
    form.setValue('companyName', result.shortname || result.symbol, { shouldValidate: true });
    // the exchange's usual currency; still editable below
    form.setValue('currency', resolveTickerCurrency(result.exchange).currency, {
      shouldValidate: true,
    });
    form.setValue('query', '', { shouldValidate: true });
    setPicked(pickedFromResult(result));
    // a symbol that cannot be stored (an index, a long code) is said now, not on submit
    const issue = instrumentIssue({ ticker: result.symbol, query: '' });
    if (issue) form.setError('query', { type: 'custom', message: issue });
    // the input is gone: the next thing to answer is the date
    form.setFocus('date');
  };

  const changeInstrument = () => {
    form.setValue('ticker', '');
    form.setValue('companyName', '');
    form.setValue('query', '');
    form.clearErrors('query');
    // the old instrument's proposal leaves the price field with it
    ownership({ type: 'instrumentChanged' });
    setPicked(null);
  };

  const createInvestment = useMutation({
    mutationFn: async (values: z.infer<typeof formSchema>) => {
      const instrument = resolveInstrument(values) ?? {
        ticker: values.ticker,
        companyName: values.companyName,
      };
      const investmentData = { ticker: instrument.ticker, companyName: instrument.companyName };
      const initialTransaction = {
        type: 'buy',
        ticker: instrument.ticker,
        companyName: instrument.companyName,
        quantity: values.quantity.toString(),
        pricePerUnit: values.pricePerUnit.toString(),
        currency: values.currency,
        fee: feeForCreate(values.fee),
        transactionDate: isoDayToUnix(values.date) ?? Math.floor(Date.now() / 1000),
      };
      return investmentsApi.create(investmentData, initialTransaction);
    },
    onSuccess: () => {
      void refreshAfterChange();
      onOpenChange(false);
      form.reset();
      owned.current = null;
      setMoved(null);
      setPicked(null);
      toast(t('toast.added'));

      // Prices and dividends for the new stock refresh in the background
      priceApi
        .refreshStockPrices()
        .then(() => invalidateAfterPriceRefresh(queryClient))
        .catch(console.error);
      priceApi
        .refreshDividends()
        .then(() => {
          queryClient.invalidateQueries({ queryKey: ['investments'] });
          queryClient.invalidateQueries({ queryKey: ['dividend-summary'] });
          queryClient.invalidateQueries({ queryKey: ['stock-dividends'] });
        })
        .catch(console.error);
    },
    onError: (error: Error) => {
      toast.error(tc('status.error'), { description: error.message });
    },
  });

  const currency = form.watch('currency');
  const price = form.watch('pricePerUnit');
  // The person's own edit of the price or the currency ends the "currency changed" note
  useEffect(() => {
    setMoved((previous) => currencyMoveAfterEdit(previous, { price, currency }));
  }, [price, currency]);
  const date = form.watch('date');
  const ticker = form.watch('ticker');
  // A typed name is asked about only once it has rested; the date is empty until chosen, so the
  // request never leaves while the person is still typing in the search field.
  const settledQuery = useDebouncedValue(query, 800);
  const target = proposalTarget({
    open: open && formReady,
    ticker,
    query,
    settledQuery,
    date,
    today: todayIsoUtc(),
    searchStatus,
  });
  const proposalQuery = useQuery<PurchasePriceProposal>({
    queryKey: ['purchase-price-proposal', target?.ticker, target?.day],
    queryFn: () => investmentsApi.getPurchasePriceProposal(target!.ticker, target!.day),
    enabled: target !== null,
    staleTime: 5 * 60 * 1000,
    retry: false,
  });
  // No placeholder data: a proposal always belongs to the instrument and day asked about
  const proposal =
    target && proposalQuery.data?.ticker === target.ticker && proposalQuery.data.day === target.day
      ? proposalQuery.data
      : undefined;
  const close = proposal?.close ?? null;
  const latest = proposal?.latest ?? null;

  // The request the form would make moved or vanished: a price the dialog wrote for another
  // instrument (or for no instrument or day at all) goes. Declared before the apply effect.
  const targetTicker = target?.ticker ?? null;
  const targetDay = target?.day ?? null;
  useEffect(() => {
    ownership({
      type: 'target',
      target:
        targetTicker !== null && targetDay !== null
          ? { ticker: targetTicker, day: targetDay }
          : null,
    });
  }, [targetTicker, targetDay, ownership]);

  // What the form holds right now, as the instrument and day a proposal must answer
  const liveTicker = resolveInstrument({ ticker, companyName: '', query })?.ticker ?? null;
  const liveDay = isoDayToUnix(date);
  useEffect(() => {
    if (!proposal) return;
    // compared with the form as it is at this moment, after an opening's reset has run
    const values = form.getValues();
    const now = {
      ticker:
        resolveInstrument({ ticker: values.ticker, companyName: '', query: values.query })
          ?.ticker ?? null,
      day: isoDayToUnix(values.date),
    };
    ownership({
      type: 'proposal',
      proposal: {
        ticker: proposal.ticker,
        day: proposal.day,
        close: proposal.close,
        heldCurrency: proposal.heldCurrency,
      },
      now,
    });
  }, [proposal, liveTicker, liveDay, picked, form, ownership]);

  const proposed = isProposedPrice(price, currency, close);
  // A rejected request (a day the form already refuses) says nothing; a background refetch with
  // the answer in hand keeps it
  const hint =
    target && !(proposalQuery.isError && !proposal)
      ? proposalHint({
          day: target.day,
          proposal,
          loading: proposalQuery.isFetching && !proposal,
          failed: false,
          ticker: target.ticker,
        })
      : null;
  const hintView =
    hint && target
      ? proposalHintView(hint, {
          day: target.day,
          typed: picked === null,
          ticker: target.ticker,
          latest,
          price,
          currency,
          heldCurrency: proposal?.heldCurrency ?? null,
          currencyMoved: moved !== null && moved.ticker === target.ticker,
        })
      : null;
  const hintMessage =
    hintView?.kind === 'text'
      ? t(`modal.add.${hintView.key}`, {
          date: hintView.date === undefined ? undefined : fmt.day(hintView.date),
          ticker: hintView.ticker,
          currency: hintView.currency,
        })
      : null;
  // The close the link under the price brings back, alone or beside the text
  const restorable =
    hintView?.kind === 'restore'
      ? hintView.close
      : hintView?.kind === 'text'
        ? hintView.restore
        : undefined;
  const restoreProposed = () => {
    if (!restorable || !target) return;
    ownership({ type: 'restore', close: restorable, ticker: target.ticker, day: target.day });
  };
  const restoreLink = restorable ? (
    <Button type="button" variant="link" size="sm" onClick={restoreProposed}>
      {t('modal.add.restoreProposed', { date: fmt.day(restorable.day) })}
    </Button>
  ) : null;
  const summary = purchaseSummary({
    quantity: form.watch('quantity'),
    price,
    fee: form.watch('fee'),
    currency,
    latest,
  });

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-h-[90vh] overflow-y-auto">
        <DialogHeader>
          <DialogTitle>{t('modal.add.title')}</DialogTitle>
          <DialogDescription>{t('modal.add.description')}</DialogDescription>
        </DialogHeader>
        <Form {...form}>
          <form
            id="add-investment-form"
            onSubmit={form.handleSubmit((values) => createInvestment.mutate(values))}
            className="space-y-4"
          >
            <FormField
              control={form.control}
              name="query"
              render={({ field, fieldState }) => (
                <FormItem>
                  <FormLabel id={instrumentLabelId}>{t('modal.add.instrument')}</FormLabel>
                  {picked ? (
                    <div
                      role="group"
                      aria-labelledby={instrumentLabelId}
                      className={cn(
                        'flex items-center gap-3 rounded-r3 border px-3 py-2.5',
                        fieldState.error ? 'border-loss' : 'border-line'
                      )}
                    >
                      <div className="min-w-0 flex-1">
                        <b className="block truncate text-table font-650 text-ink">{picked.name}</b>
                        <small className="block truncate text-micro font-500 text-ink-4 num">
                          {instrumentDetail({
                            ...picked,
                            currency: pickedRowCurrency(picked, proposal),
                          })}
                        </small>
                      </div>
                      <Button
                        type="button"
                        variant="link"
                        size="sm"
                        onClick={changeInstrument}
                        aria-label={t('modal.add.changeNamed', { name: picked.name })}
                      >
                        {t('modal.add.change')}
                      </Button>
                    </div>
                  ) : (
                    <>
                      <InputWrap
                        icon={
                          searchStatus === 'searching' ? (
                            <Loader2 className="animate-spin" />
                          ) : (
                            <Search />
                          )
                        }
                      >
                        <FormControl>
                          <Input
                            placeholder={t('modal.add.instrumentPlaceholder')}
                            autoFocus
                            autoComplete="off"
                            spellCheck={false}
                            {...field}
                            onKeyDown={(e) => {
                              // With results showing Enter picks the first one instead of submitting
                              if (e.key !== 'Enter' || e.nativeEvent.isComposing) return;
                              if (instrumentEnter(searchStatus) === 'choose-first') {
                                e.preventDefault();
                                selectTicker(results[0]);
                              }
                            }}
                          />
                        </FormControl>
                      </InputWrap>
                      {searchStatus === 'idle' && (
                        <FormDescription>{t('modal.add.instrumentHint')}</FormDescription>
                      )}
                    </>
                  )}
                  <FormMessage role="alert" />
                </FormItem>
              )}
            />

            {/* Announces the search's status, not every row */}
            <p role="status" className="sr-only">
              {statusText}
            </p>
            {/* Announces a proposal or its hint arriving late; the summary is not live */}
            <p role="status" className="sr-only">
              {hintView?.kind === 'text' && hint?.kind !== 'loading' ? hintMessage : ''}
            </p>
            {searchStatus !== 'idle' && (
              <div className="overflow-hidden rounded-r3 border border-line-strong bg-paper shadow-pop">
                {searchStatus === 'searching' ? (
                  <p className="flex items-center gap-2 px-3 py-2.5 text-table text-ink-3">
                    <Loader2 className="size-3.5 animate-spin" />
                    {t('modal.add.searching')}
                  </p>
                ) : searchStatus === 'failed' ? (
                  <p className="px-3 py-2.5 text-table text-loss">{t('modal.add.searchError')}</p>
                ) : searchStatus === 'noResults' ? (
                  <p className="px-3 py-2.5 text-table text-ink-3">{t('modal.add.noResults')}</p>
                ) : (
                  <ul className="m-0 max-h-56 list-none overflow-y-auto p-1">
                    {results.map((result) => (
                      <li key={`${result.symbol}-${result.exchange}`}>
                        <button
                          type="button"
                          onClick={() => selectTicker(result)}
                          className="flex w-full items-baseline gap-2.5 rounded-r1 px-2.5 py-2 text-left text-table text-ink transition-colors duration-fast hover:bg-well focus-visible:bg-well focus-visible:outline-none"
                        >
                          <b className="w-16 shrink-0 font-650 num">{result.symbol}</b>
                          <span className="min-w-0 flex-1 truncate text-ink-2">
                            {result.shortname}
                          </span>
                          <span className="shrink-0 text-micro font-500 text-ink-4">
                            {suggestionDetail(result.exchange)}
                          </span>
                        </button>
                      </li>
                    ))}
                  </ul>
                )}
              </div>
            )}

            <div className="grid grid-cols-2 gap-3">
              <FormField
                control={form.control}
                name="date"
                render={({ field }) => (
                  <FormItem>
                    <FormLabel>{t('modal.add.purchaseDate')}</FormLabel>
                    <FormControl>
                      <Input type="date" max={todayIsoUtc()} {...field} />
                    </FormControl>
                    <FormDescription>{t('modal.add.purchaseDateHint')}</FormDescription>
                    <FormMessage />
                  </FormItem>
                )}
              />
              <FormField
                control={form.control}
                name="quantity"
                render={({ field }) => (
                  <FormItem>
                    <FormLabel>{t('modal.add.quantity')}</FormLabel>
                    <InputWrap unit={t('table.unit')}>
                      <FormControl>
                        <Input type="number" step="0.0001" placeholder="0" {...field} />
                      </FormControl>
                    </InputWrap>
                    <FormMessage />
                  </FormItem>
                )}
              />
            </div>

            <div className="grid grid-cols-2 gap-3">
              <FormField
                control={form.control}
                name="pricePerUnit"
                render={({ field }) => (
                  <FormItem>
                    <FormLabel className="flex justify-between">
                      <span>{t('modal.add.pricePerShare')}</span>
                      {proposed && (
                        <span className="font-500 text-ink-5">{t('modal.add.proposedMark')}</span>
                      )}
                    </FormLabel>
                    <InputWrap unit={currency}>
                      <FormControl>
                        <Input type="number" step="any" placeholder="0.00" {...field} />
                      </FormControl>
                    </InputWrap>
                    {hintView && (
                      <FormDescription>
                        {hintView.kind === 'restore' ? (
                          restoreLink
                        ) : (
                          <>
                            {hintMessage}
                            {restoreLink && <> {restoreLink}</>}
                          </>
                        )}
                      </FormDescription>
                    )}
                    <FormMessage />
                  </FormItem>
                )}
              />
              <FormField
                control={form.control}
                name="currency"
                render={({ field }) => (
                  <FormItem>
                    <FormLabel>{tc('labels.currency')}</FormLabel>
                    <FormControl>
                      <CurrencyCombobox value={field.value} onChange={field.onChange} />
                    </FormControl>
                    <FormMessage />
                  </FormItem>
                )}
              />
            </div>
            <FormField
              control={form.control}
              name="fee"
              render={({ field }) => (
                <FormItem>
                  <FormLabel>{t('modal.fee')}</FormLabel>
                  <InputWrap unit={currency}>
                    <FormControl>
                      <Input type="number" step="any" min="0" placeholder="0.00" {...field} />
                    </FormControl>
                  </InputWrap>
                  <FormMessage />
                </FormItem>
              )}
            />
            {summary && (
              <div className="rounded-r3 bg-well px-3 py-2.5">
                <p className="flex flex-wrap items-center gap-x-2 gap-y-1 text-table text-ink-2">
                  <span>
                    {t('modal.add.summary', {
                      value: fmt.money(summary.value, summary.currency),
                      gain: fmt.money(summary.gain, summary.currency, { signed: true }),
                    })}
                  </span>
                  <ChangeBadge ratio={summary.ratio} />
                </p>
                <p className="mt-0.5 text-micro font-500 text-ink-4">
                  {t('modal.add.summaryPriceDate', { date: fmt.day(summary.day) })}
                </p>
              </div>
            )}
            {onOpenImport && (
              <div className="flex justify-start">
                <Button
                  type="button"
                  variant="link"
                  size="sm"
                  onClick={() => {
                    onOpenChange(false);
                    onOpenImport();
                  }}
                >
                  <Upload />
                  {t('modal.add.importLink')}
                </Button>
              </div>
            )}
          </form>
        </Form>
        <DialogFooter>
          <Button type="button" variant="ghost" onClick={() => onOpenChange(false)}>
            {tc('buttons.cancel')}
          </Button>
          <Button
            type="submit"
            form="add-investment-form"
            disabled={createInvestment.isPending}
            loading={createInvestment.isPending}
          >
            {createInvestment.isPending ? tc('status.adding') : t('addInvestment')}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
