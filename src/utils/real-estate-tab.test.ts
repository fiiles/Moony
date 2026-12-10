import { describe, expect, it } from 'vitest';
import { REAL_ESTATE_TABS, realEstateTabFromSearch } from './real-estate-tab';

describe('realEstateTabFromSearch', () => {
  it('opens the tab a link names', () => {
    expect(realEstateTabFromSearch('tab=gallery')).toBe('gallery');
    expect(realEstateTabFromSearch('?tab=documents')).toBe('documents');
    expect(realEstateTabFromSearch('?tab=notes')).toBe('notes');
  });

  it('lists every tab of the detail page', () => {
    expect([...REAL_ESTATE_TABS]).toEqual([
      'financials',
      'costs',
      'history',
      'gallery',
      'documents',
      'notes',
    ]);
  });

  it('falls back to the first tab for anything else', () => {
    expect(REAL_ESTATE_TABS[0]).toBe('financials');
    for (const search of ['', 'tab=', 'tab=photos', 'other=gallery', 'tab=GALLERY']) {
      expect(realEstateTabFromSearch(search), search).toBe('financials');
    }
  });
});
