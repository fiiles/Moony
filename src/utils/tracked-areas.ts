import type { MenuPreferences } from '@shared/schema';

/** The four areas a person tracks (spec 2026-12-06 D2); any can be switched off, never all. */
export interface TrackedAreas {
  accounts: boolean;
  investments: boolean;
  realEstate: boolean;
  liabilities: boolean;
}

export const ALL_AREAS: TrackedAreas = {
  accounts: true,
  investments: true,
  realEstate: true,
  liabilities: true,
};

/**
 * The areas from the stored menu preferences. An area is on while any of its flags is on
 * (investments: investments, bonds, crypto; liabilities: loans, insurance); a missing
 * `bankAccounts` or `crypto` is on; no preferences means everything is tracked.
 */
export function areasFromPreferences(prefs: MenuPreferences | null | undefined): TrackedAreas {
  if (!prefs) return { ...ALL_AREAS };
  return {
    accounts: prefs.bankAccounts ?? true,
    investments: prefs.investments || prefs.bonds || (prefs.crypto ?? true),
    realEstate: prefs.realEstate,
    liabilities: prefs.loans || prefs.insurance,
  };
}

/**
 * The menu preferences for the chosen areas. `otherAssets` is not an area: stored preferences keep
 * their value, a new profile (none stored) takes it from Investice, whose card covers other assets.
 */
export function preferencesWithAreas(
  current: MenuPreferences | null | undefined,
  areas: TrackedAreas
): MenuPreferences {
  return {
    bankAccounts: areas.accounts,
    investments: areas.investments,
    bonds: areas.investments,
    crypto: areas.investments,
    otherAssets: current ? (current.otherAssets ?? true) : areas.investments,
    realEstate: areas.realEstate,
    loans: areas.liabilities,
    insurance: areas.liabilities,
  };
}

export function anyAreaOn(areas: TrackedAreas): boolean {
  return areas.accounts || areas.investments || areas.realEstate || areas.liabilities;
}

/** Exactly one area is on: the one that stays (the wizard says so under the cards). */
export function onlyOneAreaOn(areas: TrackedAreas): boolean {
  return Object.values(areas).filter(Boolean).length === 1;
}

/** Whether `area` may become `on`: switching off is refused for the last area that is on. */
export function canSwitchArea(areas: TrackedAreas, area: keyof TrackedAreas, on: boolean): boolean {
  return on || anyAreaOn({ ...areas, [area]: false });
}

/** Settings → menu visibility: hiding `key` is refused when it would leave no area on. */
export function canHidePreference(
  prefs: MenuPreferences | null | undefined,
  key: keyof MenuPreferences
): boolean {
  const current = prefs ?? preferencesWithAreas(null, ALL_AREAS);
  return anyAreaOn(areasFromPreferences({ ...current, [key]: false }));
}
