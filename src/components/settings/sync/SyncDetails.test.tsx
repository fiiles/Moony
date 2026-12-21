import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it, vi } from 'vitest';
import { SyncDetails } from './SyncDetails';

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

describe('SyncDetails', () => {
  it('renders nothing without texts', () => {
    expect(renderToStaticMarkup(<SyncDetails texts={[]} />)).toBe('');
  });

  it('shows the texts only after the toggle is opened', () => {
    const closed = renderToStaticMarkup(<SyncDetails texts={texts} />);
    expect(closed).toContain('details.toggle|');
    expect(closed).toContain('aria-expanded="false"');
    expect(closed).not.toContain('status.problem.quarantined');
    const open = renderToStaticMarkup(<SyncDetails texts={texts} defaultOpen />);
    expect(open).toContain('aria-expanded="true"');
    expect(open).toContain('status.problem.quarantined|');
  });

  it('formats a date value', () => {
    const open = renderToStaticMarkup(<SyncDetails texts={texts} defaultOpen />);
    expect(open).toContain('details.heldUntil|on 2027-01-15');
    expect(open).not.toContain('1800000000');
  });

  it('holds no button but its own toggle', () => {
    const open = renderToStaticMarkup(<SyncDetails texts={texts} defaultOpen />);
    expect(open.match(/<button/g)).toHaveLength(1);
  });
});
