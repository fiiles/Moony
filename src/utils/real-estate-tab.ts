/** The tabs of the desktop property detail, the first the default (`RealEstateDetail`). */
export const REAL_ESTATE_TABS = [
  'financials',
  'costs',
  'history',
  'gallery',
  'documents',
  'notes',
] as const;

export type RealEstateTab = (typeof REAL_ESTATE_TABS)[number];

/** The tab a link names (`?tab=gallery`, from "Co zabírá místo"), else the first. */
export function realEstateTabFromSearch(search: string): RealEstateTab {
  const tab = new URLSearchParams(search).get('tab') ?? '';
  return (REAL_ESTATE_TABS as readonly string[]).includes(tab)
    ? (tab as RealEstateTab)
    : 'financials';
}
