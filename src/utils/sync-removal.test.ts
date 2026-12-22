import { describe, expect, it } from 'vitest';
import type { RecoveryKit, RemovalPlan, RemovalPlanDevice, SyncStatus } from '@shared/schema';
import {
  anyDroppingCanBeKept,
  defaultAlsoRemove,
  dropReasonKey,
  droppingNames,
  kitLineKey,
  kitReplacedInTheOpen,
  outcomeView,
  planMakesKit,
  pruneAlsoRemove,
  removalAvailable,
  removalCount,
  removalErrorKey,
  removalRequest,
  removalTitleName,
  removalTitleNames,
  toggleId,
} from './sync-removal';

const dev = (id: string, name = id): RemovalPlanDevice => ({
  id,
  name,
  platform: 'macos',
  joinedAt: 1,
  thisDevice: false,
  addedAt: null,
  addedBy: null,
});

function plan(over: Partial<RemovalPlan> = {}): RemovalPlan {
  return {
    removing: [dev('b', 'Phone')],
    staying: [dev('a', 'Mac')],
    droppingOut: [],
    addedByRemoving: [dev('d'), dev('e')],
    tickedByDefault: [],
    replacesKit: 'no',
    kitNotUpdated: false,
    consent: 'abc',
    ...over,
  };
}

const kit: RecoveryKit = {
  recoveryCode: 'AAAAA',
  qrSvg: '<svg/>',
  relayUrl: null,
  createdAt: 1,
  createdBy: 'Mac',
};

describe('kitLineKey', () => {
  it('maps every replacesKit value to its line', () => {
    expect(kitLineKey(plan({ replacesKit: 'creatorRemoved' }))).toBe('remove.kit.creatorRemoved');
    expect(kitLineKey(plan({ replacesKit: 'cloud' }))).toBe('remove.kit.cloud');
    expect(kitLineKey(plan({ replacesKit: 'missing' }))).toBe('remove.kit.missing');
    expect(kitLineKey(plan({ replacesKit: 'asked' }))).toBeNull();
    expect(kitLineKey(plan({ replacesKit: 'no' }))).toBeNull();
  });

  it('says the kit is not updated only when no kit is involved', () => {
    expect(kitLineKey(plan({ replacesKit: 'no', kitNotUpdated: true }))).toBe(
      'remove.kit.notUpdated'
    );
  });

  it('makes a new kit unless the kit stays', () => {
    expect(planMakesKit(plan())).toBe(false);
    for (const replacesKit of ['creatorRemoved', 'cloud', 'asked', 'missing'] as const) {
      expect(planMakesKit(plan({ replacesKit }))).toBe(true);
    }
  });
});

describe('dropping out', () => {
  it('keys the reasons', () => {
    expect(dropReasonKey('issuerRemoved')).toBe('remove.dropReason.issuerRemoved');
    expect(dropReasonKey('copy')).toBe('remove.dropReason.unverified');
  });
});

describe('ticks', () => {
  it('toggles an id', () => {
    expect(toggleId([], 'd')).toEqual(['d']);
    expect(toggleId(['d', 'e'], 'd')).toEqual(['e']);
  });

  it('drops a tick the reloaded plan no longer lists', () => {
    expect(pruneAlsoRemove(['d', 'x'], plan())).toEqual(['d']);
    expect(pruneAlsoRemove(['d', 'x'], undefined)).toEqual(['d', 'x']);
  });

  it('builds the request from the plan: consent, pruned ticks, no new kit', () => {
    expect(removalRequest(plan(), ['b'], ['e', 'gone'])).toEqual({
      deviceIds: ['b'],
      alsoRemove: ['e'],
      newKit: false,
      consent: 'abc',
    });
  });

  it('asks for a new kit with nobody named when the new-kit dialog says so', () => {
    expect(removalRequest(plan({ replacesKit: 'asked' }), [], ['d'], true)).toEqual({
      deviceIds: [],
      alsoRemove: ['d'],
      newKit: true,
      consent: 'abc',
    });
  });
});

describe('removalTitleName', () => {
  it('names the first device asked for', () => {
    expect(
      removalTitleName(plan({ removing: [dev('d', 'Tablet'), dev('b', 'Phone')] }), ['b'])
    ).toBe('Phone');
    expect(removalTitleName(undefined, ['b'])).toBeNull();
  });
});

describe('removalTitleNames', () => {
  it('joins the names of every device asked for', () => {
    const p = plan({ removing: [dev('d', 'Tablet'), dev('b', 'Phone'), dev('c', 'Mac')] });
    expect(removalTitleNames(p, ['b', 'c'])).toBe('Phone, Mac');
    expect(removalTitleNames(p, ['x'])).toBeNull();
    expect(removalTitleNames(undefined, ['b'])).toBeNull();
  });
});

describe('outcomeView', () => {
  it('shows the new kit of a done or pending removal, and never of the others', () => {
    expect(outcomeView({ kind: 'done', by: null, kit })).toEqual({
      toast: 'removed',
      by: null,
      kit,
      kitPending: false,
    });
    expect(outcomeView({ kind: 'pending', by: null, kit })).toMatchObject({
      toast: 'pending',
      kit,
      kitPending: true,
    });
    expect(outcomeView({ kind: 'done', by: null, kit: null }).kit).toBeNull();
    expect(outcomeView({ kind: 'alreadyRemoved', by: 'Mac', kit: null })).toMatchObject({
      toast: 'alreadyRemoved',
      by: 'Mac',
      kit: null,
    });
    expect(outcomeView({ kind: 'removedHere', by: 'Mac', kit: null })).toMatchObject({
      toast: 'removedHere',
      kit: null,
    });
  });
});

describe('removalAvailable', () => {
  const status = (over: Partial<SyncStatus>) => over as SyncStatus;
  it('needs a supported vault and no key change of ours waiting', () => {
    expect(removalAvailable(undefined)).toBe(false);
    expect(removalAvailable(status({ removalSupported: false, removalPending: false }))).toBe(
      false
    );
    expect(removalAvailable(status({ removalSupported: true, removalPending: true }))).toBe(false);
    expect(removalAvailable(status({ removalSupported: true, removalPending: false }))).toBe(true);
  });
});

describe('removalErrorKey', () => {
  it('says nothing changed when the server is unreachable', () => {
    expect(removalErrorKey('validation.syncRelayUnreachable')).toBe('remove.unreachable');
  });

  it('leaves every other error to the common message', () => {
    expect(removalErrorKey('validation.syncPasswordInvalid')).toBeNull();
    expect(removalErrorKey(undefined)).toBeNull();
  });
});

describe('defaultAlsoRemove', () => {
  it('returns the recent devices the plan lists', () => {
    expect(defaultAlsoRemove(plan({ tickedByDefault: ['e', 'd'] }))).toEqual(['e', 'd']);
  });

  it('ignores an ID the plan does not list', () => {
    expect(defaultAlsoRemove(plan({ tickedByDefault: ['d', 'zzz'] }))).toEqual(['d']);
  });

  it('is empty when nothing is recent', () => {
    expect(defaultAlsoRemove(plan())).toEqual([]);
  });
});

describe('what the removal dialog shows in the open', () => {
  const dropping = (name: string, reason: RemovalPlan['droppingOut'][number]['reason']) => ({
    device: dev(name.toLowerCase(), name),
    reason,
  });

  it('counts the devices asked for and the ticks the plan still offers', () => {
    const offered = plan({ addedByRemoving: [dev('b')] });
    expect(removalCount(offered, ['a'], ['b', 'gone'])).toBe(2);
  });

  it('counts only the devices asked for while the plan is loading', () => {
    expect(removalCount(undefined, ['a', 'c'], ['b'])).toBe(2);
  });

  it("names every device that drops out, in the plan's order", () => {
    const names = droppingNames(
      plan({ droppingOut: [dropping('Old iPad', 'lateVouch'), dropping('Pixel', 'unverified')] })
    );
    expect(names).toEqual(['Old iPad', 'Pixel']);
    expect(droppingNames(plan())).toEqual([]);
  });

  it('says a drop-out can be kept only for a late vouch', () => {
    expect(
      anyDroppingCanBeKept(
        plan({ droppingOut: [dropping('A', 'unverified'), dropping('B', 'issuerRemoved')] })
      )
    ).toBe(false);
    expect(
      anyDroppingCanBeKept(
        plan({ droppingOut: [dropping('A', 'unverified'), dropping('B', 'lateVouch')] })
      )
    ).toBe(true);
    expect(anyDroppingCanBeKept(plan({ droppingOut: [dropping('A', 'copy')] }))).toBe(false);
  });

  it('puts the kit line in the open for creatorRemoved, cloud and missing only', () => {
    expect(kitReplacedInTheOpen(plan({ replacesKit: 'creatorRemoved' }))).toBe(true);
    expect(kitReplacedInTheOpen(plan({ replacesKit: 'cloud' }))).toBe(true);
    expect(kitReplacedInTheOpen(plan({ replacesKit: 'missing' }))).toBe(true);
    expect(kitReplacedInTheOpen(plan({ replacesKit: 'asked' }))).toBe(false);
    expect(kitReplacedInTheOpen(plan({ replacesKit: 'no' }))).toBe(false);
  });
});
