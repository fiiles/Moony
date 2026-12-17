import { useEffect, useState, type ReactNode } from 'react';
import { useQuery } from '@tanstack/react-query';
import { getVersion } from '@tauri-apps/api/app';
import { openUrl } from '@tauri-apps/plugin-opener';
import { useTranslation } from 'react-i18next';
import { toast } from 'sonner';
import { FX_SUPPORTED_CODES, currencyName, isFxSupported } from '@shared/currencies';
import {
  Bell,
  CalendarClock,
  Code2,
  Coins,
  Eye,
  FileText,
  Globe,
  Lock,
  RefreshCw,
  ShieldCheck,
  SunMoon,
  Tag,
  Tags,
  Trash2,
  Upload,
  User,
} from 'lucide-react';
import { useAuth } from '@/hooks/use-auth';
import { useCategories } from '@/hooks/use-categories';
import {
  useDeviceSyncFeature,
  useDeviceSyncStatus,
  useLeftoverSyncProfile,
} from '@/hooks/use-device-sync';
import { useMilestoneMutedKinds } from '@/hooks/use-milestones';
import { useSettingsMutations } from '@/hooks/use-settings-mutations';
import { languageInfo } from '@/i18n/languages';
import { useLanguage } from '@/i18n/I18nProvider';
import { PRIVACY_POLICY_URL, REPO_URL } from '@/lib/app-links';
import { useCurrency } from '@/lib/currency';
import { biometricApi, onboardingApi } from '@/lib/tauri-api';
import { useFormat } from '@/lib/use-format';
import { useTheme } from '@/theme/ThemeProvider';
import { deviceStorage } from '@/utils/device-storage';
import { kindsOf, visibleMilestoneGroups } from '@/utils/milestones';
import { DemoActionRows } from '@/mobile/components/demo/DemoActionRows';
import { ResetDemoSheet } from '@/mobile/components/demo/ResetDemoSheet';
import { EntityRows } from '@/mobile/components/EntityRow';
import { SettingsRow } from '@/mobile/components/SettingsRow';
import { useBack, useBackLabel } from '@/mobile/hooks/use-back';
import { useCategorizationRules } from '@/mobile/hooks/use-categorization-rules';
import { useMoneyText } from '@/mobile/hooks/use-money-text';
import { useNotificationPermission } from '@/mobile/hooks/use-notification-permission';
import { isDemoLockedSection } from '@/mobile/lib/demo';
import { readBackgroundLockMinutes } from '@/mobile/lib/background-lock';
import { BIOMETRIC_STATUS_KEY } from '@/lib/biometrics';
import { clearQuietLock, requestQuietLock } from '@/mobile/lib/quiet-lock';
import { areasFromPreferences } from '@/utils/tracked-areas';
import { serverOutOfReach, syncAge, syncState } from '@/utils/sync-state';
import {
  categorizationSummary,
  renderTextRef,
  securitySummary,
} from '@/mobile/lib/settings-summary';
import { NavTextButton } from '@/mobile/shell/NavBar';
import { routes, settingsPath, type SettingsSection } from '@/mobile/shell/routes';
import { Screen } from '@/mobile/shell/Screen';
import { AppearanceSheet } from '@/mobile/sheets/AppearanceSheet';
import { CurrencyPickerSheet } from '@/mobile/sheets/CurrencyPickerSheet';
import { DeleteProfileSheet } from '@/mobile/sheets/DeleteProfileSheet';
import { LanguagePickerSheet } from '@/mobile/sheets/LanguagePickerSheet';
import { useListText } from '@/mobile/hooks/use-list-text';
import { profileDisplayName, profileInitials } from '@/utils/profile-name';

type SheetKind = 'language' | 'currency' | 'appearance' | 'delete';

/** The app version, `''` until it is known (and where the shell cannot tell, such as a browser). */
function useAppVersion(): string {
  const [version, setVersion] = useState('');
  useEffect(() => {
    let current = true;
    getVersion()
      .then((value) => current && setVersion(value))
      .catch(() => current && setVersion(''));
    return () => {
      current = false;
    };
  }, []);
  return version;
}

/**
 * What the sheet of the main currency says above its search, as the desktop's "Jazyk a formáty"
 * card does: what the currency is used for, the current one with an example amount (money, so it
 * goes through `useMoneyText`), that entered amounts keep
 * their own currency and, in `loss`, that the current currency has no rate source.
 */
function MainCurrencyHint() {
  const { t } = useTranslation('settings');
  const fmt = useFormat();
  const money = useMoneyText();
  const { currencyCode } = useCurrency();
  return (
    <div className="mb-3 grid gap-1 px-1 text-m-sub text-ink-3">
      <p className="m-0">
        {t('currency.mainHint')} {currencyName(currencyCode, fmt.locale)} ({currencyCode}) ·{' '}
        {t('currency.example', { example: money(1234.56, currencyCode) })}
      </p>
      <p className="m-0">{t('currency.nativeHint')}</p>
      {!isFxSupported(currencyCode) && (
        <p className="m-0 text-loss">{t('currency.unsupportedMain')}</p>
      )}
    </div>
  );
}

/**
 * Nastavení from the avatar on Přehled (spec §8.9): the profile head, then the rows by what they
 * are — profile, language, main currency and Vzhled; security, backup, notifications and
 * reminders, each with its state in the sub-line and a page of its own (`/settings/:section`);
 * import, whose page holds the learned formats and the export guides and starts the import sheet;
 * lock and delete — and the version with the promise under it. Language, main currency, Vzhled and
 * delete open sheets. The last group links to the privacy policy (both stores want it inside the
 * app) and the source code, in the system's browser.
 */
export default function Settings() {
  const { t } = useTranslation('mobile');
  const { t: tc } = useTranslation('common');
  const { t: ts } = useTranslation('settings');
  const { t: tsync } = useTranslation('deviceSync');
  const list = useListText();
  const { user, lockMutation, isDemo } = useAuth();
  const [resetOpen, setResetOpen] = useState(false);
  const { language } = useLanguage();
  const { preference } = useTheme();
  const { currencyCode } = useCurrency();
  const { updateProfile } = useSettingsMutations();
  const fmt = useFormat();
  const back = useBack(routes.overview);
  // The tab root the cog was tapped on (the cog sits on every tab root)
  const backText = useBackLabel(t('tabs.overview'));
  const version = useAppVersion();
  const [sheet, setSheet] = useState<SheetKind | null>(null);
  const closeSheet = (open: boolean) => {
    if (!open) setSheet(null);
  };

  const biometrics = useQuery({ queryKey: BIOMETRIC_STATUS_KEY, queryFn: biometricApi.status });
  // The key Task 3's backup invalidates after a backup
  const progress = useQuery({
    queryKey: ['onboarding-progress'],
    queryFn: () => onboardingApi.getProgress(),
  });
  // Denied, not asked and a shell without the plugin all read as "not granted"
  const notifications = useNotificationPermission();
  const muted = useMilestoneMutedKinds();

  // Where the device settings stand now: this page mounts again on the way back from a section
  const lockMinutes = readBackgroundLockMinutes(deviceStorage());
  const securitySub = biometrics.isPending
    ? undefined
    : securitySummary({
        enrolled: biometrics.data?.enrolled ?? false,
        biometryType: biometrics.data?.biometryType ?? 'none',
        lockMinutes,
      })
        .map((part) => renderTextRef(t, part))
        .join(' · ');

  const lastBackupAt = progress.data?.lastBackupAt;
  const backupSub = progress.data
    ? lastBackupAt != null
      ? t('backup.lastOn', { date: fmt.dateTime(lastBackupAt) })
      : t('backup.never')
    : undefined;

  // The Sync row exists only where device sync is built in (the feature flag)
  const syncFeature = useDeviceSyncFeature();
  // …or a profile that has sync on though this build does not run it: the page offers turning it off
  const { leftover: syncLeftover } = useLeftoverSyncProfile();
  const syncStatus = useDeviceSyncStatus();
  // The Sync row's sub-line: the state, then how long ago the last success was (age at render, no timer)
  const syncNow = Math.floor(Date.now() / 1000);
  const syncView = syncState(syncStatus.data, syncNow);
  let syncSub: string | undefined;
  // The server out of reach is a problem from the first failed round: the row's state reads red, bold
  const syncOutOfReach = serverOutOfReach(syncStatus.data);
  if (!syncStatus.isPending) {
    if (!syncView) {
      syncSub = tsync('phone.row.off');
    } else {
      const state = tsync(syncView.rowKey, { count: syncView.days });
      if (syncView.ageFrom === null) {
        syncSub = state;
      } else {
        const a = syncAge(syncView.ageFrom, syncNow);
        syncSub = tsync('phone.rowWithAge', {
          state,
          age: tsync(`age.${a.key}`, { count: a.count }),
        });
      }
    }
  }

  const notificationsSub = notifications.isPending
    ? undefined
    : t(
        notifications.state === 'granted'
          ? 'notifications.permission.granted'
          : 'notifications.permission.notGranted'
      );

  // In the sample the pages that need a real profile keep their place and say so
  const lockedSub = ts('sections.description.lockedInDemo');
  const demoSub = (section: SettingsSection, sub: ReactNode) =>
    isDemo && isDemoLockedSection(section) ? lockedSub : sub;

  const reminderGroups = visibleMilestoneGroups(syncFeature);
  const backupRow = (
    <SettingsRow
      icon={Upload}
      title={t('settings.rows.backup')}
      sub={demoSub('backup', backupSub)}
      href={settingsPath('backup')}
    />
  );
  const remindersSub = muted.data
    ? t('settings.rows.remindersSub', {
        on: reminderGroups.filter(
          (group) => !kindsOf(group).every((kind) => muted.data.includes(kind))
        ).length,
        total: reminderGroups.length,
      })
    : undefined;

  const { categories } = useCategories();
  const rules = useCategorizationRules();
  const categorizationSub =
    rules.packs.data && rules.custom.data && rules.learned.data
      ? categorizationSummary({
          packs: rules.packs.data.filter((p) => p.enabled).length,
          rules: rules.custom.data.filter((r) => !r.isSystem).length,
          payees: rules.learned.data.length,
        })
          .map((part) => renderTextRef(t, part))
          .join(' · ')
      : undefined;

  // "Vše", or the groups that are shown
  const areas = areasFromPreferences(user?.menuPreferences);
  const shownAreas = [
    areas.accounts && t('settings.tracking.accounts'),
    areas.investments && t('settings.tracking.investments'),
    areas.realEstate && t('settings.tracking.realEstate'),
    areas.liabilities && t('settings.tracking.liabilities'),
  ].filter(Boolean);
  const trackingSub =
    shownAreas.length === 4
      ? t('settings.tracking.all')
      : list(shownAreas as string[]) || t('settings.tracking.none');

  // The same letters as the avatar on Přehled
  const avatar = profileInitials(user);
  const fullName = profileDisplayName(user);

  // The webview never leaves Moony: a web page opens in the system's browser
  const openInBrowser = (url: string) => {
    openUrl(url).catch(() => {
      toast.error(tc('status.error'), { description: t('import.guide.openFailed') });
    });
  };

  return (
    <Screen
      title={tc('nav.settings')}
      tabBar={false}
      leading={<NavTextButton label={backText} onClick={back} chevron />}
    >
      <div className="mx-0.5 mb-4 mt-1 flex items-center gap-3">
        <span
          aria-hidden
          className={`inline-flex size-[42px] flex-none items-center justify-center rounded-full text-m-row font-bold text-ink-2 ${
            isDemo
              ? 'border border-dashed border-ink-5 bg-transparent shadow-none'
              : 'bg-well-2 shadow-[inset_0_0_0_1px_var(--line)]'
          }`}
        >
          {avatar}
        </span>
        <div className="min-w-0">
          <p className="m-0 truncate text-m-title text-ink">{fullName}</p>
          {isDemo && (
            <p className="m-0 mt-0.5 truncate text-m-lead text-ink-3">{tc('demo.accountRow')}</p>
          )}
        </div>
      </div>

      {isDemo && <DemoActionRows onReset={() => setResetOpen(true)} />}

      <EntityRows>
        <SettingsRow
          icon={User}
          title={t('settings.rows.profile')}
          // The name is in the head above; the row says what the page holds (D28)
          sub={t('settings.rows.profileFields')}
          href={settingsPath('profile')}
        />
        <SettingsRow
          icon={Globe}
          title={t('settings.rows.language')}
          sub={languageInfo(language).native}
          onClick={() => setSheet('language')}
        />
        <SettingsRow
          icon={Coins}
          title={ts('currency.main')}
          sub={`${currencyCode} · ${currencyName(currencyCode, fmt.locale)}`}
          // One write at a time: the toast says when the previous one is done
          onClick={() => {
            if (!updateProfile.isPending) setSheet('currency');
          }}
        />
        <SettingsRow
          icon={SunMoon}
          title={ts('appearance.title')}
          sub={ts(`appearance.${preference}`)}
          onClick={() => setSheet('appearance')}
        />
        <SettingsRow
          icon={Eye}
          title={t('settings.rows.tracking')}
          sub={trackingSub}
          href={settingsPath('tracking')}
        />
      </EntityRows>

      <EntityRows>
        <SettingsRow
          icon={Lock}
          title={t('settings.rows.security')}
          sub={demoSub('security', securitySub)}
          href={settingsPath('security')}
        />
        {/* With sync built in it comes first: the first way to look after the data, the backup
            second (owner, 2026-11-17). Without it (a leftover profile) the backup stays first */}
        {!syncFeature && backupRow}
        {(syncFeature || syncLeftover) && (
          <SettingsRow
            icon={RefreshCw}
            title={tsync('phone.title')}
            sub={
              isDemo ? (
                lockedSub
              ) : !syncFeature ? undefined : syncOutOfReach && syncSub ? (
                <span className="font-semibold text-loss" data-testid="sync-row-out-of-reach">
                  {syncSub}
                </span>
              ) : (
                syncSub
              )
            }
            href={settingsPath('sync')}
          />
        )}
        {syncFeature && backupRow}
        <SettingsRow
          icon={Bell}
          title={t('settings.rows.notifications')}
          sub={demoSub('notifications', notificationsSub)}
          href={settingsPath('notifications')}
        />
        <SettingsRow
          icon={CalendarClock}
          title={t('settings.rows.reminders')}
          sub={remindersSub}
          href={settingsPath('reminders')}
        />
      </EntityRows>

      <EntityRows>
        <SettingsRow
          icon={Tags}
          title={t('settings.rows.categories')}
          sub={
            categories.length > 0
              ? t('settings.rows.categoriesSub', { count: categories.length })
              : undefined
          }
          href={settingsPath('categories')}
        />
        <SettingsRow
          icon={Tag}
          title={t('settings.rows.categorization')}
          sub={categorizationSub}
          href={settingsPath('categorization')}
        />
        <SettingsRow
          icon={FileText}
          title={t('settings.rows.import')}
          sub={t('settings.rows.importSub')}
          href={settingsPath('import')}
        />
      </EntityRows>

      {!isDemo && (
        <EntityRows>
          <SettingsRow
            icon={Lock}
            title={tc('nav.lockApp')}
            // Every row of Nastavení carries a sub, so the rows are one height (D28)
            sub={t('settings.rows.lockSub')}
            onClick={() => {
              if (lockMutation.isPending) return;
              // The lock screen stays quiet after this lock: Face ID only from its button.
              requestQuietLock();
              lockMutation.mutate(undefined, { onError: clearQuietLock });
            }}
          />
          <SettingsRow
            icon={Trash2}
            danger
            title={ts('dangerZone.deleteAll')}
            sub={t('settings.rows.deleteSub')}
            onClick={() => setSheet('delete')}
          />
        </EntityRows>
      )}

      <EntityRows>
        <SettingsRow
          icon={ShieldCheck}
          title={t('settings.rows.privacyPolicy')}
          sub={t('settings.rows.privacyPolicySub')}
          onClick={() => openInBrowser(PRIVACY_POLICY_URL)}
        />
        <SettingsRow
          icon={Code2}
          title={t('settings.rows.sourceCode')}
          sub={t('settings.rows.sourceCodeSub')}
          onClick={() => openInBrowser(REPO_URL)}
        />
      </EntityRows>

      <p className="mb-0 mt-6 text-center text-m-caption text-ink-4">
        {version
          ? t('settings.version', { version, privacy: t('settings.noTelemetry') })
          : t('settings.noTelemetry')}
      </p>

      <LanguagePickerSheet open={sheet === 'language'} onOpenChange={closeSheet} />
      <CurrencyPickerSheet
        open={sheet === 'currency'}
        onOpenChange={closeSheet}
        title={ts('currency.main')}
        lead={<MainCurrencyHint />}
        value={currencyCode}
        // The main currency needs a rate source, as on the desktop
        options={FX_SUPPORTED_CODES}
        // The same currency is nothing to save (the sheet just closes); a new one keeps the sheet
        // open on its row until the profile is saved, then the toast names it (audit E3, A10)
        onPick={(code) =>
          code === currencyCode ? undefined : updateProfile.mutateAsync({ currency: code })
        }
      />
      <AppearanceSheet open={sheet === 'appearance'} onOpenChange={closeSheet} />
      <DeleteProfileSheet open={sheet === 'delete'} onOpenChange={closeSheet} />
      {isDemo && <ResetDemoSheet open={resetOpen} onOpenChange={setResetOpen} />}
    </Screen>
  );
}
