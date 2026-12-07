import { describe, expect, it } from 'vitest';
import {
  CLASS_COLOR,
  WEALTH_CARD_ORDER,
  maturityDots,
  maturityYears,
  realEstateCardHref,
  leavesRealEstatePage,
  realEstateOwnShare,
  loansReading,
  allPropertiesExcluded,
  shownWealthCards,
  wealthBarSegments,
  wealthCard,
  type WealthCardInput,
} from './wealth-cards';

const DAY = 86_400;
const at = (iso: string) => Date.parse(`${iso}T00:00:00Z`) / 1000;
const TODAY = at('2026-12-06');
const zero = { investments: 0, crypto: 0, bonds: 0, otherAssets: 0, realEstate: 0, savings: 0 };
const no = {
  investments: false,
  crypto: false,
  bonds: false,
  otherAssets: false,
  realEstate: false,
  savings: false,
};
const labels = {
  investments: 'Akcie',
  crypto: 'Krypto',
  bonds: 'Dluhopisy',
  otherAssets: 'Ostatní aktiva',
  realEstate: 'Nemovitosti',
  savings: 'Hotovost',
};

describe('card order and colours', () => {
  it("keeps today's order and gives every class its own colour", () => {
    expect(WEALTH_CARD_ORDER).toEqual([
      'investments',
      'crypto',
      'bonds',
      'otherAssets',
      'realEstate',
      'savings',
    ]);
    expect(new Set(Object.values(CLASS_COLOR)).size).toBe(6);
    expect(CLASS_COLOR.crypto).toBe('var(--s2-tint)');
    expect(CLASS_COLOR.bonds).toBe('var(--s4-tint)');
  });
});

describe('wealthBarSegments', () => {
  it('gives every class with a known positive value a segment, largest first, never folded', () => {
    const values = {
      investments: 101880,
      crypto: 9640,
      bonds: 6000,
      otherAssets: 14200,
      realEstate: 318000,
      savings: 21380,
    };
    const segs = wealthBarSegments(values, no, labels);
    expect(segs.map((s) => s.key)).toEqual([
      'realEstate',
      'investments',
      'savings',
      'otherAssets',
      'crypto',
      'bonds',
    ]);
    expect(segs.reduce((sum, s) => sum + s.percent, 0)).toBe(100);
    expect(segs[0]).toMatchObject({ label: 'Nemovitosti', color: 'var(--s1)' });
  });

  it('leaves out an unknown or empty class', () => {
    const segs = wealthBarSegments(
      { ...zero, investments: 10, crypto: 5 },
      { ...no, crypto: true },
      labels
    );
    expect(segs.map((s) => s.key)).toEqual(['investments']);
  });
});

describe('maturityDots and maturityYears', () => {
  it('places the maturities ahead on an axis from today to the last one', () => {
    const dots = maturityDots([at('2027-06-15'), at('2029-06-15'), at('2025-01-01')], TODAY);
    expect(dots).toHaveLength(2);
    expect(dots[1]).toBe(1);
    expect(dots[0]).toBeCloseTo((at('2027-06-15') - TODAY) / (at('2029-06-15') - TODAY), 6);
  });

  it('puts a single maturity at the end and leaves out past ones', () => {
    expect(maturityDots([at('2028-01-01')], TODAY)).toEqual([1]);
    expect(maturityDots([at('2026-01-01')], TODAY)).toEqual([]);
  });

  it('lists up to three years and gives more as a range', () => {
    expect(maturityYears([at('2029-06-15'), at('2027-06-15'), at('2027-12-01')], TODAY)).toEqual({
      kind: 'list',
      years: [2027, 2029],
    });
    expect(
      maturityYears(
        ['2027', '2028', '2030', '2035'].map((y) => at(`${y}-03-01`)),
        TODAY
      )
    ).toEqual({ kind: 'range', from: 2027, to: 2035 });
    expect(maturityYears([TODAY - DAY], TODAY)).toBeNull();
  });
});

describe('realEstateOwnShare', () => {
  const convert = (amount: number, currency: string) =>
    currency === 'EUR' ? amount : currency === 'CZK' ? amount / 25 : null;
  const flat = { marketPrice: '318000', marketPriceCurrency: 'EUR', personal: true };

  it('is the value less the linked loans, over the value', () => {
    expect(
      realEstateOwnShare(
        [{ ...flat, loans: [{ outstandingBalance: '152640', currency: 'EUR' }] }],
        false,
        convert
      )
    ).toBeCloseTo(0.52, 6);
  });

  it('counts an unmortgaged property in the value and converts each amount', () => {
    const share = realEstateOwnShare(
      [
        {
          ...flat,
          marketPrice: '100000',
          loans: [{ outstandingBalance: '1250000', currency: 'CZK' }],
        },
        { ...flat, marketPrice: '100000', loans: [] },
      ],
      false,
      convert
    );
    expect(share).toBeCloseTo(0.75, 6);
  });

  it('has no share without a linked loan, without a rate, or for an excluded residence', () => {
    expect(realEstateOwnShare([{ ...flat, loans: [] }], false, convert)).toBeNull();
    expect(
      realEstateOwnShare(
        [{ ...flat, loans: [{ outstandingBalance: '1', currency: 'USD' }] }],
        false,
        convert
      )
    ).toBeNull();
    expect(
      realEstateOwnShare(
        [{ ...flat, loans: [{ outstandingBalance: '1', currency: 'EUR' }] }],
        true,
        convert
      )
    ).toBeNull();
  });

  it('never goes under 0 or over 1', () => {
    expect(
      realEstateOwnShare(
        [{ ...flat, loans: [{ outstandingBalance: '400000', currency: 'EUR' }] }],
        false,
        convert
      )
    ).toBe(0);
  });
});

describe('wealthCard', () => {
  const base: WealthCardInput = {
    cls: 'investments',
    state: 'valued',
    trend: [],
    maturities: [],
    names: '',
    ownShare: null,
    todaySec: TODAY,
  };
  const year = [
    { t: TODAY - 365 * DAY, value: 100 },
    { t: TODAY, value: 121 },
  ];

  it('gives stocks and crypto the year as a sparkline and its change as the caption', () => {
    const card = wealthCard({ ...base, trend: year });
    expect(card.graphic).toEqual({ kind: 'spark', points: year });
    expect(card.caption).toMatchObject({ kind: 'change', change: { delta: 21 } });
    expect(wealthCard({ ...base, cls: 'crypto', trend: year }).graphic.kind).toBe('spark');
  });

  it('shows the name and number only under two days of history', () => {
    expect(wealthCard({ ...base, trend: [year[1]] })).toEqual({
      graphic: { kind: 'none' },
      caption: null,
    });
  });

  it('gives bonds their maturities, other assets their names, real estate its share', () => {
    const bonds = wealthCard({
      ...base,
      cls: 'bonds',
      maturities: [at('2027-06-15'), at('2029-06-15')],
    });
    expect(bonds.graphic.kind).toBe('maturities');
    expect(bonds.caption).toEqual({
      kind: 'maturity',
      years: { kind: 'list', years: [2027, 2029] },
    });
    expect(wealthCard({ ...base, cls: 'otherAssets', names: 'zlato, hodinky' })).toEqual({
      graphic: { kind: 'none' },
      caption: { kind: 'names', text: 'zlato, hodinky' },
    });
    expect(wealthCard({ ...base, cls: 'realEstate', ownShare: 0.52 })).toEqual({
      graphic: { kind: 'share', ratio: 0.52 },
      caption: { kind: 'share', ratio: 0.52 },
    });
  });

  it('falls back to the name and number when a graphic has nothing to show', () => {
    const none = { graphic: { kind: 'none' }, caption: null };
    expect(wealthCard({ ...base, cls: 'bonds' })).toEqual(none);
    expect(wealthCard({ ...base, cls: 'realEstate' })).toEqual(none);
    expect(wealthCard({ ...base, cls: 'otherAssets' })).toEqual(none);
    expect(wealthCard({ ...base, cls: 'savings', trend: year })).toEqual(none);
    expect(wealthCard({ ...base, state: 'unknown', trend: year })).toEqual(none);
  });

  it('says "nothing yet" on an empty class', () => {
    expect(wealthCard({ ...base, state: 'empty' })).toEqual({
      graphic: { kind: 'none' },
      caption: { kind: 'empty' },
    });
  });
});

describe('the share while the loans are read', () => {
  const base: WealthCardInput = {
    cls: 'realEstate',
    state: 'valued',
    trend: [],
    maturities: [],
    names: '',
    ownShare: 0.52,
    todaySec: TODAY,
  };
  const none = { graphic: { kind: 'none' }, caption: null };

  it('is read when every loan query answered (or there is none)', () => {
    expect(loansReading([])).toBe('loaded');
    expect(
      loansReading([
        { hasData: true, isError: false },
        { hasData: true, isError: false },
      ])
    ).toBe('loaded');
    // a failed refetch behind an earlier answer still counts as read
    expect(loansReading([{ hasData: true, isError: true }])).toBe('loaded');
  });

  it('is pending while one query has not answered, failed when one failed', () => {
    expect(
      loansReading([
        { hasData: true, isError: false },
        { hasData: false, isError: false },
      ])
    ).toBe('pending');
    expect(
      loansReading([
        { hasData: true, isError: false },
        { hasData: false, isError: true },
      ])
    ).toBe('failed');
    expect(
      loansReading([
        { hasData: false, isError: false },
        { hasData: false, isError: true },
      ])
    ).toBe('failed');
  });

  it('draws no bar and no share caption unless every loan was read', () => {
    expect(wealthCard({ ...base, loans: 'loaded' }).graphic).toEqual({
      kind: 'share',
      ratio: 0.52,
    });
    expect(wealthCard({ ...base, loans: 'pending' })).toEqual(none);
    expect(wealthCard({ ...base, loans: 'failed' })).toEqual(none);
  });

  it('says "outside net worth" when every property is an excluded residence', () => {
    expect(wealthCard({ ...base, ownShare: null, allExcluded: true })).toEqual({
      graphic: { kind: 'none' },
      caption: { kind: 'excluded' },
    });
    expect(allPropertiesExcluded([{ personal: true }], true)).toBe(true);
    expect(allPropertiesExcluded([{ personal: true }, { personal: false }], true)).toBe(false);
    expect(allPropertiesExcluded([{ personal: true }], false)).toBe(false);
    expect(allPropertiesExcluded([], true)).toBe(false);
  });
});

describe('realEstateCardHref', () => {
  it('opens the one property, else the class page', () => {
    expect(realEstateCardHref(['p1'])).toBe('/wealth/real-estate/p1');
    expect(realEstateCardHref(['p1', 'p2'])).toBe('/wealth/real-estate');
    expect(realEstateCardHref([])).toBe('/wealth/real-estate');
  });
});

describe('shownWealthCards', () => {
  const all = {
    visible: ['investments', 'crypto', 'bonds', 'otherAssets'] as const,
    realEstateOn: true,
    hasProperty: true,
    propertiesFailed: false,
    propertiesLoading: false,
    realEstateValue: 0,
    realEstateUnknown: false,
    accountsOn: true,
  };

  it('shows the six cards in the app order, not by value', () => {
    expect(shownWealthCards(all)).toEqual([...WEALTH_CARD_ORDER]);
  });

  it('leaves out the investment classes the preference hides', () => {
    expect(shownWealthCards({ ...all, visible: ['investments', 'bonds'] })).toEqual([
      'investments',
      'bonds',
      'realEstate',
      'savings',
    ]);
  });

  it('leaves out Nemovitosti with its preference off, or with nothing in it', () => {
    expect(shownWealthCards({ ...all, realEstateOn: false })).not.toContain('realEstate');
    expect(shownWealthCards({ ...all, hasProperty: false })).not.toContain('realEstate');
  });

  it('keeps Nemovitosti for a value or an unknown one while the list is read', () => {
    expect(shownWealthCards({ ...all, hasProperty: false, realEstateValue: 5 })).toContain(
      'realEstate'
    );
    expect(shownWealthCards({ ...all, hasProperty: false, realEstateUnknown: true })).toContain(
      'realEstate'
    );
  });

  it('shows nothing when every class is hidden or untracked', () => {
    expect(
      shownWealthCards({
        ...all,
        visible: [],
        realEstateOn: false,
        accountsOn: false,
      })
    ).toEqual([]);
    expect(
      shownWealthCards({
        ...all,
        visible: [],
        hasProperty: false,
        accountsOn: false,
      })
    ).toEqual([]);
  });

  it('keeps Nemovitosti while the properties are being read', () => {
    expect(shownWealthCards({ ...all, hasProperty: false, propertiesLoading: true })).toContain(
      'realEstate'
    );
  });

  it('keeps Nemovitosti when the properties could not be read', () => {
    expect(shownWealthCards({ ...all, hasProperty: false, propertiesFailed: true })).toContain(
      'realEstate'
    );
  });

  it('leaves out Hotovost with the accounts area off', () => {
    expect(shownWealthCards({ ...all, accountsOn: false })).not.toContain('savings');
  });
});

describe('leavesRealEstatePage', () => {
  it('leaves only once the list has loaded and is empty', () => {
    expect(leavesRealEstatePage(false, false, 0)).toBe(true);
    expect(leavesRealEstatePage(true, false, 0)).toBe(false);
    expect(leavesRealEstatePage(false, false, 2)).toBe(false);
    // A failed read is not "no property": the page stays with its error
    expect(leavesRealEstatePage(false, true, 0)).toBe(false);
  });
});
