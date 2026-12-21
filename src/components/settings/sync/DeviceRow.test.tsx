import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it, vi } from 'vitest';
import type { SyncDevice } from '@shared/schema';
import { DeviceRow } from './DeviceRow';

vi.mock('react-i18next', () => ({
  useTranslation: () => ({
    t: (key: string, values?: Record<string, string | number>) =>
      `${key}|${Object.values(values ?? {}).join('|')}`,
  }),
}));
vi.mock('@/lib/use-format', () => ({
  useFormat: () => ({
    date: (value: Date) => `D${value.getTime() / 1000}`,
    dateTime: (seconds: number) => `T${seconds}`,
  }),
}));

const device = (over: Partial<SyncDevice> = {}): SyncDevice => ({
  id: 'b'.repeat(32),
  name: 'iPad',
  platform: 'ios',
  appVersion: '1.6.0',
  joinedAt: 111,
  addedAt: 222,
  isNews: false,
  lastActiveAt: 333,
  thisDevice: false,
  held: false,
  status: 'active',
  checkReason: null,
  formerReason: null,
  joinedVia: 'paired',
  addedBy: 'iPhone',
  stateAt: null,
  stateBy: null,
  removalPending: false,
  inactiveDays: null,
  ...over,
});

const noop = () => undefined;
const render = (row: SyncDevice) =>
  renderToStaticMarkup(
    <DeviceRow
      device={row}
      removalAvailable
      onRename={noop}
      onRemove={noop}
      onKeep={noop}
      keeping={false}
      onHide={noop}
      hiding={false}
    />
  );

describe('DeviceRow', () => {
  it('marks an active row that is news with "Nové"', () => {
    expect(render(device({ isNews: true }))).toContain('devices.new|');
    expect(render(device())).not.toContain('devices.new|');
  });

  it('marks a "Zkontrolujte" row that is news too, beside its own badge', () => {
    const html = render(device({ isNews: true, status: 'check', checkReason: 'lateVouch' }));
    expect(html).toContain('devices.new|');
    expect(html).toContain('devices.check.badge|');
    // The row asks about it in the open, and keeps its two buttons
    expect(html).toContain('devices.check.lateVouch|iPhone');
    expect(html).toContain('devices.check.keep|');
    expect(html).toContain('devices.remove|');
  });

  it('does not mark a former row; its line carries the date and the remover', () => {
    const html = render(
      device({
        isNews: true,
        status: 'former',
        formerReason: 'removed',
        stateAt: 444,
        stateBy: 'MacBook',
      })
    );
    expect(html).not.toContain('devices.new|');
    expect(html).toContain('devices.former.removedOnBy|D444|MacBook');
  });

  it('shows the first-verified date in "Přidáno … ze zařízení …"', () => {
    expect(render(device())).toContain('devices.via.pairedBy|D222|iPhone');
    // Without a verified certificate, the date the device wrote itself
    expect(render(device({ addedAt: null }))).toContain('devices.via.pairedBy|D111|iPhone');
  });
});
