import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it, vi } from 'vitest';
import type { RemovalPlan, RemovalPlanDevice } from '@shared/schema';
import { RemovalPlanBlock } from './RemovalPlanBlock';

vi.mock('react-i18next', () => ({
  useTranslation: () => ({
    t: (key: string, values?: Record<string, string | number>) =>
      `${key}|${Object.values(values ?? {}).join('|')}`,
  }),
}));
vi.mock('@/lib/use-format', () => ({
  useFormat: () => ({ date: (value: Date) => `D${value.getTime() / 1000}` }),
}));

const dev = (
  id: string,
  name: string,
  over: Partial<RemovalPlanDevice> = {}
): RemovalPlanDevice => ({
  id,
  name,
  platform: 'ios',
  joinedAt: 111,
  thisDevice: false,
  addedAt: 222,
  addedBy: 'iPhone',
  ...over,
});

function plan(over: Partial<RemovalPlan> = {}): RemovalPlan {
  return {
    removing: [dev('iphone', 'iPhone')],
    staying: [dev('mac', 'MacBook', { thisDevice: true }), dev('ipad', 'iPad')],
    droppingOut: [],
    addedByRemoving: [],
    tickedByDefault: [],
    replacesKit: 'no',
    kitNotUpdated: false,
    consent: 'abc',
    ...over,
  };
}

const render = (p: RemovalPlan, alsoRemove: string[] = [], detailsOpen = false) =>
  renderToStaticMarkup(
    <RemovalPlanBlock
      idPrefix="t"
      plan={p}
      name="iPhone"
      alsoRemove={alsoRemove}
      onToggle={() => undefined}
      detailsOpen={detailsOpen}
    />
  );

describe('RemovalPlanBlock', () => {
  it('shows only the staying devices when nothing else applies', () => {
    const html = render(plan());
    expect(html).toContain('remove.stays|');
    expect(html).toContain('remove.thisDevice|MacBook, iPad');
    expect(html).not.toContain('role="checkbox"');
    expect(html).not.toContain('remove.dropsLine');
    expect(html).not.toContain('remove.kit.replaced');
    // The toggle is always there: "have it with you?" always applies
    expect(html).toContain('remove.details|');
  });

  it('shows a device ticked by default with its tick and the date it was added, in the open', () => {
    const html = render(
      plan({ addedByRemoving: [dev('pixel', 'Pixel')], tickedByDefault: ['pixel'] }),
      ['pixel']
    );
    expect(html).toContain('remove.alsoAsk|iPhone');
    expect(html).toMatch(/role="checkbox"[^>]*aria-checked="true"/);
    expect(html).toContain('Pixel');
    expect(html).toContain('remove.addedRowNoIssuer|D222');
    // Who added it is a detail
    expect(html).not.toContain('remove.addedRow|');
  });

  it('shows an unticked device unticked', () => {
    const html = render(plan({ addedByRemoving: [dev('tablet', 'Tablet')] }), []);
    expect(html).toMatch(/role="checkbox"[^>]*aria-checked="false"/);
  });

  it('names a device that drops out and offers "Je moje" only by sentence', () => {
    const html = render(
      plan({ droppingOut: [{ device: dev('old', 'Old iPad'), reason: 'lateVouch' }] })
    );
    expect(html).toContain('remove.dropsLine|1|Old iPad');
    expect(html).toContain('remove.dropsKeep|');
    // One plain button at most: the toggle. Nothing confirms a device from this sheet.
    expect(html.match(/<button type="button" aria-expanded/g)?.length).toBe(1);
    expect(html.match(/<button/g)?.length).toBe(1);
    expect(html).not.toContain('devices.check.keep');
  });

  it('names every device that drops out, with their number', () => {
    const html = render(
      plan({
        droppingOut: [
          { device: dev('old', 'Old iPad'), reason: 'unverified' },
          { device: dev('px', 'Pixel'), reason: 'issuerRemoved' },
        ],
      })
    );
    expect(html).toContain('remove.dropsLine|2|Old iPad, Pixel');
  });

  it('leaves the "Je moje" sentence out when no drop-out can be kept', () => {
    const html = render(
      plan({ droppingOut: [{ device: dev('old', 'Old iPad'), reason: 'unverified' }] })
    );
    expect(html).toContain('remove.dropsLine|1|Old iPad');
    expect(html).not.toContain('remove.dropsKeep');
  });

  it('keeps reasons and who-added-whom behind "Podrobnosti"', () => {
    const p = plan({
      addedByRemoving: [dev('pixel', 'Pixel')],
      tickedByDefault: ['pixel'],
      droppingOut: [{ device: dev('old', 'Old iPad'), reason: 'lateVouch' }],
    });
    const closed = render(p, ['pixel']);
    expect(closed).not.toContain('remove.dropReason.lateVouch');
    expect(closed).not.toContain('remove.addedRow|');
    expect(closed).not.toContain('remove.recentNote');
    expect(closed).not.toContain('remove.inHand');

    const open = render(p, ['pixel'], true);
    expect(open).toContain('remove.drops|');
    expect(open).toContain('remove.dropReason.lateVouch|');
    expect(open).toContain('remove.addedRow|D222|iPhone');
    expect(open).toContain('remove.recentNote|');
    expect(open).toContain('remove.inHand|iPhone');
  });

  it('says in the open that a new kit follows, and why only in "Podrobnosti"', () => {
    const p = plan({ replacesKit: 'creatorRemoved' });
    const closed = render(p);
    expect(closed).toContain('remove.kit.replaced|');
    expect(closed).not.toContain('remove.kit.creatorRemoved');
    expect(render(p, [], true)).toContain('remove.kit.creatorRemoved|iPhone');
  });

  it('says nothing about the kit in the open when a new kit was asked for', () => {
    const html = render(plan({ replacesKit: 'asked' }), [], true);
    expect(html).not.toContain('remove.kit.replaced');
    expect(html).not.toContain('remove.kit.');
  });

  it('says in "Podrobnosti" that the kit is not updated when none is involved', () => {
    const p = plan({ kitNotUpdated: true });
    expect(render(p)).not.toContain('remove.kit.notUpdated');
    expect(render(p, [], true)).toContain('remove.kit.notUpdated|');
  });

  it('gives the toggle a 44 pt target and says whether it is open', () => {
    expect(render(plan())).toMatch(/<button[^>]*aria-expanded="false"[^>]*class="[^"]*min-h-11/);
    expect(render(plan(), [], true)).toMatch(/<button[^>]*aria-expanded="true"/);
  });
});
