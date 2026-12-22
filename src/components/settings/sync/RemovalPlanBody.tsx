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
import { Disclosure } from '@/components/settings/sync/Disclosure';
import { Checkbox } from '@/components/ui/checkbox';
import { Label } from '@/components/ui/label';

/**
 * What "Odebrat zařízení" shows between its question and the password (design 2026-11-21 §4.3).
 * In the open: who keeps syncing; every device the confirmation would remove with the ones asked
 * for, each with its tick and the date it was added; every device that stops syncing, by name;
 * that a new recovery kit follows. Behind "Podrobnosti": every reason, who added whom, why some
 * boxes start ticked, the "have it with you?" hint and why the kit is replaced. Nothing here
 * confirms a device ("Je moje" lives in the device list only).
 */
export function RemovalPlanBody({
  plan,
  name,
  alsoRemove,
  onToggle,
  detailsOpen = false,
}: {
  plan: RemovalPlan;
  /** The title's name(s): the devices asked for. */
  name: string;
  alsoRemove: readonly string[];
  onToggle: (id: string) => void;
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
    <div className="grid gap-3.5 text-body text-ink-2">
      <p className="m-0 min-w-0 break-words">
        {t('remove.stays')} {staying}
      </p>

      {plan.addedByRemoving.length > 0 && (
        <section className="grid gap-2">
          <p className="m-0 font-600 text-ink">{t('remove.alsoAsk', { name })}</p>
          <ul className="m-0 grid list-none gap-1.5 p-0">
            {plan.addedByRemoving.map((device) => (
              <li key={device.id} className="flex items-start gap-2">
                <Checkbox
                  id={`remove-also-${device.id}`}
                  className="mt-0.5"
                  checked={alsoRemove.includes(device.id)}
                  onCheckedChange={() => onToggle(device.id)}
                />
                <Label
                  htmlFor={`remove-also-${device.id}`}
                  className="min-w-0 break-words font-500"
                >
                  <span className="block">{device.name}</span>
                  <AddedLine
                    device={device}
                    issuer={false}
                    className="block text-micro font-500 text-ink-3"
                  />
                </Label>
              </li>
            ))}
          </ul>
        </section>
      )}

      {dropping.length > 0 && (
        <p className="m-0 min-w-0 break-words" data-testid="removal-drops">
          {t('remove.dropsLine', { count: dropping.length, names: dropping.join(', ') })}
          {anyDroppingCanBeKept(plan) && <> {t('remove.dropsKeep')}</>}
        </p>
      )}

      {kitReplacedInTheOpen(plan) && <p className="m-0">{t('remove.kit.replaced')}</p>}

      <Disclosure label={t('remove.details')} defaultOpen={detailsOpen}>
        {plan.droppingOut.length > 0 && (
          <div>
            <p className="m-0">{t('remove.drops')}</p>
            <ul className="m-0 list-none p-0">
              {plan.droppingOut.map(({ device, reason }) => (
                <li key={device.id} className="min-w-0 break-words">
                  {device.name} · {t(dropReasonKey(reason))}
                </li>
              ))}
            </ul>
          </div>
        )}
        {addedWithIssuer.length > 0 && (
          <ul className="m-0 list-none p-0">
            {addedWithIssuer.map((device) => (
              <li key={device.id} className="min-w-0 break-words">
                {device.name} · <AddedLine device={device} className="" />
              </li>
            ))}
          </ul>
        )}
        {plan.tickedByDefault.length > 0 && <p className="m-0">{t('remove.recentNote')}</p>}
        <p className="m-0">{t('remove.inHand', { name })}</p>
        {kitLine && <p className="m-0">{t(kitLine, { name })}</p>}
      </Disclosure>
    </div>
  );
}
