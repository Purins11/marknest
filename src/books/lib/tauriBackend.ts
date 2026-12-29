// Adapted from Readside (https://github.com/bilskyi/obsidian-readside), as changed in a personal fork
// at commit 51f9634: src/lib/tauriBackend.ts.
// Copyright (c) 2026 bilskyi. MIT License; see LICENSE.
// Changed for Marknest: Marknest in the error text.
// The standalone plugin repository has no desktop app: this is obsidian/src/stubs/tauriBackend.ts, which the
// plugin bundle uses in place of the desktop's Tauri backend. The plugin installs VaultBackend on load.
import type { Backend } from './backend';

const missing = () => Promise.reject(new Error('Marknest: no backend installed (the plugin installs VaultBackend on load).'));

export const tauriBackend: Backend = new Proxy({} as Backend, { get: () => missing });
