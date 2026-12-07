import { describe, expect, it } from 'vitest';
import { clearFirstItemRetry, offerFirstItemRetry, peekFirstItemRetry } from './first-item-retry';

describe('first item retry', () => {
  it('keeps the failed item until the Overview has taken it', () => {
    const draft = { kind: 'property', name: 'Byt', value: '100', currency: 'CZK' } as const;
    expect(peekFirstItemRetry()).toBeNull();
    offerFirstItemRetry(draft);
    expect(peekFirstItemRetry()).toEqual(draft);
    expect(peekFirstItemRetry()).toEqual(draft);
    clearFirstItemRetry();
    expect(peekFirstItemRetry()).toBeNull();
  });
});
