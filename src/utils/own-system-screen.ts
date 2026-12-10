/**
 * The app's own system screens on Android: the file picker, the save picker, the camera and a
 * permission prompt.
 *
 * iOS shows them inside the app, so the page stays visible while one is up. On Android each is
 * another activity over Moony's, and the webview reports the page hidden for as long as it shows,
 * exactly as when the person leaves the app. What reacts to "hidden" (the background lock, the
 * Recovery Kit leaving the screen, the QR scan ending) would then treat picking a file as walking
 * away: with the lock on "Ihned" the app locked behind every picker and lost the import, the photo
 * or the export it was in the middle of.
 *
 * So the code that opens such a screen says so, `duringOwnSystemScreen` around a call with a
 * promise (the dialog plugin's pickers, a permission request) and `expectOwnSystemScreen` before
 * one without (a file input's click), and what reacts to "hidden" asks `hiddenByOwnSystemScreen`.
 * Elsewhere than Android the answer is always no, so nothing changes there.
 */

/** How long after `expect` a hide still counts as that screen opening. */
export const OWN_SCREEN_ARM_MS = 5_000;
/**
 * How long after the return from an own screen the next hide still counts as the app's own: the
 * camera opens right after its permission prompt closes.
 */
export const OWN_SCREEN_CHAIN_MS = 3_000;
/**
 * How long a screen opened with `during` counts as open. A picker is closed long before; a call
 * that never settles (a permission request the system dropped) must not make every later hide the
 * app's own for the rest of the process.
 */
export const OWN_SCREEN_MAX_MS = 10 * 60_000;

export interface OwnSystemScreens {
  /** Runs `run`, which opens a system screen and settles when it closes. */
  during<T>(run: () => Promise<T>): Promise<T>;
  /** A system screen is about to open with nothing to await. */
  expect(now: number): void;
  /** The page went hidden. */
  hidden(now: number): void;
  /** The page is visible again. */
  visible(now: number): void;
  /** Whether the page's current hide (or, back in front, the one that just ended) was the app's own. */
  hiddenByOwn(): boolean;
}

/**
 * The tracker; `android` false makes every answer "no" (iOS, the desktop, a browser). `clock`
 * stamps when a `during` call began.
 */
export function createOwnSystemScreens(
  android: boolean,
  clock: () => number = Date.now
): OwnSystemScreens {
  // When each screen opened with `during` and not yet closed began
  const open = new Set<{ since: number }>();
  let armedUntil = 0;
  let isHidden = false;
  let own = false;

  return {
    async during(run) {
      const screen = { since: clock() };
      open.add(screen);
      try {
        return await run();
      } finally {
        open.delete(screen);
      }
    },
    expect(now) {
      armedUntil = now + OWN_SCREEN_ARM_MS;
    },
    hidden(now) {
      // A second "hidden" without a return says nothing new: the first answer stands
      if (isHidden) return;
      isHidden = true;
      const anyOpen = [...open].some((screen) => now - screen.since <= OWN_SCREEN_MAX_MS);
      own = android && (anyOpen || now <= armedUntil);
      armedUntil = 0;
    },
    visible(now) {
      if (!isHidden) return;
      isHidden = false;
      if (own) armedUntil = now + OWN_SCREEN_CHAIN_MS;
    },
    hiddenByOwn() {
      return own;
    },
  };
}

function androidShell(): boolean {
  const platform: string = import.meta.env.TAURI_ENV_PLATFORM ?? '';
  return platform.startsWith('android');
}

const screens = createOwnSystemScreens(androidShell());

// Registered when the module loads, so it hears a change before the listeners that ask it
if (typeof document !== 'undefined') {
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'hidden') screens.hidden(Date.now());
    else screens.visible(Date.now());
  });
}

/** Around a call that opens a system screen and settles when it closes (a picker, a permission prompt). */
export function duringOwnSystemScreen<T>(run: () => Promise<T>): Promise<T> {
  return screens.during(run);
}

/** Before opening a system screen with nothing to await (a file input's click). */
export function expectOwnSystemScreen(): void {
  screens.expect(Date.now());
}

/**
 * Whether the page is hidden (or was, until just now) by a system screen the app opened itself,
 * not by the person leaving. Always false outside Android.
 */
export function hiddenByOwnSystemScreen(): boolean {
  return screens.hiddenByOwn();
}
