import { describe, expect, it } from 'vitest';
import { greetingNameToShow, greetingNameWrite } from './greeting-name';

const known = { statusKnown: true, profileExists: true };

describe('greetingNameToShow', () => {
  it('greets by the remembered name once the profile state is known', () => {
    expect(greetingNameToShow('Marek', known)).toBe('Marek');
  });
  it('stays neutral until the backend has reported the profile state', () => {
    expect(greetingNameToShow('Marek', { statusKnown: false, profileExists: true })).toBeNull();
  });
  it('stays neutral when there is no profile', () => {
    expect(greetingNameToShow('Marek', { statusKnown: true, profileExists: false })).toBeNull();
  });
  it('stays neutral for nothing or a blank name', () => {
    expect(greetingNameToShow(null, known)).toBeNull();
    expect(greetingNameToShow('   ', known)).toBeNull();
  });
});

describe('greetingNameWrite', () => {
  it('sets the trimmed name of a profile that has one', () => {
    expect(greetingNameWrite(' Marek ')).toEqual({ action: 'set', name: 'Marek' });
  });
  it('clears the stored name for a profile without one', () => {
    expect(greetingNameWrite('')).toEqual({ action: 'clear' });
    expect(greetingNameWrite(null)).toEqual({ action: 'clear' });
    expect(greetingNameWrite(undefined)).toEqual({ action: 'clear' });
  });
});
