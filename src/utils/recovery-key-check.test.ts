import { describe, expect, it } from 'vitest';
import { recoveryKeyFileContents, recoveryKeyGroups } from './recovery-key-check';

const KEY = 'ABCD-EFGH-JKLM-NPQR-STUV-WXYZ';

describe('recoveryKeyGroups', () => {
  it('splits on dashes and whitespace and uppercases', () => {
    expect(recoveryKeyGroups(KEY)).toEqual(['ABCD', 'EFGH', 'JKLM', 'NPQR', 'STUV', 'WXYZ']);
    expect(recoveryKeyGroups('abcd efgh')).toEqual(['ABCD', 'EFGH']);
  });

  it('tolerates spaces and newlines as separators', () => {
    expect(recoveryKeyGroups(' ABCD EFGH\nJKLM-NPQR STUV WXYZ ')).toHaveLength(6);
  });
});

describe('recoveryKeyFileContents', () => {
  it('contains the key and the note', () => {
    const text = recoveryKeyFileContents(KEY, { title: 'Moony recovery key', note: 'Keep safe.' });
    expect(text).toContain(KEY);
    expect(text.startsWith('Moony recovery key')).toBe(true);
    expect(text).toContain('Keep safe.');
  });
});
