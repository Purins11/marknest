import { describe, expect, it, vi } from 'vitest';
import type { RequestUrlParam, RequestUrlResponse } from 'obsidian';
import {
  GOOGLE_BAD_ANSWER,
  GOOGLE_ENDPOINT,
  GOOGLE_KEY_HEADER,
  GOOGLE_KEY_INVALID,
  GOOGLE_NO_KEY,
  GOOGLE_OFFLINE,
  GOOGLE_QUOTA,
  GoogleTranslator,
  googleFailed,
} from '../src/translate/google';
import { TranslateError } from '../src/translate/types';

// A made-up key: tests never use a real one, and never call Google.
const KEY = 'fake-key-for-tests';

const answer = (status: number, json: unknown): RequestUrlResponse =>
  ({ status, json, text: JSON.stringify(json), headers: {}, arrayBuffer: new ArrayBuffer(0) }) as unknown as RequestUrlResponse;

function fake(res: RequestUrlResponse | (() => never)) {
  const calls: RequestUrlParam[] = [];
  const request = vi.fn(async (p: RequestUrlParam) => {
    calls.push(p);
    return typeof res === 'function' ? res() : res;
  });
  return { request, calls };
}

const ok = (text: string, detected?: string) => answer(200, { data: { translations: [{ translatedText: text, ...(detected ? { detectedSourceLanguage: detected } : {}) }] } });

async function failure(p: Promise<unknown>): Promise<TranslateError> {
  try {
    await p;
  } catch (e) {
    expect(e).toBeInstanceOf(TranslateError);
    return e as TranslateError;
  }
  throw new Error('it did not fail');
}

describe('Google Cloud Translation (Basic v2), with a fake network', () => {
  it('one POST; the key only in the x-goog-api-key header, never in the URL or the body', async () => {
    const { request, calls } = fake(ok('川は低かった。', 'en'));
    const g = new GoogleTranslator({ apiKey: () => KEY, request });
    const out = await g.translate('The river was low.', null, 'ja');
    expect(out).toEqual({ text: '川は低かった。', from: 'en' });
    expect(calls).toHaveLength(1);
    const [c] = calls;
    expect(c.url).toBe(GOOGLE_ENDPOINT);
    expect(c.method).toBe('POST');
    expect(c.headers).toEqual({ [GOOGLE_KEY_HEADER]: KEY });
    expect(c.url).not.toContain(KEY);
    expect(String(c.body)).not.toContain(KEY);
    expect(JSON.parse(String(c.body))).toEqual({ q: ['The river was low.'], target: 'ja', format: 'text' });
    expect(c.throw).toBe(false);
  });

  it('a chosen source is sent; Google’s older codes come back as ours', async () => {
    const { request, calls } = fake(ok('x', 'iw'));
    const g = new GoogleTranslator({ apiKey: () => KEY, request });
    expect((await g.translate('a', 'de', 'en')).from).toBe('de');
    expect(JSON.parse(String(calls[0].body)).source).toBe('de');
    expect((await g.translate('b', null, 'en')).from).toBe('he');
  });

  it('the same text and languages are not sent twice; other languages are', async () => {
    const { request } = fake(ok('y', 'en'));
    const g = new GoogleTranslator({ apiKey: () => KEY, request });
    await g.translate('same', null, 'ja');
    await g.translate('same', null, 'ja');
    expect(request).toHaveBeenCalledTimes(1);
    await g.translate('same', null, 'fr');
    expect(request).toHaveBeenCalledTimes(2);
    g.clear();
    await g.translate('same', null, 'ja');
    expect(request).toHaveBeenCalledTimes(3);
  });

  it('no key: says where to set one, and sends nothing', async () => {
    for (const apiKey of [() => null, () => '', () => '   ']) {
      const { request } = fake(ok('z'));
      const e = await failure(new GoogleTranslator({ apiKey, request }).translate('t', null, 'ja'));
      expect(e).toMatchObject({ kind: 'noKey', message: GOOGLE_NO_KEY });
      expect(request).not.toHaveBeenCalled();
    }
  });

  it.each([
    ['key not accepted', answer(400, { error: { status: 'INVALID_ARGUMENT', message: 'API key not valid. Please pass a valid API key.', details: [{ reason: 'API_KEY_INVALID' }] } }), 'keyInvalid', GOOGLE_KEY_INVALID],
    ['API not enabled', answer(403, { error: { status: 'PERMISSION_DENIED', message: 'Cloud Translation API has not been used…', details: [{ reason: 'SERVICE_DISABLED' }] } }), 'keyInvalid', GOOGLE_KEY_INVALID],
    ['daily limit', answer(403, { error: { message: 'Daily Limit Exceeded', errors: [{ reason: 'dailyLimitExceeded' }] } }), 'quota', GOOGLE_QUOTA],
    ['too many requests', answer(429, {}), 'quota', GOOGLE_QUOTA],
    ['anything else', answer(503, { error: { message: 'backend error with details' } }), 'failed', googleFailed(503)],
    ['an answer without a translation', answer(200, { data: {} }), 'failed', GOOGLE_BAD_ANSWER],
  ])('%s: a fixed message, never Google’s words or the key', async (_name, res, kind, message) => {
    const { request } = fake(res);
    const e = await failure(new GoogleTranslator({ apiKey: () => KEY, request }).translate('t', null, 'ja'));
    expect(e.kind).toBe(kind);
    expect(e.message).toBe(message);
    expect(e.message).not.toContain(KEY);
    expect(e.message).not.toMatch(/Please pass|has not been used|backend error/);
  });

  it('no connection (the request throws): says so; failures are not kept', async () => {
    const boom = () => {
      throw new Error(`net::ERR_INTERNET_DISCONNECTED ${KEY}`);
    };
    const { request } = fake(boom);
    const g = new GoogleTranslator({ apiKey: () => KEY, request });
    const e = await failure(g.translate('t', null, 'ja'));
    expect(e).toMatchObject({ kind: 'offline', message: GOOGLE_OFFLINE });
    expect(e.message).not.toContain(KEY);
    await failure(g.translate('t', null, 'ja'));
    expect(request).toHaveBeenCalledTimes(2);
  });

  it('without a fake, the tests’ Obsidian has no network: nothing can reach Google', async () => {
    const e = await failure(new GoogleTranslator({ apiKey: () => KEY }).translate('t', null, 'ja'));
    expect(e.kind).toBe('offline');
  });

  it('a card closed meanwhile does not take the answer', async () => {
    const { request } = fake(ok('late'));
    const ctl = new AbortController();
    const g = new GoogleTranslator({ apiKey: () => KEY, request });
    const p = g.translate('t', null, 'ja', ctl.signal);
    ctl.abort();
    await expect(p).rejects.toMatchObject({ name: 'AbortError' });
  });
});
