// Marknest's own. What the reader remembers on one device (panel layout, focus mode, a hint put away) goes to
// Obsidian's storage for this vault on this device (App.loadLocalStorage / saveLocalStorage), so two vaults keep
// their own. A value kept under the same key by an earlier version (the browser's storage, shared by every vault)
// is moved over the first time it is read. Before the plugin hands over its app (tests, a reader with no app), the
// browser's storage is used as before.
import type { App } from 'obsidian';

type VaultStorage = Pick<App, 'loadLocalStorage' | 'saveLocalStorage'>;

let vaultStorage: VaultStorage | null = null;

/** The plugin's app from now on (null again when it unloads). */
export function useVaultStorage(app: VaultStorage | null): void {
  vaultStorage = app;
}

// The browser's storage can be missing or throw (private mode, cleared site data): nothing is remembered then.
function browser(): Storage | null {
  try {
    return window.localStorage;
  } catch {
    return null;
  }
}

/** The value kept under `key` on this device, or null. */
export function readDevice(key: string): string | null {
  try {
    if (!vaultStorage) return browser()?.getItem(key) ?? null;
    const kept: unknown = vaultStorage.loadLocalStorage(key);
    if (typeof kept === 'string') return kept;
    const old = browser()?.getItem(key) ?? null;
    if (old !== null) {
      vaultStorage.saveLocalStorage(key, old);
      browser()?.removeItem(key);
    }
    return old;
  } catch {
    return null;
  }
}

/** Keeps `value` under `key` on this device; not remembered when the storage refuses. */
export function writeDevice(key: string, value: string): void {
  try {
    if (vaultStorage) vaultStorage.saveLocalStorage(key, value);
    else browser()?.setItem(key, value);
  } catch {
    // not remembered; nothing depends on it
  }
}
