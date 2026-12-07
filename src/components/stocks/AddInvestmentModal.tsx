import { useEffect, useId, useRef, useState } from 'react';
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
  instrumentDetail,
  isProposedPrice,
  openingDate,
  pickedFromResult,
  proposalFill,
  proposalHint,
  proposalHintText,
  proposalTarget,
  purchaseSummary,
  resolveInstrument,
  shouldResetOnOpen,
  typedTicker,
  type AddInvestmentInitial,
  type AppliedProposal,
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
    if (!resolveInstrument(values)) {
      ctx.addIssue({ code: 'custom', path: ['query'], message: 'validation.instrumentRequired' });
    }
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
  /** What this dialog last wrote into the price and currency (null: the person owns the fields). */
  const applied = useRef<AppliedProposal | null>(null);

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
  if (open !== wasOpen) {
    setWasOpen(open);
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
    // a price handed in is the person's own
    applied.current = null;
  }, [open, form]);

  // The same search and status rules as the first-item wizard's instrument field
  const query = form.watch('query');
  const { results, searching, failed, tooShort } = useInstrumentSearch(picked ? '' : query);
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
    form.setValue('ticker', result.symbol, { shouldValidate: true });
    form.setValue('companyName', result.shortname || result.symbol, { shouldValidate: true });
    // the exchange's usual currency; still editable below
    form.setValue('currency', resolveTickerCurrency(result.exchange).currency, {
      shouldValidate: true,
    });
    form.setValue('query', '', { shouldValidate: true });
    setPicked(pickedFromResult(result));
    // a symbol that cannot be stored (an index, a long code) is said now, not on submit
    if (typedTicker(result.symbol) === null) {
      form.setError('query', { type: 'custom', message: 'validation.instrumentRequired' });
    }
    // the input is gone: the next thing to answer is the date
    form.setFocus('date');
  };

  const changeInstrument = () => {
    form.setValue('ticker', '');
    form.setValue('companyName', '');
    form.setValue('query', '');
    form.clearErrors('query');
    // the old instrument's proposal leaves the price field with it
    if (
      proposalFill(
        form.getValues('pricePerUnit'),
        form.getValues('currency'),
        applied.current,
        null
      ).action === 'clear'
    ) {
      form.setValue('pricePerUnit', 0);
    }
    applied.current = null;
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
      applied.current = null;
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
  const date = form.watch('date');
  const ticker = form.watch('ticker');
  // A typed name is asked about only once it has rested; the date is empty until chosen, so the
  // request never leaves while the person is still typing in the search field.
  const settledQuery = useDebouncedValue(query, 800);
  const target = proposalTarget({
    open,
    ticker,
    query: settledQuery,
    date,
    today: todayIsoUtc(),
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

  useEffect(() => {
    if (!proposal) return;
    const step = proposalFill(
      form.getValues('pricePerUnit'),
      form.getValues('currency'),
      applied.current,
      proposal.close
    );
    if (step.action === 'set') {
      form.setValue('pricePerUnit', step.price, { shouldValidate: true });
      form.setValue('currency', step.currency, { shouldValidate: true });
      applied.current = step.applied;
    } else if (step.action === 'clear') {
      form.setValue('pricePerUnit', 0);
      applied.current = null;
    }
  }, [proposal, form]);

  const proposed = isProposedPrice(price, currency, close);
  // A rejected request (a day the form already refuses) says nothing
  const hint =
    target && !proposalQuery.isError
      ? proposalHint({
          day: target.day,
          proposal: proposalQuery.data,
          loading: proposalQuery.isFetching,
          failed: false,
          ticker: target.ticker,
        })
      : null;
  const hintText = hint
    ? proposalHintText(hint, {
        day: target!.day,
        typed: picked === null,
        ticker: target!.ticker,
        latest,
      })
    : null;
  const restoreProposed = () => {
    if (hint?.kind !== 'exact' && hint?.kind !== 'earlier') return;
    const currencyOfClose = currencyCodeSchema.safeParse(hint.close.currency);
    if (!currencyOfClose.success) return;
    form.setValue('pricePerUnit', Number(hint.close.price), { shouldValidate: true });
    form.setValue('currency', currencyOfClose.data, { shouldValidate: true });
    applied.current = { price: hint.close.price, currency: currencyOfClose.data };
  };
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
                          {instrumentDetail(picked)}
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
                    {hintText && (
                      <FormDescription>
                        {(hint?.kind === 'exact' || hint?.kind === 'earlier') && !proposed ? (
                          <Button type="button" variant="link" size="sm" onClick={restoreProposed}>
                            {t('modal.add.restoreProposed', { date: fmt.day(hint.close.day) })}
                          </Button>
                        ) : (
                          t(`modal.add.${hintText.key}`, {
                            date: hintText.date === undefined ? undefined : fmt.day(hintText.date),
                            ticker: hintText.ticker,
                          })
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
              <div className="rounded-r3 bg-well px-3 py-2.5" aria-live="polite">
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
