// Translate with Google Cloud Translation – Basic (v2).
// Adapted from the Readside fork's obsidian/src/translate/google.ts (Readside:
// https://github.com/bilskyi/obsidian-readside). Copyright (c) 2026 bilskyi. MIT License; see LICENSE.
//
//  - One POST per text to translate/v2, plain text (`format: text`), through Obsidian's requestUrl. The card
//    cuts a selection to 5,000 characters first, Google's recommended request size.
//  - The API key goes in the `x-goog-api-key` header, never in the URL. It is read from Obsidian's
//    SecretStorage on every request (main.ts) and appears in no message this module makes.
//  - Translations are kept in memory (the last GOOGLE_CACHE_SIZE): the same text and languages are not sent
//    twice. Nothing is written to disk.
//  - Failures are a TranslateError with a fixed message per kind: no key, key not accepted, usage limit, no
//    connection, anything else (with the HTTP status). Google's own message is never shown.
import { requestUrl, type RequestUrlParam, type RequestUrlResponse } from 'obsidian';
import { fromGoogleCode } from './languages';
import { TranslateError, type TranslateProvider, type TranslateResult } from './types';

export const GOOGLE_ENDPOINT = 'https://translation.googleapis.com/language/translate/v2';
export const GOOGLE_KEY_HEADER = 'x-goog-api-key';
export const GOOGLE_CACHE_SIZE = 200;

export const GOOGLE_NO_KEY = 'No Google Cloud key is set. Choose one in Settings → Marknest.';
export const GOOGLE_KEY_INVALID =
  "Google didn't accept the key. Check it, and that the Cloud Translation API and billing are enabled for its project.";
export const GOOGLE_QUOTA = 'Google Translate’s usage limit was reached. Try again later, or raise the quota in Google Cloud.';
export const GOOGLE_OFFLINE = "Couldn't reach Google Translate. Check your internet connection.";
export const googleFailed = (status: number): string => `Google Translate couldn't translate this (HTTP ${status}).`;
export const GOOGLE_BAD_ANSWER = "Google Translate's answer couldn't be read.";

export type GoogleRequest = (param: RequestUrlParam) => Promise<RequestUrlResponse>;

export interface GoogleDeps {
  /** The API key now (null or '' when none is set). */
  apiKey: () => string | null;
  /** Defaults to Obsidian's requestUrl (tests pass a fake). */
  request?: GoogleRequest;
}

const QUOTA_REASONS = new Set([
  'dailyLimitExceeded',
  'userRateLimitExceeded',
  'rateLimitExceeded',
  'quotaExceeded',
  'RATE_LIMIT_EXCEEDED',
  'RESOURCE_EXHAUSTED',
]);
const KEY_REASONS = new Set([
  'API_KEY_INVALID',
  'keyInvalid',
  'keyExpired',
  'API_KEY_SERVICE_BLOCKED',
  'API_KEY_HTTP_REFERRER_BLOCKED',
  'API_KEY_IP_ADDRESS_BLOCKED',
  'API_KEY_ANDROID_APP_BLOCKED',
  'API_KEY_IOS_APP_BLOCKED',
  'SERVICE_DISABLED',
  'accessNotConfigured',
  'BILLING_DISABLED',
  'billingNotEnabled',
]);

/** The parts of Google's error body (AIP-193, and the older `errors[]` form) that say what went wrong. */
function errorFacts(res: RequestUrlResponse): { status: string; reasons: string[]; message: string } {
  let body: unknown;
  try {
    body = res.json;
  } catch {
    body = null;
  }
  const error = (body as { error?: unknown } | null)?.error;
  if (!error || typeof error !== 'object') return { status: '', reasons: [], message: '' };
  const e = error as { status?: unknown; message?: unknown; details?: unknown; errors?: unknown };
  const reasons: string[] = [];
  for (const list of [e.details, e.errors]) {
    if (!Array.isArray(list)) continue;
    for (const item of list) {
      const reason = (item as { reason?: unknown } | null)?.reason;
      if (typeof reason === 'string') reasons.push(reason);
    }
  }
  return {
    status: typeof e.status === 'string' ? e.status : '',
    reasons,
    message: typeof e.message === 'string' ? e.message : '',
  };
}

/** What a non-2xx answer means (the message is ours: Google's could change, and it is not needed). */
export function googleError(res: RequestUrlResponse): TranslateError {
  const { status, reasons, message } = errorFacts(res);
  const has = (set: Set<string>) => reasons.some((r) => set.has(r));
  if (res.status === 429 || status === 'RESOURCE_EXHAUSTED' || has(QUOTA_REASONS) || /limit exceeded|quota/i.test(message)) {
    return new TranslateError('quota', GOOGLE_QUOTA, res.status);
  }
  if (
    res.status === 401 ||
    has(KEY_REASONS) ||
    /api key/i.test(message) ||
    (res.status === 403 && (status === 'PERMISSION_DENIED' || status === ''))
  ) {
    return new TranslateError('keyInvalid', GOOGLE_KEY_INVALID, res.status);
  }
  return new TranslateError('failed', googleFailed(res.status), res.status);
}

const cancelled = (): DOMException => new DOMException('The translation was cancelled', 'AbortError');

export class GoogleTranslator implements TranslateProvider {
  private readonly deps: GoogleDeps;
  /** Insertion order is age: a hit moves to the end, the oldest goes first. */
  private readonly cache = new Map<string, TranslateResult>();

  constructor(deps: GoogleDeps) {
    this.deps = deps;
  }

  /** `from` null: Google detects the source language. */
  async translate(text: string, from: string | null, to: string, signal?: AbortSignal): Promise<TranslateResult> {
    if (signal?.aborted) throw cancelled();
    const cacheKey = `${from ?? ''}\u0000${to}\u0000${text}`;
    const cached = this.cache.get(cacheKey);
    if (cached) {
      this.cache.delete(cacheKey);
      this.cache.set(cacheKey, cached);
      return cached;
    }
    const key = this.deps.apiKey()?.trim();
    if (!key) throw new TranslateError('noKey', GOOGLE_NO_KEY);
    const body: Record<string, unknown> = { q: [text], target: to, format: 'text' };
    if (from) body.source = from;
    const request = this.deps.request ?? (requestUrl as unknown as GoogleRequest);
    let res: RequestUrlResponse;
    try {
      // throw: false, so an HTTP error comes back as a status; anything thrown is the connection.
      res = await request({
        url: GOOGLE_ENDPOINT,
        method: 'POST',
        contentType: 'application/json; charset=utf-8',
        headers: { [GOOGLE_KEY_HEADER]: key },
        body: JSON.stringify(body),
        throw: false,
      });
    } catch {
      if (signal?.aborted) throw cancelled();
      throw new TranslateError('offline', GOOGLE_OFFLINE);
    }
    // requestUrl can't be cancelled: a card that closed meanwhile just doesn't take the answer.
    if (signal?.aborted) throw cancelled();
    if (res.status < 200 || res.status >= 300) throw googleError(res);
    let first: { translatedText?: unknown; detectedSourceLanguage?: unknown } | undefined;
    try {
      first = (res.json as { data?: { translations?: (typeof first)[] } } | null)?.data?.translations?.[0];
    } catch {
      first = undefined;
    }
    if (typeof first?.translatedText !== 'string') throw new TranslateError('failed', GOOGLE_BAD_ANSWER, res.status);
    const detected = typeof first.detectedSourceLanguage === 'string' ? fromGoogleCode(first.detectedSourceLanguage) : null;
    const out: TranslateResult = { text: first.translatedText, from: from ?? detected };
    this.cache.set(cacheKey, out);
    if (this.cache.size > GOOGLE_CACHE_SIZE) this.cache.delete(this.cache.keys().next().value as string);
    return out;
  }

  /** Forgets every translation kept (the plugin unloading). */
  clear(): void {
    this.cache.clear();
  }
}
