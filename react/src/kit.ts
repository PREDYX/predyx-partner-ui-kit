import type { KitOptions } from '@predyxcom/partner-ui-kit';

/**
 * Loads the web-component kit in the browser only. Nothing here runs at import time, and the kit
 * (which registers custom elements and reads `window` / `document`) is imported on first use in a
 * browser, so server rendering (Next.js, Remix, Vite SSR) never touches it.
 *
 * Order matters: the elements start loading data as soon as they are registered, so the kit is
 * configured first (from `@predyxcom/partner-ui-kit/core`, which registers nothing) with the options
 * of the `<PredyxProvider>` on the page, and only then are the elements registered.
 */
export type KitModule = typeof import('@predyxcom/partner-ui-kit');

let loading: Promise<KitModule> | null = null;
let loaded: KitModule | null = null;
let pending: { options: KitOptions; key: string } | null = null;
let applied: string | null = null;

export const isBrowser = (): boolean => typeof window !== 'undefined' && typeof document !== 'undefined';

/** The provider hands its options over before anything loads (called during its render). */
export function setPendingOptions(options: KitOptions, key: string): void {
  pending = { options, key };
}

/**
 * Applies options unless these very options are already in force. Returns true when configure()
 * ran (the kit then reloads its elements).
 */
export function applyOptions(m: Pick<KitModule, 'configure'>, options: KitOptions, key: string): boolean {
  if (applied === key) return false;
  applied = key;
  m.configure(options);
  return true;
}

let pendingUser: { key: unknown } | null = null;

/**
 * The signed-in user of the provider (`userKey`). Before the kit has loaded it is only noted (the
 * kit records it as the first user when it loads); afterwards a different key resets the session.
 */
export function applyUserKey(userKey: unknown): void {
  if (userKey === undefined) return;
  if (loaded) loaded.setSessionUser(userKey);
  else pendingUser = { key: userKey };
}

/**
 * Resets the kit's per-user state now (the kit's `resetSession()`), for code outside the
 * provider, e.g. right after your sign-out call. Does nothing before the kit has loaded (nothing
 * was shown yet). Prefer the provider's `userKey` prop.
 */
export function resetSession(userKey?: unknown): void {
  loaded?.resetSession(userKey);
}

/** The kit module (loaded once; registers every `<predyx-*>` element). Rejects on the server. */
export function loadKit(): Promise<KitModule> {
  if (!isBrowser()) return Promise.reject(new Error('@predyxcom/partner-ui-kit runs in the browser only'));
  loading ??= import('@predyxcom/partner-ui-kit/core')
    .then((core) => {
      if (pending) applyOptions(core, pending.options, pending.key);
      if (pendingUser) core.setSessionUser(pendingUser.key);
      return import('@predyxcom/partner-ui-kit');
    })
    .then((m) => (loaded = m));
  return loading;
}

/** The kit module if it has loaded already (synchronously), else null. */
export function kitIfLoaded(): KitModule | null {
  return loaded;
}

/** Test helper: forget which options were applied (after the kit was reset). */
export function forgetAppliedOptions(): void {
  applied = null;
  pending = null;
  pendingUser = null;
}
