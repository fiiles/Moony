import { describe, expect, it } from 'vitest';
import {
  createOwnSystemScreens,
  OWN_SCREEN_ARM_MS,
  OWN_SCREEN_CHAIN_MS,
  OWN_SCREEN_MAX_MS,
} from './own-system-screen';

const T0 = 1_000_000;

describe('own system screens (Android)', () => {
  it('a hide with nothing opened by the app is the person leaving', () => {
    const screens = createOwnSystemScreens(true);
    screens.hidden(T0);
    expect(screens.hiddenByOwn()).toBe(false);
  });

  it('a hide while a picker with a promise is open is the app’s own', async () => {
    const screens = createOwnSystemScreens(true, () => T0);
    let close: (value: string) => void = () => undefined;
    const picked = screens.during(() => new Promise<string>((resolve) => (close = resolve)));
    screens.hidden(T0);
    expect(screens.hiddenByOwn()).toBe(true);
    screens.visible(T0 + 30_000);
    close('file');
    await expect(picked).resolves.toBe('file');
    // Closed: the next hide is the person leaving (after the chain window)
    screens.hidden(T0 + 30_000 + OWN_SCREEN_CHAIN_MS + 1);
    expect(screens.hiddenByOwn()).toBe(false);
  });

  it('a call that never settles stops counting as an open screen', () => {
    const screens = createOwnSystemScreens(true, () => T0);
    void screens.during(() => new Promise<void>(() => undefined));
    screens.hidden(T0 + OWN_SCREEN_MAX_MS);
    expect(screens.hiddenByOwn()).toBe(true);
    screens.visible(T0 + OWN_SCREEN_MAX_MS + 1);
    screens.hidden(T0 + OWN_SCREEN_MAX_MS + OWN_SCREEN_CHAIN_MS + 2);
    expect(screens.hiddenByOwn()).toBe(false);
  });

  it('a picker that rejects is closed too', async () => {
    const screens = createOwnSystemScreens(true);
    await expect(screens.during(() => Promise.reject(new Error('no')))).rejects.toThrow('no');
    screens.hidden(T0);
    expect(screens.hiddenByOwn()).toBe(false);
  });

  it('an expected screen (a file input’s click) owns the next hide, for a short while only', () => {
    const screens = createOwnSystemScreens(true);
    screens.expect(T0);
    screens.hidden(T0 + OWN_SCREEN_ARM_MS);
    expect(screens.hiddenByOwn()).toBe(true);

    const late = createOwnSystemScreens(true);
    late.expect(T0);
    late.hidden(T0 + OWN_SCREEN_ARM_MS + 1);
    expect(late.hiddenByOwn()).toBe(false);
  });

  it('an expectation is used up by one hide', () => {
    const screens = createOwnSystemScreens(true);
    screens.expect(T0);
    screens.hidden(T0 + 100);
    screens.visible(T0 + 60_000);
    screens.hidden(T0 + 60_000 + OWN_SCREEN_CHAIN_MS + 1);
    expect(screens.hiddenByOwn()).toBe(false);
  });

  it('a second system screen right after the first is still the app’s own (the camera after its permission prompt)', () => {
    const screens = createOwnSystemScreens(true);
    screens.expect(T0);
    screens.hidden(T0 + 200);
    screens.visible(T0 + 20_000);
    screens.hidden(T0 + 20_000 + OWN_SCREEN_CHAIN_MS);
    expect(screens.hiddenByOwn()).toBe(true);
  });

  it('a second hide without a return keeps the first answer', () => {
    const screens = createOwnSystemScreens(true);
    screens.expect(T0);
    screens.hidden(T0 + 100);
    screens.hidden(T0 + 90_000);
    expect(screens.hiddenByOwn()).toBe(true);
  });

  it('coming back answers for the hide that just ended, until the next one', () => {
    const screens = createOwnSystemScreens(true);
    screens.expect(T0);
    screens.hidden(T0 + 100);
    screens.visible(T0 + 5_000);
    expect(screens.hiddenByOwn()).toBe(true);
  });

  it('is never the app’s own where system screens stay inside the app (iOS, desktop)', async () => {
    const screens = createOwnSystemScreens(false);
    screens.expect(T0);
    screens.hidden(T0 + 100);
    expect(screens.hiddenByOwn()).toBe(false);
    let close: () => void = () => undefined;
    const open = screens.during(() => new Promise<void>((resolve) => (close = resolve)));
    screens.visible(T0 + 200);
    screens.hidden(T0 + 300);
    expect(screens.hiddenByOwn()).toBe(false);
    close();
    await open;
  });
});
