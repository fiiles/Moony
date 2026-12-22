import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it, vi } from 'vitest';
import type { SyncDevice } from '@shared/schema';
import { SyncDeviceRows } from './SyncDeviceRows';

vi.mock('react-i18next', () => ({
  useTranslation: () => ({
    t: (key: string, values?: Record<string, string | number>) =>
      `${key}|${Object.values(values ?? {}).join('|')}`,
  }),
}));
vi.mock('@/lib/use-format', () => ({
  useFormat: () => ({ dateTime: (seconds: number) => `T${seconds}` }),
}));

const device = (id: string, over: Partial<SyncDevice> = {}): SyncDevice => ({
  id: id.repeat(32),
  name: `Device ${id}`,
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
const render = (devices: SyncDevice[], formerCount = 0, formerNews = false) =>
  renderToStaticMarkup(
    <SyncDeviceRows
      devices={devices}
      formerCount={formerCount}
      formerNews={formerNews}
      onRename={noop}
      onOpen={noop}
      onOpenFormer={noop}
    />
  );

const marks = (html: string) => html.match(/devices\.new\|/g)?.length ?? 0;

describe('SyncDeviceRows', () => {
  it('marks a row that is news', () => {
    const html = render([device('a', { thisDevice: true }), device('b', { isNews: true })]);
    expect(marks(html)).toBe(1);
    expect(html.indexOf('Device b')).toBeLessThan(html.indexOf('devices.new|'));
  });

  it('marks the folded former row when a former device is news', () => {
    const html = render([device('a', { thisDevice: true })], 2, true);
    expect(marks(html)).toBe(1);
    expect(html.indexOf('devices.formerGroup|2')).toBeLessThan(html.indexOf('devices.new|'));
  });

  it('marks nothing without news', () => {
    expect(marks(render([device('a', { thisDevice: true }), device('b')], 1))).toBe(0);
  });
});
