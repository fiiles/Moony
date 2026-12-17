import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { Redirect, Route, Router, Switch, useLocation, useSearch } from 'wouter';
import { memoryLocation } from 'wouter/memory-location';
import { useAuth } from '@/hooks/use-auth';
import { useDeviceSyncEvents } from '@/hooks/use-device-sync-events';
import { useAccessNotices } from '@/hooks/use-access-notices';
import { useStorageNotices } from '@/hooks/use-storage-notices';
import { useNotificationPermission } from '@/mobile/hooks/use-notification-permission';
import { deviceSyncApi } from '@/lib/tauri-api';
import { ProtectedRoute } from '@/lib/protected-route';
import { ReceivedFileHost } from '@/mobile/components/import/ReceivedFileHost';
import { NotificationTargetHost } from '@/mobile/components/NotificationTargetHost';
import { RemovedNoticeSheet } from '@/mobile/components/sync/RemovedNotice';
import { SyncBusyCover } from '@/mobile/components/sync/SyncBusyCover';
import { ImportSheetProvider } from '@/mobile/hooks/use-import-sheet';
import { clearUpkeepDismissals } from '@/mobile/hooks/use-upkeep-dismissals';
import { NavEntryContext, useNavStack, useNavUnderlay } from '@/mobile/hooks/use-nav-stack';
import { useNotificationSchedule } from '@/mobile/hooks/use-notification-schedule';
import { sheetEntryCount } from '@/mobile/hooks/use-sheet-history';
import { clearTabMemory, useTabMemory } from '@/mobile/hooks/use-tab-memory';
import { lockReturn } from '@/mobile/lib/lock-return';
import { notificationTarget } from '@/mobile/lib/notification-target';
import { clearEnrolmentAsked } from '@/lib/biometrics';
import Agenda from '@/mobile/pages/Agenda';
import Projection from '@/mobile/pages/Projection';
import Bonds from '@/mobile/pages/Bonds';
import Budgets from '@/mobile/pages/Budgets';
import Cashflow from '@/mobile/pages/Cashflow';
import CashflowCategory from '@/mobile/pages/CashflowCategory';
import PlanDetail from '@/mobile/pages/PlanDetail';
import Crypto from '@/mobile/pages/Crypto';
import CryptoDetail from '@/mobile/pages/CryptoDetail';
import Finance from '@/mobile/pages/Finance';
import AccountDetail from '@/mobile/pages/finance/AccountDetail';
import CategorizeQueue from '@/mobile/pages/finance/CategorizeQueue';
import LoanDetail from '@/mobile/pages/finance/LoanDetail';
import PolicyDetail from '@/mobile/pages/finance/PolicyDetail';
import Lock from '@/mobile/pages/Lock';
import OtherAssetDetail from '@/mobile/pages/OtherAssetDetail';
import OtherAssets from '@/mobile/pages/OtherAssets';
import Overview from '@/mobile/pages/Overview';
import PositionDetail from '@/mobile/pages/PositionDetail';
import PropertyDetail from '@/mobile/pages/PropertyDetail';
import Settings from '@/mobile/pages/Settings';
import SettingsSection from '@/mobile/pages/settings/SettingsSection';
import Stocks from '@/mobile/pages/Stocks';
import RealEstate from '@/mobile/pages/RealEstate';
import Wealth from '@/mobile/pages/Wealth';
import WatchDetail from '@/mobile/pages/WatchDetail';
import { EnableBiometricsSheet } from '@/mobile/sheets/EnableBiometricsSheet';
import { areasFromPreferences } from '@/utils/tracked-areas';
import { isHiddenTabRoot, plansPath, routes, settingsPath, shownTabs, tabForPath } from './routes';
import { TabBar } from './TabBar';

/** Plans the local notifications (spec §8.9) and draws nothing. */
function NotificationScheduler() {
  useNotificationSchedule();
  return null;
}

/** The sync server's storage notices and Moony cloud's access notices, with the system's permission; draws nothing. */
function StorageNotices() {
  const { state, isPending } = useNotificationPermission();
  useStorageNotices({
    allowed: state === 'granted',
    ready: !isPending,
    path: settingsPath('backup'),
  });
  useAccessNotices({
    allowed: state === 'granted',
    ready: !isPending,
    path: settingsPath('sync'),
  });
  return null;
}

/** Keeps the sync status live and refreshes after remote changes (spec §11), and draws nothing. */
function SyncEvents() {
  useDeviceSyncEvents();
  // Android 17: a profile that syncs with a server at home needs local network access; asked
  // once per unlock, and only while it is missing. A refusal leaves sync "out of reach".
  useEffect(() => {
    deviceSyncApi.allowLocalNetwork().catch(() => undefined);
  }, []);
  return null;
}

/**
 * Every screen of the shell. Drawn twice while a swipe goes back: as the page, and under it, at
 * the screen the swipe goes back to (`MobileShell`'s underlay, routed by a static location).
 */
/** The old plans list path: its year moves to the plans view of the Cashflow root. */
function PlansRedirect() {
  const search = useSearch();
  const year = new URLSearchParams(search).get('year');
  const parsed = year === null ? NaN : Number(year);
  return <Redirect to={plansPath(Number.isInteger(parsed) ? parsed : undefined)} replace />;
}

function Routes() {
  return (
    <Switch>
      {/* Lock screen and first run: outside `ProtectedRoute`, which redirects here while locked. */}
      <Route path={routes.auth} component={Lock} />
      <ProtectedRoute path={routes.overview} component={Overview} />
      <ProtectedRoute path={routes.agenda} component={Agenda} />
      <ProtectedRoute path={routes.projection} component={Projection} />
      <ProtectedRoute path={routes.finance} component={Finance} />
      {/* Pushed on Finance: an account, a loan, a policy and the categorize queue. */}
      <ProtectedRoute path={routes.accountDetail} component={AccountDetail} />
      <ProtectedRoute path={routes.loanDetail} component={LoanDetail} />
      <ProtectedRoute path={routes.policyDetail} component={PolicyDetail} />
      <ProtectedRoute path={routes.uncategorized} component={CategorizeQueue} />
      <ProtectedRoute path={routes.cashflow} component={Cashflow} />
      <ProtectedRoute path={routes.cashflowCategory} component={CashflowCategory} />
      <ProtectedRoute path={routes.budgets} component={Budgets} />
      {/* Výdajové plány: the list is a view of the Cashflow root, a plan is pushed on it. */}
      <ProtectedRoute path={routes.plans} component={PlansRedirect} />
      <ProtectedRoute path={routes.planDetail} component={PlanDetail} />
      <ProtectedRoute path={routes.wealth} component={Wealth} />
      {/* Pushed on Majetek: the Akcie class page and a position of it. */}
      <ProtectedRoute path={routes.stocks} component={Stocks} />
      <ProtectedRoute path={routes.positionDetail} component={PositionDetail} />
      {/* A watched ticker, followed or not: from a Sledované row or a search result. */}
      <ProtectedRoute path={routes.watchDetail} component={WatchDetail} />
      {/* The Krypto class page and a coin of it. */}
      <ProtectedRoute path={routes.cryptoList} component={Crypto} />
      <ProtectedRoute path={routes.cryptoDetail} component={CryptoDetail} />
      {/* The Dluhopisy class page */}
      <ProtectedRoute path={routes.bondsList} component={Bonds} />
      {/* The Ostatní aktiva class page and an asset of it */}
      <ProtectedRoute path={routes.otherAssetsList} component={OtherAssets} />
      <ProtectedRoute path={routes.otherAssetDetail} component={OtherAssetDetail} />
      {/* The Nemovitosti class page, before a property of it */}
      <ProtectedRoute path={routes.realEstateList} component={RealEstate} />
      <ProtectedRoute path={routes.propertyDetail} component={PropertyDetail} />
      {/* Nastavení and the pages pushed on it (spec §8.9) */}
      <ProtectedRoute path={routes.settings} component={Settings} />
      <ProtectedRoute path={routes.settingsSection} component={SettingsSection} />
      <Route>
        <Redirect to={routes.overview} />
      </Route>
    </Switch>
  );
}

/**
 * Phone shell (spec §6): the four tab roots behind the lock, the lock screen outside it, and the
 * tab bar over the unlocked tab screens. Navigation is the browser history (wouter), so Android
 * back pops whatever was pushed. The import sheet lives above the routes (`ImportSheetProvider`),
 * so every entry point can open it and it outlives the screen that did; `ReceivedFileHost` feeds
 * it the statements the system opened in Moony, `NotificationTargetHost` the screens of tapped
 * notifications.
 *
 * The shell keeps the place: each tab's screens (`useTabMemory`) and, when the app locks, the
 * screen the lock covers (`lockReturn`), to which the unlock returns (`leaveLock`).
 */
export function MobileShell() {
  const [location] = useLocation();
  const search = useSearch();
  const { user, appStatus, isDemo } = useAuth();
  const unlocked = appStatus === 'unlocked' && !!user;
  const tab = unlocked ? tabForPath(location) : null;
  // The tabs of the tracked areas: a tab whose areas are all switched off leaves the bar
  const menuPreferences = user?.menuPreferences;
  const tabs = useMemo(() => shownTabs(areasFromPreferences(menuPreferences)), [menuPreferences]);
  // A statement shared into Moony is on its way to the import sheet: the biometric offer waits
  const [sharedPending, setSharedPending] = useState(false);
  const stack = useNavStack();
  const underlayShown = useNavUnderlay();
  const top = stack.length - 1;
  const underlayPath = underlayShown && top > 0 ? stack[top - 1].path : null;
  const underlayHook = useMemo(
    () => memoryLocation({ path: underlayPath ?? '/', static: true }).hook,
    [underlayPath]
  );
  const topEntry = useMemo(() => ({ index: top, underlay: false }), [top]);
  const underlayEntry = useMemo(() => ({ index: top - 1, underlay: true }), [top]);
  useTabMemory(stack);

  // The moment the app locks: the screen it was showing (this render's location, before the
  // protected route's redirect to the lock lands) and the sheets open on it, whose history entries
  // outlive them. Read in a layout effect, after the redirect's push and before the sheets'
  // passive cleanups take their entries off the count.
  const here = search ? `${location}?${search}` : location;
  const wasUnlocked = useRef(unlocked);
  useLayoutEffect(() => {
    if (wasUnlocked.current && !unlocked) lockReturn.locked(here, sheetEntryCount());
    wasUnlocked.current = unlocked;
  });

  // Toasts sit above the tab bar only while there is one (`MobileApp`'s offset, `index.css`)
  useLayoutEffect(() => {
    const root = document.documentElement;
    if (tab) root.dataset.tabbar = '';
    else delete root.dataset.tabbar;
  }, [tab]);
  useEffect(
    () => () => {
      delete document.documentElement.dataset.tabbar;
    },
    []
  );

  // No account on this phone (first launch, or after the account was deleted): the next one is
  // offered biometric unlock again, so the "asked" flag of the old account goes.
  useEffect(() => {
    if (appStatus !== 'needs_setup') return;
    // Nothing of the old account's places is left to return to, nor a tapped notification of it
    lockReturn.clear();
    clearTabMemory();
    notificationTarget.take();
    clearUpkeepDismissals();
    try {
      clearEnrolmentAsked(localStorage);
    } catch {
      // Storage that cannot be reached cannot have kept the flag either.
    }
  }, [appStatus]);

  return (
    <ImportSheetProvider>
      {/* The screen a swipe back goes to, under the page, while the swipe is under way: routed by a
          static location at that screen's path, inert, scrolled where it was left */}
      {underlayPath !== null && (
        <div aria-hidden inert className="pointer-events-none absolute inset-0 z-0">
          <Router hook={underlayHook}>
            <NavEntryContext.Provider value={underlayEntry}>
              <Routes />
            </NavEntryContext.Provider>
          </Router>
        </div>
      )}
      <div className="relative z-[1] h-full">
        <NavEntryContext.Provider value={topEntry}>
          <Routes />
        </NavEntryContext.Provider>
      </div>
      {/* The root of a tab that left the bar (its last area was just switched off) goes to Přehled */}
      {unlocked && isHiddenTabRoot(location, tabs) && <Redirect to={routes.overview} replace />}
      {tab && <TabBar active={tab} tabs={tabs} />}
      {/* Once, after the first password unlock: "Odemykat Moony obličejem?" (spec §8.2). A shared
          statement's import comes first; the offer opens once that sheet has closed. */}
      {!isDemo && <EnableBiometricsSheet sharedPending={sharedPending} />}
      {/* Only while unlocked: it reads the milestones, which the locked database cannot answer. */}
      {appStatus === 'unlocked' && !isDemo && <NotificationScheduler />}
      {/* Likewise: a remote change refreshes the data, which the locked database cannot serve */}
      {appStatus === 'unlocked' && !isDemo && <SyncEvents />}
      {appStatus === 'unlocked' && !isDemo && <StorageNotices />}
      {/* Once per unlock: this device was removed from sync (readable with sync off) */}
      {appStatus === 'unlocked' && !isDemo && <RemovedNoticeSheet />}
      {/* Over everything while a repair, a re-sync or a join replaces this phone's data */}
      {!isDemo && <SyncBusyCover />}
      {/* A statement shared into the app opens the import sheet after the unlock, once. It stays
          mounted through a lock (and drains only while unlocked), so a path it has taken but not
          yet shown survives every unlock. */}
      <ReceivedFileHost onPendingChange={setSharedPending} />
      {/* A tapped notification's screen: at once while unlocked, after the unlock otherwise */}
      <NotificationTargetHost />
    </ImportSheetProvider>
  );
}
