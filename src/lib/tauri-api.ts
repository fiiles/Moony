/**
 * Tauri API Client
 *
 * Wraps Tauri invoke calls to provide a consistent API for the frontend.
 * Replaces the HTTP-based API client from the Express.js version.
 */

import { invoke, type InvokeArgs, type InvokeOptions } from '@tauri-apps/api/core';
import type { Options as NotificationOptions } from '@tauri-apps/plugin-notification';
import i18n from '@/i18n';
import { toApiError } from '@/lib/api-error';
import { duringOwnSystemScreen } from '@/utils/own-system-screen';
import type { ResolvedTheme } from '@/utils/theme';
import type {
  AssetLogo,
  AssetValuation,
  InsertStockDividend,
  StockDividend,
  StockDividendList,
  InsertAssetValuation,
  LoanEvent,
  InsertLoanEvent,
  OnboardingProgress,
  Milestone,
  MilestoneKind,
  MilestoneState,
  BackupManifest,
  BackupInspection,
  DataLocation,
  ExportSummary,
  IntegrityReport,
  BiometricStatus,
  DemoStatus,
  BiometryType,
  UserProfile,
  SavingsAccountZone,
  StockInvestment,
  CryptoInvestment,
  InvestmentTransaction,
  InsertInvestmentTransaction,
  CryptoTransaction,
  Bond,
  InsertBond,
  Loan,
  InsertLoan,
  LoanSchedule,
  RealEstate,
  InsertRealEstate,
  RealEstateOneTimeCost,
  InsertRealEstateOneTimeCost,
  RealEstatePhotoBatch,
  RealEstatePhoto,
  RealEstateDocument,
  InsurancePolicy,
  InsertInsurancePolicy,
  InsuranceDocument,
  AttachmentKind,
  AttachmentContent,
  AttachmentStatus,
  OtherAsset,
  InsertOtherAsset,
  OtherAssetTransaction,
  InsertOtherAssetTransaction,
  DatedFact,
  PortfolioHistoryResponse,
  PortfolioMetrics,
  HistoryStatus,
  PriceStatus,
  BudgetGoal,
  BudgetGoalInterval,
  InsertBudgetGoal,
  BudgetingTransaction,
  BudgetingReport,
  SpendingPlan,
  InsertSpendingPlan,
  SpendingPlanAssignment,
  SpendingPlanSummary,
  SpendingPlansOverview,
  SpendingPlanDetail,
  PlanCandidateFilters,
  PlanCandidatesResult,
  ReportTransaction,
  EffectiveTransactionFlow,
  CashflowPeriod,
  CashflowReport,
  CashflowActuals,
  FxSnapshot,
  FxHistoryQuotes,
  CashflowItem,
  SetCashflowPlanInclusion,
  ProjectionInput,
  ProjectionSettings,
  PortfolioProjection,
  // Bank account types
  BankAccountWithInstitution,
  BankAccount,
  InsertBankAccount,
  Institution,
  BankTransaction,
  FlowKind,
  InsertBankTransaction,
  TransactionCategory,
  InsertTransactionCategory,
  UpdateTransactionCategory,
  CategoryUsage,
  TransactionFilters,
  TransactionQueryResult,
  CsvPreset,
  CsvPreviewResult,
  InferredColumns,
  LearnedCsvFormat,
  InsertLearnedCsvFormat,
  CsvImportPreview,
  CsvImportResult,
  CsvImportConfigInput,
  CsvImportBatch,
  StatementInspection,
  StatementImportOptionsInput,
  InsertBalanceRecord,
  InsertStatementBalances,
  StatementBalancesOutcome,
  BankBalanceRecord,
  // Stock tags types
  StockTag,
  InsertStockTag,
  StockTagGroup,
  InsertStockTagGroup,
  StocksAnalysis,
  StockPositions,
  StockPosition,
  InvestmentWithDetails,
  CryptoPositions,
  StockPerformance,
  StockPerformanceRequest,
  PurchasePriceProposal,
  StockBenchmark,
  TickerValueHistoryReport,
  McpServerStatus,
  // Stock Monitor types
  WatchedStock,
  WatchedStockRow,
  StockMonitorDetail,
  StockPricePoint,
  // Company data types
  StockCompanyInfo,
  // Categorization types
  CategorizationResult,
  TransactionInput,
  CategorizationRule,
  CategorizationStats,
  LearnedPayeeEntry,
  InsertScopedLearning,
  ChangedRow,
  RecategorizationPreview,
  CategorizeQueue,
  CustomRule,
  CustomRuleInput,
  RuleHitCount,
  RuleMatchPreview,
  CategorizationOverview,
  RulePackInfo,
  PackRuleInfo,
  SavedStockImportFormat,
  StockCsvInspectOptions,
  StockCsvInspection,
  StockImportBatch,
  StockImportConfig,
  StockImportPreview,
  StockImportResult,
  StockImportUndoResult,
  StockSplit,
  InsertStockSplit,
  StockSplitApplyResult,
  StockSplitCheck,
  StockInstrumentQuery,
  StockInstrumentResolution,
  SyncProfileState,
  SyncServerCheck,
  SyncStatus,
  SyncAccount,
  RecoveryKit,
  KitFileKind,
  KitSaveOutcome,
  SyncDevice,
  RemovalPlan,
  RemovalOutcome,
  KitCheck,
  SyncNoticeKind,
  PairingView,
  ReplaceImpactView,
  ReplaceConsentView,
  ReplaceOutcomeView,
  SyncBackupEntry,
  HeldGapView,
  SpaceTaker,
  StorageOverview,
  SyncServerUsage,
  SyncStorageNotice,
  SyncAccessNotice,
  SyncBillingInterval,
  SyncHostedAccess,
  SyncHostedPlans,
  SyncPortalFlow,
} from '../../shared/schema';

// Backend error keys (`validation.*`, `auth.*`) and the generic `errors.*` messages live in common.json.
const translateCommon = (key: string, options?: Record<string, unknown>): string =>
  i18n.t(key, { ...options, ns: 'common' }) as string;

// Generic invoke wrapper with error handling. Every failure is thrown as an `ApiError` whose
// `message` is already localized (see `src/lib/api-error.ts`); the raw backend text stays in
// `error.raw` and in the console.
async function tauriInvoke<T>(
  command: string,
  args?: InvokeArgs,
  options?: InvokeOptions
): Promise<T> {
  try {
    return await invoke<T>(command, args, options);
  } catch (error) {
    console.error(`Tauri command ${command} failed:`, error);
    throw toApiError(error, translateCommon);
  }
}

/**
 * Android 17: asks for local network access when the sync server in `input` (what the command
 * that follows takes; `null` for the server this profile syncs with) is on the local network and
 * the phone may not reach it yet (`sync_allow_local_network`). The system's prompt hides the page
 * there, so only this short call is marked as the app's own screen (`utils/own-system-screen.ts`),
 * never the sync command itself. A refusal rejects with `validation.syncLocalNetworkDenied`.
 * Nothing is called on iOS (which asks by itself) or on the desktop.
 */
async function allowLocalNetwork(input: string | null): Promise<void> {
  const platform: string = import.meta.env.TAURI_ENV_PLATFORM ?? '';
  if (!platform.startsWith('android')) return;
  await duringOwnSystemScreen(() => tauriInvoke<void>('sync_allow_local_network', { input }));
}

// ============================================================================
// Auth API
// ============================================================================

export const authApi = {
  checkSetup: () => tauriInvoke<boolean>('check_setup'),

  // 2-Phase Setup. The master key and the salt stay in the backend between the two calls; only
  // the recovery key comes out, for the user to write down.
  prepareSetup: () => tauriInvoke<{ recoveryKey: string }>('prepare_setup'),

  confirmSetup: (data: {
    name: string;
    surname: string;
    email: string;
    password: string;
    language?: string;
    currency?: string;
  }) => tauriInvoke<UserProfile>('confirm_setup', { data }),

  unlock: (password: string) => tauriInvoke<UserProfile>('unlock', { password }),

  // 2-Phase Recovery (password reset using recovery key)
  prepareRecover: (data: { recoveryKey: string; newPassword: string }) =>
    tauriInvoke<{ recoveryKey: string }>('prepare_recover', { data }),

  confirmRecover: (data: { oldRecoveryKey: string; newPassword: string; newRecoveryKey: string }) =>
    tauriInvoke<UserProfile>('confirm_recover', { data }),

  logout: () => tauriInvoke<void>('logout'),

  isAuthenticated: () => tauriInvoke<boolean>('is_authenticated'),

  getProfile: () => tauriInvoke<UserProfile | null>('get_user_profile'),

  updateProfile: (updates: Partial<UserProfile>) =>
    tauriInvoke<UserProfile>('update_user_profile', { updates }),

  // 2-Phase Change Password
  prepareChangePassword: (data: { currentPassword: string }) =>
    tauriInvoke<{ recoveryKey: string }>('prepare_change_password', { data }),

  confirmChangePassword: (data: {
    currentPassword: string;
    newPassword: string;
    recoveryKey: string;
  }) => tauriInvoke<void>('confirm_change_password', { data }),

  /** With `deleteSyncedData`, the device password is checked first (owner decision O-1). */
  deleteAccount: (deleteSyncedData = false, password?: string) =>
    tauriInvoke<void>('delete_account', { deleteSyncedData, password: password ?? null }),

  setMcpServerEnabled: (enabled: boolean) =>
    tauriInvoke<UserProfile>('set_mcp_server_enabled', { enabled }),

  getMcpServerStatus: () => tauriInvoke<McpServerStatus>('get_mcp_server_status'),

  getMcpServerToken: () => tauriInvoke<string | null>('get_mcp_server_token'),

  setMcpServerPort: (port: number) => tauriInvoke<void>('set_mcp_server_port', { port }),

  regenerateMcpToken: () => tauriInvoke<string>('regenerate_mcp_token'),
};

// ============================================================================
// Demo profile API (ADR 0037)
// ============================================================================

/**
 * The demo profile: Alex Meyer's synthetic data in its own folder, opened with no password and
 * offered only while no real profile exists. `status().active` tells a reloaded webview that the
 * demo is still open. While it is open, sync, the MCP server, biometric unlock, backups, the
 * password, recovery and account deletion refuse with `auth.notInDemo`.
 */
export const demoApi = {
  status: () => tauriInvoke<DemoStatus>('demo_status'),

  /** Opens the stored demo, or generates it first, in `language`. */
  open: (language: string) => tauriInvoke<UserProfile>('demo_open', { language }),

  /** Throws the open demo away and generates it again in its current language. */
  reset: () => tauriInvoke<UserProfile>('demo_reset'),

  /** Closes the demo (as a lock does); it stays on disk. */
  close: () => tauriInvoke<void>('demo_close'),

  /** Deletes the stored demo (closing it first when open). */
  discard: () => tauriInvoke<void>('demo_discard'),
};

// ============================================================================
// Biometric unlock API (phones and desktop)
// ============================================================================

/**
 * The master key stays in Rust: these app commands call the keychain plugin from the backend.
 * `reason` is the localized text the system prompt shows.
 */
export const biometricApi = {
  status: () => tauriInvoke<BiometricStatus>('biometric_unlock_status'),

  enable: (reason: string) => tauriInvoke<void>('enable_biometric_unlock', { reason }),

  disable: () => tauriInvoke<void>('disable_biometric_unlock'),

  unlock: (reason: string) => tauriInvoke<UserProfile>('unlock_with_biometrics', { reason }),
};

/** `plugin:moony-keychain|status`: whether a biometry-protected secret can be stored right now. */
export interface KeychainStatus {
  available: boolean;
  biometryType: BiometryType;
}

/**
 * The commands of the in-repo keychain plugin (`src-tauri/plugins/moony-keychain`) the webview
 * may call; its `guest-js/index.ts` documents them but sits outside the app's build. `store`,
 * `retrieve` and `remove` carry the database key and stay on the Rust side. Phones only: on the
 * desktop shell the commands do not exist and the calls reject.
 */
export const keychainApi = {
  status: () => tauriInvoke<KeychainStatus>('plugin:moony-keychain|status'),

  /** Blur the app in the app switcher (on by default in the plugin). */
  setPrivacyScreen: (enabled: boolean) =>
    tauriInvoke<void>('plugin:moony-keychain|set_privacy_screen', { enabled }),

  /**
   * Sets the status bar style outright (`plugin:moony-keychain|set_status_bar_style`): dark icons
   * over the light theme, light icons over the dark one. Phones only (the iOS and Android halves
   * of the plugin); the desktop shell has no such command and the call rejects.
   */
  setStatusBarStyle: (theme: ResolvedTheme) =>
    tauriInvoke<void>('plugin:moony-keychain|set_status_bar_style', { theme }),
};

/**
 * The notification plugin's `notify`, awaited. The plugin's own `sendNotification` goes through the
 * page's `Notification` shim, which returns before the plugin has the notification: a refusal (a
 * time that has passed) never comes back, and a check of what is pending right after can run
 * before the plugin stored the last ones (on Android `show` arrived seconds later after unlock).
 * Only the phones schedule (`use-notification-schedule.ts`); both shells show the storage notices at once (`use-storage-notices.ts`).
 */
export const notificationsApi = {
  schedule: (options: NotificationOptions) =>
    tauriInvoke<void>('plugin:notification|notify', { options }),
};

// ============================================================================
// Device sync API
// ============================================================================

/**
 * Device sync (`commands/sync.rs`). Every call but `featureEnabled`, `profileState` and `turnOff`
 * (which work in every build) rejects with
 * `validation.syncUnavailable` while the flag is off. The relay is the one at the stored account's
 * address; `createAccount` picks it (`undefined`: the default relay).
 */
export const deviceSyncApi = {
  featureEnabled: () => tauriInvoke<boolean>('sync_feature_enabled'),

  /** Works without the flag, read-only: whether this profile has sync on. */
  profileState: () => tauriInvoke<SyncProfileState>('sync_profile_state'),

  getStatus: () => tauriInvoke<SyncStatus>('get_sync_status'),

  /**
   * Asks for the full content of a document or photo that is not on this device. Content that is
   * here, or that cannot arrive as things stand, is left as it is; resolves with its state.
   */
  downloadAttachment: (kind: AttachmentKind, id: string) =>
    tauriInvoke<AttachmentContent>('sync_attachment_download', { kind, id }),

  /** "Try again" on a document or photo that failed to move, up or down; resolves with its state. */
  retryAttachment: (kind: AttachmentKind, id: string) =>
    tauriInvoke<AttachmentContent>('sync_attachment_retry', { kind, id }),

  /**
   * "Download everything": asks for every full content not on this device. Resolves with how many
   * rows have their full content asked for and not here afterwards, those asked for earlier
   * included, so calling it twice resolves with the same number; 0 while sync is off.
   */
  downloadEverything: () => tauriInvoke<number>('sync_download_everything'),

  createAccount: (relayUrl?: string) =>
    tauriInvoke<SyncAccount>('sync_create_account', { relayUrl: relayUrl ?? null }),

  /** `input`: a server address or a connection code; the code is never logged. */
  checkServer: async (input: string) => {
    await allowLocalNetwork(input);
    return tauriInvoke<SyncServerCheck>('sync_check_server', { input });
  },

  connectOwnServer: async (connectionCode: string) => {
    await allowLocalNetwork(connectionCode);
    return tauriInvoke<SyncAccount>('sync_connect_own_server', { connectionCode });
  },

  getAccount: () => tauriInvoke<SyncAccount>('sync_get_account'),

  /**
   * The kit during setup only, behind the device password every time (an empty one is
   * `validation.syncPasswordNeeded`); after setup a new kit comes only with a removal
   * (`removeDevices`), never again. Opens the ten-minute window for `copyRecoveryCode`,
   * `printRecoveryKit` and `saveRecoveryKit`.
   */
  prepareRecoveryKit: (password: string) =>
    tauriInvoke<RecoveryKit>('sync_prepare_recovery_kit', { password }),

  /**
   * Copies the recovery code natively and clears it after 60 s if unchanged. `false`: not
   * supported here (Linux, Android), so the UI copies itself; any other failure is
   * `validation.syncCopyFailed`. Only within the window of `prepareRecoveryKit` or of a removal
   * that made a new kit (`validation.syncPasswordRequired` otherwise).
   */
  copyRecoveryCode: () => tauriInvoke<boolean>('sync_copy_recovery_code'),

  /**
   * Desktop only (`validation.syncUnavailable` on a phone, which saves through the Files picker):
   * Rust opens the save dialog and writes `contents` (the rendered kit, holding its recovery code;
   * a page with no script or inline handler) owner-only: mode 0600 at creation on macOS and Linux,
   * the chosen folder's permissions on Windows. `saved: false` when the dialog was closed;
   * `syncedFolder` when the folder looks synced to a cloud service. Same window as
   * `copyRecoveryCode`.
   */
  saveRecoveryKit: (kind: KitFileKind, contents: string) =>
    tauriInvoke<KitSaveOutcome>('sync_save_recovery_kit', { kind, contents }),

  /**
   * Phone only (`validation.syncUnavailable` on the desktop, which saves with
   * `saveRecoveryKit`): the kit's page was saved through the Files picker, so the kit counts as
   * kept in a cloud folder (the picker does not say where it went; a removal then replaces it).
   * Same window as `copyRecoveryCode`.
   */
  noteRecoveryKitSaved: () => tauriInvoke<void>('sync_note_recovery_kit_saved'),

  /**
   * Opens the print dialog while the kit's print stylesheet shows only the kit sheet (desktop);
   * the kit then counts as printed. Same window as `copyRecoveryCode`.
   */
  printRecoveryKit: () => tauriInvoke<void>('sync_print_recovery_kit'),

  /**
   * Finishes setup (`validation.syncRecoveryKitNotConfirmed` unless the kit was copied, printed or
   * saved first). `recoveryKit` of the returned status is `null` when the server already held
   * another kit: the person makes a new one at once.
   */
  finishSetup: (deviceName: string) => tauriInvoke<SyncStatus>('sync_finish_setup', { deviceName }),

  syncNow: () => tauriInvoke<void>('sync_now'),

  /**
   * Android 17, once after an unlock: asks for local network access when this profile syncs with
   * a server on the local network and the phone may not reach it (a restored profile, a
   * permission taken back); a round follows. Nothing elsewhere. A refusal rejects.
   */
  allowLocalNetwork: () => allowLocalNetwork(null),

  /**
   * Turns sync off on this device. With sync on the device password is required; cancelling a
   * setup that has not finished needs none.
   */
  turnOff: (password?: string) =>
    tauriInvoke<void>('sync_turn_off', { password: password ?? null }),

  deleteSyncedData: (password: string) =>
    tauriInvoke<void>('sync_delete_synced_data', { password }),

  /** Repairs a capture-broken device once the password is checked; its backup and what is only in it. */
  repairDevice: (password: string) =>
    tauriInvoke<ReplaceOutcomeView>('sync_repair_device', { password }),

  /**
   * Re-syncs this device from the vault within `consent` (what the confirmation showed); what it
   * could not send stays only in the backup, and the outcome says how much.
   */
  resyncDevice: (password: string, consent: ReplaceConsentView) =>
    tauriInvoke<ReplaceOutcomeView>('sync_resync_device', { password, consent }),

  /**
   * Moves a device that syncs to another address of the same sync server (the address of a
   * connection code is read too; its account is ignored), once the device password is checked.
   * The server must prove it is the same one; the engine restarts on the new address.
   */
  changeServerAddress: async (password: string, address: string) => {
    await allowLocalNetwork(address);
    return tauriInvoke<SyncStatus>('sync_change_server_address', { password, address });
  },

  /** What a join, repair or re-sync would put at stake now; a confirmation loads it when it opens. */
  replaceImpact: () => tauriInvoke<ReplaceImpactView>('sync_replace_impact'),

  /** The backups joins, repairs and re-syncs made, newest first. */
  listBackups: () => tauriInvoke<SyncBackupEntry[]>('sync_list_backups'),

  /** The sync server's part of the storage card; `null` with sync off or an older server. */
  serverUsage: () => tauriInvoke<SyncServerUsage | null>('sync_server_usage'),

  /** The storage notice to show now, once per episode on this device; usually `null`. */
  storageNotice: () => tauriInvoke<SyncStorageNotice | null>('sync_storage_notice'),

  /** Whether Moony cloud's sign-up (its setup card and the voucher fields) is offered in this build. */
  hostedOffered: () => tauriInvoke<boolean>('sync_hosted_offered'),

  /** What the Moony cloud account this profile knows may do; `null` without one. */
  hostedAccess: () => tauriInvoke<SyncHostedAccess | null>('sync_hosted_access'),

  /**
   * Setup's way into Moony cloud without a connection code: the account this profile knows, or
   * with a voucher (desktop only) a new one.
   */
  hostedSetup: (voucher?: string) =>
    tauriInvoke<SyncAccount>('sync_hosted_setup', { voucher: voucher ?? null }),

  /** Redeems a voucher on the Moony cloud account this profile syncs with (desktop only). */
  redeemVoucher: (code: string) => tauriInvoke<SyncHostedAccess>('sync_redeem_voucher', { code }),

  /** Deletes the Moony cloud account and its synced data, then turns sync off here. */
  deleteHostedAccount: (password: string) =>
    tauriInvoke<void>('sync_delete_hosted_account', { password }),

  /** The access notice to show now, once per episode on this device; usually `null`. */
  accessNotice: () => tauriInvoke<SyncAccessNotice | null>('sync_access_notice'),

  /** Whether Moony cloud sells plans now, and which (desktop; refused on the phone and in the demo). */
  hostedPlans: () => tauriInvoke<SyncHostedPlans>('sync_hosted_plans'),

  /** Opens the payment page for a plan in the browser (desktop). Its address never reaches the web view. */
  hostedCheckout: (planId: string, interval: SyncBillingInterval) =>
    tauriInvoke<void>('sync_hosted_checkout', { planId, interval }),

  /** Opens the subscription page in the browser (desktop): manage it, or change its plan. */
  hostedPortal: (flow: SyncPortalFlow) => tauriInvoke<void>('sync_hosted_portal', { flow }),

  /** Deletes a listed sync backup for good (confirm first). */
  deleteBackup: (path: string) => tauriInvoke<void>('sync_delete_backup', { path }),

  /** Changes held because something they need never arrived, the oldest first. */
  heldGaps: () => tauriInvoke<HeldGapView[]>('sync_held_gaps'),

  /**
   * Skips the held change of `deviceId` once the device password is checked; refused
   * (`validation.syncGapNotSkippableYet`) before its `skippableAt`. `false`: nothing was skipped
   * (it arrived meanwhile).
   */
  skipMissingChange: (password: string, deviceId: string) =>
    tauriInvoke<boolean>('sync_skip_missing_change', { password, deviceId }),

  /**
   * Phones only: copies a listed sync backup to Documents for the Files sheet; hand the returned
   * path to `dataApi.finishBackupExport`.
   */
  stageSyncBackupExport: (path: string) =>
    tauriInvoke<string>('stage_sync_backup_export', { path }),

  /** Debug builds with the developer tools only: one line with both timings. */
  debugCaptureOverhead: (rows: number) =>
    tauriInvoke<string>('sync_debug_capture_overhead', { rows }),

  /**
   * Shows a pairing code once the device password is checked: as the holder with sync on, as
   * the joiner without (then `deviceName` is required and `relayUrl` may name a sync server).
   */
  pairingStart: (opts: { password: string; relayUrl?: string; deviceName?: string }) =>
    tauriInvoke<PairingView>('sync_pairing_start', {
      relayUrl: opts.relayUrl ?? null,
      deviceName: opts.deviceName ?? null,
      password: opts.password,
    }),

  /** Answers a scanned pairing code once the device password is checked. */
  pairingScan: async (code: string, opts: { password: string; deviceName?: string }) => {
    // Only a pairing code names a server; any other text is not looked at as an address
    if (code.trim().startsWith('moony-pair:')) await allowLocalNetwork(code);
    return tauriInvoke<PairingView>('sync_pairing_scan', {
      code,
      deviceName: opts.deviceName ?? null,
      password: opts.password,
    });
  },

  /** One step of waiting; poll every 2 s while the view waits. */
  pairingPoll: () => tauriInvoke<PairingView>('sync_pairing_poll'),

  /**
   * The person confirmed. The holder passes the six digits typed from the joining device's screen
   * (a wrong code answers `syncPairingCodeMismatch`, three end the pairing); the joiner passes
   * nothing.
   */
  pairingConfirm: (typedCode?: string) =>
    tauriInvoke<PairingView>('sync_pairing_confirm', { typedCode: typedCode ?? null }),

  pairingCancel: () => tauriInvoke<void>('sync_pairing_cancel'),

  /** Joins with the received sync details (view `received`) within `consent`; the outcome. */
  pairingJoin: (consent: ReplaceConsentView) =>
    tauriInvoke<ReplaceOutcomeView>('sync_pairing_join', { consent }),

  /**
   * Joins with a Sync Recovery Kit (its QR text, or the typed 19-group code, which holds the
   * account) within `consent`; the outcome.
   */
  joinWithRecoveryKit: async (
    args: {
      code: string;
      relayUrl?: string;
      deviceName: string;
      password: string;
    },
    consent: ReplaceConsentView
  ) => {
    // The server is in the Kit's QR text or typed beside the code. A typed code is a secret and
    // names no server: it is never passed on as an address
    const server = args.code.trim().startsWith('moony-recover:')
      ? args.code
      : (args.relayUrl ?? '').trim();
    if (server !== '') await allowLocalNetwork(server);
    return tauriInvoke<ReplaceOutcomeView>('sync_join_with_recovery_kit', {
      code: args.code,
      relayUrl: args.relayUrl ?? null,
      deviceName: args.deviceName,
      password: args.password,
      consent,
    });
  },

  listDevices: () => tauriInvoke<SyncDevice[]>('sync_list_devices'),

  renameDevice: (name: string) => tauriInvoke<void>('sync_rename_device', { name }),

  /**
   * What removing `deviceIds` (and the ticked `alsoRemove`, and a new recovery kit when `newKit`)
   * would do, with the `consent` `removeDevices` takes back. `refresh` wakes a sync round first so
   * the list is as new as it can be: the dialog asks for it once, on open, not on every tick.
   */
  removalPlan: (deviceIds: string[], alsoRemove: string[], newKit: boolean, refresh: boolean) =>
    tauriInvoke<RemovalPlan>('sync_removal_plan', { deviceIds, alsoRemove, newKit, refresh }),

  /**
   * Removes the devices (and makes a new kit when the plan says so) once the device password is
   * checked, within the plan's `consent`. A new kit comes with the outcome, once; the copy window
   * opens for it. A plan that changed meanwhile is `validation.syncRemovalPlanChanged`.
   */
  removeDevices: (args: {
    password: string;
    deviceIds: string[];
    alsoRemove: string[];
    newKit: boolean;
    consent: string;
  }) =>
    tauriInvoke<RemovalOutcome>('sync_remove_devices', {
      password: args.password,
      deviceIds: args.deviceIds,
      alsoRemove: args.alsoRemove,
      newKit: args.newKit,
      consent: args.consent,
    }),

  /** "Ověřit sadu": reads a typed code or a scanned QR; no password, nothing is sent anywhere. */
  checkRecoveryKit: (code: string) => tauriInvoke<KitCheck>('sync_check_recovery_kit', { code }),

  /**
   * "Je moje": keeps a "Zkontrolujte" device; helps only until the next key change. `false`:
   * nothing to keep (already kept, this device, an entry not pinned or trusted, or one gone),
   * never an error.
   */
  keepDevice: (deviceId: string) => tauriInvoke<boolean>('sync_keep_device', { deviceId }),

  /**
   * "Odstranit ze seznamu" / "Odstranit vše": takes former devices off this device's list. Local
   * only, no password, no server; the devices stay blocked (their trust entries stay). IDs that are
   * not former devices now are passed over.
   */
  hideFormerDevices: (deviceIds: string[]) =>
    tauriInvoke<void>('sync_hide_former_devices', { deviceIds }),

  /**
   * Settings → Sync is on screen with the device list loaded: `deviceIds` are the rows it shows,
   * `kit` whether the recovery kit's row is among them. Their news counts as shown from now (the
   * mark stays seven days more) and the plain notices of the same events end. Local only.
   */
  listShown: (deviceIds: string[], kit: boolean) =>
    tauriInvoke<void>('sync_list_shown', { deviceIds, kit }),

  /**
   * "Mám je" (`removeThem` false) or after "Odebrat je" (true): lifts the push hold of a kit
   * joiner. `validation.syncRemovalPending` while the removal is still running or a listed device
   * is still active ("Odebrání ještě probíhá").
   */
  kitJoinDecided: (removeThem: boolean) =>
    tauriInvoke<void>('sync_kit_join_decided', { removeThem }),

  /**
   * "Zavřít", "Rozumím", "Vím o tom": dismisses one notice of the status. For `newDevices`,
   * `devices` are the IDs the person saw: only those entries go (omitted: the whole list).
   */
  dismissNotice: (kind: SyncNoticeKind, devices?: string[]) =>
    tauriInvoke<void>('sync_dismiss_notice', { kind, devices: devices ?? null }),
};

// ============================================================================
// Investments API
// ============================================================================

export const investmentsApi = {
  /** Every stock position valued in `reportCurrency`. */
  getAll: (reportCurrency: string) =>
    tauriInvoke<StockPositions>('get_all_investments', { reportCurrency }),

  get: (id: string, reportCurrency: string) =>
    tauriInvoke<StockPosition>('get_investment', { id, reportCurrency }),

  /** Get investment with all details (transactions + tags) in a single IPC call */
  getWithDetails: (id: string, reportCurrency: string) =>
    tauriInvoke<InvestmentWithDetails>('get_investment_with_details', { id, reportCurrency }),

  create: (
    data: { ticker: string; companyName: string },
    initialTransaction?: InsertInvestmentTransaction
  ) => tauriInvoke<StockInvestment>('create_investment', { data, initialTransaction }),

  delete: (id: string) => tauriInvoke<void>('delete_investment', { id }),

  updateName: (id: string, companyName: string, reportCurrency: string) =>
    tauriInvoke<StockPosition>('update_investment_name', { id, companyName, reportCurrency }),

  getTransactions: (investmentId: string) =>
    tauriInvoke<InvestmentTransaction[]>('get_investment_transactions', { investmentId }),

  getAllTransactions: () => tauriInvoke<InvestmentTransaction[]>('get_all_stock_transactions'),

  createTransaction: (investmentId: string, data: InsertInvestmentTransaction) =>
    tauriInvoke<InvestmentTransaction>('create_investment_transaction', { investmentId, data }),

  deleteTransaction: (txId: string) => tauriInvoke<void>('delete_investment_transaction', { txId }),

  /** Several rows at once: one DB transaction, one history rebuild per ticker. */
  deleteTransactions: (txIds: string[]) =>
    tauriInvoke<void>('delete_investment_transactions', { txIds }),

  updateTransaction: (txId: string, data: Partial<InsertInvestmentTransaction>) =>
    tauriInvoke<InvestmentTransaction>('update_investment_transaction', { txId, data }),

  /** Received dividends of a position, with their gross and net sums in `reportCurrency`. */
  getDividends: (investmentId: string, reportCurrency: string) =>
    tauriInvoke<StockDividendList>('get_stock_dividends', { investmentId, reportCurrency }),

  createDividend: (investmentId: string, data: InsertStockDividend) =>
    tauriInvoke<StockDividend>('create_stock_dividend', { investmentId, data }),

  updateDividend: (id: string, data: InsertStockDividend) =>
    tauriInvoke<StockDividend>('update_stock_dividend', { id, data }),

  deleteDividend: (id: string) => tauriInvoke<void>('delete_stock_dividend', { id }),

  setManualPrice: (ticker: string, price: string, currency: string) =>
    tauriInvoke<void>('set_manual_price', { ticker, price, currency }),

  deleteManualPrice: (ticker: string) => tauriInvoke<void>('delete_manual_price', { ticker }),

  setManualDividend: (ticker: string, amount: string, currency: string) =>
    tauriInvoke<void>('set_manual_dividend', { ticker, amount, currency }),

  deleteManualDividend: (ticker: string) => tauriInvoke<void>('delete_manual_dividend', { ticker }),

  /** Company data cached from Yahoo Finance; `refresh` fetches it first when it is over a day old. */
  getCompanyInfo: (ticker: string, refresh: boolean) =>
    tauriInvoke<StockCompanyInfo>('get_stock_company_info', { ticker, refresh }),

  /** Value history of a ticker, each day's value converted into `reportCurrency`. */
  getHistory: (ticker: string, reportCurrency: string, startDate?: number, endDate?: number) =>
    tauriInvoke<TickerValueHistoryReport>('get_stock_value_history', {
      ticker,
      startDate,
      endDate,
      reportCurrency,
    }),

  backfillHistory: (ticker: string) =>
    tauriInvoke<BackfillResult>('backfill_stock_ticker_history', { ticker }),

  /**
   * Performance of the held positions over a period in `request.reportCurrency`: time-weighted
   * and money-weighted return, value and deposits, the requested series and every position's
   * return and contribution.
   */
  getStockPerformance: (request: StockPerformanceRequest) =>
    tauriInvoke<StockPerformance>('get_stock_performance', { request }),

  /**
   * Daily returns of a market index (any Yahoo ticker, e.g. `CSPX.L`) from `fromTs` to `toTs` in
   * `reportCurrency`, each day converted at its own rate. Fetches the closes online; offline or
   * for an unknown ticker `dates` is empty.
   */
  getStockBenchmark: (ticker: string, fromTs: number, toTs: number, reportCurrency: string) =>
    tauriInvoke<StockBenchmark>('get_stock_benchmark', {
      ticker,
      fromTs,
      toTs,
      reportCurrency,
    }),
  /**
   * The proposed price of a purchase of `ticker` on `day` (UTC day start, unix seconds) and its
   * newest price, each with its own currency. Stored history first, then Yahoo; offline the
   * result has `sourceFailed` set instead of throwing.
   */
  getPurchasePriceProposal: (ticker: string, day: number) =>
    tauriInvoke<PurchasePriceProposal>('get_purchase_price_proposal', { ticker, day }),
};

// ============================================================================
// Crypto API
// ============================================================================

export const cryptoApi = {
  /** Every crypto position valued in `reportCurrency`. */
  getAll: (reportCurrency: string) =>
    tauriInvoke<CryptoPositions>('get_all_crypto', { reportCurrency }),

  create: (
    data: { ticker: string; name: string; yahooSymbol?: string },
    initialTransaction?: Omit<CryptoTransaction, 'id' | 'investmentId' | 'createdAt'>
  ) => tauriInvoke<CryptoInvestment>('create_crypto', { data, initialTransaction }),

  delete: (id: string) => tauriInvoke<void>('delete_crypto', { id }),

  getTransactions: (investmentId: string) =>
    tauriInvoke<CryptoTransaction[]>('get_crypto_transactions', { investmentId }),

  getAllTransactions: () => tauriInvoke<CryptoTransaction[]>('get_all_crypto_transactions'),

  createTransaction: (
    investmentId: string,
    data: Omit<CryptoTransaction, 'id' | 'investmentId' | 'createdAt'>
  ) => tauriInvoke<CryptoTransaction>('create_crypto_transaction', { investmentId, data }),

  deleteTransaction: (txId: string) => tauriInvoke<void>('delete_crypto_transaction', { txId }),

  updatePrice: (symbol: string, price: string, currency: string) =>
    tauriInvoke<void>('update_crypto_price', { symbol, price, currency }),

  /** Pins a holding to a Yahoo Finance symbol (the symbol picker). */
  setSymbol: (id: string, symbol: string) => tauriInvoke<void>('set_crypto_symbol', { id, symbol }),

  deleteManualPrice: (symbol: string) =>
    tauriInvoke<void>('delete_crypto_manual_price', { symbol }),

  /** Value history of a ticker, each day's value converted into `reportCurrency`. */
  getHistory: (ticker: string, reportCurrency: string, startDate?: number, endDate?: number) =>
    tauriInvoke<TickerValueHistoryReport>('get_crypto_value_history', {
      ticker,
      startDate,
      endDate,
      reportCurrency,
    }),

  backfillHistory: (ticker: string) =>
    tauriInvoke<BackfillResult>('backfill_crypto_ticker_history', { ticker }),
};

// ============================================================================
// Bonds API
// ============================================================================

export const bondsApi = {
  getAll: () => tauriInvoke<Bond[]>('get_all_bonds'),

  create: (data: InsertBond) => tauriInvoke<Bond>('create_bond', { data }),

  update: (id: string, data: Partial<InsertBond>) => tauriInvoke<Bond>('update_bond', { id, data }),

  delete: (id: string) => tauriInvoke<void>('delete_bond', { id }),
};

// ============================================================================
// Loans API
// ============================================================================

export const loansApi = {
  getAll: () => tauriInvoke<Loan[]>('get_all_loans'),

  /** Repayment schedule and totals of one loan as of today. */
  getSchedule: (id: string) => tauriInvoke<LoanSchedule>('get_loan_schedule', { id }),

  create: (data: InsertLoan) => tauriInvoke<Loan>('create_loan', { data }),

  update: (id: string, data: Partial<InsertLoan>) => tauriInvoke<Loan>('update_loan', { id, data }),

  delete: (id: string) => tauriInvoke<void>('delete_loan', { id }),

  // Real estate linking
  getRealEstate: (loanId: string) =>
    tauriInvoke<RealEstate | null>('get_loan_real_estate', { loanId }),

  getAvailable: () => tauriInvoke<Loan[]>('get_available_loans'),

  /** Extra payments, rate changes and manual balances, oldest first (loan detail time trace). */
  getEvents: (loanId: string) => tauriInvoke<LoanEvent[]>('get_loan_events', { loanId }),

  /** Records an event (extra payment, rate change, or a manual balance as `balance_check`); the balance is walked again. */
  addEvent: (data: InsertLoanEvent) => tauriInvoke<LoanEvent>('add_loan_event', { data }),

  deleteEvent: (eventId: string) => tauriInvoke<void>('delete_loan_event', { eventId }),
};

// ============================================================================
// Real Estate API
// ============================================================================

export const realEstateApi = {
  getAll: () => tauriInvoke<RealEstate[]>('get_all_real_estate'),

  get: (id: string) => tauriInvoke<RealEstate | null>('get_real_estate', { id }),

  create: (data: InsertRealEstate) => tauriInvoke<RealEstate>('create_real_estate', { data }),

  update: (id: string, data: Partial<InsertRealEstate>) =>
    tauriInvoke<RealEstate>('update_real_estate', { id, data }),

  delete: (id: string) => tauriInvoke<void>('delete_real_estate', { id }),

  getCosts: (realEstateId: string) =>
    tauriInvoke<RealEstateOneTimeCost[]>('get_real_estate_costs', { realEstateId }),

  /** Dated valuations of a property, oldest first; the newest one is the market price. */
  getValuations: (realEstateId: string) =>
    tauriInvoke<AssetValuation[]>('get_real_estate_valuations', { realEstateId }),

  /** Dated valuations of every property, oldest first (each row names its property). */
  getAllValuations: () => tauriInvoke<AssetValuation[]>('get_all_real_estate_valuations'),

  addValuation: (data: InsertAssetValuation) =>
    tauriInvoke<AssetValuation>('add_real_estate_valuation', { data }),

  deleteValuation: (valuationId: string) =>
    tauriInvoke<void>('delete_real_estate_valuation', { valuationId }),

  createCost: (data: InsertRealEstateOneTimeCost) =>
    tauriInvoke<RealEstateOneTimeCost>('create_real_estate_cost', { data }),

  deleteCost: (costId: string) => tauriInvoke<void>('delete_real_estate_cost', { costId }),

  updateCost: (costId: string, data: Partial<InsertRealEstateOneTimeCost>) =>
    tauriInvoke<RealEstateOneTimeCost>('update_real_estate_cost', { costId, data }),

  getLoans: (realEstateId: string) =>
    tauriInvoke<Loan[]>('get_real_estate_loans', { realEstateId }),

  linkLoan: (realEstateId: string, loanId: string) =>
    tauriInvoke<void>('link_loan_to_real_estate', { realEstateId, loanId }),

  unlinkLoan: (realEstateId: string, loanId: string) =>
    tauriInvoke<void>('unlink_loan_from_real_estate', { realEstateId, loanId }),

  // Insurance linking
  getInsurances: (realEstateId: string) =>
    tauriInvoke<InsurancePolicy[]>('get_real_estate_insurances', { realEstateId }),

  linkInsurance: (realEstateId: string, insuranceId: string) =>
    tauriInvoke<void>('link_insurance_to_real_estate', { realEstateId, insuranceId }),

  unlinkInsurance: (realEstateId: string, insuranceId: string) =>
    tauriInvoke<void>('unlink_insurance_from_real_estate', { realEstateId, insuranceId }),

  // Photo batches
  getPhotoBatches: (realEstateId: string) =>
    tauriInvoke<RealEstatePhotoBatch[]>('get_real_estate_photo_batches', { realEstateId }),

  createPhotoBatch: (realEstateId: string, data: { photoDate: number; description?: string }) =>
    tauriInvoke<RealEstatePhotoBatch>('create_photo_batch', { realEstateId, data }),

  // The image bytes are the raw IPC body, so no copy of the photo is written to the temp dir.
  addPhotoToBatch: (batchId: string, bytes: Uint8Array) =>
    tauriInvoke<RealEstatePhoto>('add_photo_to_batch', bytes, { headers: { 'batch-id': batchId } }),

  updatePhotoBatch: (batchId: string, data: { photoDate?: number; description?: string }) =>
    tauriInvoke<RealEstatePhotoBatch>('update_photo_batch', { batchId, data }),

  deletePhotoBatch: (batchId: string) => tauriInvoke<void>('delete_photo_batch', { batchId }),

  deletePhoto: (photoId: string) => tauriInvoke<void>('delete_real_estate_photo', { photoId }),

  // Document management
  getDocuments: (realEstateId: string) =>
    tauriInvoke<RealEstateDocument[]>('get_real_estate_documents', { realEstateId }),

  addDocument: (
    realEstateId: string,
    filePath: string,
    data: { name: string; description?: string; fileType?: string }
  ) =>
    tauriInvoke<RealEstateDocument>('add_real_estate_document', { realEstateId, filePath, data }),

  // The phone's twin of addDocument: a photographed or picked file exists only as bytes in the
  // webview, which has no file-system access. The bytes are the raw IPC body (so no plaintext copy
  // is written anywhere); the file name and the entries travel as percent-encoded headers, because
  // an HTTP header value is ASCII.
  addDocumentBytes: (
    realEstateId: string,
    bytes: Uint8Array,
    fileName: string,
    data: { name: string; description?: string; fileType?: string }
  ) =>
    tauriInvoke<RealEstateDocument>('add_real_estate_document_bytes', bytes, {
      headers: {
        'owner-id': realEstateId,
        'file-name': encodeURIComponent(fileName),
        document: encodeURIComponent(JSON.stringify(data)),
      },
    }),

  deleteDocument: (documentId: string) =>
    tauriInvoke<void>('delete_real_estate_document', { documentId }),

  openDocument: (documentId: string) =>
    tauriInvoke<void>('open_real_estate_document', { documentId }),
};

// ============================================================================
// Attachments API (bytes load through the `moony-file` scheme, see src/utils/attachment-url.ts)
// ============================================================================

export const attachmentsApi = {
  /** Save a decrypted copy of an attachment to a path the user chose in a save dialog. */
  export: (kind: AttachmentKind, id: string, destPath: string) =>
    tauriInvoke<void>('export_attachment', { kind, id, destPath }),

  /**
   * Phones only: stage a decrypted copy of a document under its own name for the save picker
   * ("Uložit do Souborů"); resolves to its path, which goes back to `discardExport` whatever the
   * person chose (`useSaveDocument`).
   */
  stageExport: (kind: AttachmentKind, id: string) =>
    tauriInvoke<string>('stage_attachment_export', { kind, id }),

  /** Phones only: remove the copy `stageExport` staged. */
  discardExport: (path: string) => tauriInvoke<void>('discard_attachment_export', { path }),

  /** Save every photo of a batch into a folder the user chose; resolves to how many. */
  exportPhotoBatch: (batchId: string, destDir: string) =>
    tauriInvoke<number>('export_photo_batch', { batchId, destDir }),

  /** The encrypted store, the conversion of earlier versions' plain files, and leftovers. */
  status: () => tauriInvoke<AttachmentStatus>('get_attachment_status'),

  /** Show a leftover plain original (one the status reports) in the file manager. */
  revealLeftover: (path: string) => tauriInvoke<void>('reveal_attachment_leftover', { path }),
};

// ============================================================================
// Insurance API
// ============================================================================

export const insuranceApi = {
  getAll: () => tauriInvoke<InsurancePolicy[]>('get_all_insurance'),

  get: (id: string) => tauriInvoke<InsurancePolicy | null>('get_insurance', { id }),

  create: (data: InsertInsurancePolicy) =>
    tauriInvoke<InsurancePolicy>('create_insurance', { data }),

  update: (id: string, data: Partial<InsertInsurancePolicy>) =>
    tauriInvoke<InsurancePolicy>('update_insurance', { id, data }),

  delete: (id: string) => tauriInvoke<void>('delete_insurance', { id }),

  // Document management
  getDocuments: (insuranceId: string) =>
    tauriInvoke<InsuranceDocument[]>('get_insurance_documents', { insuranceId }),

  addDocument: (
    insuranceId: string,
    filePath: string,
    data: { name: string; description?: string; fileType?: string }
  ) => tauriInvoke<InsuranceDocument>('add_insurance_document', { insuranceId, filePath, data }),

  // The phone's twin of addDocument (see realEstateApi.addDocumentBytes).
  addDocumentBytes: (
    insuranceId: string,
    bytes: Uint8Array,
    fileName: string,
    data: { name: string; description?: string; fileType?: string }
  ) =>
    tauriInvoke<InsuranceDocument>('add_insurance_document_bytes', bytes, {
      headers: {
        'owner-id': insuranceId,
        'file-name': encodeURIComponent(fileName),
        document: encodeURIComponent(JSON.stringify(data)),
      },
    }),

  deleteDocument: (documentId: string) =>
    tauriInvoke<void>('delete_insurance_document', { documentId }),

  openDocument: (documentId: string) =>
    tauriInvoke<void>('open_insurance_document', { documentId }),

  // Real estate linking
  getRealEstate: (insuranceId: string) =>
    tauriInvoke<RealEstate | null>('get_insurance_real_estate', { insuranceId }),

  getAvailable: () => tauriInvoke<InsurancePolicy[]>('get_available_insurances'),
};

// ============================================================================
// Other Assets API
// ============================================================================

export const otherAssetsApi = {
  getAll: () => tauriInvoke<OtherAsset[]>('get_all_other_assets'),

  create: (data: InsertOtherAsset, initialTransaction?: InsertOtherAssetTransaction) =>
    tauriInvoke<OtherAsset>('create_other_asset', { data, initialTransaction }),

  update: (id: string, data: Partial<InsertOtherAsset>) =>
    tauriInvoke<OtherAsset>('update_other_asset', { id, data }),

  delete: (id: string) => tauriInvoke<void>('delete_other_asset', { id }),

  getTransactions: (assetId: string) =>
    tauriInvoke<OtherAssetTransaction[]>('get_other_asset_transactions', { assetId }),

  createTransaction: (assetId: string, data: InsertOtherAssetTransaction) =>
    tauriInvoke<OtherAssetTransaction>('create_other_asset_transaction', { assetId, data }),

  deleteTransaction: (txId: string) =>
    tauriInvoke<void>('delete_other_asset_transaction', { txId }),

  /** Dated price-per-unit estimates, oldest first; the newest one is the market price. */
  getValuations: (assetId: string) =>
    tauriInvoke<AssetValuation[]>('get_other_asset_valuations', { assetId }),

  addValuation: (data: InsertAssetValuation) =>
    tauriInvoke<AssetValuation>('add_other_asset_valuation', { data }),

  deleteValuation: (valuationId: string) =>
    tauriInvoke<void>('delete_other_asset_valuation', { valuationId }),
};

// ============================================================================
// Portfolio API
// ============================================================================

export interface BackfillResult {
  days_processed: number;
  total_days: number;
  completed: boolean;
  message: string;
}

export const portfolioApi = {
  getMetrics: (reportCurrency: string, excludePersonalRealEstate: boolean = false) =>
    tauriInvoke<PortfolioMetrics>('get_portfolio_metrics', {
      reportCurrency,
      excludePersonalRealEstate,
    }),

  getHistory: (reportCurrency: string, startDate?: number, endDate?: number) =>
    tauriInvoke<PortfolioHistoryResponse>('get_portfolio_history', {
      reportCurrency,
      startDate,
      endDate,
    }),

  /** Purchases, estimates, new loans, manual balances and days of trades in `[startDate, endDate]`. */
  getDatedFacts: (startDate?: number, endDate?: number) =>
    tauriInvoke<DatedFact[]>('get_dated_facts', { startDate, endDate }),

  recordSnapshot: () => tauriInvoke<void>('record_portfolio_snapshot'),

  /** Fetches the ECB rates, stores them and extends the rate history; read quotes via getFxSnapshot. */
  refreshExchangeRates: () => tauriInvoke<void>('refresh_exchange_rates'),

  getPriceStatus: () => tauriInvoke<PriceStatus>('get_price_status'),

  startBackfill: () => tauriInvoke<BackfillResult>('start_snapshot_backfill'),

  /** Whether history work runs and whether the ticker history was ever settled on this device. */
  getHistoryStatus: () => tauriInvoke<HistoryStatus>('get_history_status'),

  recalculateAllHistory: () => tauriInvoke<BackfillResult>('recalculate_all_portfolio_history'),

  // Historical recalculation after an MCP bulk import of retroactive
  // transactions (see mcp-data-changed listener in SyncProvider.tsx).
  triggerImportRecalculation: (
    assetType: string,
    tickers: [string, string | null][],
    earliestDate: number
  ) => tauriInvoke<void>('trigger_import_recalculation', { assetType, tickers, earliestDate }),
};

// ============================================================================
// Price API (Yahoo Finance for stocks and crypto)
// ============================================================================

export interface StockPriceResult {
  ticker: string;
  price: number;
  currency: string;
}

// Result from the Yahoo Finance stock price refresh with rate limit info
export interface StockPriceRefreshResult {
  updated: StockPriceResult[];
  remaining_tickers: string[];
  rate_limit_hit: boolean;
}

export interface CryptoPriceResult {
  ticker: string;
  price: number;
  currency: string;
}

export interface CryptoSearchResult {
  symbol: string;
  ticker: string;
  name: string;
}

export interface DividendResult {
  ticker: string;
  yearly_sum: number;
  currency: string;
}

export interface StockSearchResult {
  symbol: string;
  shortname: string;
  exchange: string;
}

export const priceApi = {
  refreshStockPrices: (forceRefresh?: boolean) =>
    tauriInvoke<StockPriceRefreshResult>('refresh_stock_prices', {
      forceRefresh: forceRefresh ?? false,
    }),

  refreshCryptoPrices: (forceRefresh?: boolean) =>
    tauriInvoke<CryptoPriceResult[]>('refresh_crypto_prices', {
      forceRefresh: forceRefresh ?? false,
    }),

  searchCrypto: (query: string) => tauriInvoke<CryptoSearchResult[]>('search_crypto', { query }),

  refreshDividends: () => tauriInvoke<DividendResult[]>('refresh_dividends'),

  searchStockTickers: (query: string) =>
    tauriInvoke<StockSearchResult[]>('search_stock_tickers', { query }),
};

// ============================================================================
// Asset logos API (stock logos cached from Yahoo; no ticker is ever passed)
// ============================================================================

export const assetLogosApi = {
  /** Every cached stock logo as `{ ticker, dataUrl }` (upper-case ticker). */
  getAll: () => tauriInvoke<AssetLogo[]>('get_asset_logos'),

  /** Looks up the due logos of held and watched tickers; resolves to how many were newly stored. */
  refresh: () => tauriInvoke<number>('refresh_asset_logos'),
};

// ============================================================================
// Stock Monitor API
// ============================================================================

export const stockMonitorApi = {
  getWatched: () => tauriInvoke<WatchedStockRow[]>('get_watched_stocks'),

  follow: (ticker: string) => tauriInvoke<WatchedStock>('follow_stock', { ticker }),

  unfollow: (ticker: string) => tauriInvoke<void>('unfollow_stock', { ticker }),
  getPortfolioCandidates: () => tauriInvoke<string[]>('get_portfolio_follow_candidates'),

  followPortfolio: () => tauriInvoke<string[]>('follow_portfolio_stocks'),

  /** Sets both targets of a followed stock; `null` clears one. The buy target must be below the sell target. */
  setTargets: (ticker: string, buyTargetPrice: string | null, sellTargetPrice: string | null) =>
    tauriInvoke<WatchedStock>('set_watched_targets', {
      ticker,
      buyTargetPrice,
      sellTargetPrice,
    }),

  updateNotes: (ticker: string, notes: string) =>
    tauriInvoke<WatchedStock>('update_watched_notes', { ticker, notes }),

  refreshPrices: (forceRefresh?: boolean) =>
    tauriInvoke<StockPriceRefreshResult>('refresh_watched_stock_prices', {
      forceRefresh: forceRefresh ?? false,
    }),

  getDetail: (ticker: string, forceRefresh?: boolean) =>
    tauriInvoke<StockMonitorDetail>('get_stock_monitor_detail', {
      ticker,
      forceRefresh: forceRefresh ?? false,
    }),

  getPriceRange: (ticker: string, period: string) =>
    tauriInvoke<StockPricePoint[]>('get_stock_price_range', { ticker, period }),
};

// ============================================================================
// FX API
// ============================================================================

export const fxApi = {
  /** Current quotes: units of each currency per 1 unit of `reference` (derived codes included). */
  getSnapshot: () => tauriInvoke<FxSnapshot>('get_fx_snapshot'),

  /**
   * Stored daily quotes for `[startDay, endDay]` (UTC-midnight unix seconds), oldest first,
   * with the reference they are quoted against.
   */
  getHistory: (startDay: number, endDay: number) =>
    tauriInvoke<FxHistoryQuotes>('get_fx_history', { startDay, endDay }),
};

// ============================================================================
// Cashflow API
// ============================================================================

export const cashflowApi = {
  getReport: (viewType: CashflowPeriod, reportCurrency: string) =>
    tauriInvoke<CashflowReport>('get_cashflow_report', { viewType, reportCurrency }),

  /** Actual flows from bank transactions for one calendar period (design system README §11). */
  getActuals: (
    startDate: number,
    endDate: number,
    accountIds: string[] | undefined,
    reportCurrency: string
  ) =>
    tauriInvoke<CashflowActuals>('get_cashflow_actuals', {
      startDate,
      endDate,
      accountIds,
      reportCurrency,
    }),
  getTransactions: (
    startDate: number,
    endDate: number,
    filters: {
      accountIds?: string[];
      flowKind?: FlowKind;
      categoryId?: string;
      reportCurrency: string;
    }
  ) =>
    tauriInvoke<ReportTransaction[]>('get_report_transactions', { startDate, endDate, ...filters }),
  getEffectiveFlows: (transactionIds: string[]) =>
    tauriInvoke<EffectiveTransactionFlow[]>('get_effective_transaction_flows', { transactionIds }),

  getAllItems: () => tauriInvoke<CashflowItem[]>('get_all_cashflow_items'),

  createItem: (data: import('@shared/schema').InsertCashflowItem) =>
    tauriInvoke<CashflowItem>('create_cashflow_item', { data }),
  updateItem: (id: string, data: import('@shared/schema').InsertCashflowItem) =>
    tauriInvoke<CashflowItem>('update_cashflow_item', { id, data }),

  deleteItem: (id: string) => tauriInvoke<void>('delete_cashflow_item', { id }),

  /** Count a planning row in or leave it out of the plan (category, automatic source or manual item). */
  setInclusion: (data: SetCashflowPlanInclusion) =>
    tauriInvoke<void>('set_cashflow_plan_inclusion', { data }),
};

// ============================================================================
// Projection API
// ============================================================================

export const projectionApi = {
  getSettings: () => tauriInvoke<ProjectionSettings[]>('get_projection_settings'),

  saveSettings: (settings: ProjectionSettings[]) =>
    tauriInvoke<void>('save_projection_settings', { settings }),

  /** The projection valued in `reportCurrency`; contributions convert from their own currency. */
  calculate: (input: ProjectionInput, reportCurrency: string) =>
    tauriInvoke<PortfolioProjection>('calculate_portfolio_projection', { input, reportCurrency }),
};

// ============================================================================
// Export API
// ============================================================================

export interface ExportResult {
  csv: string;
  filename: string;
  count: number;
}

export const exportApi = {
  stockTransactions: () => tauriInvoke<ExportResult>('export_stock_transactions'),
  cryptoTransactions: () => tauriInvoke<ExportResult>('export_crypto_transactions'),
  bonds: () => tauriInvoke<ExportResult>('export_bonds'),
  realEstate: () => tauriInvoke<ExportResult>('export_real_estate'),
  realEstateCosts: () => tauriInvoke<ExportResult>('export_real_estate_costs'),
  insurancePolicies: () => tauriInvoke<ExportResult>('export_insurance_policies'),
  loans: () => tauriInvoke<ExportResult>('export_loans'),
  otherAssets: () => tauriInvoke<ExportResult>('export_other_assets'),
  otherAssetTransactions: () => tauriInvoke<ExportResult>('export_other_asset_transactions'),
};

// ============================================================================
// Onboarding API — first-run checklist progress and flags
// ============================================================================

export const onboardingApi = {
  getProgress: () => tauriInvoke<OnboardingProgress>('get_onboarding_progress'),
  setFlag: (
    key: 'onboarding.completedAt' | 'onboarding.checklistDismissed',
    value: string | null
  ) => tauriInvoke<void>('set_onboarding_flag', { key, value }),
};

// ============================================================================
// Milestones API — "Co vás čeká" card and the top-bar indicator
// ============================================================================

export const milestonesApi = {
  list: () => tauriInvoke<Milestone[]>('get_milestones'),
  setState: (key: string, state: MilestoneState) =>
    tauriInvoke<void>('set_milestone_state', { key, state }),
  clearState: (key: string) => tauriInvoke<void>('clear_milestone_state', { key }),
  mutedKinds: () => tauriInvoke<MilestoneKind[]>('get_milestone_muted_kinds'),
  setMutedKinds: (kinds: MilestoneKind[]) =>
    tauriInvoke<MilestoneKind[]>('set_milestone_muted_kinds', { kinds }),
};

// ============================================================================
// Data API — backup, restore, full export, integrity, data folder
// ============================================================================

export const dataApi = {
  getDataLocation: () => tauriInvoke<DataLocation>('get_data_location'),
  openDataFolder: () => tauriInvoke<void>('open_data_folder'),
  createBackup: (destPath: string) => tauriInvoke<BackupManifest>('create_backup', { destPath }),
  // The four below exist on phones only (registered under `#[cfg(mobile)]`): a file is staged in
  // the app's Documents folder by Rust, exported through the Files picker, and the staged copy
  // removed by Rust again (the webview has no fs commands). A backup is recorded only when it was
  // exported. The stage calls resolve with the staged path, which the matching finish / discard
  // call takes back; the text export accepts one allow-listed file name (the recovery key's).
  stageBackupExport: (fileName: string) => tauriInvoke<string>('stage_backup_export', { fileName }),
  finishBackupExport: (path: string, exported: boolean) =>
    tauriInvoke<void>('finish_backup_export', { path, exported }),
  stageTextExport: (fileName: string, contents: string) =>
    tauriInvoke<string>('stage_text_export', { fileName, contents }),
  discardTextExport: (path: string) => tauriInvoke<void>('discard_text_export', { path }),
  // Phones only too: the JSON of all data staged as `Documents/moony-export.json`; the summary's
  // `path` goes back to `discardTextExport`.
  stageDataExport: () => tauriInvoke<ExportSummary>('stage_data_export'),
  // Android only (refused on iOS, whose picker exports the staged file itself): copy a staged
  // export into the `content://` document the save picker created. Through `saveStagedExport`.
  writeStagedExport: (path: string, uri: string) =>
    tauriInvoke<void>('write_staged_export', { path, uri }),
  inspectBackup: (path: string) => tauriInvoke<BackupInspection>('inspect_backup', { path }),
  restoreBackup: (path: string) => tauriInvoke<void>('restore_backup', { path }),
  exportAllData: (destPath: string) => tauriInvoke<ExportSummary>('export_all_data', { destPath }),
  verifyDatabase: () => tauriInvoke<IntegrityReport>('verify_database'),
};

// ============================================================================
// Storage overview (docs/specs/2026-12-10-storage-overview-design.md)
// ============================================================================

export const storageApi = {
  /** What the open profile takes on this device, by kind. */
  overview: () => tauriInvoke<StorageOverview>('get_storage_overview'),
  /** "Co zabírá místo": what this device holds, largest first. */
  spaceTakers: () => tauriInvoke<SpaceTaker[]>('get_space_takers'),
};

// ============================================================================
// Received files API — statements shared or opened into the phone app
// ============================================================================

/** Emitted (no payload) when files were queued for `receivedFilesApi.take()`. Phones only. */
export const RECEIVED_FILES_EVENT = 'received-files';

// These calls exist on phones only (registered under `#[cfg(mobile)]`). iOS copies a statement that
// was shared or opened into Moony into the app's Inbox folders and the copy stays there as
// plaintext; Android hands over `content://` URIs, which Rust copies into the same kind of inbox
// folder: `take` drains the paths the system opened (oldest first, empty when there are none)
// and `discard` deletes one copy once it is imported or abandoned. A path outside the Inbox
// folders is refused (`validation.receivedFileOutside`); a copy that is already gone is fine.
// `copyPicked` (Android only) copies a file picked in the open picker into the inbox folder and
// answers the copy's path; through `pickedFilePath`.
export const receivedFilesApi = {
  take: () => tauriInvoke<string[]>('take_received_files'),
  discard: (path: string) => tauriInvoke<void>('discard_received_file', { path }),
  copyPicked: (uri: string) => tauriInvoke<string>('copy_picked_file', { uri }),
};

// ============================================================================
// System API
// ============================================================================

export const systemApi = {
  /** Opens the application log folder in the OS file manager. */
  openLogsFolder: () => tauriInvoke<void>('open_logs_folder'),
};

// ============================================================================
// Bank Accounts API
// ============================================================================

export const bankAccountsApi = {
  // Balance records (dated balances)
  getBalanceRecords: (accountId: string) =>
    tauriInvoke<BankBalanceRecord[]>('get_balance_records', { accountId }),
  recordBalance: (accountId: string, data: InsertBalanceRecord) =>
    tauriInvoke<BankAccount>('record_bank_account_balance', { accountId, data }),
  deleteBalanceRecord: (recordId: string) =>
    tauriInvoke<BankAccount>('delete_balance_record', { recordId }),
  /** Balance records from an imported statement: the closing balance and, asked, every day with rows. */
  recordStatementBalances: (accountId: string, data: InsertStatementBalances) =>
    tauriInvoke<StatementBalancesOutcome>('record_statement_balances', { accountId, data }),
  // Bank accounts
  getAll: () => tauriInvoke<BankAccountWithInstitution[]>('get_all_bank_accounts'),
  get: (id: string) => tauriInvoke<BankAccountWithInstitution | null>('get_bank_account', { id }),
  create: (data: InsertBankAccount) => tauriInvoke<BankAccount>('create_bank_account', { data }),
  update: (id: string, data: InsertBankAccount) =>
    tauriInvoke<BankAccount>('update_bank_account', { id, data }),
  delete: (id: string) => tauriInvoke<void>('delete_bank_account', { id }),

  // Institutions
  getInstitutions: () => tauriInvoke<Institution[]>('get_all_institutions'),
  createInstitution: (name: string) => tauriInvoke<Institution>('create_institution', { name }),

  // Interest-rate zones (tiers) of an account
  getZones: (accountId: string) =>
    tauriInvoke<SavingsAccountZone[]>('get_account_zones', { accountId }),
  createZone: (data: Omit<SavingsAccountZone, 'id' | 'createdAt'>) =>
    tauriInvoke<SavingsAccountZone>('create_account_zone', { data }),
  deleteZone: (zoneId: string) => tauriInvoke<void>('delete_account_zone', { zoneId }),

  // Transactions
  getTransactions: (accountId: string, filters?: TransactionFilters) =>
    tauriInvoke<TransactionQueryResult>('get_bank_transactions', { accountId, filters }),
  createTransaction: (data: InsertBankTransaction) =>
    tauriInvoke<BankTransaction>('create_bank_transaction', { data }),
  deleteTransaction: (id: string) => tauriInvoke<void>('delete_bank_transaction', { id }),
  updateTransactionCategory: (transactionId: string, categoryId: string | null) =>
    tauriInvoke<void>('update_transaction_category', { transactionId, categoryId }),

  updateTransactionFlow: (transactionId: string, flowKind: FlowKind | null) =>
    tauriInvoke<void>('update_transaction_flow', { transactionId, flowKind }),

  // Categories
  getCategories: () => tauriInvoke<TransactionCategory[]>('get_transaction_categories'),
  createCategory: (data: InsertTransactionCategory) =>
    tauriInvoke<TransactionCategory>('create_transaction_category', { data }),
  updateCategoryDefinition: (id: string, data: UpdateTransactionCategory) =>
    tauriInvoke<TransactionCategory>('update_transaction_category_definition', { id, data }),
  /** Refused while the category is in use unless `reassignTo` names its replacement. */
  deleteCategory: (id: string, reassignTo?: string | null) =>
    tauriInvoke<void>('delete_transaction_category', { id, reassignTo: reassignTo ?? null }),
  getCategoryUsage: () => tauriInvoke<CategoryUsage[]>('get_category_usage'),

  // CSV Import
  getCsvPresets: () => tauriInvoke<CsvPreset[]>('get_csv_presets'),
  getCsvPresetByInstitution: (institutionId: string) =>
    tauriInvoke<CsvPreset | null>('get_csv_preset_by_institution', { institutionId }),
  /**
   * Inspect a file. Every argument after `filePath` overrides a detection:
   * `delimiter`, `skipRows` (data rows after the header), `headerRow` (0-based line),
   * `presetId` (apply this bank preset instead of auto-detecting), `encoding`,
   * `country` (the profile country: picks the legacy encoding of a file that is not UTF-8).
   */
  parseCsvFile: (
    filePath: string,
    delimiter?: string,
    skipRows?: number,
    headerRow?: number,
    presetId?: string,
    encoding?: string,
    country?: string
  ) =>
    tauriInvoke<CsvPreviewResult>('parse_csv_file', {
      filePath,
      delimiter, // Let backend auto-detect if undefined
      skipRows: skipRows || 0,
      headerRow,
      presetId,
      encoding,
      country,
    }),
  /**
   * Infer the columns of a CSV no preset describes from their content (the phone's guided
   * recognition). Pass back the `delimiter`, `headerRow` and `encoding` that `parseCsvFile`
   * reported; `country` is the profile country. Reads the first 200 data rows, writes nothing.
   */
  inferCsvColumns: (
    filePath: string,
    options: { delimiter?: string; headerRow?: number; encoding?: string; country?: string } = {}
  ) =>
    tauriInvoke<InferredColumns>('infer_csv_columns', {
      filePath,
      delimiter: options.delimiter,
      headerRow: options.headerRow,
      encoding: options.encoding,
      country: options.country,
    }),
  /** Dry run: parsed rows with ok / error / duplicate / skipped status; writes nothing. */
  previewCsvImport: (accountId: string, filePath: string, config: CsvImportConfigInput) =>
    tauriInvoke<CsvImportPreview>('preview_csv_import', { accountId, filePath, config }),
  importCsvTransactions: (accountId: string, filePath: string, config: CsvImportConfigInput) =>
    tauriInvoke<CsvImportResult>('import_csv_transactions', { accountId, filePath, config }),
  /** Which statement format a file is and what its statements hold; null = not a statement (use the CSV path). */
  inspectStatementFile: (accountId: string, filePath: string, country?: string) =>
    tauriInvoke<StatementInspection | null>('inspect_statement_file', {
      accountId,
      filePath,
      country,
    }),
  /** Dry run of one statement of the file; writes nothing. */
  previewStatementImport: (
    accountId: string,
    filePath: string,
    options: StatementImportOptionsInput,
    country?: string
  ) =>
    tauriInvoke<CsvImportPreview>('preview_statement_import', {
      accountId,
      filePath,
      country,
      options,
    }),
  importStatementFile: (
    accountId: string,
    filePath: string,
    options: StatementImportOptionsInput,
    country?: string
  ) =>
    tauriInvoke<CsvImportResult>('import_statement_file', {
      accountId,
      filePath,
      country,
      options,
    }),
  getImportBatches: (accountId: string) =>
    tauriInvoke<CsvImportBatch[]>('get_import_batches', { accountId }),
  deleteImportBatch: (batchId: string) => tauriInvoke<number>('delete_import_batch', { batchId }),
};

/**
 * CSV layouts the person confirmed once (mobile import, rung 4), kept in the profile database
 * and recognised next month by their header signature. Rust `commands/bank_accounts.rs`,
 * `services/csv_import/learned.rs`.
 */
export const learnedFormatsApi = {
  /** The learned layouts, the one used last first. */
  list: () => tauriInvoke<LearnedCsvFormat[]>('list_learned_csv_formats'),
  /**
   * The format learned for a file with these header cells (as `parseCsvFile` reports them) and
   * this delimiter; null when its layout was never confirmed.
   */
  find: (headers: string[], delimiter: string) =>
    tauriInvoke<LearnedCsvFormat | null>('find_learned_csv_format', { headers, delimiter }),
  /**
   * Remember a confirmed layout; saving a layout again replaces it. Refused with
   * `validation.learnedFormatHeaderless` when the header row is a transaction.
   */
  save: (format: InsertLearnedCsvFormat) =>
    tauriInvoke<LearnedCsvFormat>('save_learned_csv_format', { format }),
  rename: (id: string, name: string) =>
    tauriInvoke<LearnedCsvFormat>('rename_learned_csv_format', { id, name }),
  remove: (id: string) => tauriInvoke<void>('delete_learned_csv_format', { id }),
  /** An import succeeded with this format: it is the most recently used one now. */
  markUsed: (id: string) => tauriInvoke<void>('mark_learned_csv_format_used', { id }),
};

// ============================================================================
// Stock Tags API
// ============================================================================

/** Stock CSV import wizard (Rust `commands/stock_import.rs`); files are read by path. */
export const stockImportApi = {
  inspect: (filePath: string, options: StockCsvInspectOptions = {}) =>
    tauriInvoke<StockCsvInspection>('inspect_stock_csv', { filePath, options }),
  resolveInstruments: (queries: StockInstrumentQuery[]) =>
    tauriInvoke<StockInstrumentResolution[]>('resolve_stock_instruments', { queries }),
  preview: (filePath: string, config: StockImportConfig) =>
    tauriInvoke<StockImportPreview>('preview_stock_csv_import', { filePath, config }),
  /** Yahoo splits after each instrument's first trade, with the D7 verdicts (spec D12). */
  checkSplits: (filePath: string, config: StockImportConfig) =>
    tauriInvoke<StockSplitCheck[]>('check_stock_splits', { filePath, config }),
  import: (filePath: string, config: StockImportConfig) =>
    tauriInvoke<StockImportResult>('import_stock_csv', { filePath, config }),
  listBatches: () => tauriInvoke<StockImportBatch[]>('list_stock_import_batches'),
  undoBatch: (batchId: string) =>
    tauriInvoke<StockImportUndoResult>('undo_stock_import_batch', { batchId }),
  listFormats: () => tauriInvoke<SavedStockImportFormat[]>('list_stock_import_formats'),
  saveFormat: (name: string, headers: string[], config: StockImportConfig) =>
    tauriInvoke<SavedStockImportFormat>('save_stock_import_format', { name, headers, config }),
  deleteFormat: (id: string) => tauriInvoke<void>('delete_stock_import_format', { id }),
};

/** Stock splits (Rust `commands/stock_splits.rs`, spec 2026-10-24-stock-splits-design.md). */
export const stockSplitsApi = {
  list: (ticker: string) => tauriInvoke<StockSplit[]>('list_stock_splits', { ticker }),
  apply: (id: string) => tauriInvoke<StockSplitApplyResult>('apply_stock_split', { id }),
  revert: (id: string) => tauriInvoke<StockSplitApplyResult>('revert_stock_split', { id }),
  dismiss: (id: string) => tauriInvoke<StockSplit>('dismiss_stock_split', { id }),
  record: (data: InsertStockSplit) =>
    tauriInvoke<StockSplitApplyResult>('record_stock_split', { data }),
  remove: (id: string) => tauriInvoke<void>('delete_stock_split', { id }),
};

export const stockTagsApi = {
  getAll: () => tauriInvoke<StockTag[]>('get_all_stock_tags'),

  create: (data: InsertStockTag) => tauriInvoke<StockTag>('create_stock_tag', { data }),

  update: (id: string, data: InsertStockTag) =>
    tauriInvoke<StockTag>('update_stock_tag', { id, data }),

  delete: (id: string) => tauriInvoke<void>('delete_stock_tag', { id }),

  getForInvestment: (investmentId: string) =>
    tauriInvoke<StockTag[]>('get_investment_tags', { investmentId }),

  setForInvestment: (investmentId: string, tagIds: string[]) =>
    tauriInvoke<void>('set_investment_tags', { investmentId, tagIds }),

  getAnalysis: (reportCurrency: string) =>
    tauriInvoke<StocksAnalysis>('get_stocks_analysis', { reportCurrency }),

  // Tag Group operations
  getAllGroups: () => tauriInvoke<StockTagGroup[]>('get_all_stock_tag_groups'),

  createGroup: (data: InsertStockTagGroup) =>
    tauriInvoke<StockTagGroup>('create_stock_tag_group', { data }),

  updateGroup: (id: string, data: InsertStockTagGroup) =>
    tauriInvoke<StockTagGroup>('update_stock_tag_group', { id, data }),

  deleteGroup: (id: string) => tauriInvoke<void>('delete_stock_tag_group', { id }),
};

// ============================================================================
// Categorization API
// ============================================================================

// Wire types live in shared/schema.ts (the canonical contract); re-exported
// here so existing imports keep working.
export type {
  CategorizationSource,
  CategorizationResult,
  TransactionInput,
  RuleType,
  CategorizationRule,
  CategorizationStats,
  LearnedPayeeEntry,
  InsertScopedLearning,
  ChangedRow,
  RecategorizationPreview,
  CustomRule,
  CustomRuleInput,
  RulePackInfo,
  PackRuleInfo,
} from '../../shared/schema';

export const categorizationApi = {
  // Categorize a single transaction
  categorize: (transaction: TransactionInput) =>
    tauriInvoke<CategorizationResult>('categorize_transaction', { transaction }),

  // Categorize multiple transactions in batch
  categorizeBatch: (transactions: TransactionInput[]) =>
    tauriInvoke<CategorizationResult[]>('categorize_batch', { transactions }),

  /** Learn a scoped rule; with `applyHistory` the other payments it covers get the category too. */
  learn: (data: InsertScopedLearning, applyHistory = false) =>
    tauriInvoke<ChangedRow[]>('learn_categorization', { data, applyHistory }),

  // ==================== Recategorizing other payments (spec 2026-10-10) ====================

  /** What remembering a correction on this transaction would rewrite and cover. */
  previewRecategorization: (transactionId: string) =>
    tauriInvoke<RecategorizationPreview>('preview_recategorization', { transactionId }),

  /** Point the custom rule that decides today at another category; optionally recategorize its matches. */
  retargetCustomRule: (ruleId: string, categoryId: string, applyHistory: boolean) =>
    tauriInvoke<ChangedRow[]>('retarget_custom_rule', { ruleId, categoryId, applyHistory }),

  /** What a stored learned rule covers today (the rules page). */
  previewLearnedRuleHistory: (id: string) =>
    tauriInvoke<RecategorizationPreview>('preview_learned_rule_history', { id }),

  /** Give a stored learned rule's category to every payment it covers. */
  applyLearnedRuleToHistory: (id: string) =>
    tauriInvoke<ChangedRow[]>('apply_learned_rule_to_history', { id }),

  /** Undo a bulk recategorization. Returns how many rows were restored. */
  restoreTransactionCategories: (rows: ChangedRow[]) =>
    tauriInvoke<number>('restore_transaction_categories', { rows }),

  // ==================== The categorize queue (phone, spec 2026-10-17 §8.5) ====================

  /**
   * Booked payments without a category, newest first (at most 500, `total` counts all), each with
   * the category the app would suggest; one account or all of them. Snoozed payments are left out.
   */
  getCategorizeQueue: (accountId?: string) =>
    tauriInvoke<CategorizeQueue>('get_categorize_queue', { accountId: accountId ?? null }),

  /** Hold uncategorized payments back from the queue for `days` days (1–365). Returns how many were held back. */
  snoozeCategorization: (transactionIds: string[], days: number) =>
    tauriInvoke<number>('snooze_categorization', { input: { transactionIds, days } }),
  /**
   * Put held-back payments back into the queue: the named ones, or (no ids) every running snooze of
   * `accountId`, or of every account. Resolves with how many wait again.
   */
  unsnoozeCategorization: (transactionIds?: string[], accountId?: string) =>
    tauriInvoke<number>('unsnooze_categorization', {
      transactionIds: transactionIds ?? null,
      accountId: accountId ?? null,
    }),

  // Forget a learned payee combination
  forget: (payee: string | null, counterpartyIban: string | null) =>
    tauriInvoke<boolean>('forget_payee', {
      payee,
      counterpartyIban,
    }),

  // Update categorization rules
  updateRules: (rules: CategorizationRule[]) =>
    tauriInvoke<void>('update_categorization_rules', { rules }),

  // Get engine statistics
  getStats: () => tauriInvoke<CategorizationStats>('get_categorization_stats'),

  // Export learned payees for backup/persistence
  exportLearnedPayees: () => tauriInvoke<Record<string, string>>('export_learned_payees'),

  // Import learned payees
  importLearnedPayees: (payees: Record<string, string>) =>
    tauriInvoke<number>('import_learned_payees', { payees }),

  // Load learned payees from database (call after app unlock)
  loadFromDb: () => tauriInvoke<number>('load_learned_payees_from_db'),

  // Load user's own IBANs for internal transfer detection (call after app unlock)
  loadOwnIbans: () => tauriInvoke<number>('load_own_ibans_from_db'),

  // Load custom rules from database into the categorization engine (call after app unlock)
  loadCustomRulesFromDb: () => tauriInvoke<number>('load_custom_rules_from_db'),

  // ==================== Locale Rule Packs ====================

  // List all shipped rule packs with their enabled state
  getRulePacks: () => tauriInvoke<RulePackInfo[]>('get_rule_packs'),

  // Persist the enabled pack set and rebuild the engine's default rules
  setRulePacksEnabled: (packIds: string[]) =>
    tauriInvoke<number>('set_rule_packs_enabled', { packIds }),

  // List the rules of one pack with their disabled flags
  getPackRules: (packId: string) => tauriInvoke<PackRuleInfo[]>('get_pack_rules', { packId }),

  // Persist one pack rule's disabled flag
  setPackRuleDisabled: (ruleId: string, disabled: boolean) =>
    tauriInvoke<void>('set_pack_rule_disabled', { ruleId, disabled }),

  // Load the persisted pack configuration into the engine (call after app unlock)
  loadRulePacksConfig: () => tauriInvoke<number>('load_rule_packs_config'),

  // ==================== MCP Category Suggestions ====================

  // Accept a pending MCP suggestion: sets the category on this transaction
  // only (no payee rule is learned) and clears the suggestion. Returns the
  // accepted category id.
  acceptSuggestion: (transactionId: string) =>
    tauriInvoke<string>('accept_category_suggestion', { transactionId }),

  // Decline a pending MCP suggestion (clears it, learns nothing)
  declineSuggestion: (transactionId: string) =>
    tauriInvoke<void>('decline_category_suggestion', { transactionId }),

  // ==================== Learned Payees Management ====================

  // Get all learned payees for management UI
  getLearnedPayees: () => tauriInvoke<LearnedPayeeEntry[]>('get_learned_payees_list'),

  // Delete a learned payee by ID
  deleteLearnedPayee: (id: string) => tauriInvoke<void>('delete_learned_payee', { id }),

  // Bulk delete learned payees
  deleteLearnedPayeesBulk: (ids: string[]) =>
    tauriInvoke<number>('delete_learned_payees_bulk', { ids }),

  // Update learned payee category
  updateLearnedPayeeCategory: (id: string, categoryId: string) =>
    tauriInvoke<void>('update_learned_payee_category', { id, categoryId }),

  // ==================== Custom Rules Management ====================

  // Get all custom rules
  getCustomRules: () => tauriInvoke<CustomRule[]>('get_custom_rules'),

  // Create a new custom rule
  createCustomRule: (data: CustomRuleInput) =>
    tauriInvoke<CustomRule>('create_custom_rule', { data }),

  // Update an existing custom rule
  updateCustomRule: (id: string, data: CustomRuleInput) =>
    tauriInvoke<CustomRule>('update_custom_rule', { id, data }),

  // Delete a custom rule
  deleteCustomRule: (id: string) => tauriInvoke<void>('delete_custom_rule', { id }),

  // ==================== Rule statistics (redesign phase 2) ====================

  /** Hits per rule (custom, enabled packs, learned) over the last `days` days. */
  getRuleHitCounts: (days: number) => tauriInvoke<RuleHitCount[]>('get_rule_hit_counts', { days }),

  /** What a draft rule would match today (the rule editor's live preview). */
  previewRuleMatches: (rule: CustomRuleInput, days: number) =>
    tauriInvoke<RuleMatchPreview>('preview_rule_matches', { rule, days }),

  /** Give a stored rule's category to its uncategorized matches of the period. */
  applyRuleToUncategorized: (ruleId: string, days: number) =>
    tauriInvoke<number>('apply_rule_to_uncategorized', { ruleId, days }),

  /** Automation rate of the last `days` days. */
  getCategorizationOverview: (days: number) =>
    tauriInvoke<CategorizationOverview>('get_categorization_overview', { days }),
};

// ============================================================================
// Budgeting API
// ============================================================================

export type {
  BudgetGoal,
  InsertBudgetGoal,
  CategorySpendingSummary,
  BudgetingTransaction,
  BudgetingReport,
} from '@shared/schema';

export const budgetingApi = {
  // Get the budgeting report for a time period
  getReport: (
    startDate: number,
    endDate: number,
    timeframe: string,
    accountIds: string[] | undefined,
    reportCurrency: string
  ) =>
    tauriInvoke<BudgetingReport>('get_budgeting_report', {
      startDate,
      endDate,
      timeframe,
      accountIds,
      reportCurrency,
    }),

  // Get transactions for a specific category
  getCategoryTransactions: (
    categoryId: string,
    startDate: number,
    endDate: number,
    reportCurrency: string
  ) =>
    tauriInvoke<BudgetingTransaction[]>('get_category_transactions', {
      categoryId,
      startDate,
      endDate,
      reportCurrency,
    }),

  // Booking day of the newest booked bank transaction (null without transactions)
  getLatestTransactionDate: () => tauriInvoke<number | null>('get_latest_transaction_date'),

  // Get all budget goals
  getBudgetGoals: () => tauriInvoke<BudgetGoal[]>('get_budget_goals'),
  getBudgetGoalHistory: () => tauriInvoke<BudgetGoal[]>('get_budget_goal_history'),
  deleteBudgetGoalIntervals: (intervals: BudgetGoalInterval[]) =>
    tauriInvoke<void>('delete_budget_goal_intervals', { intervals }),

  // Create or update a budget goal
  upsertBudgetGoal: (data: InsertBudgetGoal) =>
    tauriInvoke<BudgetGoal>('upsert_budget_goal', { data }),

  // Delete a category's budget with every limit, past ones included
  deleteBudgetGoal: (categoryId: string, timeframe: string) =>
    tauriInvoke<void>('delete_budget_goal', { categoryId, timeframe }),
};

// ============================================================================
// Stock transactions report API
// ============================================================================

import type {
  StockTransactionsReport,
  StockTransactionsReportRequest,
  StockTransactionsReportSettings,
} from '@shared/schema';

export type {
  StockReportCostMethod,
  StockTransactionsReportRequest,
  StockReportAmounts,
  StockReportSummary,
  StockReportStats,
  StockReportBucket,
  StockReportTickerResult,
  StockReportMatch,
  StockReportSale,
  StockReportLedgerRow,
  StockReportOpenLot,
  StockTransactionsReport,
  StockTransactionsReportSettings,
} from '@shared/schema';

export const stockTransactionsApi = {
  /** Realized sales, trades, dividends and open lots of a period (spec 2026-11-23). */
  getReport: (request: StockTransactionsReportRequest) =>
    tauriInvoke<StockTransactionsReport>('get_stock_transactions_report', { request }),
  /** The remembered cost method and holding test (synced `app_config` key). */
  getSettings: () =>
    tauriInvoke<StockTransactionsReportSettings>('get_stock_transactions_report_settings'),
  saveSettings: (settings: StockTransactionsReportSettings) =>
    tauriInvoke<void>('save_stock_transactions_report_settings', { settings }),
};

// ============================================================================
// Spending plans API
// ============================================================================

export type {
  SpendingPlan,
  InsertSpendingPlan,
  SpendingPlanAssignment,
  SpendingPlanSummary,
  SpendingPlanTotals,
  SpendingPlansOverview,
  SpendingPlanMonth,
  SpendingPlanCategory,
  SpendingPlanCell,
  SpendingPlanDetail,
  PlanCandidateFilters,
  PlanCandidatesResult,
} from '@shared/schema';

export const spendingPlansApi = {
  getIndex: () => tauriInvoke<SpendingPlanSummary[]>('get_spending_plan_index'),
  getOverview: (year: number, reportCurrency: string) =>
    tauriInvoke<SpendingPlansOverview>('get_spending_plans_overview', { year, reportCurrency }),
  getDetail: (id: string) => tauriInvoke<SpendingPlanDetail>('get_spending_plan_detail', { id }),
  getTransactions: (id: string) =>
    tauriInvoke<BankTransaction[]>('get_spending_plan_transactions', { id }),
  searchCandidates: (filters: PlanCandidateFilters) =>
    tauriInvoke<PlanCandidatesResult>('search_plan_candidate_transactions', { filters }),
  create: (data: InsertSpendingPlan) => tauriInvoke<SpendingPlan>('create_spending_plan', { data }),
  createMany: (items: InsertSpendingPlan[]) =>
    tauriInvoke<SpendingPlan[]>('create_spending_plans', { items }),
  update: (id: string, data: InsertSpendingPlan) =>
    tauriInvoke<SpendingPlan>('update_spending_plan', { id, data }),
  setClosed: (id: string, closed: boolean) =>
    tauriInvoke<SpendingPlan>('set_spending_plan_closed', { id, closed }),
  remove: (id: string) => tauriInvoke<void>('delete_spending_plan', { id }),
  setTransactionPlans: (assignments: SpendingPlanAssignment[], restore = false) =>
    tauriInvoke<void>('set_transaction_spending_plans', { assignments, restore }),
};

// ============================================================================
// Combined API export
// ============================================================================

export const api = {
  auth: authApi,
  investments: investmentsApi,
  crypto: cryptoApi,
  bonds: bondsApi,
  loans: loansApi,
  realEstate: realEstateApi,
  insurance: insuranceApi,
  otherAssets: otherAssetsApi,
  portfolio: portfolioApi,
  price: priceApi,
  assetLogos: assetLogosApi,
  stockMonitor: stockMonitorApi,
  cashflow: cashflowApi,
  fx: fxApi,
  projection: projectionApi,
  export: exportApi,
  bankAccounts: bankAccountsApi,
  stockTags: stockTagsApi,
  stockSplits: stockSplitsApi,
  categorization: categorizationApi,
  budgeting: budgetingApi,
  spendingPlans: spendingPlansApi,
  milestones: milestonesApi,
};

export default api;
