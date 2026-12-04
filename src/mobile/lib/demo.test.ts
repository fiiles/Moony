import { describe, expect, it } from 'vitest';
import { SETTINGS_SECTIONS } from '@/mobile/shell/routes';
import { DEMO_LOCKED_SECTIONS, isDemoLockedSection } from './demo';

describe('isDemoLockedSection', () => {
  it('locks what needs a real profile (ADR 0037 gates + notifications)', () => {
    expect(DEMO_LOCKED_SECTIONS).toEqual(['security', 'sync', 'backup', 'notifications']);
    for (const section of DEMO_LOCKED_SECTIONS) expect(isDemoLockedSection(section)).toBe(true);
  });

  it('leaves every other section working', () => {
    const open = SETTINGS_SECTIONS.filter((s) => !DEMO_LOCKED_SECTIONS.includes(s));
    expect(open.length).toBeGreaterThan(0);
    for (const section of open) expect(isDemoLockedSection(section)).toBe(false);
  });
});
