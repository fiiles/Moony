import { useEffect, useMemo, useRef, useState, type ReactNode, type RefObject } from 'react';
import { useTranslation } from 'react-i18next';
import { useQuery } from '@tanstack/react-query';
import { ChartLine } from 'lucide-react';
import type { ProjectionSettings } from '@shared/schema';
import { MoonyBandChart } from '@/components/charts/MoonyBandChart';
import { useAuth } from '@/hooks/use-auth';
import { useProjectionRuns } from '@/hooks/use-projection-runs';
import { projectionApi } from '@/lib/tauri-api';
import { useCurrency } from '@/lib/currency';
import { useFormat } from '@/lib/use-format';
import { cn } from '@/lib/utils';
import { isTooLittleData, toBand, weightedRate } from '@/utils/projection-band';
import { horizonAxisLabels } from '@/utils/projection-milestones';
import { resolveClassParams } from '@/utils/projection-classes';
import { rateDigits } from '@/utils/projection-assumptions';
import {
  EMPTY_DRAFT,
  contributionSlider,
  draftAfterChange,
  overlaySettings,
  promptClass,
  rateRange,
  paramsOfShownRuns,
  showsEmpty,
  showsPrompt,
  stepDecimals,
  type ControlClassKey,
  type ProjectionDraft,
  type SliderChange,
} from '@/utils/projection-controls';
import { CLASS_ICON } from '@/mobile/components/class-icons';
import { EntityRow, EntityRows, RowChip } from '@/mobile/components/EntityRow';
import { LoadError } from '@/mobile/components/LoadError';
import { ChangeLine } from '@/mobile/components/wealth/ChangeLine';
import {
  ScaledChartLegend,
  ScaledConversionNote,
  ScaledEmptyState,
} from '@/mobile/components/Scaled';
import { SliderRow } from '@/mobile/components/SliderRow';
import { StatRow } from '@/mobile/components/StatRow';
import { SwitchRow } from '@/mobile/components/SwitchRow';
import { useFitText, HERO_FLOOR } from '@/mobile/hooks/use-fit-text';
import { useBack } from '@/mobile/hooks/use-back';
import { useMoneyText } from '@/mobile/hooks/use-money-text';
import { WHOLE } from '@/mobile/lib/money-rule';
import {
  classSub,
  contributionChange,
  hasDraftChanges,
  heroPinned,
  rowSliders,
  PHONE_PROJECTION_YEARS,
  phoneOpenClass,
  phoneProjectionClasses,
  projectionLoading,
  promptOffer,
} from '@/mobile/lib/phone-projection';
import { NavTextButton } from '@/mobile/shell/NavBar';
import { routes } from '@/mobile/shell/routes';
import { Screen } from '@/mobile/shell/Screen';

/**
 * Projekce (spec 2026-12-06 H3), pushed on Přehled: the 20-year net worth with the scenario band,
 * pinned on top, and a row per asset class whose sliders and "V projekci" switch only try values
 * out. They form a draft over the stored parameters (`draftAfterChange`), calculated by the
 * shared `useProjectionRuns` and kept in this screen's state: nothing is saved, leaving the
 * screen drops it, "Vrátit původní hodnoty" drops it at once. Parameters are saved on the desktop.
 */
export default function Projection() {
  const { t } = useTranslation('mobile');
  const { t: tr } = useTranslation('reports');
  const { t: tc } = useTranslation('common');
  const fmt = useFormat();
  const moneyText = useMoneyText();
  const { currencyCode, convert } = useCurrency();
  const { user } = useAuth();
  const back = useBack(routes.overview);

  const settingsQuery = useQuery<ProjectionSettings[]>({
    queryKey: ['projection-settings'],
    queryFn: () => projectionApi.getSettings(),
  });
  const settings = useMemo(() => settingsQuery.data ?? [], [settingsQuery.data]);
  // Without the stored parameters the sliders would start from defaults while the band shows them
  const settingsFailed = settingsQuery.isError && settingsQuery.data === undefined;
  const [draft, setDraft] = useState<ProjectionDraft>(EMPTY_DRAFT);
  const { runs, isLoading, fromDraft, draftFailed, shownDraft, loadFailed } = useProjectionRuns({
    years: PHONE_PROJECTION_YEARS,
    excludePersonalRealEstate: user?.excludePersonalRealEstate ?? false,
    draft: draft.rows,
  });
  const band = useMemo(() => (runs ? toBand(runs) : undefined), [runs]);
  const reportCurrency = runs?.mid.currency ?? currencyCode;

  const defaults = useMemo(
    () => runs?.mid.calculatedDefaults ?? { savingsRate: 0, bondsRate: 0 },
    [runs]
  );
  const params = useMemo(
    () => resolveClassParams(overlaySettings(settings, draft.rows), defaults),
    [settings, draft.rows, defaults]
  );
  // The summary line reads the parameters of the shown runs, not the live draft
  const shownParams = useMemo(
    () => paramsOfShownRuns(settings, shownDraft, defaults),
    [settings, shownDraft, defaults]
  );
  const rows = phoneProjectionClasses(params, user?.menuPreferences);
  const target = promptClass(rows);
  const flat = runs ? isTooLittleData(runs.mid) : false;
  const prompt = showsPrompt({ mid: runs?.mid, fromDraft, draftFailed, target });
  const [openChoice, setOpenChoice] = useState<ControlClassKey | null | undefined>(undefined);
  const open = phoneOpenClass(openChoice, rows, flat, target);

  const change = (key: ControlClassKey, next: SliderChange) =>
    setDraft((d) => draftAfterChange(settings, d, key, next, reportCurrency));
  const reset = () => setDraft(EMPTY_DRAFT);

  const money = (v: number) => moneyText(v, reportCurrency, WHOLE);
  const compact = (v: number) => moneyText(v, reportCurrency, { compact: true, decimals: 1 });
  const heroRef = useRef<HTMLElement>(null);
  const loading = projectionLoading(isLoading, settingsQuery.isPending);
  const failed = loadFailed || settingsFailed;
  // The hero is drawn only on the chart / prompt screen: measure again when it appears
  const heroDrawn =
    !failed && !loading && !!runs && !!band && !showsEmpty({ mid: runs.mid, fromDraft });
  const pinned = useHeroPinned(heroRef, heroDrawn);
  const projectedText = band ? money(band.projected) : '';
  const fit = useFitText(heroRef, projectedText);

  const leading = <NavTextButton label={t('tabs.overview')} onClick={back} chevron />;
  const title = tc('nav.projection');

  if (failed) {
    return (
      <Screen title={title} leading={leading}>
        <LoadError message={t('loadError.projection')} />
      </Screen>
    );
  }
  if (loading || !runs || !band) {
    return (
      <Screen title={title} leading={leading}>
        <ProjectionSkeleton />
      </Screen>
    );
  }
  if (showsEmpty({ mid: runs.mid, fromDraft })) {
    return (
      <Screen title={title} leading={leading}>
        <ScaledEmptyState
          icon={<ChartLine />}
          title={tr('projection.empty.title')}
          description={tr('projection.empty.description')}
          className="px-5 py-10"
        />
      </Screen>
    );
  }

  const first = band.timeline[0];
  const offer = promptOffer(reportCurrency, convert);
  const targetRow = rows.find((p) => p.cls.key === target);
  const edited = hasDraftChanges(settings, draft, defaults);
  const ratio = band.today !== 0 ? band.delta / Math.abs(band.today) : null;

  return (
    <Screen title={title} leading={leading}>
      <p className="mx-0.5 mb-2 text-m-lead text-ink-3">
        {tr('projection.status', { date: fmt.date(new Date()) })}
      </p>
      <ScaledConversionNote
        quality={runs.mid.fxQuality}
        currency={reportCurrency}
        className="mx-0.5 mb-3.5"
      />
      <section
        ref={heroRef}
        aria-label={tr('projection.hero.label', { count: PHONE_PROJECTION_YEARS })}
        className={cn(
          'mb-3.5 rounded-r4 border border-line bg-[linear-gradient(180deg,var(--paper),var(--paper-2))] px-4 pb-3 pt-4 shadow-e1',
          pinned && 'sticky top-0 z-[3]'
        )}
      >
        <div className="text-m-sub text-ink-3">
          {tr('projection.hero.label', { count: PHONE_PROJECTION_YEARS })}
        </div>
        <div
          data-fit-text
          className="mb-1.5 mt-[3px] overflow-hidden text-ellipsis whitespace-nowrap text-m-display text-ink num"
          style={
            fit === null
              ? undefined
              : { fontSize: `clamp(${HERO_FLOOR}, ${fit}px, var(--m-fs-display))` }
          }
        >
          <span>{projectedText}</span>
        </div>
        {flat ? (
          <div className="min-h-5 text-m-sub leading-5 text-ink-3">{t('projection.flat')}</div>
        ) : (
          <>
            <div className="min-h-5 text-m-sub leading-5 text-ink-3">
              <ChangeLine change={{ delta: band.delta, ratio }} currency={reportCurrency} />
            </div>
            <div className="text-m-sub leading-5 text-ink-3">
              {tr('projection.hero.deltaNote', {
                lo: compact(band.lastLo),
                hi: compact(band.lastHi),
              })}
            </div>
          </>
        )}
        {prompt ? (
          <div className="mt-3 rounded-r3 bg-well px-5 py-4 text-center">
            <p className="m-0 text-m-row font-semibold text-ink">
              {tr('projection.prompt.title', { count: PHONE_PROJECTION_YEARS })}
            </p>
            <p className="mx-0 mb-0 mt-1 text-m-sub text-ink-3">{tr('projection.prompt.body')}</p>
            {offer && target && (
              <>
                <div className="mt-2.5 flex flex-wrap justify-center gap-2">
                  {offer.amounts.map((amount) => (
                    <button
                      key={amount}
                      type="button"
                      className="min-h-11 rounded-full border border-line bg-paper px-3.5 text-m-sub font-semibold text-ink num"
                      onClick={() => {
                        change(target, {
                          field: 'contribution',
                          value: amount,
                          currency: offer.currency,
                        });
                        setOpenChoice(target);
                      }}
                    >
                      {tr('projection.prompt.amount', {
                        amount: moneyText(amount, offer.currency, WHOLE),
                      })}
                    </button>
                  ))}
                </div>
                <p className="mx-0 mb-0 mt-2 text-m-caption text-ink-4">
                  {t('projection.promptTarget', {
                    class: tr(`projection.categories.${targetRow?.cls.labelKey ?? 'savings'}`),
                  })}
                </p>
              </>
            )}
          </div>
        ) : (
          <>
            <MoonyBandChart
              className="mt-3"
              points={band.points}
              height={120}
              formatValue={money}
              axisLabels={horizonAxisLabels(
                new Date().getUTCFullYear(),
                PHONE_PROJECTION_YEARS,
                tc('charts.today')
              )}
            />
            <ScaledChartLegend
              items={[
                { label: tr('projection.legend.expected'), swatch: { kind: 'line' } },
                {
                  label: tr('projection.legend.band'),
                  swatch: { kind: 'block', color: 'var(--s4)' },
                },
                { label: tr('projection.legend.base'), swatch: { kind: 'dash' } },
              ]}
            />
          </>
        )}
      </section>
      <div role="status" aria-live="polite">
        {draftFailed && (
          <p className="mx-1 mb-2 text-m-sub text-loss">{tr('projection.controls.draftFailed')}</p>
        )}
      </div>

      <StatRow
        stats={[
          {
            label: t('statWide.deposits20'),
            value: money(band.contributions),
            note:
              band.monthlyContribution > 0
                ? tr('projection.stats.contributionsNoteNoShare', {
                    monthly: money(band.monthlyContribution),
                  })
                : t('projection.noDeposits'),
          },
          {
            label: t('statWide.growth'),
            value: moneyText(band.returns, reportCurrency, { signed: true, decimals: 0 }),
            note: tr('projection.stats.growthNoteNoShare'),
          },
        ]}
      />
      <p className="mx-1 mb-1.5 text-m-sub text-ink-3 num">
        {t('projection.sum', {
          monthly: money(band.monthlyContribution),
          rate: fmt.percent(weightedRate(shownParams, first) / 100, 1),
        })}
      </p>
      {rows.length > 0 && (
        <>
          <div className="mx-1 mb-2 flex flex-wrap items-center justify-between gap-x-2.5 text-m-caption text-ink-4">
            <span className="min-w-0">{t('projection.whatIf')}</span>
            {edited && (
              <button
                type="button"
                onClick={reset}
                className="min-h-11 min-w-11 px-2 text-m-caption font-semibold text-ink"
              >
                {t('projection.reset')}
              </button>
            )}
          </div>

          <EntityRows>
            {rows.map((p) => {
              const key = p.cls.key;
              const Icon = CLASS_ICON[p.cls.field];
              const isOpen = open === key;
              const off = !p.enabled;
              const sub = classSub(p, reportCurrency, convert);
              const rateText = fmt.percent(p.rate / 100, 1);
              const slider = p.cls.hasContribution
                ? contributionSlider(p, reportCurrency, convert)
                : null;
              const usable = rowSliders(p, slider);
              const ink = (node: ReactNode) => (
                <span className={cn(off && 'text-ink-4')}>{node}</span>
              );
              return (
                <EntityRow
                  key={key}
                  chip={
                    <RowChip>
                      <Icon strokeWidth={1.75} />
                    </RowChip>
                  }
                  title={ink(tr(`projection.categories.${p.cls.labelKey}`))}
                  value={ink(money(first?.[p.cls.field] ?? 0))}
                  sub={
                    sub.kind === 'off'
                      ? t('projection.classOff')
                      : sub.kind === 'growth'
                        ? t('projection.classSubGrowth', { rate: rateText })
                        : t('projection.classSub', {
                            rate: rateText,
                            amount: t('period.month', {
                              amount: moneyText(sub.deposit.value, sub.deposit.currency, WHOLE),
                            }),
                          })
                  }
                  onClick={() => setOpenChoice(isOpen ? null : key)}
                  expanded={isOpen}
                  wrap
                  below={
                    isOpen ? (
                      <div className="bg-well px-3.5 pb-3 pl-[62px] pt-1">
                        <SliderRow
                          id={`pj-${key}-rate`}
                          label={tr('projection.table.growth')}
                          valueText={fmt.percent(p.rate / 100, rateDigits(p.rate))}
                          value={p.rate}
                          {...rateRange(p.rate)}
                          disabled={usable.rateDisabled}
                          onChange={(rate) => change(key, { field: 'rate', value: rate })}
                        />
                        {p.cls.hasContribution ? (
                          <>
                            <SliderRow
                              id={`pj-${key}-deposit`}
                              label={tr('projection.table.contribution')}
                              valueText={moneyText(
                                slider?.start.value ?? 0,
                                slider?.start.currency ?? reportCurrency,
                                { decimals: stepDecimals(slider?.range.step ?? 1) }
                              )}
                              value={slider?.start.value ?? 0}
                              min={slider?.range.min ?? 0}
                              max={slider?.range.max ?? 1}
                              step={slider?.range.step ?? 1}
                              disabled={usable.deposit === 'disabled'}
                              onChange={(value) => {
                                const next = contributionChange(p, slider, value);
                                if (next) change(key, next);
                              }}
                            />
                          </>
                        ) : (
                          <p className="mt-1.5 text-m-sub text-ink-4">
                            {t('projection.noDeposit')}
                          </p>
                        )}
                        {usable.note && (
                          <p className="m-0 text-m-sub text-ink-4">
                            {t(usable.note === 'off' ? 'projection.classOff' : 'projection.noRate')}
                          </p>
                        )}
                        <SwitchRow
                          id={`pj-on-${key}`}
                          label={t('projection.inProjection')}
                          sub={t('projection.inProjectionSub')}
                          checked={p.enabled}
                          onCheckedChange={(enabled) =>
                            change(key, { field: 'enabled', value: enabled })
                          }
                        />
                      </div>
                    ) : undefined
                  }
                />
              );
            })}
          </EntityRows>
        </>
      )}
      <p className="mx-1 mt-1 text-m-caption text-ink-4">
        {tr('projection.table.loansNote')} {tr('projection.disclaimer')}
      </p>
    </Screen>
  );
}

/** While the runs load: the hero and four rows in outline. */
function ProjectionSkeleton() {
  return (
    <div aria-hidden>
      <div className="mb-3.5 rounded-r4 border border-line bg-paper px-4 pb-3 pt-4 shadow-e1">
        <div className="skeleton h-3 w-24" />
        <div className="skeleton mt-3 h-9 w-56" />
        <div className="skeleton mt-3 h-3 w-40" />
        <div className="skeleton mt-4 h-[120px] w-full" />
      </div>
      <EntityRows>
        {Array.from({ length: 4 }, (_, i) => (
          <li key={i} className="px-3.5 py-3">
            <div className="skeleton h-3 w-2/5" />
            <div className="skeleton mt-2 h-2.5 w-3/5" />
          </li>
        ))}
      </EntityRows>
    </div>
  );
}

/** The nearest ancestor that scrolls (the screen's scroll area). */
function scrollParent(el: HTMLElement): HTMLElement | null {
  for (let node = el.parentElement; node; node = node.parentElement) {
    const overflow = getComputedStyle(node).overflowY;
    if (overflow === 'auto' || overflow === 'scroll') return node;
  }
  return null;
}

/**
 * Whether the hero stays pinned (`heroPinned`): measured against the scroll area, which is watched
 * together with the hero, so a text size change or the prompt state is seen at once.
 */
function useHeroPinned(heroRef: RefObject<HTMLElement | null>, drawn: boolean): boolean {
  const [pinned, setPinned] = useState(true);
  useEffect(() => {
    const hero = heroRef.current;
    const area = hero ? scrollParent(hero) : null;
    if (!hero || !area || typeof ResizeObserver === 'undefined') return;
    const measure = () => setPinned(heroPinned(hero.offsetHeight, area.clientHeight));
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(hero);
    observer.observe(area);
    return () => observer.disconnect();
    // The hero element is replaced by a skeleton while loading: measure again once it is drawn
  }, [heroRef, drawn]);
  return pinned;
}
