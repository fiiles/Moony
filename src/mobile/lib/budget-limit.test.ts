import { describe, expect, it } from 'vitest';
import type { BudgetGoal } from '@shared/schema';
import { limitAmountText, limitDefaults, limitFormState, limitSaveLabel } from './budget-limit';

describe('limitFormState', () => {
  it('asks for an amount when the field is empty', () => {
    const state = limitFormState({ amountText: '', from: '2026-10', until: '' });
    expect(state.errors.amount).toBe('required');
    expect(state.amount).toBeNull();
    expect(state.valid).toBe(false);
  });

  it('rejects text that is not a number', () => {
    const state = limitFormState({ amountText: 'abc', from: '2026-10', until: '' });
    expect(state.errors.amount).toBe('invalid');
    expect(state.valid).toBe(false);
  });

  it('rejects zero: a limit has to be greater than nothing', () => {
    const state = limitFormState({ amountText: '0', from: '2026-10', until: '' });
    expect(state.errors.amount).toBe('positive');
    expect(state.valid).toBe(false);
  });

  it('reads a grouped amount and leaves the end open', () => {
    const state = limitFormState({ amountText: '3 000', from: '2026-10', until: '' });
    expect(state.amount).toBe(3000);
    expect(state.from).toBe(Date.UTC(2026, 9, 1) / 1000);
    expect(state.until).toBeNull();
    expect(state.errors).toEqual({});
    expect(state.valid).toBe(true);
  });

  it('reads the comma the system keypad types', () => {
    expect(limitFormState({ amountText: '1 250,5', from: '2026-10', until: '' }).amount).toBe(
      1250.5
    );
  });

  it('refuses an end before the start', () => {
    const state = limitFormState({ amountText: '3000', from: '2026-10', until: '2026-09' });
    expect(state.errors.until).toBe('beforeStart');
    expect(state.until).toBe(Date.UTC(2026, 8, 1) / 1000);
    expect(state.valid).toBe(false);
  });

  it('accepts an end in the same month as the start', () => {
    const state = limitFormState({ amountText: '3000', from: '2026-10', until: '2026-10' });
    expect(state.errors.until).toBeUndefined();
    expect(state.valid).toBe(true);
  });

  it('asks for the start month when it is empty', () => {
    const state = limitFormState({ amountText: '3000', from: '', until: '' });
    expect(state.errors.from).toBe('required');
    expect(state.from).toBeNull();
    expect(state.valid).toBe(false);
  });

  it('calls an end that is no month invalid', () => {
    const state = limitFormState({ amountText: '3000', from: '2026-10', until: '2026-13' });
    expect(state.errors.until).toBe('invalid');
    expect(state.until).toBeNull();
    expect(state.valid).toBe(false);
  });

  it('does not compare an end with a start that is missing', () => {
    const state = limitFormState({ amountText: '3000', from: '', until: '2026-09' });
    expect(state.errors).toEqual({ from: 'required' });
  });
});

describe('limitSaveLabel', () => {
  it('confirms the overwrite on the second tap, whether adding or editing', () => {
    expect(limitSaveLabel(2, true, false)).toBe('overwrite');
    expect(limitSaveLabel(2, true, true)).toBe('overwrite');
  });

  it('says save while editing and add while adding', () => {
    expect(limitSaveLabel(2, false, true)).toBe('save');
    expect(limitSaveLabel(0, true, true)).toBe('save');
    expect(limitSaveLabel(0, true, false)).toBe('add');
    expect(limitSaveLabel(0, false, false)).toBe('add');
  });
});

describe('limitAmountText', () => {
  it('writes a stored amount as a person would type it', () => {
    expect(limitAmountText('8000.00')).toBe('8000');
    expect(limitAmountText('1250.50')).toBe('1250.5');
    expect(limitAmountText('99.99')).toBe('99.99');
    expect(limitAmountText('8000')).toBe('8000');
    expect(limitAmountText('100')).toBe('100');
  });

  it('leaves anything that is not a plain decimal as it is', () => {
    expect(limitAmountText('1e-7')).toBe('1e-7');
    expect(limitAmountText('')).toBe('');
  });
});

const OCT = Date.UTC(2026, 9, 1) / 1000;
const NOV = Date.UTC(2026, 10, 1) / 1000;
const JAN = Date.UTC(2027, 0, 1) / 1000;
const MAR = Date.UTC(2026, 2, 1) / 1000;

function goal(versions: BudgetGoal['versions']): BudgetGoal {
  return {
    id: 'goal',
    categoryId: 'cat_groceries',
    timeframe: 'monthly',
    amount: '8000.00',
    currency: 'CZK',
    createdAt: 0,
    updatedAt: 0,
    effectiveMonth: MAR,
    versions,
  };
}

describe('limitDefaults', () => {
  it('opens an addition empty, from this month, without an end', () => {
    expect(limitDefaults(null, undefined, OCT)).toEqual({
      amountText: '',
      from: '2026-10',
      until: '',
    });
  });

  it('starts an addition at the month the report shows', () => {
    expect(limitDefaults(null, NOV, OCT).from).toBe('2026-11');
  });

  it('opens an edit on the limit in effect this month, an open end staying open', () => {
    const limit = goal([{ effectiveMonth: MAR, amount: '8000.00', currency: 'CZK' }]);
    expect(limitDefaults(limit, undefined, OCT)).toEqual({
      amountText: '8000',
      from: '2026-10',
      until: '',
    });
  });

  it('keeps the end of the edited interval', () => {
    const limit = goal([
      { effectiveMonth: MAR, amount: '8000.00', currency: 'CZK' },
      { effectiveMonth: JAN, amount: '9000.50', currency: 'CZK' },
    ]);
    expect(limitDefaults(limit, undefined, OCT)).toEqual({
      amountText: '8000',
      from: '2026-10',
      until: '2026-12',
    });
    // The interval the report's month falls in, in its own amount
    expect(limitDefaults(limit, JAN, OCT)).toEqual({
      amountText: '9000.5',
      from: '2027-01',
      until: '',
    });
  });

  it('writes the stored limit with the locale decimal separator', () => {
    const limit = goal([{ effectiveMonth: MAR, amount: '1250.50', currency: 'CZK' }]);
    expect(limitDefaults(limit, undefined, OCT, 'cs').amountText).toBe('1250,5');
  });
});
