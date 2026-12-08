import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import { useQuery } from '@tanstack/react-query';
import { ChartLine } from 'lucide-react';
import type { ProjectionSettings } from '@shared/schema';
import { MoonyBandChart } from '@/components/charts/MoonyBandChart';
import { useAuth } from '@/hooks/use-auth';
import { useSaveProjectionSettings } from '@/hooks/use-projection-mutations';
import { useProjectionRuns } from '@/hooks/use-projection-runs';
import { projectionApi } from '@/lib/tauri-api';
import { useCurrency } from '@/lib/currency';
import { useFormat } from '@/lib/use-format';
import { cn } from '@/lib/utils';
import {
  DEFAULT_PROJECTION_HORIZON,
  PROJECTION_HORIZONS,
  isTooLittleData,
  toBand,
} from '@/utils/projection-band';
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
import { Segment } from '@/mobile/components/Segment';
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
  rowSliders,
  phoneOpenClass,
  phoneProjectionClasses,
  projectionLoading,
  promptOffer,
  rowsToSave,
  typedContribution,
  typedRate,
} from '@/mobile/lib/phone-projection';
import { amountInputText, fieldUnitLabel } from '@/mobile/lib/amount-input';
import { NavTextButton } from '@/mobile/shell/NavBar';
import { routes } from '@/mobile/shell/routes';
import { Screen } from '@/mobile/shell/Screen';

/**
 * Projekce (spec 2026-12-06 H3), pushed on Přehled: the net worth at the chosen horizon (5, 10,
 * 20 or 30 years, 20 on entry, kept in this screen's state like on the desktop) with the scenario
 * band on top of one page that scrolls as a whole (nothing is pinned), and a row per asset class,
 * all collapsed on entry. Their sliders and "V projekci" switch form a draft over the stored
 * parameters (`draftAfterChange`) that the shared `useProjectionRuns` calculates at once; the rows
 * that differ from what is held are saved shortly after the last move (and on leaving the
 * screen), into the same parameters the desktop's "Parametry projekce" dialog edits (owner,
 * 2026-12-07).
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
  // The horizon is page state only (not remembered), as on the desktop; the draft does not depend on it
  const [years, setYears] = useState<number>(DEFAULT_PROJECTION_HORIZON);
  const { runs, isLoading, fromDraft, draftFailed, loadFailed } = useProjectionRuns({
    years,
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
  const rows = phoneProjectionClasses(params, user?.menuPreferences);
  const target = promptClass(rows);
  const flat = runs ? isTooLittleData(runs.mid) : false;
  const prompt = showsPrompt({ mid: runs?.mid, fromDraft, draftFailed, target });
  const [openChoice, setOpenChoice] = useState<ControlClassKey | null>(null);
  const open = phoneOpenClass(openChoice, rows);

  const change = (key: ControlClassKey, next: SliderChange) =>
    setDraft((d) => draftAfterChange(settings, d, key, next, reportCurrency));

  // A move is saved once the slider rests: the rows that differ from what is held, so a drag
  // writes (and syncs) once and a drag back to the held value writes nothing
  const save = useSaveProjectionSettings();
  const { mutate: saveRows, isPending: saving } = save;
  const unsaved = useRef<ProjectionSettings[]>([]);
  useEffect(() => {
    const rows = rowsToSave(settings, draft, defaults);
    unsaved.current = rows;
    // A save in flight refetches what is held; the rows are compared again once it lands
    if (rows.length === 0 || saving) return;
    const timer = setTimeout(() => {
      unsaved.current = [];
      saveRows(rows);
    }, SAVE_DELAY_MS);
    return () => clearTimeout(timer);
  }, [settings, draft, defaults, saving, saveRows]);
  // Leaving the screen before the slider rested still saves the last move
  useEffect(
    () => () => {
      if (unsaved.current.length > 0) saveRows(unsaved.current);
    },
    [saveRows]
  );

  const money = (v: number) => moneyText(v, reportCurrency, WHOLE);
  const compact = (v: number) => moneyText(v, reportCurrency, { compact: true, decimals: 1 });
  const heroRef = useRef<HTMLElement>(null);
  const loading = projectionLoading(isLoading, settingsQuery.isPending);
  const failed = loadFailed || settingsFailed;
  const projectedText = band ? money(band.projected) : '';
  const fit = useFitText(heroRef, projectedText);

  const leading = <NavTextButton label={t('tabs.overview')} onClick={back} chevron />;
  const title = tc('nav.projection');
  const horizonSegment = (
    <Segment
      className="mb-3 w-full [&>button]:min-h-11"
      label={tr('projection.horizon')}
      value={String(years)}
      options={PROJECTION_HORIZONS.map((h) => ({
        value: String(h),
        label: tr('projection.horizon', { count: h }),
      }))}
      onChange={(next) => setYears(Number(next))}
    />
  );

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
        {horizonSegment}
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
  const ratio = band.today !== 0 ? band.delta / Math.abs(band.today) : null;

  return (
    <Screen title={title} leading={leading}>
      {horizonSegment}
      <ScaledConversionNote
        quality={runs.mid.fxQuality}
        currency={reportCurrency}
        className="mx-0.5 mb-3.5"
      />
      <section
        ref={heroRef}
        aria-label={tr('projection.hero.label', { count: years })}
        className="mb-3.5 rounded-r4 border border-line bg-[linear-gradient(180deg,var(--paper),var(--paper-2))] px-4 pb-3 pt-4 shadow-e1"
      >
        <div className="text-m-sub text-ink-3">{tr('projection.hero.label', { count: years })}</div>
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
              {tr('projection.prompt.title', { count: years })}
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
              axisLabels={horizonAxisLabels(new Date().getUTCFullYear(), years, tc('charts.today'))}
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
        {save.isError && (
          <p className="mx-1 mb-2 text-m-sub text-loss">{t('projection.saveFailed')}</p>
        )}
      </div>

      <StatRow
        stats={[
          {
            label: t('statWide.deposits'),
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
      {rows.length > 0 && (
        <>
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
                          {...rateRange(p.rate, key)}
                          disabled={usable.rateDisabled}
                          onChange={(rate) => change(key, { field: 'rate', value: rate })}
                          edit={{
                            text: amountInputText(p.rate, fmt.locale),
                            unit: '%',
                            parse: (text) => typedRate(text, fmt.locale),
                            label: t('projection.typeValue'),
                          }}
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
                              edit={
                                slider
                                  ? {
                                      text: amountInputText(
                                        Math.round(slider.start.value * 100) / 100,
                                        fmt.locale
                                      ),
                                      unit: fieldUnitLabel(
                                        slider.start.currency,
                                        currencyCode,
                                        fmt.locale
                                      ),
                                      parse: (text) => typedContribution(text, fmt.locale),
                                      label: t('projection.typeValue'),
                                    }
                                  : undefined
                              }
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

/** How long a slider rests before its value is saved. */
const SAVE_DELAY_MS = 600;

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
