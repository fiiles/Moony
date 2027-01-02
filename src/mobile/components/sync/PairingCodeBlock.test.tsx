import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it, vi } from 'vitest';
import type { PairingView } from '@shared/schema';
import { PairingCodeBlock } from './PairingCodeBlock';

vi.mock('react-i18next', () => ({ useTranslation: () => ({ t: (key: string) => key }) }));

const view: PairingView = {
  stage: 'waitingForScan',
  role: 'holder',
  qrSvg: '<svg>code</svg>',
  pairingCode: 'moony-pair:4:abc:def',
  comparisonCode: null,
  contested: false,
  expiresAt: 0,
  serverHost: null,
  joinServer: null,
  joinServerInsecure: false,
  attemptsLeft: null,
};

describe('PairingCodeBlock', () => {
  it('shows the code to scan, where to scan it, and the same code as text', () => {
    const html = renderToStaticMarkup(<PairingCodeBlock view={view} />);
    expect(html).toContain(`data:image/svg+xml;base64,${btoa('<svg>code</svg>')}`);
    expect(html).toContain('phone.showHint');
    expect(html).toContain('moony-pair:4:abc:def');
    expect(html).toContain('pairing.copyCode');
  });
});
