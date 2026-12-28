// Adapted from Readside (https://github.com/bilskyi/obsidian-readside), as changed in a personal fork
// at commit 51f9634: src/lib/appName.ts.
// Copyright (c) 2026 bilskyi. MIT License; see LICENSE.
// Changed for Marknest: the name is Marknest from the start.
/**
 * The app's name in shared user-facing text. The desktop app is Margin; the Obsidian plugin (Readside)
 * sets its own name when its main module loads. Only sentences the user reads use it, never identifiers.
 */
let name = 'Marknest';

export function appName(): string {
  return name;
}

export function setAppName(next: string): void {
  name = next;
}
