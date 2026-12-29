// Marknest's own: what the reader remembers on one device goes to Obsidian's storage for the vault, and a value an
// earlier version kept in the browser's storage is moved over once.
import { afterEach, describe, expect, it } from 'vitest';
import { readDevice, useVaultStorage, writeDevice } from '../../src/books/lib/deviceStorage';

function vault() {
  const kept = new Map<string, unknown>();
  return {
    kept,
    loadLocalStorage: (key: string): unknown => (kept.has(key) ? kept.get(key) : null),
    saveLocalStorage: (key: string, value: unknown): void => {
      if (value === null) kept.delete(key);
      else kept.set(key, value);
    },
  };
}

afterEach(() => {
  useVaultStorage(null);
  localStorage.clear();
});

describe('device storage (Marknest)', () => {
  it('with the app: reads and writes the vault’s storage, not the browser’s', () => {
    const v = vault();
    useVaultStorage(v);
    writeDevice('mn-focus', 'true');
    expect(v.kept.get('mn-focus')).toBe('true');
    expect(localStorage.getItem('mn-focus')).toBeNull();
    expect(readDevice('mn-focus')).toBe('true');
    expect(readDevice('mn-none')).toBeNull();
  });

  it('a value from an earlier version is moved over the first time it is read', () => {
    localStorage.setItem('mn-panel', '320');
    const v = vault();
    useVaultStorage(v);
    expect(readDevice('mn-panel')).toBe('320');
    expect(v.kept.get('mn-panel')).toBe('320');
    expect(localStorage.getItem('mn-panel')).toBeNull();
    expect(readDevice('mn-panel')).toBe('320');
  });

  it('the vault’s own value wins over an old one', () => {
    localStorage.setItem('mn-hint', '0');
    const v = vault();
    v.kept.set('mn-hint', '1');
    useVaultStorage(v);
    expect(readDevice('mn-hint')).toBe('1');
  });

  it('without the app (tests, a reader with none): the browser’s storage, as before', () => {
    writeDevice('mn-focus', 'false');
    expect(localStorage.getItem('mn-focus')).toBe('false');
    expect(readDevice('mn-focus')).toBe('false');
  });

  it('a storage that throws remembers nothing and breaks nothing', () => {
    useVaultStorage({
      loadLocalStorage: () => {
        throw new Error('no storage');
      },
      saveLocalStorage: () => {
        throw new Error('no storage');
      },
    });
    expect(readDevice('mn-focus')).toBeNull();
    expect(() => writeDevice('mn-focus', 'true')).not.toThrow();
  });
});
