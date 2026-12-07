import { describe, expect, it } from 'vitest';
import type { PortfolioProjection, ProjectionSettings } from '@shared/schema';
import { toProjectionPoint } from './projection-assumptions';
import { resolveClassParams } from './projection-classes';
import {
  EMPTY_DRAFT,
  contributionRange,
  contributionScale,
  contributionSlider,
  draftAfterChange,
  resolveOpenClass,
  saveOutcome,
  paramsOfShownRuns,
  pointerMoved,
  projectionScreen,
  undoStillPress,
  showsEmpty,
  settleAfterSave,
  EMPTY_TRACK,
  endInteraction,
  slidersUsable,
  trackQueued,
  type ProjectionDraft,
  contributionStart,
  controlClasses,
  draftChanged,
  initialOpenClass,
  niceStep,
  overlaySettings,
  promptClass,
  rateRange,
  showsPrompt,
  sliderRow,
  stepDecimals,
  type Convert,
} from './projection-controls';

/** 25 CZK, 4.3 PLN and 1.1 USD per EUR; nothing for KWD. */
const PER_EUR: Record<string, number> = { EUR: 1, CZK: 25, PLN: 4.3, USD: 1.1 };
const convert: Convert = (amount, from, to) =>
  PER_EUR[from] && PER_EUR[to] ? (amount / PER_EUR[from]) * PER_EUR[to] : null;

const row = (
  assetType: ProjectionSettings['assetType'],
  patch: Partial<ProjectionSettings> = {}
): ProjectionSettings => ({
  id: '',
  assetType,
  yearlyGrowthRate: '',
  monthlyContribution: '0',
  contributionCurrency: 'EUR',
  enabled: true,
  ...patch,
});
/** A flat expected run: today's assets for `assets`, the same at the end, `contributions` set. */
function projection(contributions: number, endGrowth = 0, assets = 48500): PortfolioProjection {
  const point = (v: number) => ({
    date: 0,
    totalAssets: assets.toFixed(2),
    totalLiabilities: '0.00',
    netWorth: v.toFixed(2),
    savings: assets.toFixed(2),
    investments: '0.00',
    crypto: '0.00',
    bonds: '0.00',
    realEstate: '0.00',
    otherAssets: '0.00',
    loans: '0.00',
  });
  return {
    currency: 'EUR',
    fxQuality: { missingCurrencies: [], missingCount: 0, estimated: false },
    horizonYears: 10,
    viewType: 'yearly',
    timeline: [point(assets), point(assets + endGrowth)],
    projectedNetWorth: (assets + endGrowth).toFixed(2),
    totalContributions: contributions.toFixed(2),
    totalGrowth: '0.00',
    calculatedDefaults: { savingsRate: 0, bondsRate: 0 },
  };
}
const derived = { savingsRate: 1.25, bondsRate: 0 };
const zeroPoint = toProjectionPoint({
  date: 0,
  totalAssets: '0',
  totalLiabilities: '0',
  netWorth: '0',
  savings: '0',
  investments: '0',
  crypto: '0',
  bonds: '0',
  realEstate: '0',
  otherAssets: '0',
  loans: '0',
});

describe('rateRange', () => {
  it('is 0–12 % in half points', () => {
    expect(rateRange(7)).toEqual({ min: 0, max: 12, step: 0.5 });
    expect(rateRange(1.25)).toEqual({ min: 0, max: 12, step: 0.5 });
  });
  it('widens to hold a rate outside it', () => {
    expect(rateRange(-10)).toEqual({ min: -10, max: 12, step: 0.5 });
    expect(rateRange(20.2)).toEqual({ min: 0, max: 20.5, step: 0.5 });
  });
});

describe('niceStep', () => {
  it('rounds to 1, 2 or 5 times a power of ten', () => {
    expect([486, 22, 3200, 86, 230, 20, 8000, 1].map(niceStep)).toEqual([
      500, 20, 5000, 100, 200, 20, 10000, 1,
    ]);
  });
});

describe('contributionScale', () => {
  it('matches the prototype in CZK', () => {
    expect(contributionScale('CZK', convert)).toEqual({
      currency: 'CZK',
      step: 500,
      max: 30000,
      prompt: [2000, 5000, 10000],
    });
  });
  it('scales to the currency', () => {
    expect(contributionScale('EUR', convert)).toMatchObject({
      step: 20,
      max: 1200,
      prompt: [80, 200, 400],
    });
    expect(contributionScale('PLN', convert)).toMatchObject({
      step: 100,
      prompt: [400, 1000, 2000],
    });
  });
  it('is null without a rate', () => {
    expect(contributionScale('KWD', convert)).toBeNull();
  });
});

describe('contributionRange', () => {
  it('widens to hold a larger amount', () => {
    const czk = contributionScale('CZK', convert)!;
    expect(contributionRange(czk, 5000)).toEqual({ min: 0, max: 30000, step: 500 });
    expect(contributionRange(czk, 41200)).toEqual({ min: 0, max: 41500, step: 500 });
  });
});

describe('contributionStart', () => {
  const params = resolveClassParams(
    [
      row('investments', { monthlyContribution: '200', contributionCurrency: 'EUR' }),
      row('crypto', { monthlyContribution: '30', contributionCurrency: 'KWD' }),
    ],
    derived
  );
  it('shows a stored amount in the report currency', () => {
    expect(contributionStart(params[1], 'CZK', convert)).toEqual({ value: 5000, currency: 'CZK' });
  });
  it('keeps an amount it cannot convert in its own currency', () => {
    expect(contributionStart(params[2], 'CZK', convert)).toEqual({ value: 30, currency: 'KWD' });
  });
  it('starts at 0 in the report currency when nothing is stored', () => {
    expect(contributionStart(params[0], 'CZK', convert)).toEqual({ value: 0, currency: 'CZK' });
  });
});

describe('controlClasses and initialOpenClass', () => {
  const params = resolveClassParams(
    [row('crypto', { monthlyContribution: '50' }), row('bonds', { enabled: false })],
    derived
  );
  const today = { ...zeroPoint, savings: 48500, investments: 39823, bonds: 1000 };

  it('lists the active classes that hold something or receive a contribution', () => {
    expect(controlClasses(params, today, null).map((p) => p.cls.key)).toEqual([
      'savings',
      'investments',
      'crypto',
    ]);
  });
  it('keeps the open class listed', () => {
    expect(controlClasses(params, today, 'other_assets').map((p) => p.cls.key)).toEqual([
      'savings',
      'investments',
      'crypto',
      'other_assets',
    ]);
  });
  it('opens stocks first, else the first row, else nothing', () => {
    expect(initialOpenClass(controlClasses(params, today, null))).toBe('investments');
    expect(initialOpenClass(controlClasses(params, { ...zeroPoint, savings: 100 }, null))).toBe(
      'savings'
    );
    expect(initialOpenClass([])).toBeNull();
  });
});

describe('promptClass', () => {
  it('names the bank accounts while they are in the projection', () => {
    expect(promptClass(resolveClassParams([], derived))).toBe('savings');
  });
  it('falls back to the first active class that takes a contribution', () => {
    const params = resolveClassParams(
      [row('savings', { enabled: false }), row('investments', { enabled: false })],
      derived
    );
    expect(promptClass(params)).toBe('crypto');
  });
  it('is null when no class can take one', () => {
    const off = (['savings', 'investments', 'crypto', 'bonds', 'other_assets'] as const).map((k) =>
      row(k, { enabled: false })
    );
    expect(promptClass(resolveClassParams(off, derived))).toBeNull();
  });
});

describe('showsPrompt', () => {
  const flat = projection(0);
  const base = { mid: flat, fromDraft: false, draftFailed: false, target: 'savings' as const };
  it('shows for a flat result of stored values with a class to receive the amount', () => {
    expect(showsPrompt(base)).toBe(true);
  });
  it('waits for a result and for a class to receive the amount', () => {
    expect(showsPrompt({ ...base, mid: undefined })).toBe(false);
    expect(showsPrompt({ ...base, target: null })).toBe(false);
  });
  it('gives way to the chart while the shown runs come from unsaved values, or failed', () => {
    expect(showsPrompt({ ...base, fromDraft: true })).toBe(false);
    expect(showsPrompt({ ...base, draftFailed: true })).toBe(false);
  });
  it('is off once something grows, is contributed, or the profile is empty', () => {
    expect(showsPrompt({ ...base, mid: projection(1000) })).toBe(false);
    expect(showsPrompt({ ...base, mid: projection(0, 0, 0) })).toBe(false);
  });
});

describe('showsEmpty and projectionScreen', () => {
  const empty = projection(0, 0, 0);
  const base = {
    isLoading: false,
    loadFailed: false,
    fromDraft: false,
    draftFailed: false,
    target: 'savings' as const,
  };

  it('shows the empty state for stored empty results only', () => {
    expect(showsEmpty({ mid: empty, fromDraft: false })).toBe(true);
    expect(showsEmpty({ mid: empty, fromDraft: true })).toBe(false);
  });
  it('picks loading, empty, prompt or chart', () => {
    expect(projectionScreen({ ...base, isLoading: true, mid: empty })).toBe('loading');
    expect(projectionScreen({ ...base, mid: undefined, loadFailed: true })).toBe('error');
    expect(projectionScreen({ ...base, mid: undefined, loadFailed: true, isLoading: true })).toBe(
      'loading'
    );
    expect(projectionScreen({ ...base, mid: undefined })).toBe('loading');
    expect(projectionScreen({ ...base, mid: empty })).toBe('empty');
    expect(projectionScreen({ ...base, mid: projection(0) })).toBe('prompt');
    expect(projectionScreen({ ...base, mid: projection(1000) })).toBe('chart');
  });
  it('says it cannot calculate when the latest stored fetch failed, even with stale data', () => {
    expect(projectionScreen({ ...base, mid: projection(1000), loadFailed: true })).toBe('error');
  });
  it('a failed draft run is not the error state (the chart stays, the panel notes it)', () => {
    expect(projectionScreen({ ...base, mid: projection(1000), draftFailed: true })).toBe('chart');
  });
  it('keeps the chart while a draft run comes back empty (a contribution dragged through 0)', () => {
    // Stored: a contribution and nothing else, so the chart; the draft run is empty
    expect(projectionScreen({ ...base, mid: projection(500, 0, 0) })).toBe('chart');
    expect(projectionScreen({ ...base, mid: empty, fromDraft: true })).toBe('chart');
  });
});

describe('paramsOfShownRuns', () => {
  const stored = [row('investments', { yearlyGrowthRate: '7' })];
  const draft = [row('investments', { yearlyGrowthRate: '2' })];
  const rateOf = (params: ReturnType<typeof paramsOfShownRuns>) =>
    params.find((p) => p.cls.key === 'investments')?.rate;

  it('reads the rows the shown draft result was calculated with', () => {
    expect(rateOf(paramsOfShownRuns(stored, draft, derived))).toBe(2);
  });
  it('reads the stored rows for the stored runs (no shown draft)', () => {
    expect(rateOf(paramsOfShownRuns(stored, [], derived))).toBe(7);
  });
});

describe('undoStillPress and pointerMoved', () => {
  const before = row('crypto', { yearlyGrowthRate: '5' });
  const jitter = row('crypto', { yearlyGrowthRate: '6' });
  const other = row('savings', { yearlyGrowthRate: '2' });
  const now = draftChanged(draftChanged(EMPTY_DRAFT, other), jitter);
  const track = { queued: 1, settled: 1 };

  it('puts the class back to its row at pointer-down, or drops it, and leaves the others', () => {
    const press = { before, settledAtDown: 1 };
    expect(undoStillPress(now, 'crypto', press, track).rows).toEqual([other, before]);
    expect(
      undoStillPress(now, 'crypto', { before: undefined, settledAtDown: 1 }, track).rows
    ).toEqual([other]);
    expect(undoStillPress(now, 'crypto', press, track).generation).toBe(now.generation);
  });
  it('does not bring back a row a save outcome settled during the press', () => {
    const landedOrFailed = { queued: 1, settled: 2 };
    const press = { before, settledAtDown: 1 };
    expect(undoStillPress(now, 'crypto', press, landedOrFailed).rows).toEqual([other]);
  });
  it('calls under 3 px a click', () => {
    expect(pointerMoved(1, 1)).toBe(false);
    expect(pointerMoved(0, 2.9)).toBe(false);
    expect(pointerMoved(3, 0)).toBe(true);
    expect(pointerMoved(-2, 2.5)).toBe(true);
  });
});

describe('contributionScale prompt amounts', () => {
  it('offers round amounts per currency scale', () => {
    expect(contributionScale('CZK', convert)?.prompt).toEqual([2000, 5000, 10000]);
    expect(contributionScale('EUR', convert)?.prompt).toEqual([80, 200, 400]);
    expect(contributionScale('USD', convert)?.prompt).toEqual([80, 200, 400]);
    const perEur = (_: number, __: string, to: string) => (to === 'JPY' ? 3200 : null);
    expect(contributionScale('JPY', perEur)?.prompt).toEqual([20000, 50000, 100000]);
  });
  it('is null, so no amounts, without a rate', () => {
    expect(contributionScale('KWD', convert)).toBeNull();
  });
});

describe('overlaySettings', () => {
  it('replaces the stored row of a class and adds a new one', () => {
    const stored = [
      row('savings', { monthlyContribution: '10' }),
      row('investments', { yearlyGrowthRate: '7' }),
    ];
    const result = overlaySettings(stored, [
      row('investments', { yearlyGrowthRate: '9' }),
      row('crypto', { monthlyContribution: '5' }),
    ]);
    expect(result.map((r) => [r.assetType, r.yearlyGrowthRate, r.monthlyContribution])).toEqual([
      ['savings', '', '10'],
      ['investments', '9', '0'],
      ['crypto', '', '5'],
    ]);
  });
});

describe('sliderRow', () => {
  it('stores an explicit rate and keeps the stored contribution as it is', () => {
    const current = row('savings', { monthlyContribution: '123.45', contributionCurrency: 'USD' });
    expect(sliderRow(current, 'savings', { field: 'rate', value: 2.5 }, 'CZK')).toEqual({
      ...current,
      yearlyGrowthRate: '2.5',
    });
  });
  it('stores a moved contribution in the slider’s currency and keeps a derived rate derived', () => {
    const current = row('savings', { monthlyContribution: '123.45', contributionCurrency: 'USD' });
    expect(
      sliderRow(current, 'savings', { field: 'contribution', value: 5000, currency: 'CZK' }, 'CZK')
    ).toEqual({
      ...current,
      monthlyContribution: '5000',
      contributionCurrency: 'CZK',
    });
  });
  it('starts a class without a stored row from the defaults', () => {
    expect(sliderRow(undefined, 'crypto', { field: 'rate', value: 12 }, 'CZK')).toEqual({
      id: '',
      assetType: 'crypto',
      yearlyGrowthRate: '12',
      monthlyContribution: '0',
      contributionCurrency: 'CZK',
      enabled: true,
    });
  });
});

describe('sliderRow enabled switch', () => {
  it('switches a class off or on and leaves everything else as stored', () => {
    const current = row('crypto', { yearlyGrowthRate: '7', monthlyContribution: '50' });
    expect(sliderRow(current, 'crypto', { field: 'enabled', value: false }, 'CZK')).toEqual({
      ...current,
      enabled: false,
    });
  });
  it('starts a class without a stored row from the defaults, switched off', () => {
    expect(sliderRow(undefined, 'bonds', { field: 'enabled', value: false }, 'EUR')).toEqual({
      id: '',
      assetType: 'bonds',
      yearlyGrowthRate: '',
      monthlyContribution: '0',
      contributionCurrency: 'EUR',
      enabled: false,
    });
  });
});

describe('draftChanged', () => {
  it('collects one row per class and counts every change', () => {
    const one = draftChanged(EMPTY_DRAFT, row('savings', { monthlyContribution: '500' }));
    const two = draftChanged(one, row('savings', { monthlyContribution: '1000' }));
    expect(two.rows).toEqual([row('savings', { monthlyContribution: '1000' })]);
    expect(two.generation).toBe(2);
  });
});

describe('sliderRow wire values', () => {
  it('stores money and rates without an exponent or a float tail', () => {
    const at = (value: number) =>
      sliderRow(undefined, 'savings', { field: 'contribution', value, currency: 'EUR' }, 'EUR');
    expect(at(0.1 + 0.2).monthlyContribution).toBe('0.3');
    expect(at(1234.5).monthlyContribution).toBe('1234.5');
    expect(at(60 * 0.1).monthlyContribution).toBe('6');
    expect(at(1e-9).monthlyContribution).toBe('0');
    expect(at(-5).monthlyContribution).toBe('0');
    const rate = sliderRow(undefined, 'savings', { field: 'rate', value: 7 * 0.15 }, 'EUR');
    expect(rate.yearlyGrowthRate).toBe('1.05');
  });
});

describe('draftAfterChange', () => {
  const stored = [row('crypto', { yearlyGrowthRate: '9' })];

  it('turns a change into the class row over the stored one and counts it', () => {
    const next = draftAfterChange(
      stored,
      EMPTY_DRAFT,
      'crypto',
      { field: 'rate', value: 4 },
      'EUR'
    );
    expect(next.rows).toEqual([row('crypto', { yearlyGrowthRate: '4' })]);
    expect(next.generation).toBe(1);
  });
  it('builds on the unsaved row of the same class, so one field keeps the other', () => {
    const first = draftAfterChange(
      stored,
      EMPTY_DRAFT,
      'crypto',
      { field: 'contribution', value: 50, currency: 'EUR' },
      'EUR'
    );
    const second = draftAfterChange(stored, first, 'crypto', { field: 'rate', value: 4 }, 'EUR');
    expect(second.rows).toEqual([
      row('crypto', { yearlyGrowthRate: '4', monthlyContribution: '50' }),
    ]);
  });
  it('keeps the other classes’ rows', () => {
    const first = draftAfterChange(
      stored,
      EMPTY_DRAFT,
      'savings',
      { field: 'rate', value: 2 },
      'EUR'
    );
    const second = draftAfterChange(stored, first, 'crypto', { field: 'rate', value: 4 }, 'EUR');
    expect(second.rows.map((r) => r.assetType).sort()).toEqual(['crypto', 'savings']);
  });
});

describe('contributionSlider', () => {
  const p = resolveClassParams(
    [row('savings', { monthlyContribution: '4000', contributionCurrency: 'CZK' })],
    derived
  )[0];

  it('starts in the report currency on its scale', () => {
    const slider = contributionSlider(p, 'CZK', convert);
    expect(slider?.start).toEqual({ value: 4000, currency: 'CZK' });
    expect(slider?.range).toEqual({ min: 0, max: 30000, step: 500 });
  });
  it('is null when the scale has no rate', () => {
    const kwd = resolveClassParams(
      [row('savings', { monthlyContribution: '40', contributionCurrency: 'KWD' })],
      derived
    )[0];
    expect(contributionSlider(kwd, 'CZK', convert)).toBeNull();
    // A rate-less report currency keeps the stored amount in its own currency, on that scale
    expect(contributionSlider(p, 'KWD', convert)?.start.currency).toBe('CZK');
  });
});

describe('resolveOpenClass', () => {
  const params = resolveClassParams([], derived);
  const today = { ...zeroPoint, savings: 100, investments: 100 };

  it('opens stocks until the person chooses, and honours closing all', () => {
    expect(resolveOpenClass(undefined, params, today)).toBe('investments');
    expect(resolveOpenClass(null, params, today)).toBeNull();
    expect(resolveOpenClass('savings', params, today)).toBe('savings');
  });
});

const saveOf = (draft: ProjectionDraft) => ({ rows: draft.rows, generation: draft.generation });

describe('saveOutcome', () => {
  const one = draftChanged(EMPTY_DRAFT, row('savings'));
  const queuedOne = trackQueued(EMPTY_TRACK, one.generation);

  it('removes what the save carried and shows the mark when the newest save landed', () => {
    const out = saveOutcome(one, queuedOne, saveOf(one), 'saved');
    expect(out.draft.rows).toEqual([]);
    expect(out.track.settled).toBe(one.generation);
    expect(out).toMatchObject({ showSaved: true, notifyFailure: false });
  });
  it('rolls back and tells the person when the newest save failed', () => {
    const out = saveOutcome(one, queuedOne, saveOf(one), 'failed');
    expect(out.draft.rows).toEqual([]);
    expect(out.draft.generation).toBe(one.generation);
    expect(out).toMatchObject({ showSaved: false, notifyFailure: true });
  });
  it('leaves the draft alone while a newer save is queued, whichever way the older one ended', () => {
    const newer = draftChanged(one, row('crypto'));
    const track = trackQueued(queuedOne, newer.generation);
    for (const result of ['saved', 'failed'] as const) {
      const out = saveOutcome(newer, track, saveOf(one), result);
      expect(out.draft).toBe(newer);
      expect(out.track).toBe(track);
      expect(out).toMatchObject({ showSaved: false, notifyFailure: false });
    }
  });
  it('keeps rows that differ from what the save carried', () => {
    const moved = draftChanged(one, row('savings', { yearlyGrowthRate: '3' }));
    const other = draftChanged(moved, row('crypto', { yearlyGrowthRate: '4' }));
    const out = saveOutcome(other, queuedOne, saveOf(one), 'saved');
    expect(out.draft.rows.map((r) => r.assetType).sort()).toEqual(['crypto', 'savings']);
  });
});

describe('draftAfterChange is idempotent', () => {
  it('does not count the same change twice', () => {
    const change = { field: 'rate', value: 4 } as const;
    const once = draftAfterChange([], EMPTY_DRAFT, 'crypto', change, 'EUR');
    expect(draftAfterChange([], once, 'crypto', change, 'EUR')).toBe(once);
  });
});

describe('slidersUsable', () => {
  it('is false for a switched-off class only', () => {
    const all = resolveClassParams([row('crypto', { enabled: false })], derived);
    const byKey = (k: string) => all.find((p) => p.cls.key === k)!;
    expect(slidersUsable(byKey('crypto'))).toBe(false);
    expect(slidersUsable(byKey('savings'))).toBe(true);
  });
});

/** The page's bookkeeping folded over events, as the page wires it (two classes). */
function walk() {
  let draft = EMPTY_DRAFT;
  let track = EMPTY_TRACK;
  let pointerDown = false;
  const stored = [
    row('crypto', { yearlyGrowthRate: '9' }),
    row('investments', { yearlyGrowthRate: '7' }),
  ];
  const queue: { rows: ProjectionSettings[]; generation: number }[] = [];
  const messages: string[] = [];
  const state = () => ({
    rows: Object.fromEntries(draft.rows.map((r) => [r.assetType, r.yearlyGrowthRate])),
    queued: queue.map((q) => q.generation),
    messages: messages.slice(),
  });
  const send = (d: ProjectionDraft) => {
    track = trackQueued(track, d.generation);
    queue.push(saveOf(d));
  };
  const at = (generation: number) => queue.find((q) => q.generation === generation)!;
  const change = (key: 'crypto' | 'investments', value: number) => {
    draft = draftAfterChange(stored, draft, key, { field: 'rate', value }, 'EUR');
  };
  return {
    down: () => {
      pointerDown = true;
    },
    move: (key: 'crypto' | 'investments', value: number) => {
      change(key, value);
      return state();
    },
    commit: (key: 'crypto' | 'investments', value: number) => {
      change(key, value);
      send(draft);
      return state();
    },
    /** Pointer up (or blur) on a slider. */
    end: (kind: 'pointer' | 'blur' = 'pointer') => {
      if (kind === 'pointer') pointerDown = false;
      const end = endInteraction(draft, track, stored, pointerDown);
      if (end.action === 'clear') draft = end.draft;
      if (end.action === 'commit') send(end.draft);
      return { ...state(), action: end.action };
    },
    land: (generation: number, result: 'saved' | 'failed') => {
      const { outcome: out, end } = settleAfterSave(
        draft,
        track,
        at(generation),
        result,
        stored,
        pointerDown
      );
      draft = out.draft;
      track = out.track;
      if (end.action === 'clear') draft = end.draft;
      if (end.action === 'commit') send(end.draft);
      if (out.notifyFailure) messages.push('failed');
      if (out.showSaved) messages.push('saved');
      return state();
    },
  };
}

describe('the walks that leave a draft without a commit', () => {
  it('drag away and back to the start, release: the draft goes and nothing is saved', () => {
    const w = walk();
    w.down();
    expect(w.move('crypto', 6).rows).toEqual({ crypto: '6' });
    expect(w.move('crypto', 9).rows).toEqual({ crypto: '9' });
    const end = w.end();
    expect(end.action).toBe('clear');
    expect(end.rows).toEqual({});
    expect(end.queued).toEqual([]);
    expect(end.messages).toEqual([]);
  });

  it('drag, release, drag again and end at the same value, then the first save fails', () => {
    const w = walk();
    w.down();
    w.move('crypto', 6);
    w.commit('crypto', 6);
    w.end();
    w.down();
    w.move('crypto', 7);
    w.move('crypto', 6);
    expect(w.end().action).toBe('none');
    const failed = w.land(1, 'failed');
    expect(failed.rows).toEqual({});
    expect(failed.messages).toEqual(['failed']);
  });

  it('the same walk with the first save landing leaves no draft and shows the mark', () => {
    const w = walk();
    w.move('crypto', 6);
    w.commit('crypto', 6);
    w.end();
    w.down();
    w.move('crypto', 7);
    w.move('crypto', 6);
    w.end();
    const landed = w.land(1, 'saved');
    expect(landed.rows).toEqual({});
    expect(landed.messages).toEqual(['saved']);
  });

  it('an end that finds an unsent change saves it as it stands', () => {
    const w = walk();
    w.move('crypto', 6);
    w.commit('crypto', 6);
    w.end();
    w.land(1, 'saved');
    w.down();
    w.move('crypto', 7);
    const end = w.end();
    expect(end.action).toBe('commit');
    expect(end.queued).toEqual([1, 2]);
    expect(w.land(2, 'failed').rows).toEqual({});
  });

  it('a key step or a pick that commits without a drag saves once and the end does nothing', () => {
    const w = walk();
    const stepped = w.commit('crypto', 9.5);
    expect(stepped.queued).toEqual([1]);
    expect(w.end('blur').action).toBe('none');
    expect(w.land(1, 'saved').rows).toEqual({});
  });
});

describe('an interaction end ignored while a save was pending', () => {
  const pendingWalk = () => {
    const w = walk();
    w.move('crypto', 6);
    w.commit('crypto', 6);
    w.end();
    // B dragged away and back, released while save 1 is in flight: no Radix commit
    w.down();
    w.move('investments', 8);
    w.move('investments', 7);
    expect(w.end().action).toBe('none');
    return w;
  };

  it('is settled when the save lands: the draft is empty, nothing queued, no message but the mark', () => {
    const w = pendingWalk();
    const landed = w.land(1, 'saved');
    expect(landed.rows).toEqual({});
    expect(landed.queued).toEqual([1]);
    expect(landed.messages).toEqual(['saved']);
  });
  it('is settled when the save fails: A rolled back with a message, the draft empty', () => {
    const w = pendingWalk();
    const failed = w.land(1, 'failed');
    expect(failed.rows).toEqual({});
    expect(failed.queued).toEqual([1]);
    expect(failed.messages).toEqual(['failed']);
  });
  it('a new value released meanwhile commits through the release and is not touched', () => {
    const w = walk();
    w.commit('crypto', 6);
    w.end();
    w.down();
    w.move('investments', 8);
    w.commit('investments', 8);
    w.end();
    expect(w.land(1, 'saved').queued).toEqual([1, 2]);
  });
});

describe('a save landing while another class is mid-drag', () => {
  /** Release A (save 1 in flight), grab B and drag. */
  const walkToMidDrag = () => {
    const w = walk();
    w.down();
    w.move('crypto', 6);
    w.commit('crypto', 6);
    w.end();
    w.down();
    w.move('investments', 8);
    return w;
  };

  it('keeps B’s dragged value and removes A, nothing queued; B’s release commits B', () => {
    const w = walkToMidDrag();
    expect(w.end('blur').action).toBe('none'); // A's thumb blurs while B's pointer is down
    const landed = w.land(1, 'saved');
    expect(landed.rows).toEqual({ investments: '8' });
    expect(landed.queued).toEqual([1]);
    expect(landed.messages).toEqual(['saved']);
    expect(w.end('blur').action).toBe('none'); // still B's pointer
    const released = w.end();
    expect(released.action).toBe('commit');
    expect(released.queued).toEqual([1, 2]);
    expect(w.land(2, 'saved').rows).toEqual({});
  });

  it('holding still and releasing commits B although Radix fires no commit', () => {
    const w = walkToMidDrag();
    w.land(1, 'saved');
    expect(w.end().action).toBe('commit');
  });

  it('with the first save failing: A rolls back with a message, B stays and is committed', () => {
    const w = walkToMidDrag();
    const failed = w.land(1, 'failed');
    expect(failed.rows).toEqual({ investments: '8' });
    expect(failed.messages).toEqual(['failed']);
    const released = w.end();
    expect(released.action).toBe('commit');
    expect(released.queued).toEqual([1, 2]);
  });

  it('the same class moved again during its own save keeps the newer value', () => {
    const w = walk();
    w.move('crypto', 6);
    w.commit('crypto', 6);
    w.end();
    w.down();
    w.move('crypto', 7);
    const landed = w.land(1, 'saved');
    expect(landed.rows).toEqual({ crypto: '7' });
    expect(landed.messages).toEqual([]);
    expect(w.end().action).toBe('commit');
  });
});

describe('stepDecimals', () => {
  it('shows cents only for a fractional step', () => {
    expect(stepDecimals(500)).toBe(0);
    expect(stepDecimals(1)).toBe(0);
    expect(stepDecimals(0.5)).toBe(2);
    expect(stepDecimals(0.2)).toBe(2);
  });
});
