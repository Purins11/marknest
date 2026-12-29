// The book reader's translate host (src/translate/bookHost.ts) over Marknest's Google provider. Follows the
// Readside fork's obsidian/test/googleTranslate.test.ts ("ObsidianTranslateHost with Google picked") at
// commit 51f9634 (Readside: https://github.com/bilskyi/obsidian-readside). Copyright (c) 2026 bilskyi. MIT
// License; see LICENSE.
// Every request goes to a fake: no test reaches Google. KEY is a made-up string, not a key.
import { describe, expect, it, vi } from 'vitest';
import type { RequestUrlParam, RequestUrlResponse } from 'obsidian';
import { BookTranslateHost, HOST_CLOSED, NO_DOWNLOADS } from '../src/translate/bookHost';
import { GOOGLE_ENDPOINT, GOOGLE_KEY_HEADER, GOOGLE_KEY_INVALID, GOOGLE_NO_KEY, GoogleTranslator } from '../src/translate/google';
import { languages } from '../src/translate/languages';

const KEY = 'fake-key-for-tests';
const UK = 'Це книжка про історію України, її мову та культуру за останні сто років.';

const answer = (status: number, json: unknown): RequestUrlResponse =>
  ({ status, json, text: JSON.stringify(json), headers: {}, arrayBuffer: new ArrayBuffer(0) }) as unknown as RequestUrlResponse;
const ok = (text: string, detected?: string) => answer(200, { data: { translations: [{ translatedText: text, ...(detected ? { detectedSourceLanguage: detected } : {}) }] } });

/** The host as main.ts makes it, on a Google whose requests go to `respond`. */
function host(respond: (p: RequestUrlParam) => Promise<RequestUrlResponse> | RequestUrlResponse = () => ok('translated', 'uk'), key: string | null = KEY) {
  const calls: RequestUrlParam[] = [];
  const google = new GoogleTranslator({
    apiKey: () => key,
    request: async (p) => {
      calls.push(p);
      return respond(p);
    },
  });
  let target = 'en';
  const setTarget = vi.fn((code: string) => (target = code));
  const h = new BookTranslateHost({ provider: google, target: () => target, setTarget, languages });
  const body = (i = calls.length - 1) => JSON.parse(calls[i].body as string) as Record<string, unknown>;
  return { h, calls, body, setTarget };
}

describe('the book reader’s translate host, on Google', () => {
  it('translates through Google, leaving the language to it, and never offers a download', async () => {
    const { h, calls, body } = host(() => ok('This is a book about…', 'uk'));
    expect(await h.translate({ text: UK, from: 'auto', to: 'en' })).toEqual({ kind: 'done', text: 'This is a book about…', from: 'uk', to: 'en' });
    expect(body()).toEqual({ q: [UK], target: 'en', format: 'text' });
    expect(calls[0].url).toBe(GOOGLE_ENDPOINT);
    expect(calls[0].headers).toEqual({ [GOOGLE_KEY_HEADER]: KEY });
    expect(calls[0].url).not.toContain(KEY);
  });

  it('with no target asked, the default (Settings → Marknest, shared with the notes); a source chosen on the card goes to Google', async () => {
    const { h, body } = host(() => ok('This is a book…'));
    expect(h.target()).toBe('en');
    expect(await h.translate({ text: UK, from: 'uk' })).toEqual({ kind: 'done', text: 'This is a book…', from: 'uk', to: 'en' });
    expect(body()).toMatchObject({ source: 'uk', target: 'en' });
  });

  it('text already in the target language: "same", with no request when the card named it, or when Google detects it', async () => {
    const { h, calls } = host(() => ok('Hi', 'en'));
    expect(await h.translate({ text: 'Hello there', from: 'en', to: 'en' })).toEqual({ kind: 'same', lang: 'en' });
    expect(calls).toHaveLength(0);
    expect(await h.translate({ text: '12345', to: 'en' })).toEqual({ kind: 'same', lang: 'en' });
    expect(calls).toHaveLength(1);
  });

  it('a language Google doesn’t say, or a target it doesn’t take: unsupported', async () => {
    const { h, calls } = host(() => ok('???'));
    expect(await h.translate({ text: '12345', to: 'en' })).toEqual({ kind: 'unsupported', from: null, to: 'en' });
    expect(await h.translate({ text: UK, to: 'xx' })).toEqual({ kind: 'unsupported', from: null, to: 'xx' });
    expect(calls).toHaveLength(1);
  });

  it('Google’s errors reach the card as their message, which never holds the key', async () => {
    const none = host(undefined, null);
    await expect(none.h.translate({ text: UK, to: 'en' })).rejects.toThrow(GOOGLE_NO_KEY);
    expect(none.calls).toHaveLength(0);
    const bad = host(() => answer(400, { error: { status: 'INVALID_ARGUMENT', message: `API key not valid: ${KEY}`, details: [{ reason: 'API_KEY_INVALID' }] } }));
    const e = (await bad.h.translate({ text: UK, to: 'en' }).then(
      () => null,
      (x: unknown) => x,
    )) as Error;
    expect(e.message).toBe(GOOGLE_KEY_INVALID);
    expect(e.message).not.toContain(KEY);
  });

  it('no ⌥-hover word lookup, and nothing to download', async () => {
    const { h } = host();
    expect('translateWord' in h).toBe(false);
    expect(h.hoverEnabled()).toBe(false);
    await expect(h.download({ from: 'uk', to: 'en', bytes: 1, parts: [] })).rejects.toThrow(NO_DOWNLOADS);
  });

  it('the card’s "Use as default" sets the one target the notes use too; a code Google doesn’t take is ignored', () => {
    const { h, setTarget } = host();
    h.setDefaultTarget('ja');
    expect(h.target()).toBe('ja');
    h.setDefaultTarget('xx');
    expect(setTarget).toHaveBeenCalledTimes(1);
  });

  it('the languages are the notes’ list, by Google’s codes', () => {
    const { h } = host();
    expect(h.languages()).toEqual(languages());
    expect(h.languages().map((l) => l.code)).toContain('zh-CN');
  });

  it('once closed (Marknest unloading), nothing more is sent, and an answer that comes after is dropped', async () => {
    let release!: () => void;
    const held = new Promise<void>((r) => (release = r));
    const { h, calls } = host(async () => {
      await held;
      return ok('late', 'uk');
    });
    const pending = h.translate({ text: UK, to: 'en' });
    await vi.waitFor(() => expect(calls).toHaveLength(1));
    h.close();
    release();
    await expect(pending).rejects.toThrow(HOST_CLOSED);
    await expect(h.translate({ text: 'другий', to: 'en' })).rejects.toThrow(HOST_CLOSED);
    expect(calls).toHaveLength(1);
  });
});
