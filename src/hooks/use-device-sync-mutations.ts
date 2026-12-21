import { useEffect, useRef } from 'react';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { deviceSyncApi, portfolioApi } from '@/lib/tauri-api';
import { refreshAfterRemoteChanges } from '@/lib/device-sync-refresh';
import { HOSTED_ACCESS_KEY } from '@/hooks/use-hosted-access';
import { SERVER_USAGE_KEY } from '@/hooks/use-storage';
import { markPaymentPageOpened } from '@/utils/hosted-plans';
import type {
  KitCheck,
  RecoveryKit,
  RemovalOutcome,
  ReplaceConsentView,
  SyncBillingInterval,
  SyncNoticeKind,
  SyncPortalFlow,
} from '@shared/schema';

type KitJoin = Parameters<typeof deviceSyncApi.joinWithRecoveryKit>[0] & {
  consent: ReplaceConsentView;
};

/**
 * One mutation per `deviceSyncApi` write. Thin on purpose: the setup and Sync screens decide how a
 * failure is shown. Every one re-reads the status; the ones that change local data (finish setup,
 * turn off, delete, repair, re-sync) also run the full rule-7 refresh.
 */
/**
 * Key shared by the mutations that replace this device's data (repair, re-sync, joins): the app-wide
 * busy modal counts them with `useIsMutating`, whichever component started them.
 */
export const REPLACE_DEVICE_MUTATION_KEY = ['device-sync-replace-data'] as const;

export function useDeviceSyncMutations() {
  const queryClient = useQueryClient();

  const refreshSyncState = async () => {
    await Promise.all([
      queryClient.invalidateQueries({ queryKey: ['device-sync-status'] }),
      queryClient.invalidateQueries({ queryKey: ['device-sync-account'] }),
      queryClient.invalidateQueries({ queryKey: ['device-sync-profile-state'] }),
    ]);
  };
  const refreshLocalData = async () => {
    await refreshSyncState();
    await queryClient.invalidateQueries({ queryKey: ['device-sync-backups'] });
    await refreshAfterRemoteChanges(queryClient, portfolioApi.recordSnapshot);
  };

  const createAccount = useMutation({
    mutationFn: (relayUrl?: string) => deviceSyncApi.createAccount(relayUrl),
    onSuccess: refreshSyncState,
  });
  // gcTime 0: the mutation keeps the connection code (its variables) in state, so it leaves the
  // mutation cache with the screen; setup also `reset()`s it when it closes.
  const connectOwnServer = useMutation({
    mutationFn: (connectionCode: string) => deviceSyncApi.connectOwnServer(connectionCode),
    onSuccess: refreshSyncState,
    gcTime: 0,
  });
  const refreshHostedAccess = () => queryClient.invalidateQueries({ queryKey: HOSTED_ACCESS_KEY });
  const refreshServerUsage = () => queryClient.invalidateQueries({ queryKey: SERVER_USAGE_KEY });
  // gcTime 0: a voucher code is in the variables; setup also `reset()`s it when it closes.
  const hostedSetup = useMutation({
    mutationFn: (voucher?: string) => deviceSyncApi.hostedSetup(voucher),
    onSuccess: async () => {
      await Promise.all([refreshSyncState(), refreshHostedAccess(), refreshServerUsage()]);
    },
    gcTime: 0,
  });
  // Not finance data (rule 7 does not apply): redeeming re-reads the access, the sync status and
  // the server usage (a larger plan changes the storage card's limit).
  const redeemVoucher = useMutation({
    mutationFn: (code: string) => deviceSyncApi.redeemVoucher(code),
    onSuccess: async () => {
      await Promise.all([refreshSyncState(), refreshHostedAccess(), refreshServerUsage()]);
    },
    gcTime: 0,
  });
  // The checkout may make and store a Moony cloud account for setup; both pages may change the access
  const hostedCheckout = useMutation({
    mutationFn: (choice: { planId: string; interval: SyncBillingInterval }) =>
      deviceSyncApi.hostedCheckout(choice.planId, choice.interval),
    onSuccess: () => markPaymentPageOpened(),
    onSettled: async () => {
      await Promise.all([refreshSyncState(), refreshHostedAccess()]);
    },
  });
  const hostedPortal = useMutation({
    mutationFn: (flow: SyncPortalFlow) => deviceSyncApi.hostedPortal(flow),
    onSuccess: () => markPaymentPageOpened(),
    onSettled: async () => {
      await refreshHostedAccess();
    },
  });
  // gcTime 0: the kit holds its seed, so its result leaves the mutation cache with the screen.
  // The device password is required every time (audit M11) and TanStack Query keeps a mutation's
  // variables in its state, so the kit mutation takes none: the password travels in a ref that
  // `mutationFn` empties (the pattern of `unlockWithPassword` in `use-auth.tsx`). The setup screens
  // call `prepareKitWithPassword`, and `reset()` the mutation when the kit leaves the screen.
  const prepareKitPassword = useRef<string | null>(null);
  const prepareRecoveryKit = useMutation<RecoveryKit, Error, void>({
    mutationFn: async () => {
      const password = prepareKitPassword.current;
      prepareKitPassword.current = null;
      if (password === null) throw new Error('No password to prepare the kit with');
      return deviceSyncApi.prepareRecoveryKit(password);
    },
    gcTime: 0,
  });
  const prepareKitWithPassword = (password: string) => {
    prepareKitPassword.current = password;
    return prepareRecoveryKit.mutateAsync();
  };
  // gcTime 0 below: a password typed for turning off, delete, repair or re-sync is a mutation
  // variable and must not linger.
  const copyRecoveryCode = useMutation({ mutationFn: deviceSyncApi.copyRecoveryCode });
  const noteRecoveryKitSaved = useMutation({ mutationFn: deviceSyncApi.noteRecoveryKitSaved });
  const finishSetup = useMutation({
    mutationFn: ({ deviceName }: { deviceName: string }) => deviceSyncApi.finishSetup(deviceName),
    onSuccess: refreshLocalData,
  });
  const syncNow = useMutation({
    mutationFn: deviceSyncApi.syncNow,
    onSuccess: refreshSyncState,
  });
  // Only the status moves (what is left to fetch); the content itself arrives later, row by row
  const downloadEverything = useMutation({
    mutationFn: deviceSyncApi.downloadEverything,
    onSuccess: () => queryClient.invalidateQueries({ queryKey: ['device-sync-status'] }),
  });
  // No password: cancelling a setup that has not finished (with sync on it is required).
  const turnOff = useMutation({
    mutationFn: (password: string | void) =>
      deviceSyncApi.turnOff(typeof password === 'string' ? password : undefined),
    gcTime: 0,
    onSuccess: () => {
      // The answer taken while sync was on ("connected") must not outlive it: the setup asks anew
      queryClient.removeQueries({ queryKey: HOSTED_ACCESS_KEY });
      return refreshLocalData();
    },
  });
  const deleteSyncedData = useMutation({
    mutationFn: deviceSyncApi.deleteSyncedData,
    gcTime: 0,
    onSuccess: refreshLocalData,
  });
  // Sync goes off here and the account is gone: the rule-7 refresh, as deleting the synced data does
  const deleteHostedAccount = useMutation({
    mutationFn: (password: string) => deviceSyncApi.deleteHostedAccount(password),
    gcTime: 0,
    onSuccess: async () => {
      await refreshLocalData();
      await Promise.all([refreshHostedAccess(), refreshServerUsage()]);
    },
  });
  const repairDevice = useMutation({
    mutationKey: REPLACE_DEVICE_MUTATION_KEY,
    mutationFn: (password: string) => deviceSyncApi.repairDevice(password),
    gcTime: 0,
    onSuccess: refreshLocalData,
  });
  const resyncDevice = useMutation({
    mutationKey: REPLACE_DEVICE_MUTATION_KEY,
    mutationFn: ({ password, consent }: { password: string; consent: ReplaceConsentView }) =>
      deviceSyncApi.resyncDevice(password, consent),
    gcTime: 0,
    onSuccess: refreshLocalData,
  });
  // The password is a mutation variable: the dialog or sheet that asks for it calls `reset()` when
  // it leaves.
  const changeServerAddress = useMutation({
    mutationFn: ({ password, address }: { password: string; address: string }) =>
      deviceSyncApi.changeServerAddress(password, address),
    gcTime: 0,
    onSuccess: refreshSyncState,
  });
  // Joining with a kit replaces this device's data, like repair and re-sync.
  const joinWithRecoveryKit = useMutation({
    mutationKey: REPLACE_DEVICE_MUTATION_KEY,
    mutationFn: ({ consent, ...args }: KitJoin) => deviceSyncApi.joinWithRecoveryKit(args, consent),
    gcTime: 0,
    onSuccess: refreshLocalData,
  });
  // The password stays in the mutation state until the join succeeds; a dialog that closes
  // earlier (error, dismissed) calls `joinWithRecoveryKit.reset()`.
  useEffect(() => {
    if (joinWithRecoveryKit.isSuccess) joinWithRecoveryKit.reset();
  }, [joinWithRecoveryKit, joinWithRecoveryKit.isSuccess]);
  const deleteBackup = useMutation({
    mutationFn: deviceSyncApi.deleteBackup,
    gcTime: 0,
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: ['device-sync-backups'] });
      void queryClient.invalidateQueries({ queryKey: ['storage-overview'] });
    },
  });
  // Skipping a held change moves where this device is in the synced history; the round it asks
  // for brings the changes after it, and their refresh comes with `sync-data-changed`.
  const skipMissingChange = useMutation({
    mutationFn: ({ password, deviceId }: { password: string; deviceId: string }) =>
      deviceSyncApi.skipMissingChange(password, deviceId),
    gcTime: 0,
    onSuccess: async () => {
      await refreshSyncState();
      await queryClient.invalidateQueries({ queryKey: ['device-sync-held-gaps'] });
    },
  });
  const renameDevice = useMutation({
    mutationFn: deviceSyncApi.renameDevice,
    onSuccess: () => queryClient.invalidateQueries({ queryKey: ['device-sync-devices'] }),
  });

  // Removing devices. The password travels in a ref that `mutationFn` empties, so it never sits in
  // the mutation's variables (the pattern of `prepareKitWithPassword`); the outcome holds a new
  // kit's seed, hence gcTime 0, and the dialog `reset()`s it when the kit leaves the screen. A
  // removal changes no finance data (rule 7's portfolio keys do not apply): it re-reads the
  // device list and the status.
  type RemoveArgs = { deviceIds: string[]; alsoRemove: string[]; newKit: boolean; consent: string };
  const removePassword = useRef<string | null>(null);
  const removeDevices = useMutation<RemovalOutcome, Error, RemoveArgs>({
    mutationFn: async (args) => {
      const password = removePassword.current;
      removePassword.current = null;
      if (password === null) throw new Error('No password to remove devices with');
      return deviceSyncApi.removeDevices({ password, ...args });
    },
    gcTime: 0,
    onSettled: async () => {
      await refreshSyncState();
      await queryClient.invalidateQueries({ queryKey: ['device-sync-devices'] });
    },
  });
  const removeDevicesWithPassword = (password: string, args: RemoveArgs) => {
    removePassword.current = password;
    return removeDevices.mutateAsync(args);
  };
  // "Je moje": the plan's consent covers the device's verdict, so a plan re-reads after it.
  const keepDevice = useMutation({
    mutationFn: deviceSyncApi.keepDevice,
    onSuccess: async () => {
      await refreshSyncState();
      await queryClient.invalidateQueries({ queryKey: ['device-sync-devices'] });
      await queryClient.invalidateQueries({ queryKey: ['device-sync-removal-plan'] });
    },
  });
  // Local only: the list changes, nothing else does
  const hideFormerDevices = useMutation({
    mutationFn: deviceSyncApi.hideFormerDevices,
    onSuccess: () => queryClient.invalidateQueries({ queryKey: ['device-sync-devices'] }),
  });
  // The device list was on screen: the status drops the plain notices the list now holds. The
  // list itself is not re-read (its marks stay as they are for seven days more).
  const listShown = useMutation<void, Error, { deviceIds: string[]; kit: boolean }>({
    mutationFn: ({ deviceIds, kit }) => deviceSyncApi.listShown(deviceIds, kit),
    onSuccess: refreshSyncState,
  });
  const printRecoveryKit = useMutation({ mutationFn: deviceSyncApi.printRecoveryKit });
  // The typed code is a variable: gcTime 0 keeps it out of the cache.
  const checkRecoveryKit = useMutation<KitCheck, Error, string>({
    mutationFn: deviceSyncApi.checkRecoveryKit,
    gcTime: 0,
  });
  // "Zavřít", "Rozumím", "Vím o tom": the status is re-read (it no longer carries the notice).
  // A kind alone, or for `newDevices` the kind and the IDs the person saw.
  const dismissNotice = useMutation<
    void,
    Error,
    SyncNoticeKind | { kind: SyncNoticeKind; devices?: string[] }
  >({
    mutationFn: (notice) =>
      typeof notice === 'string'
        ? deviceSyncApi.dismissNotice(notice)
        : deviceSyncApi.dismissNotice(notice.kind, notice.devices),
    onSuccess: refreshSyncState,
  });
  // "Mám je", or after "Odebrat je": lifts the push hold of a device that joined with the kit.
  const kitJoinDecided = useMutation({
    mutationFn: deviceSyncApi.kitJoinDecided,
    onSuccess: async () => {
      await refreshSyncState();
      await queryClient.invalidateQueries({ queryKey: ['device-sync-devices'] });
    },
  });

  return {
    removeDevices,
    removeDevicesWithPassword,
    keepDevice,
    hideFormerDevices,
    listShown,
    printRecoveryKit,
    checkRecoveryKit,
    dismissNotice,
    kitJoinDecided,
    createAccount,
    connectOwnServer,
    hostedSetup,
    redeemVoucher,
    hostedCheckout,
    hostedPortal,
    deleteHostedAccount,
    prepareRecoveryKit,
    prepareKitWithPassword,
    copyRecoveryCode,
    noteRecoveryKitSaved,
    finishSetup,
    syncNow,
    downloadEverything,
    turnOff,
    deleteSyncedData,
    repairDevice,
    resyncDevice,
    changeServerAddress,
    joinWithRecoveryKit,
    deleteBackup,
    skipMissingChange,
    renameDevice,
  };
}
