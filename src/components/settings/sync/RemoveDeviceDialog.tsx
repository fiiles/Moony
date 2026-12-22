import { useEffect, useRef, useState, type FormEvent } from 'react';
import { useTranslation } from 'react-i18next';
import { toast } from 'sonner';
import type { RecoveryKit } from '@shared/schema';
import { useRemovalPlan } from '@/hooks/use-device-sync';
import { useDefaultAlsoRemove } from '@/hooks/use-default-also-remove';
import { useDeviceSyncMutations } from '@/hooks/use-device-sync-mutations';
import { ApiError } from '@/lib/api-error';
import { translateApiError } from '@/lib/translate-api-error';
import {
  outcomeView,
  planNeedsReload,
  removalCount,
  removalErrorKey,
  removalRequest,
  removalTitleNames,
  toggleId,
  type OutcomeView,
  withoutKit,
} from '@/utils/sync-removal';
import { NewKitStep } from '@/components/settings/sync/NewKitStep';
import { RemovalPlanBody } from '@/components/settings/sync/RemovalPlanBody';
import { ServerNeededNote } from '@/components/settings/sync/ServerNeededNote';
import { submitOnEnter } from '@/components/settings/sync/submit-on-enter';
import { useServerGate } from '@/hooks/use-server-gate';
import { Button } from '@/components/ui/button';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';

type Step =
  | { kind: 'plan' }
  | { kind: 'working'; name: string }
  | { kind: 'kit'; kit: RecoveryKit | null; view: OutcomeView; name: string };

/**
 * "Odebrat zařízení": one question (what removal means, who keeps syncing, and by name every
 * device that would go with it or stop syncing: `RemovalPlanBody`), the Moony password, then
 * "Odebírám {name}…", then a toast, or the Kit step when the removal made a new recovery kit.
 * The confirm button counts the devices when it removes more than one. Every removal changes the
 * vault key. Mounted only while open; `onClose` runs once it is done.
 */
export function RemoveDeviceDialog({
  deviceIds,
  deviceNames,
  newKit = false,
  onRemoved,
  onClose,
}: {
  deviceIds: string[];
  /** Their names, for the title until the plan names them (it loads after the dialog opens). */
  deviceNames?: string[];
  /** Also makes a new recovery kit (a device that joined with the kit: "Odebrat a vytvořit novou sadu"). */
  newKit?: boolean;
  /** Runs once the devices are gone (done, or already removed by another device), before the dialog closes. */
  onRemoved?: () => void;
  onClose: () => void;
}) {
  const { t } = useTranslation('deviceSync');
  const { t: tc } = useTranslation('common');
  const { removeDevices, removeDevicesWithPassword } = useDeviceSyncMutations();
  const [alsoRemove, setAlsoRemove] = useState<string[]>([]);
  const [password, setPassword] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [step, setStep] = useState<Step>({ kind: 'plan' });
  const field = useRef<HTMLInputElement>(null);
  // The server drops while the dialog is open: it stays, and the confirm waits, saying why
  const server = useServerGate();

  const planning = step.kind === 'plan';
  const planQuery = useRemovalPlan(deviceIds, alsoRemove, newKit, planning);
  const plan = planQuery.data;
  useDefaultAlsoRemove(plan, setAlsoRemove);
  const name = removalTitleNames(plan, deviceIds) ?? deviceNames?.join(', ') ?? '';
  const several = deviceIds.length > 1;
  // Every device the confirmation removes is on screen with its tick; the button counts them
  const count = removalCount(plan, deviceIds, alsoRemove);
  const reload = planQuery.refetch;

  // The new kit's seed and the password live in the mutation (and a ref) only while the dialog is
  // open: leaving clears both.
  const resetRemove = removeDevices.reset;
  useEffect(() => resetRemove, [resetRemove]);

  // The kit expired or the password is asked for again: it leaves the step and the mutation result.
  const kitGone = () => {
    resetRemove();
    setStep((current) =>
      current.kind === 'kit' ? { ...current, kit: null, view: withoutKit(current.view) } : current
    );
  };

  // A tick the reloaded plan no longer offers is not sent: `removalRequest` prunes the ticks.

  const finish = (view: OutcomeView, removedName: string) => {
    const by = view.by ?? '';
    if (view.toast === 'removed') toast(t('remove.toast.removed', { name: removedName }));
    else if (view.toast === 'pending') toast(t('remove.toast.pending'));
    else if (view.toast === 'alreadyRemoved') {
      toast(
        view.by === null
          ? t('remove.toast.alreadyRemovedUnknown', { name: removedName })
          : t('remove.toast.alreadyRemoved', { name: removedName, by })
      );
    } else toast(t('remove.toast.removedHere'));
    if (view.toast === 'removed' || view.toast === 'alreadyRemoved') onRemoved?.();
    resetRemove();
    onClose();
  };

  const submit = async (event: FormEvent) => {
    event.preventDefault();
    if (!plan || password === '' || !planning || planQuery.isFetching || server.blocked) return;
    const removedName = name;
    setError(null);
    setStep({ kind: 'working', name: removedName });
    try {
      const outcome = await removeDevicesWithPassword(
        password,
        removalRequest(plan, deviceIds, alsoRemove, newKit)
      );
      setPassword('');
      const view = outcomeView(outcome);
      if (view.kit) setStep({ kind: 'kit', kit: view.kit, view, name: removedName });
      else finish(view, removedName);
    } catch (failure) {
      setStep({ kind: 'plan' });
      const own = removalErrorKey(failure instanceof ApiError ? failure.key : undefined);
      setError(own ? t(own) : translateApiError(failure as Error, tc));
      // The plan the person confirmed no longer holds: show the new one and ask again
      if (failure instanceof ApiError && planNeedsReload(failure.key)) void reload();
    }
  };

  const working = step.kind === 'working';
  const closing = () => {
    if (working || step.kind === 'kit') return;
    onClose();
  };

  return (
    <Dialog open onOpenChange={(open) => !open && closing()}>
      <DialogContent
        className="max-w-[560px]"
        hideCloseButton={step.kind !== 'plan'}
        onEscapeKeyDown={(event) => step.kind !== 'plan' && event.preventDefault()}
        onInteractOutside={(event) => step.kind !== 'plan' && event.preventDefault()}
        onOpenAutoFocus={(event) => {
          event.preventDefault();
          field.current?.focus();
        }}
      >
        {step.kind === 'kit' && (
          <NewKitStep
            kit={step.kit}
            pending={step.view.kitPending}
            onGone={kitGone}
            onDone={() => finish(step.view, step.name)}
          />
        )}
        {working && (
          <div className="grid gap-2 py-2" role="status" aria-live="polite">
            <DialogTitle>{t('remove.progress', { name: step.name })}</DialogTitle>
            <DialogDescription>
              {t(several ? 'remove.bodyMany' : 'remove.body', { name: step.name })}
            </DialogDescription>
          </div>
        )}
        {planning && (
          <form onSubmit={submit} className="grid gap-4">
            <DialogHeader>
              <DialogTitle>{t('remove.title', { name })}</DialogTitle>
              <DialogDescription>
                {t(several ? 'remove.bodyMany' : 'remove.body', { name })}
              </DialogDescription>
            </DialogHeader>

            {planQuery.isError && !plan && (
              <div className="grid gap-2">
                <p className="m-0 text-body text-loss" role="alert">
                  {t('remove.loadError')}
                </p>
                <div>
                  <Button type="button" variant="outline" size="sm" onClick={() => void reload()}>
                    {t('remove.retry')}
                  </Button>
                </div>
              </div>
            )}

            {plan && (
              <RemovalPlanBody
                plan={plan}
                name={name}
                alsoRemove={alsoRemove}
                onToggle={(id) => setAlsoRemove((ids) => toggleId(ids, id))}
              />
            )}

            <div className="grid gap-1.5">
              <Label htmlFor="remove-device-password">{t('password.label')}</Label>
              <Input
                ref={field}
                id="remove-device-password"
                type="password"
                value={password}
                onChange={(event) => {
                  setPassword(event.target.value);
                  setError(null);
                }}
                onKeyDown={submitOnEnter}
                autoComplete="current-password"
                aria-invalid={error ? true : undefined}
              />
              {error && (
                <p className="m-0 text-micro font-500 text-loss" role="alert">
                  {error}
                </p>
              )}
            </div>
            {server.blocked && <ServerNeededNote id={server.noteId} />}
            <DialogFooter>
              <Button type="button" variant="ghost" onClick={onClose}>
                {tc('buttons.cancel')}
              </Button>
              <Button
                type="submit"
                variant="destructive"
                disabled={!plan || password === '' || planQuery.isFetching}
                {...server.props}
              >
                {count > 1 ? t('remove.confirmMany', { count }) : t('remove.confirm')}
              </Button>
            </DialogFooter>
          </form>
        )}
      </DialogContent>
    </Dialog>
  );
}
