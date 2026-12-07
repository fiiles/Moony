import { describe, expect, it } from 'vitest';
import type { MenuPreferences } from '@shared/schema';
import {
  ALL_AREAS,
  anyAreaOn,
  areasFromPreferences,
  canHidePreference,
  canSwitchArea,
  onlyOneAreaOn,
  preferencesWithAreas,
} from './tracked-areas';

const allTrue: Required<MenuPreferences> = {
  bankAccounts: true,
  loans: true,
  insurance: true,
  investments: true,
  bonds: true,
  crypto: true,
  otherAssets: true,
  realEstate: true,
};

describe('areasFromPreferences', () => {
  it('has everything on without preferences', () => {
    expect(areasFromPreferences(null)).toEqual(ALL_AREAS);
    expect(areasFromPreferences(undefined)).toEqual(ALL_AREAS);
  });
  it('keeps accounts on for a stored profile without the flag', () => {
    const older: MenuPreferences = {
      loans: true,
      insurance: true,
      investments: true,
      bonds: true,
      realEstate: true,
    };
    expect(areasFromPreferences(older).accounts).toBe(true);
  });
  it('reads accounts off from the flag', () => {
    expect(areasFromPreferences({ ...allTrue, bankAccounts: false }).accounts).toBe(false);
  });
  it('keeps investments on while any of its flags is on', () => {
    expect(areasFromPreferences({ ...allTrue, investments: false, bonds: false }).investments).toBe(
      true
    );
    expect(
      areasFromPreferences({ ...allTrue, investments: false, bonds: false, crypto: false })
        .investments
    ).toBe(false);
  });
  it('keeps liabilities on while loans or insurance is on', () => {
    expect(areasFromPreferences({ ...allTrue, loans: false }).liabilities).toBe(true);
    expect(areasFromPreferences({ ...allTrue, loans: false, insurance: false }).liabilities).toBe(
      false
    );
  });
});

describe('preferencesWithAreas', () => {
  it('writes each area to its flags and keeps otherAssets', () => {
    expect(
      preferencesWithAreas(
        { ...allTrue, otherAssets: false },
        { accounts: false, investments: false, realEstate: true, liabilities: false }
      )
    ).toEqual({
      ...allTrue,
      bankAccounts: false,
      investments: false,
      bonds: false,
      crypto: false,
      loans: false,
      insurance: false,
      otherAssets: false,
    });
  });
  it('defaults otherAssets to on without current preferences', () => {
    expect(preferencesWithAreas(null, ALL_AREAS)).toEqual(allTrue);
  });
  it('lets a new profile follow the investments area for otherAssets', () => {
    const off = { ...ALL_AREAS, investments: false };
    expect(preferencesWithAreas(null, off).otherAssets).toBe(false);
    expect(preferencesWithAreas(undefined, off).otherAssets).toBe(false);
    // Stored preferences keep their own value
    expect(preferencesWithAreas({ ...allTrue, otherAssets: true }, off).otherAssets).toBe(true);
  });
});

describe('the last area stays on', () => {
  const onlyInvestments = {
    accounts: false,
    investments: true,
    realEstate: false,
    liabilities: false,
  };
  it('knows when an area is on', () => {
    expect(anyAreaOn(onlyInvestments)).toBe(true);
    expect(anyAreaOn({ ...onlyInvestments, investments: false })).toBe(false);
  });
  it('knows when exactly one area is left', () => {
    expect(onlyOneAreaOn(onlyInvestments)).toBe(true);
    expect(onlyOneAreaOn({ ...onlyInvestments, accounts: true })).toBe(false);
    expect(onlyOneAreaOn(ALL_AREAS)).toBe(false);
  });
  it('refuses to switch the last area off, allows everything else', () => {
    expect(canSwitchArea(onlyInvestments, 'investments', false)).toBe(false);
    expect(canSwitchArea(onlyInvestments, 'accounts', true)).toBe(true);
    expect(canSwitchArea(ALL_AREAS, 'accounts', false)).toBe(true);
  });
  it('refuses to hide the last menu flag of the last area', () => {
    const prefs = {
      ...allTrue,
      bankAccounts: false,
      realEstate: false,
      loans: false,
      insurance: false,
      bonds: false,
      crypto: false,
    };
    expect(canHidePreference(prefs, 'investments')).toBe(false);
    expect(canHidePreference(prefs, 'otherAssets')).toBe(true);
    expect(canHidePreference(allTrue, 'bankAccounts')).toBe(true);
  });
  it('treats a missing bankAccounts flag as on and handles missing preferences', () => {
    const older: MenuPreferences = {
      loans: false,
      insurance: false,
      investments: false,
      bonds: false,
      crypto: false,
      realEstate: false,
    };
    expect(canHidePreference(older, 'bankAccounts')).toBe(false);
    expect(canHidePreference(older, 'otherAssets')).toBe(true);
    expect(canHidePreference(null, 'bankAccounts')).toBe(true);
    expect(canHidePreference(undefined, 'investments')).toBe(true);
  });
});
