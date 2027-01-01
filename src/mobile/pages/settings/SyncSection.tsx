import { useEffect, useState } from 'react';
import { Redirect } from 'wouter';
import { useTranslation } from 'react-i18next';
import { toast } from 'sonner';
import {
  ClipboardPaste,
  Globe,
  Eraser,
  Info,
  Plus,
  Link2,
  Smartphone,
  Unplug,
  X,
} from 'lucide-react';
import type {
  ReplaceConsentView,
  ReplaceImpactView,
  ReplaceOutcomeView,
  SyncDevice,
} from '@shared/schema';
import {
  useDeviceSyncFeatureState,
  useLeftoverSyncProfile,
  useDeviceSyncStatus,
  useSyncDeviceGroups,
} from '@/hooks/use-device-sync';
import { syncIsOn } from '@/utils/safe-copy';
import { useHostedAccess } from '@/hooks/use-hosted-access';
import { hasPaidSubscription } from '@/utils/hosted-access';
import { useDeviceSyncMutations } from '@/hooks/use-device-sync-mutations';
import { ApiError } from '@/lib/api-error';
import { translateApiError } from '@/lib/translate-api-error';
import { consentOf } from '@/utils/replace-impact';
import { removalAvailable } from '@/utils/sync-removal';
import { useReportListShown } from '@/hooks/use-report-list-shown';
import { useServerGate } from '@/hooks/use-server-gate';
import { formerHasNews } from '@/utils/sync-devices';
import { useFormat } from '@/lib/use-format';
import {
  IMPACT_CHANGED_KEY,
  replaceOutcomeToast,
} from '@/components/settings/sync/replace-outcome';
import { backupFileName } from '@/utils/sync-status';
import { Button } from '@/components/ui/button';
import { EntityRows } from '@/mobile/components/EntityRow';
import { SectionHead } from '@/mobile/components/SectionHead';
import { ConfirmSheet } from '@/mobile/sheets/ConfirmSheet';
import { SectionPage } from '@/mobile/components/SectionPage';
import { SettingsRow } from '@/mobile/components/SettingsRow';
import { Sheet } from '@/mobile/components/Sheet';
import { AddDeviceSheet } from '@/mobile/components/sync/AddDeviceSheet';
import { JoinChoiceSheet, type PhoneJoinMethod } from '@/mobile/components/sync/JoinChoiceSheet';
import { KitSection } from '@/mobile/components/sync/KitSection';
import { RemovedBlock } from '@/mobile/components/sync/RemovedNotice';
import { useRowIntent } from '@/mobile/hooks/use-row-intent';
import {
  RepairUnsentSheet,
  ReplaceConfirmSheet,
} from '@/mobile/components/sync/ReplaceConfirmSheet';
import { RecoveryJoinSheet } from '@/mobile/components/sync/RecoveryJoinSheet';
import { ChangeServerSheet } from '@/mobile/components/sync/ChangeServerSheet';
import { DeviceSheet, FormerDevicesSheet } from '@/mobile/components/sync/DeviceSheet';
import { RemoveDeviceSheet } from '@/mobile/components/sync/RemoveDeviceSheet';
import { RenameDeviceSheet } from '@/mobile/components/sync/RenameDeviceSheet';
import { ScanFlow } from '@/mobile/components/sync/ScanFlow';
import { SetupSheet } from '@/mobile/components/sync/SetupSheet';
import { SyncDeviceRows } from '@/mobile/components/sync/SyncDeviceRows';
import { SyncBackupSavedSheet } from '@/mobile/components/sync/SyncBackupSavedSheet';
import { SyncPasswordSheet } from '@/mobile/components/sync/SyncPasswordSheet';
import { SyncStatusBlock } from '@/mobile/components/sync/SyncStatusBlock';
import type { ReplaceSaved } from '@/mobile/lib/replace-saved';
import type { CodeWay, ScanMode } from '@/mobile/lib/sync-scan';
import { routes } from '@/mobile/shell/routes';
import { sentences } from '@/mobile/lib/list-text';

type Open = 'kitJoin' | 'server' | 'repair' | 'turnOff' | 'delete' | 'rejoin' | null;

/** A pairing under way: joining (sync off) or adding a device (sync on), and how its code travels. */
type Flow = { mode: ScanMode; way: CodeWay } | null;

/**
 * Nastavení → Sync (spec §11.3 and the mobile design §13): behind the feature flag, which sends the
 * page back to Nastavení when it is off. With sync off (or half set up) the page offers the ways in:
 * start syncing on this phone (or continue a setup that was started, or cancel it) and "Connect this
 * device", which opens a choice: scan a code from another device or type a Recovery Kit code. With
 * sync on it shows the status and "Sync now", the devices (this one can be renamed), "Add a device"
 * (a choice: show a code to a phone, scan the one of a computer), the Recovery Kit behind the device password, re-sync, turn off and delete. A
 * pairing code can also be entered manually, in every build. The phone never opens a checkout.
 */
export default function SyncSection() {
  const { t } = useTranslation('deviceSync');
  const feature = useDeviceSyncFeatureState();
  const { leftover, pending: leftoverPending, loading: leftoverLoading } = useLeftoverSyncProfile();
  const { data: status } = useDeviceSyncStatus();
  // Only the danger rows' paid sentences read it, and they show only while sync is on with Moony cloud
  const { data: access } = useHostedAccess(
    status !== undefined && !status.ownServer && syncIsOn(feature.enabled, status)
  );
  const { data: groups } = useSyncDeviceGroups();
  const { repairDevice, turnOff, deleteSyncedData, deleteHostedAccount, keepDevice } =
    useDeviceSyncMutations();
  const { t: tc } = useTranslation('common');
  const { locale } = useFormat();
  const [open, setOpen] = useState<Open>(null);
  // Adding a device and deleting the synced data need the server: their rows wait, saying why
  const server = useServerGate();
  /** The "What syncs" sheet is open. */
  const [whatSyncsOpen, setWhatSyncsOpen] = useState(false);
  const [flow, setFlow] = useState<Flow>(null);
  /** The "Add a device" choice sheet is open. */
  const [adding, setAdding] = useState(false);
  /** The "Connect this device" choice sheet is open. */
  const [choosing, setChoosing] = useState(false);
  // "Připojit znovu" from the sheet at unlock puts the `join` intent on this page's entry
  // (`joinChoiceNavigation`): it is dropped from the entry before the choice's sheet takes its own
  useRowIntent({ join: () => setChoosing(true) }, true);
  /** The first-device setup sheet is up. */
  const [settingUp, setSettingUp] = useState(false);
  const [renaming, setRenaming] = useState<SyncDevice | null>(null);
  /** The device whose sheet is open (by ID: the sheet reads the live list), and the folded group's sheet. */
  const [viewing, setViewing] = useState<string | null>(null);
  const [formerOpen, setFormerOpen] = useState(false);
  // The device rows and the kit are on this page while sync is on; the former devices only while
  // their sheet is open
  useReportListShown(
    groups,
    formerOpen,
    status?.recoveryKit,
    status !== undefined && syncIsOn(feature.enabled, status)
  );
  /** The devices whose removal sheet is open. */
  const [removing, setRemoving] = useState<{ ids: string[]; names: string[] } | null>(null);
  /**
   * A repair that could not send every change: its numbers, and the password its sheet took, for
   * the one question that follows. Both leave with the question's sheet.
   */
  const [unsent, setUnsent] = useState<{ impact: ReplaceImpactView; password: string } | null>(
    null
  );
  /** A replace that kept its backup: the sheet that says where it is (and offers a copy in Files). */
  const [saved, setSaved] = useState<ReplaceSaved | null>(null);
  /** The confirmation of cancelling a setup that was started is open. */
  const [confirmingCancel, setConfirmingCancel] = useState(false);

  // A password typed for repair, turning off or delete is a mutation variable: it leaves with the
  // page
  const resetRepair = repairDevice.reset;
  const resetTurnOff = turnOff.reset;
  const resetDelete = deleteSyncedData.reset;
  const resetHostedDelete = deleteHostedAccount.reset;
  useEffect(() => resetRepair, [resetRepair]);
  useEffect(() => resetTurnOff, [resetTurnOff]);
  useEffect(() => resetDelete, [resetDelete]);
  useEffect(() => resetHostedDelete, [resetHostedDelete]);

  if (!feature.loading && !leftoverLoading && !feature.enabled && !leftover) {
    return <Redirect to={routes.settings} replace />;
  }

  const close = (next: boolean) => {
    if (next) return;
    setOpen(null);
    // The password of a repair, turning off or a delete leaves with its sheet
    resetRepair();
    resetTurnOff();
    resetDelete();
    resetHostedDelete();
  };
  /**
   * After a join or a repair: a kept backup gets the sheet (where it is, a copy in Files on
   * iOS); a backup that is not kept only a toast.
   */
  const replaced = (headline: string, outcome: ReplaceOutcomeView) => {
    if (outcome.kept) setSaved({ headline, outcome });
    else replaceOutcomeToast(t, headline, outcome);
  };
  const fail = (error: unknown) =>
    toast.error(tc('status.error'), { description: translateApiError(error as Error, tc) });

  // The one repair. Its sheet goes first; the busy cover is over the shell while it runs, and a
  // failure (a wrong password too) is a toast. Without `consent` it sends what waits and replaces,
  // or comes back with what it could not send: the question's sheet follows, holding the password
  // for its answer. With `consent` (the answer) it replaces under exactly those numbers. The
  // mutation's own copy of the password goes once it has settled.
  const repair = async (password: string, consent: ReplaceConsentView | null) => {
    setOpen(null);
    setUnsent(null);
    try {
      const step = await repairDevice.mutateAsync({ password, consent });
      if (step.outcome) {
        replaced(
          t('repair.success', { file: backupFileName(step.outcome.backupPath) }),
          step.outcome
        );
      } else if (step.unsent) {
        setUnsent({ impact: step.unsent, password });
      }
    } catch (error) {
      fail(error);
      // What the question showed no longer holds: the repair's sheet opens again, reads the new
      // numbers and asks from the start
      if (consent && error instanceof ApiError && error.key === IMPACT_CHANGED_KEY) {
        setOpen('repair');
      }
    } finally {
      resetRepair();
    }
  };

  // A wrong password shows under the field and keeps the sheet
  const turnOffNow = async (password: string) => {
    try {
      await turnOff.mutateAsync(password);
    } catch (error) {
      // The typed password is the mutation's variable: a failure must not leave it behind
      resetTurnOff();
      throw error;
    }
    toast(t('turnOff.success'));
  };

  // A setup that was started and not finished: the row resumes it, another cancels it
  const cancelSetup = async () => {
    if (turnOff.isPending) return;
    try {
      await turnOff.mutateAsync();
      setConfirmingCancel(false);
    } catch (error) {
      fail(error);
    }
  };

  // A build without sync: only a profile that has sync on gets a page, with the way out
  if (!feature.loading && !feature.enabled && leftover) {
    return (
      <SectionPage title={t('phone.title')} lead={t('leftover.text')}>
        <EntityRows>
          <SettingsRow
            icon={Unplug}
            title={t('leftover.button')}
            onClick={() => setOpen('turnOff')}
          />
        </EntityRows>
        <SyncPasswordSheet
          open={open === 'turnOff'}
          onOpenChange={close}
          title={t('turnOff.title')}
          description={sentences(locale, [t('leftover.phoneDescription'), t('leftover.noServer')])}
          note={
            leftoverPending > 0
              ? t('turnOff.pendingChanges', { count: leftoverPending })
              : undefined
          }
          confirmLabel={t('turnOff.confirm')}
          destructive
          onSubmit={turnOffNow}
        />
      </SectionPage>
    );
  }

  const viewedDevice =
    [...(groups?.active ?? []), ...(groups?.check ?? [])].find((d) => d.id === viewing) ?? null;
  // "Je moje" can find the row gone or no longer trusted: the list is re-read either way
  const keep = async (device: SyncDevice) => {
    try {
      await keepDevice.mutateAsync(device.id);
    } catch {
      toast.error(t('devices.check.keepFailed'));
    }
  };

  const syncOn = syncIsOn(feature.enabled, status);
  const pending = status?.pendingChanges ?? 0;
  /** A Moony cloud profile: turning off keeps the account, deleting deletes the account. */
  const hosted = status !== undefined && !status.ownServer;
  /** A paid subscription that runs: facts about leaving, not an offer. */
  const paid = hasPaidSubscription(access);
  const deleteAfterwards = t(
    status?.ownServer ? 'delete.afterwardsOwnServer' : 'delete.afterwards'
  );
  const joinWith = (method: PhoneJoinMethod) => {
    if (method === 'kit') setOpen('kitJoin');
    else setFlow({ mode: 'join', way: method });
  };
  // With sync on the code adds a device (the server takes the pairing); with sync off it joins
  const addWaits = syncOn && server.blocked;
  const enterCodeRow = (
    <SettingsRow
      icon={ClipboardPaste}
      title={t('phone.enterCodeTitle')}
      sub={addWaits ? t('status.needsServer') : undefined}
      disabled={addWaits}
      onClick={() => setFlow({ mode: syncOn ? 'add' : 'join', way: 'paste' })}
    />
  );

  return (
    <SectionPage title={t('phone.title')} lead={t('description')}>
      {status && !syncOn && (
        <>
          {status.removedNotice && (
            <RemovedBlock notice={status.removedNotice} onRejoin={() => setChoosing(true)} />
          )}
          <p className="mx-0.5 mb-3.5 mt-0 text-m-sub text-ink-3">
            {sentences(locale, [t('intro.description'), t('intro.privacy')])}
          </p>
          <EntityRows>
            <SettingsRow
              icon={Smartphone}
              title={status.phase === 'settingUp' ? t('intro.resume') : t('intro.startTitle')}
              sub={status.phase === 'settingUp' ? undefined : t('intro.startLead')}
              onClick={() => setSettingUp(true)}
            />
            {status.phase === 'settingUp' && (
              <SettingsRow
                icon={X}
                title={t('intro.cancelSetup')}
                onClick={() => setConfirmingCancel(true)}
              />
            )}
            <SettingsRow
              icon={Link2}
              title={t('intro.joinTitle')}
              sub={t('intro.joinLead')}
              onClick={() => setChoosing(true)}
            />
          </EntityRows>
          <EntityRows>
            <SettingsRow
              icon={Info}
              title={t('whatSyncs.title')}
              onClick={() => setWhatSyncsOpen(true)}
            />
          </EntityRows>
        </>
      )}

      {status && syncOn && (
        <>
          <SyncStatusBlock
            status={status}
            onRepair={() => setOpen('repair')}
            onTurnOff={() => setOpen('turnOff')}
            onRejoin={() => setOpen('rejoin')}
            onRemove={(id, name) => setRemoving({ ids: [id], names: [name] })}
          />

          <SectionHead title={t('devices.title')} />
          <p className="mx-0.5 mb-2.5 mt-0 text-m-sub text-ink-3">{t('devices.description')}</p>
          <SyncDeviceRows
            devices={[...(groups?.active ?? []), ...(groups?.check ?? [])]}
            formerCount={groups?.former.length ?? 0}
            formerNews={formerHasNews(groups?.former ?? [])}
            onRename={setRenaming}
            onOpen={(device) => setViewing(device.id)}
            onOpenFormer={() => setFormerOpen(true)}
          />
          {!status.removalSupported && (
            <p className="mx-0.5 mb-3.5 mt-0 text-m-sub text-ink-3" data-testid="sync-unsupported">
              {t('devices.unsupported')}
            </p>
          )}
          <EntityRows>
            <SettingsRow
              icon={Plus}
              title={t('phone.addDevice')}
              sub={addWaits ? t('status.needsServer') : undefined}
              disabled={addWaits}
              onClick={() => setAdding(true)}
            />
            {enterCodeRow}
          </EntityRows>

          {status.serverAddress && status.ownServer && (
            <EntityRows>
              <SettingsRow
                icon={Globe}
                title={t('server.change')}
                onClick={() => setOpen('server')}
              />
            </EntityRows>
          )}

          <KitSection status={status} />

          <SectionHead title={t('danger.title')} />
          <EntityRows>
            <SettingsRow
              icon={Unplug}
              title={t('turnOff.button')}
              sub={hosted ? t(paid ? 'turnOff.hintPaid' : 'turnOff.hintHosted') : t('turnOff.hint')}
              onClick={() => setOpen('turnOff')}
            />
            <SettingsRow
              icon={Eraser}
              danger
              title={hosted ? t('hostedDelete.button') : t('delete.button')}
              sub={
                server.blocked
                  ? t('status.needsServer')
                  : hosted
                    ? paid
                      ? `${t('hostedDelete.hint')} ${t('hostedDelete.paidNote')}`
                      : t('hostedDelete.hint')
                    : t('delete.hint')
              }
              disabled={server.blocked}
              onClick={() => setOpen('delete')}
            />
          </EntityRows>
          <EntityRows>
            <SettingsRow
              icon={Info}
              title={t('whatSyncs.title')}
              onClick={() => setWhatSyncsOpen(true)}
            />
          </EntityRows>
        </>
      )}

      <Sheet
        open={whatSyncsOpen}
        onOpenChange={setWhatSyncsOpen}
        title={t('whatSyncs.title')}
        description={t('whatSyncs.body')}
        footer={
          <Button
            className="h-auto min-h-12 flex-1 whitespace-normal rounded-[10px] py-2 text-center text-m-row"
            onClick={() => setWhatSyncsOpen(false)}
          >
            {tc('buttons.close')}
          </Button>
        }
      >
        <></>
      </Sheet>
      <RenameDeviceSheet
        device={renaming}
        onOpenChange={(next) => {
          if (!next) setRenaming(null);
        }}
      />
      <DeviceSheet
        device={viewedDevice}
        removalAvailable={removalAvailable(status)}
        keeping={keepDevice.isPending}
        onOpenChange={(next) => {
          if (!next) setViewing(null);
        }}
        onKeep={(device) => void keep(device)}
        onRemove={(device) => {
          setViewing(null);
          setRemoving({ ids: [device.id], names: [device.name] });
        }}
      />
      <FormerDevicesSheet
        devices={groups?.former ?? []}
        open={formerOpen}
        onOpenChange={setFormerOpen}
      />
      {/* Mounted only while open: unmounting forgets the typed password and a new kit */}
      {removing && (
        <RemoveDeviceSheet
          deviceIds={removing.ids}
          deviceNames={removing.names}
          onClose={() => setRemoving(null)}
        />
      )}
      <SyncBackupSavedSheet saved={saved} onClose={() => setSaved(null)} />
      <ConfirmSheet
        open={confirmingCancel}
        onOpenChange={(next) => {
          if (!turnOff.isPending) setConfirmingCancel(next);
        }}
        title={t('intro.cancelConfirm.title')}
        description={t('intro.cancelConfirm.description')}
        confirmLabel={t('intro.cancelSetup')}
        cancelLabel={t('intro.cancelConfirm.keep')}
        onConfirm={() => void cancelSetup()}
        isPending={turnOff.isPending}
      />
      <AddDeviceSheet
        open={adding}
        onOpenChange={setAdding}
        onPick={(way) => setFlow({ mode: 'add', way })}
      />
      <JoinChoiceSheet open={choosing} onOpenChange={setChoosing} onPick={joinWith} />
      {/* Mounted only while open: unmounting forgets the typed password and the server check */}
      {open === 'server' && <ChangeServerSheet onClose={() => setOpen(null)} />}
      <RecoveryJoinSheet open={open === 'kitJoin'} onOpenChange={close} onReplaced={replaced} />
      {/* Mounted only while a setup runs: unmounting forgets the Recovery Kit */}
      {settingUp && (
        <SetupSheet
          onClose={() => setSettingUp(false)}
          onJoin={() => {
            setSettingUp(false);
            setChoosing(true);
          }}
          onAddDevice={() => {
            setSettingUp(false);
            setAdding(true);
          }}
        />
      )}
      {/* Mounted only while a scan runs: unmounting cancels the camera and the pairing */}
      {flow && (
        <ScanFlow
          mode={flow.mode}
          way={flow.way}
          onDone={() => setFlow(null)}
          onReplaced={replaced}
        />
      )}
      <ReplaceConfirmSheet
        open={open === 'repair'}
        onOpenChange={close}
        title={t('repair.title')}
        description={t('repair.description')}
        confirmLabel={t('repair.confirm')}
        onConfirm={(password) => {
          // Closes the sheet itself before the repair starts (`repair`)
          void repair(password, null);
          return Promise.resolve();
        }}
      />
      <RepairUnsentSheet
        unsent={unsent?.impact ?? null}
        onConfirm={(shown) => {
          // The consent to exactly the numbers the sheet showed
          if (unsent) void repair(unsent.password, consentOf('repair', shown));
        }}
        onClose={() => setUnsent(null)}
      />
      <SyncPasswordSheet
        open={open === 'turnOff'}
        onOpenChange={close}
        title={t('turnOff.title')}
        description={sentences(locale, [t('phone.turnOffBody'), t('turnOff.noCutOff')])}
        note={pending > 0 ? t('turnOff.pendingChanges', { count: pending }) : undefined}
        confirmLabel={t('turnOff.confirm')}
        destructive
        onSubmit={turnOffNow}
      />
      <SyncPasswordSheet
        open={open === 'rejoin'}
        onOpenChange={close}
        title={t('rejoin.title')}
        description={t('rejoin.description')}
        confirmLabel={t('problem.rejoin.button')}
        closeOnSuccess={false}
        onSubmit={async (password) => {
          try {
            await turnOff.mutateAsync(password);
          } catch (error) {
            resetTurnOff();
            throw error;
          }
          // The password was the mutation's variable: it goes before the next sheet opens
          resetTurnOff();
          // Sync is off here now (the data stay): the join choice follows
          setOpen(null);
          setChoosing(true);
        }}
      />
      <SyncPasswordSheet
        needsServer
        open={open === 'delete'}
        onOpenChange={close}
        title={hosted ? t('hostedDelete.title') : t('delete.title')}
        description={
          hosted
            ? paid
              ? `${t('hostedDelete.description')} ${t('hostedDelete.paidNote')}`
              : t('hostedDelete.description')
            : `${t('delete.description')} ${deleteAfterwards}`
        }
        confirmLabel={hosted ? t('hostedDelete.confirm') : t('delete.confirm')}
        destructive
        onSubmit={async (password) => {
          if (hosted) {
            await deleteHostedAccount.mutateAsync(password);
            toast(t('hostedDelete.success'));
          } else {
            await deleteSyncedData.mutateAsync(password);
            toast(t('delete.success'));
          }
        }}
      />
    </SectionPage>
  );
}
