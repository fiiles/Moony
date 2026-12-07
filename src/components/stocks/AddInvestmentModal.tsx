import { useEffect, useState } from 'react';
import { invalidateAfterPriceRefresh } from '@/lib/price-refresh';
import { useForm } from 'react-hook-form';
import { zodResolver } from '@hookform/resolvers/zod';
import { z } from 'zod';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { useRefreshAfterStockTransaction } from '@/hooks/use-investment-mutations';
import { useTranslation } from 'react-i18next';
import { toast } from 'sonner';
import { Loader2, Search } from 'lucide-react';
import { requiredNumber, optionalFee, feeForCreate } from '@/utils/form-schemas';
import { investmentsApi, priceApi, type StockSearchResult } from '@/lib/tauri-api';
import { useInstrumentSearch } from '@/hooks/use-instrument-search';
import { resolveTickerCurrency } from '@/utils/exchange-names';
import { todayIsoUtc } from '@/utils/period';
import { isoDayToUnix } from '@/utils/stock-splits';
import { instrumentEnter, instrumentSearchStatus } from '@/utils/first-item';
import {
  instrumentDetail,
  pickedFromResult,
  resolveInstrument,
  suggestionDetail,
  type PickedInstrument,
} from '@/utils/add-investment';
import { currencyCodeSchema, type CurrencyCode } from '@shared/currencies';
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
  /** The instrument is already chosen ("Koupit do portfolia", a retried first item); the date is today. */
  initial?: { ticker: string; companyName?: string | null; currency?: string | null };
}

/**
 * "Přidat investici" (design system §6 Modal): one "Název nebo ticker" field that searches Yahoo
 * Finance as you type, then the purchase date and quantity, price and currency in paired rows.
 */
export function AddInvestmentModal({ open, onOpenChange, initial }: AddInvestmentModalProps) {
  const { t } = useTranslation('stocks');
  const { t: tc } = useTranslation('common');
  const queryClient = useQueryClient();
  const refreshAfterChange = useRefreshAfterStockTransaction();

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

  // A caller that already knows the instrument (a watched stock, a retried first item) hands it in
  // chosen, with today's date: it is a purchase made now.
  useEffect(() => {
    if (!open || !initial) return;
    const name = initial.companyName || initial.ticker;
    form.reset({
      query: '',
      ticker: initial.ticker,
      companyName: name,
      quantity: 0,
      pricePerUnit: 0,
      currency: (initial.currency as CurrencyCode | null) ?? 'USD',
      fee: '',
      date: todayIsoUtc(),
    });
    setPicked({
      symbol: initial.ticker,
      name,
      exchange: null,
      currency: initial.currency ?? null,
    });
  }, [open, initial, form]);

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

  const selectTicker = (result: StockSearchResult) => {
    form.setValue('ticker', result.symbol, { shouldValidate: true });
    form.setValue('companyName', result.shortname || result.symbol, { shouldValidate: true });
    // the exchange's usual currency; still editable below
    form.setValue('currency', resolveTickerCurrency(result.exchange).currency, {
      shouldValidate: true,
    });
    form.setValue('query', '', { shouldValidate: true });
    setPicked(pickedFromResult(result));
  };

  const changeInstrument = () => {
    form.setValue('ticker', '');
    form.setValue('companyName', '');
    form.setValue('query', '');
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
              render={({ field }) => (
                <FormItem>
                  <FormLabel>{t('modal.add.instrument')}</FormLabel>
                  {picked ? (
                    <div className="flex items-center gap-3 rounded-r3 border border-line px-3 py-2.5">
                      <div className="min-w-0 flex-1">
                        <b className="block truncate text-table font-650 text-ink">{picked.name}</b>
                        <small className="block truncate text-micro font-500 text-ink-4 num">
                          {instrumentDetail(picked)}
                        </small>
                      </div>
                      <Button type="button" variant="link" size="sm" onClick={changeInstrument}>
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
                  <FormMessage />
                </FormItem>
              )}
            />

            {searchStatus !== 'idle' && (
              <div
                className="overflow-hidden rounded-r3 border border-line-strong bg-paper shadow-pop"
                aria-live="polite"
              >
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
                    <FormLabel>{t('modal.add.pricePerShare')}</FormLabel>
                    <InputWrap unit={currency}>
                      <FormControl>
                        <Input type="number" step="any" placeholder="0.00" {...field} />
                      </FormControl>
                    </InputWrap>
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
