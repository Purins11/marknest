// Adapted from Readside (https://github.com/bilskyi/obsidian-readside), as changed in a personal fork
// at commit 51f9634: obsidian/src/backend/confirmModal.ts.
// Copyright (c) 2026 bilskyi. MIT License; see LICENSE.
// Changed for Marknest: ConfirmOptions is defined here, and the message may be a list of lines, a paragraph each.
import { Modal, type App } from 'obsidian';

export interface ConfirmOptions {
  title: string;
  kind?: 'info' | 'warning' | 'error';
  okLabel?: string;
  cancelLabel?: string;
}

class ConfirmModal extends Modal {
  private answered = false;
  private readonly lines: readonly string[];
  private readonly opts: ConfirmOptions;
  private readonly done: (ok: boolean) => void;

  constructor(app: App, message: string | readonly string[], opts: ConfirmOptions, done: (ok: boolean) => void) {
    super(app);
    this.lines = typeof message === 'string' ? [message] : message;
    this.opts = opts;
    this.done = done;
  }

  onOpen(): void {
    this.setTitle(this.opts.title);
    const texts = this.lines.map((line) => {
      const text = document.createElement('p');
      text.textContent = line;
      return text;
    });
    const row = document.createElement('div');
    row.className = 'modal-button-container';
    const cancel = document.createElement('button');
    cancel.type = 'button';
    cancel.textContent = this.opts.cancelLabel ?? 'Cancel';
    cancel.addEventListener('click', () => this.answer(false));
    const ok = document.createElement('button');
    ok.type = 'button';
    ok.textContent = this.opts.okLabel ?? 'OK';
    ok.className = this.opts.kind === 'warning' || this.opts.kind === 'error' ? 'mod-warning' : 'mod-cta';
    ok.addEventListener('click', () => this.answer(true));
    row.append(cancel, ok);
    this.contentEl.replaceChildren(...texts, row);
    ok.focus();
  }

  onClose(): void {
    if (!this.answered) {
      this.answered = true;
      this.done(false);
    }
    this.contentEl.replaceChildren();
  }

  private answer(ok: boolean): void {
    this.answered = true;
    this.done(ok);
    this.close();
  }
}

/** A question in an Obsidian modal; any way of closing it other than OK is "no". */
export function confirmModal(app: App, message: string | readonly string[], opts: ConfirmOptions): Promise<boolean> {
  return new Promise((resolve) => new ConfirmModal(app, message, opts, resolve).open());
}
