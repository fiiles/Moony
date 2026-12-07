import { describe, expect, it } from 'vitest';
import { undoDescriptionSentences } from './undo-description';

const base = {
  description: 'Delete 3?',
  promoted: 'One stays booked.',
  balances: 'Balances go too.',
  irreversible: 'This cannot be undone.',
  linkedCount: 3,
};

describe('undoDescriptionSentences', () => {
  it('puts the balance sentence before the irreversibility one', () => {
    expect(undoDescriptionSentences(base)).toBe(
      'Delete 3? One stays booked. Balances go too. This cannot be undone.'
    );
  });
  it('leaves out the absent sentences', () => {
    expect(undoDescriptionSentences({ ...base, promoted: null, balances: null })).toBe(
      'Delete 3? This cannot be undone.'
    );
  });
  it('does not claim irreversibility when no transaction is deleted', () => {
    expect(undoDescriptionSentences({ ...base, linkedCount: 0, promoted: null })).toBe(
      'Delete 3? Balances go too.'
    );
  });
});
