import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it, vi } from 'vitest';
import { SyncDetailsRow } from './SyncDetailsRow';

vi.mock('react-i18next', () => ({
  useTranslation: () => ({
    t: (key: string, values?: Record<string, string>) =>
      `${key}|${Object.values(values ?? {}).join('|')}`,
  }),
}));
vi.mock('@/lib/use-format', () => ({
  useFormat: () => ({ date: (value: Date) => `on ${value.toISOString().slice(0, 10)}` }),
}));
vi.mock('@/hooks/use-device-sync', () => ({ useHeldGaps: () => ({ data: undefined }) }));

const texts = [
  { key: 'status.problem.quarantined' },
  { key: 'details.heldUntil', values: { date: 1_800_000_000 }, dates: ['date'] },
];

describe('SyncDetailsRow', () => {
  it('renders nothing without texts', () => {
    expect(renderToStaticMarkup(<SyncDetailsRow texts={[]} />)).toBe('');
  });

  it('shows the texts only after the row is opened', () => {
    const closed = renderToStaticMarkup(<SyncDetailsRow texts={texts} />);
    expect(closed).toContain('details.toggle|');
    expect(closed).toContain('aria-expanded="false"');
    expect(closed).not.toContain('status.problem.quarantined');
    const open = renderToStaticMarkup(<SyncDetailsRow texts={texts} defaultOpen />);
    expect(open).toContain('aria-expanded="true"');
    expect(open).toContain('status.problem.quarantined|');
  });

  it('formats a date value', () => {
    const open = renderToStaticMarkup(<SyncDetailsRow texts={texts} defaultOpen />);
    expect(open).toContain('details.heldUntil|on 2027-01-15');
    expect(open).not.toContain('1800000000');
  });

  it('is a full-width target at least 44 pt high, and holds no other button', () => {
    const open = renderToStaticMarkup(<SyncDetailsRow texts={texts} defaultOpen />);
    const buttons = open.match(/<button[^>]*>/g) ?? [];
    expect(buttons).toHaveLength(1);
    // 44 pt = Tailwind's `min-h-11`
    expect(buttons[0]).toContain('min-h-11');
    expect(buttons[0]).toContain('w-full');
  });
});
