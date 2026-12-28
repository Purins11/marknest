// Adapted from Readside (https://github.com/bilskyi/obsidian-readside), as changed in a personal fork
// at commit 51f9634: obsidian/src/identity.ts.
// Copyright (c) 2026 bilskyi. MIT License; see LICENSE.
// Changed for Marknest: Marknest’s names (src/names.ts) in place of Readside’s, and none from before a rename.
import { PROTOCOL_ACTION as MARKNEST_ACTION } from '../names';

/** The plugin's name in what the user reads. */
export const APP_NAME = 'Marknest';
/** The protocol action of Marknest's links (`obsidian://marknest?…`). */
export const PROTOCOL_ACTION = MARKNEST_ACTION;
