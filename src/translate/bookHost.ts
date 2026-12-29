// The book reader's translate host (the shape of src/books/translate/types.ts, Readside's) over Marknest's
// translation provider: the one the notes use, so the key, the default target and the languages are theirs.
// Follows the Google part of the Readside fork's obsidian/src/translate/service.ts at commit 51f9634 (Readside:
// https://github.com/bilskyi/obsidian-readside). Copyright (c) 2026 bilskyi. MIT License; see LICENSE.
//
//  - No downloads: Google needs none, so no card offers one.
//  - The source language: the one chosen on the card, else the provider detects it. Text already in the
//    target language is "same" (Google is still asked once to find that out, unless the card named it).
//  - No ⌥-hover word lookup (no translateWord): that needs a downloaded model, which an offline provider can
//    bring later.
//  - close() (the plugin unloading): nothing more is sent, and an answer that comes after it is dropped.
import type { DownloadOffer, TranslateHost, TranslateOutcome, TranslateRequest } from '../books/translate/types';
import type { Language, TranslateProvider } from './types';

export const HOST_CLOSED = 'Translation was shut down';
export const NO_DOWNLOADS = 'Marknest translates with Google: there is nothing to download.';

export interface BookTranslateDeps {
  provider: TranslateProvider;
  /** The default target (Settings → Marknest → Translate to), shared with the notes. */
  target: () => string;
  /** The card's "Use as default". */
  setTarget: (code: string) => void;
  languages: () => readonly Language[];
}

export class BookTranslateHost implements TranslateHost {
  private closed = false;

  constructor(private readonly deps: BookTranslateDeps) {}

  target(): string {
    return this.deps.target();
  }

  languages(): readonly Language[] {
    return this.deps.languages();
  }

  setDefaultTarget(code: string): void {
    if (this.known(code)) this.deps.setTarget(code);
  }

  hoverEnabled(): boolean {
    return false;
  }

  async translate(req: TranslateRequest): Promise<TranslateOutcome> {
    this.assertOpen();
    const to = req.to ?? this.target();
    const from = req.from && req.from !== 'auto' ? req.from : null;
    if (!this.known(to)) return { kind: 'unsupported', from, to };
    if (from === to) return { kind: 'same', lang: to };
    const out = await this.deps.provider.translate(req.text, from, to, req.signal);
    this.assertOpen();
    if (!out.from) return { kind: 'unsupported', from: null, to };
    if (out.from === to) return { kind: 'same', lang: to };
    return { kind: 'done', text: out.text, from: out.from, to };
  }

  /** Never asked for (translate makes no offer): there is nothing to download. */
  download(_offer: DownloadOffer): Promise<void> {
    return Promise.reject(new Error(this.closed ? HOST_CLOSED : NO_DOWNLOADS));
  }

  close(): void {
    this.closed = true;
  }

  private known(code: string): boolean {
    return this.deps.languages().some((l) => l.code === code);
  }

  private assertOpen(): void {
    if (this.closed) throw new Error(HOST_CLOSED);
  }
}
