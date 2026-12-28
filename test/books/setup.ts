// Adapted from Readside (https://github.com/bilskyi/obsidian-readside), as changed in a personal fork
// at commit 51f9634: obsidian/test/setup.ts.
// Copyright (c) 2026 bilskyi. MIT License; see LICENSE.
// Changed for Marknest: import paths.
import { webcrypto } from 'node:crypto';
import { beforeEach } from 'vitest';
import { Menu, Modal, Notice, Setting, __failPdfJs } from 'obsidian';
import { setMacPlatformForTests } from '../../src/books/lib/keys';

// jsdom has no crypto.subtle; the plugin hashes with it (fingerprints, mirror conflict checks).
if (!globalThis.crypto?.subtle) {
  Object.defineProperty(globalThis, 'crypto', { value: webcrypto, configurable: true });
}

beforeEach(() => {
  Modal.opened.length = 0;
  Menu.shown.length = 0;
  Notice.messages.length = 0;
  Notice.durations.length = 0;
  Setting.all.length = 0;
  __failPdfJs(null);
  // The suite was written for macOS's ⌘ chords (jsdom names no platform); Windows tests switch to Ctrl.
  setMacPlatformForTests(true);
});
