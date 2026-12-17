import { describe, expect, it } from 'vitest';
import type { SpaceTaker } from '@shared/schema';
import { phoneTakerPath } from './storage-paths';

const taker = (kind: SpaceTaker['kind'], ownerId: string): SpaceTaker => ({
  id: 'x',
  kind,
  name: null,
  date: 0,
  bytes: 1,
  photos: 0,
  ownerId,
  ownerName: '',
});

describe('phoneTakerPath', () => {
  it('opens the property or the policy, where the phone deletes them', () => {
    expect(phoneTakerPath(taker('photos', 're-1'))).toBe('/wealth/real-estate/re-1');
    expect(phoneTakerPath(taker('realEstateDocument', 're-1'))).toBe('/wealth/real-estate/re-1');
    expect(phoneTakerPath(taker('insuranceDocument', 'pol-1'))).toBe('/finance/policies/pol-1');
  });

  it('keeps a hostile id inside one path segment', () => {
    expect(phoneTakerPath(taker('photos', 're/1?#'))).toBe('/wealth/real-estate/re%2F1%3F%23');
    expect(phoneTakerPath(taker('insuranceDocument', 're/1?#'))).toBe(
      '/finance/policies/re%2F1%3F%23'
    );
  });
});
