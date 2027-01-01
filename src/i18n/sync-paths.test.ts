import { describe, expect, it } from 'vitest';

/**
 * The pairing texts on one device name the rows to tap on the other ("Settings → Sync → … → row").
 * A row renamed without them sends the person to a row that is not there.
 */
type SyncTexts = {
  intro: { joinTitle: string };
  pairing: { scanHint: string };
  join: { pairHint: string; choice: { pair: { lead: string } } };
  phone: {
    addDevice: string;
    showHint: string;
    addDeviceHint: string;
    choice: { scan: { title: string } };
    addChoice: { computer: { title: string } };
  };
};

const files = import.meta.glob<SyncTexts>('./locales/*/deviceSync.json', {
  eager: true,
  import: 'default',
});

describe.each(Object.entries(files))('the rows the pairing texts name in %s', (_path, texts) => {
  it('leads a new phone to the row that scans a code', () => {
    const rows = `${texts.intro.joinTitle} → ${texts.phone.choice.scan.title}`;
    expect(texts.pairing.scanHint.endsWith(rows)).toBe(true);
    expect(texts.phone.showHint.endsWith(rows)).toBe(true);
  });

  it('leads a phone with sync on to the row that scans the code of a computer', () => {
    const rows = `${texts.phone.addDevice} → ${texts.phone.addChoice.computer.title}`;
    expect(texts.join.pairHint).toContain(rows);
    expect(texts.join.choice.pair.lead).toContain(rows);
  });

  it('names the row of the new computer that shows the code', () => {
    expect(texts.phone.addDeviceHint).toContain(texts.intro.joinTitle);
  });
});
