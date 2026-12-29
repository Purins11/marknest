/**
 * One way to translate (decision 4 in docs/INTEGRATION.md): Google Cloud Translation today (google.ts), and an
 * offline one can be added later. Notes and books both translate through the plugin's one provider.
 */
export interface TranslateProvider {
  /** `from` null: the provider detects the language. Fails with a TranslateError, or an AbortError when cancelled. */
  translate(text: string, from: string | null, to: string, signal?: AbortSignal): Promise<TranslateResult>;
}

/** What the translation card needs from the plugin: Google, the languages, and the default target. */
export interface TranslateHost {
  /** `from` null: the service detects the language. */
  translate(text: string, from: string | null, to: string, signal: AbortSignal): Promise<TranslateResult>;
  /** The default target language (Settings → Marknest). */
  target(): string;
  /** Makes `code` the default target (the card's "Use as default"). */
  setTarget(code: string): void;
  /** The languages to choose from, in the order to show them. */
  languages(): readonly Language[];
}

export interface Language {
  code: string;
  /** Its own name for itself (日本語, Deutsch…). */
  name: string;
}

export interface TranslateResult {
  text: string;
  /** The source language: the one asked for, else the one detected (null if neither). */
  from: string | null;
}

export type TranslateErrorKind = 'noKey' | 'keyInvalid' | 'quota' | 'offline' | 'failed';

/** A failure with a fixed message (never the service's own words, never the key). */
export class TranslateError extends Error {
  readonly kind: TranslateErrorKind;
  readonly status: number | null;
  constructor(kind: TranslateErrorKind, message: string, status: number | null = null) {
    super(message);
    this.name = 'TranslateError';
    this.kind = kind;
    this.status = status;
  }
}
