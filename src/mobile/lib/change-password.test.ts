import { describe, expect, it } from 'vitest';
import { canConfirmChange } from './change-password';

describe('canConfirmChange', () => {
  it('waits for the key to be marked as saved', () => {
    expect(canConfirmChange({ keySaved: false, confirming: false })).toBe(false);
  });

  it('takes one tap only: not again while the change is running', () => {
    expect(canConfirmChange({ keySaved: true, confirming: true })).toBe(false);
    expect(canConfirmChange({ keySaved: false, confirming: true })).toBe(false);
  });

  it('changes the password once the key is marked as saved', () => {
    expect(canConfirmChange({ keySaved: true, confirming: false })).toBe(true);
  });
});
