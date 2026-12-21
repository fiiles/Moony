import { useTranslation } from 'react-i18next';
import type { RemovalPlan } from '@shared/schema';
import {
  anyDroppingCanBeKept,
  dropReasonKey,
  droppingNames,
  kitLineKey,
  kitReplacedInTheOpen,
} from '@/utils/sync-removal';
import { AddedLine } from '@/components/settings/sync/AddedLine';
import { AlsoRemoveList } from '@/mobile/components/sync/AlsoRemoveList';
import { DetailsRow } from '@/mobile/components/sync/DetailsRow';

/**
 * What "Odebrat zařízení" shows on the phone between its question and the password: the same
 * content and order as the desktop's `RemovalPlanBody` (design 2026-11-21 §4.3). In the open: who
 * keeps syncing, every device that would go with the ones asked for (ticked or not, with the date
 * it was added), every device that stops syncing by name, and that a new recovery kit follows.
 * Behind "Podrobnosti": the reasons, who added whom, why some boxes start ticked, the "have it
 * with you?" hint and why the kit is replaced. Nothing here confirms a device.
 */
export function RemovalPlanBlock({
  plan,
  name,
  alsoRemove,
  onToggle,
  idPrefix,
  detailsOpen = false,
}: {
  plan: RemovalPlan;
  /** The title's name(s): the devices asked for. */
  name: string;
  alsoRemove: readonly string[];
  onToggle: (id: string) => void;
  idPrefix: string;
  /** "Podrobnosti" starts unfolded. */
  detailsOpen?: boolean;
}) {
  const { t } = useTranslation('deviceSync');
  const staying = plan.staying
    .map((device) =>
      device.thisDevice ? t('remove.thisDevice', { name: device.name }) : device.name
    )
    .join(', ');
  const dropping = droppingNames(plan);
  const kitLine = kitLineKey(plan);
  const addedWithIssuer = plan.addedByRemoving.filter(
    (device) => device.addedAt !== null && device.addedBy !== null
  );

  return (
    <div className="space-y-3.5 text-m-lead text-ink-2">
      <p className="m-0 break-words">
        {t('remove.stays')} {staying}
      </p>

      {plan.addedByRemoving.length > 0 && (
        <section className="space-y-1">
          <p className="m-0 font-semibold text-ink">{t('remove.alsoAsk', { name })}</p>
          <AlsoRemoveList
            idPrefix={idPrefix}
            devices={plan.addedByRemoving}
            ticked={alsoRemove}
            onToggle={onToggle}
            issuer={false}
          />
        </section>
      )}

      {dropping.length > 0 && (
        <p className="m-0 break-words" data-testid="removal-drops">
          {t('remove.dropsLine', { count: dropping.length, names: dropping.join(', ') })}
          {anyDroppingCanBeKept(plan) && <> {t('remove.dropsKeep')}</>}
        </p>
      )}

      {kitReplacedInTheOpen(plan) && <p className="m-0">{t('remove.kit.replaced')}</p>}

      <DetailsRow label={t('remove.details')} defaultOpen={detailsOpen}>
        {plan.droppingOut.length > 0 && (
          <div>
            <p className="m-0">{t('remove.drops')}</p>
            <ul className="m-0 list-none p-0">
              {plan.droppingOut.map(({ device, reason }) => (
                <li key={device.id} className="break-words">
                  {device.name} · {t(dropReasonKey(reason))}
                </li>
              ))}
            </ul>
          </div>
        )}
        {addedWithIssuer.length > 0 && (
          <ul className="m-0 list-none p-0">
            {addedWithIssuer.map((device) => (
              <li key={device.id} className="break-words">
                {device.name} · <AddedLine device={device} className="" />
              </li>
            ))}
          </ul>
        )}
        {plan.tickedByDefault.length > 0 && <p className="m-0">{t('remove.recentNote')}</p>}
        <p className="m-0">{t('remove.inHand', { name })}</p>
        {kitLine && <p className="m-0">{t(kitLine, { name })}</p>}
      </DetailsRow>
    </div>
  );
}
