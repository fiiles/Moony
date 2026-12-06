import { describe, expect, it } from 'vitest';
import {
  IMPORT_BALANCE_CLOSING_KEY,
  IMPORT_BALANCE_HISTORY_KEY,
  readBalanceChoice,
  rememberBalanceChoice,
} from './import-balance-choice';

const memory = () => {
  const data = new Map<string, string>();
  return {
    getItem: (key: string) => data.get(key) ?? null,
    setItem: (key: string, value: string) => void data.set(key, value),
    data,
  };
};

describe('remembered balance choice', () => {
  it('reads nothing on a fresh device', () => {
    expect(readBalanceChoice(memory())).toEqual({ closing: null, history: null });
  });

  it('writes and reads back each checkbox on its own', () => {
    const storage = memory();
    rememberBalanceChoice({ closing: false }, storage);
    expect(readBalanceChoice(storage)).toEqual({ closing: false, history: null });
    rememberBalanceChoice({ history: true }, storage);
    expect(readBalanceChoice(storage)).toEqual({ closing: false, history: true });
    expect(storage.data.get(IMPORT_BALANCE_HISTORY_KEY)).toBe('1');
  });

  it('treats an unknown stored value as not remembered and survives a missing storage', () => {
    const storage = memory();
    storage.setItem(IMPORT_BALANCE_CLOSING_KEY, 'yes');
    expect(readBalanceChoice(storage).closing).toBeNull();
    expect(readBalanceChoice(null)).toEqual({ closing: null, history: null });
    expect(() => rememberBalanceChoice({ closing: true }, null)).not.toThrow();
  });
});
