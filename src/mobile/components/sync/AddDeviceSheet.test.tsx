import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it, vi } from 'vitest';
import { AddDeviceRows } from './AddDeviceSheet';

vi.mock('react-i18next', () => ({ useTranslation: () => ({ t: (key: string) => key }) }));

describe('AddDeviceRows', () => {
  // A new phone only scans, so a phone that only scanned too left both waiting for a code
  it('lets this phone show a code for a phone as well as scan the one a computer shows', () => {
    const html = renderToStaticMarkup(<AddDeviceRows onPick={() => undefined} />);
    expect(html).toContain('phone.addChoice.phone.title');
    expect(html).toContain('phone.addChoice.computer.title');
  });
});
