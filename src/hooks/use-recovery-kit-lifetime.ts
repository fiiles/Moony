import { useEffect, useRef } from 'react';
import { hiddenByOwnSystemScreen } from '@/utils/own-system-screen';
import { kitExpired, KIT_VIEW_MS } from '@/utils/recovery-kit-lifetime';

/**
 * While a Recovery Kit is on screen: calls `onExpired` once after KIT_VIEW_MS or as soon as the
 * app is hidden, and (desktop only, `protectScreen`) keeps the window out of screenshots and screen
 * recordings. Mount it with the kit; unmounting stops the timer and lifts the protection.
 */
export function useRecoveryKitLifetime(onExpired: () => void, protectScreen: boolean) {
  const expired = useRef(onExpired);
  useEffect(() => {
    expired.current = onExpired;
  });

  useEffect(() => {
    const shownAt = Date.now();
    let done = false;
    const check = () => {
      if (done) return;
      // Android hides the page behind the save picker of "Uložit jako soubor…": the kit stays
      const hidden = document.visibilityState === 'hidden' && !hiddenByOwnSystemScreen();
      if (kitExpired(shownAt, Date.now(), hidden)) {
        done = true;
        expired.current();
      }
    };
    const timer = window.setTimeout(check, KIT_VIEW_MS);
    document.addEventListener('visibilitychange', check);
    return () => {
      done = true;
      window.clearTimeout(timer);
      document.removeEventListener('visibilitychange', check);
    };
  }, []);

  useEffect(() => {
    if (!protectScreen) return;
    const setProtected = async (on: boolean) => {
      try {
        const { getCurrentWindow } = await import('@tauri-apps/api/window');
        await getCurrentWindow().setContentProtected(on);
      } catch {
        // Not in Tauri (browser, tests) or refused: the kit still leaves the screen on time.
      }
    };
    void setProtected(true);
    return () => {
      void setProtected(false);
    };
  }, [protectScreen]);
}
