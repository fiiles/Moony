import { describe, expect, it } from 'vitest';
import {
  amountFromText,
  amountToText,
  firstRunSteps,
  mayStartWrites,
  nextTailStep,
  stepIndex,
  wizardSurface,
} from './first-run';

const all = { biometryAvailable: true, canBackup: true };

describe('firstRunSteps', () => {
  it('runs the desktop order, then biometrics and the backup', () => {
    expect(firstRunSteps(all)).toEqual([
      'areas',
      'firstItem',
      'account',
      'recovery',
      'biometrics',
      'backup',
    ]);
  });
  it('ends a join after biometrics', () => {
    expect(firstRunSteps({ ...all, path: 'join' })).toEqual([
      'account',
      'recovery',
      'connect',
      'biometrics',
    ]);
  });
  it('asks the areas and the first item after a declined join', () => {
    expect(firstRunSteps({ ...all, path: 'declined' })).toEqual([
      'account',
      'recovery',
      'connect',
      'areas',
      'firstItem',
      'biometrics',
      'backup',
    ]);
  });
  it('leaves out biometrics without biometry, and the backup where none can be made without sync', () => {
    expect(firstRunSteps({ biometryAvailable: false, canBackup: false })).toEqual([
      'areas',
      'firstItem',
      'account',
      'recovery',
    ]);
    expect(
      firstRunSteps({ biometryAvailable: false, canBackup: false, syncFeature: true })
    ).toContain('backup');
  });
});

describe('nextTailStep', () => {
  const steps = firstRunSteps(all);
  it('starts the tail after the core run and walks it', () => {
    expect(nextTailStep(steps, null)).toBe('biometrics');
    expect(nextTailStep(steps, 'biometrics')).toBe('backup');
    expect(nextTailStep(steps, 'backup')).toBeNull();
  });
  it('moves on from a step the list no longer has', () => {
    expect(nextTailStep(firstRunSteps({ ...all, biometryAvailable: false }), 'biometrics')).toBe(
      'backup'
    );
  });
  it('ends at once when the list has no tail', () => {
    expect(nextTailStep(firstRunSteps({ biometryAvailable: false, canBackup: false }), null)).toBe(
      null
    );
  });
});

describe('stepIndex', () => {
  it('counts the shown list', () => {
    expect(stepIndex(firstRunSteps(all), 'account')).toEqual({ index: 3, total: 6 });
  });
});

describe('amountFromText', () => {
  it("turns what the keypad typed into the draft's dot-decimal text", () => {
    expect(amountFromText('95 300,50', false)).toBe('95300.50');
    expect(amountFromText('12,5', false)).toBe('12.5');
    expect(amountFromText('  ', false)).toBe('');
  });
  it('signs an overdrawn balance with the toggle', () => {
    expect(amountFromText('1500', true)).toBe('-1500');
    expect(amountFromText('-1500', false)).toBe('-1500');
    expect(amountFromText('0', true)).toBe('0');
  });
  it('keeps text that is not a number, so validation names it', () => {
    expect(amountFromText('abc', false)).toBe('abc');
    expect(amountFromText('abc', true)).toBe('abc');
  });
});

describe('amountToText', () => {
  it("shows a draft value as the field's own text, in the UI language", () => {
    expect(amountToText('1234.5', 'cs', true)).toEqual({ text: '1234,5', negative: false });
    expect(amountToText('', 'cs', true)).toEqual({ text: '', negative: false });
  });
  it('splits the sign off for a field with the toggle, keeps it in the text without', () => {
    expect(amountToText('-1500', 'en', true)).toEqual({ text: '1500', negative: true });
    expect(amountToText('-5', 'en', false)).toEqual({ text: '-5', negative: false });
  });
  it('gives unreadable text back as typed', () => {
    expect(amountToText('abc', 'en', true)).toEqual({ text: 'abc', negative: false });
  });
  it('round-trips through amountFromText', () => {
    for (const value of ['0.5', '-20.25', '1000', 'x1']) {
      const { text, negative } = amountToText(value, 'cs', true);
      expect(amountFromText(text, negative)).toBe(value);
    }
  });
});

describe('mayStartWrites', () => {
  it('starts the due writes only while the app is unlocked', () => {
    expect(mayStartWrites('due', 'unlocked')).toBe(true);
    expect(mayStartWrites('due', 'locked')).toBe(false);
    expect(mayStartWrites('due', 'needs_setup')).toBe(false);
  });
  it('starts nothing that is not due', () => {
    for (const writes of ['waiting', 'running', 'done'] as const)
      expect(mayStartWrites(writes, 'unlocked')).toBe(false);
  });
});

describe('wizardSurface', () => {
  it('shows the wizard while it is active, whatever the app does before a profile exists', () => {
    expect(
      wizardSurface({ wizardActive: true, appStatus: 'needs_setup', profileExists: false })
    ).toBe('wizard');
    expect(wizardSurface({ wizardActive: true, appStatus: 'unlocked', profileExists: true })).toBe(
      'wizard'
    );
  });
  it('shows the unlock form over a wizard whose profile exists once the app is locked', () => {
    expect(wizardSurface({ wizardActive: true, appStatus: 'locked', profileExists: true })).toBe(
      'unlock'
    );
  });
  it('never asks for an unlock where no profile exists, or no wizard is up', () => {
    expect(wizardSurface({ wizardActive: true, appStatus: 'locked', profileExists: false })).toBe(
      'wizard'
    );
    expect(wizardSurface({ wizardActive: false, appStatus: 'locked', profileExists: true })).toBe(
      'none'
    );
  });
});
