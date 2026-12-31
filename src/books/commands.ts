// Adapted from Readside (https://github.com/bilskyi/obsidian-readside), as changed in a personal fork
// at commit 51f9634: obsidian/src/commands.ts.
// Copyright (c) 2026 bilskyi. MIT License; see LICENSE.
// Changed for Marknest: import paths, Marknest’s command ids (src/names.ts), and two of them shared with the notes; practice
// mode on a PDF's text boxes, and its Show all and Hide all; Cover mode.
import type { Plugin } from 'obsidian';
import { COMMAND } from '../names';
import type { ReaderCommand } from './lib/keys';
import type { MarginView } from './view/MarginView';

/** The in-view shortcuts as commands, so users can rebind them (spec §4). */
export const VIEW_COMMANDS: readonly { id: string; name: string; cmd: ReaderCommand; shared?: true }[] = [
  // Shared: Marknest's own New thought and Open notebook (main.ts) run these while a book is in focus.
  { id: COMMAND.newThought, name: 'Add thought at reading line', cmd: 'newThought', shared: true },
  { id: COMMAND.openNotebook, name: 'Toggle notebook', cmd: 'toggleNotebook', shared: true },
  { id: COMMAND.bookContents, name: 'Toggle contents', cmd: 'toggleContents' },
  { id: COMMAND.bookFind, name: 'Find in book', cmd: 'find' },
  { id: COMMAND.bookZoomIn, name: 'Zoom in', cmd: 'zoomIn' },
  { id: COMMAND.bookZoomOut, name: 'Zoom out', cmd: 'zoomOut' },
  { id: COMMAND.bookZoomFit, name: 'Zoom to fit width', cmd: 'zoomFit' },
  { id: COMMAND.bookNextPage, name: 'Next page', cmd: 'nextPage' },
  { id: COMMAND.bookPreviousPage, name: 'Previous page', cmd: 'prevPage' },
  { id: COMMAND.bookFocus, name: 'Toggle focus mode', cmd: 'toggleFocus' },
  { id: COMMAND.bookPractice, name: 'Toggle practice mode (hide text boxes and covers)', cmd: 'togglePractice' },
  { id: COMMAND.bookCover, name: 'Toggle cover drawing (areas to hide in practice)', cmd: 'toggleCover' },
  { id: COMMAND.bookShowAnswers, name: 'Practice: show all answers', cmd: 'showAllAnswers' },
  { id: COMMAND.bookHideAnswers, name: 'Practice: hide all answers', cmd: 'hideAllAnswers' },
];

/**
 * Each command is available only while a Margin view is focused, and acts on that view. The shared ones are
 * registered by Marknest's own commands, which hand them to the book in focus.
 */
export function registerViewCommands(plugin: Plugin, activeView: () => MarginView | null): void {
  for (const c of VIEW_COMMANDS) {
    if (c.shared) continue;
    plugin.addCommand({
      id: c.id,
      name: c.name,
      checkCallback: (checking) => {
        const run = activeView()?.commands.current;
        return run ? run(c.cmd, checking) : false;
      },
    });
  }
}
