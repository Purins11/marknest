import { describe, expect, it } from 'vitest';
import { BOOK_DEFAULTS } from '../src/books/settings';
import { otherSettings, readSettings, settingsData } from '../src/settings';
import { languages, targetFor } from '../src/translate/languages';

describe('settings (data.json)', () => {
  it('reads only the target, the secret’s name and the book settings', () => {
    const s = readSettings({ translateTarget: 'de', googleApiKeySecret: 'google-translate', googleApiKey: 'fake-value', extra: 1 }, 'ja');
    expect(s).toEqual({ translateTarget: 'de', googleApiKeySecret: 'google-translate', showDates: true, ...BOOK_DEFAULTS });
  });

  it('settings it doesn’t know are written back as they were, beside its own', () => {
    const raw = { translateTarget: 'de', googleApiKeySecret: 'google-translate', readerZoom: 1.25, shelf: { sort: 'recent', hidden: ['a'] }, flag: false };
    const other = otherSettings(raw);
    expect(other).toEqual({ readerZoom: 1.25, shelf: { sort: 'recent', hidden: ['a'] }, flag: false });
    const s = readSettings(raw, 'ja');
    s.translateTarget = 'fr';
    expect(settingsData(s, other)).toEqual({
      readerZoom: 1.25, shelf: { sort: 'recent', hidden: ['a'] }, flag: false, translateTarget: 'fr', googleApiKeySecret: 'google-translate', showDates: true, ...BOOK_DEFAULTS,
    });
    // Its own always win over a stale copy among the others.
    expect(settingsData(s, { translateTarget: 'xx' }).translateTarget).toBe('fr');
  });

  it('anything named like a key, token or password is never kept, so no key stays in data.json', () => {
    const other = otherSettings({ googleApiKey: 'fake-value', deeplKey: 'fake', apiToken: 'fake', password: 'fake', fooSecret: 'fake', Credentials: {}, keep: 1 });
    expect(other).toEqual({ keep: 1 });
  });

  it('nothing to keep from data.json that is no object; a __proto__ entry stays plain data', () => {
    expect(otherSettings(null)).toEqual({});
    expect(otherSettings('text')).toEqual({});
    expect(otherSettings([1, 2])).toEqual({});
    const other = otherSettings(JSON.parse('{"__proto__": {"polluted": true}, "keep": 1}'));
    expect(Object.getPrototypeOf(other)).toBe(Object.prototype);
    expect(({} as Record<string, unknown>).polluted).toBeUndefined();
    const out = settingsData({ translateTarget: 'en', googleApiKeySecret: '', showDates: true, ...BOOK_DEFAULTS }, other);
    expect(Object.getPrototypeOf(out)).toBe(Object.prototype);
    expect(out.keep).toBe(1);
  });

  it('a value that can’t be right becomes the default', () => {
    expect(readSettings({ translateTarget: 'xx', googleApiKeySecret: 'Not A Secret Name', booksEnabled: 'yes', bookDataFolder: 3 }, 'ja')).toEqual({
      translateTarget: 'ja', googleApiKeySecret: '', showDates: true, ...BOOK_DEFAULTS,
    });
    expect(readSettings(null, 'en')).toEqual({ translateTarget: 'en', googleApiKeySecret: '', showDates: true, ...BOOK_DEFAULTS });
  });

  it('dates are on until turned off; off is kept, and anything else is on', () => {
    expect(readSettings({}, 'en').showDates).toBe(true);
    const off = readSettings({ showDates: false }, 'en');
    expect(off.showDates).toBe(false);
    expect(settingsData(off, {}).showDates).toBe(false);
    expect(otherSettings({ showDates: false, keep: 1 })).toEqual({ keep: 1 });
    expect(readSettings({ showDates: 'no' }, 'en').showDates).toBe(true);
  });

  it('the default target follows Obsidian’s language', () => {
    expect(targetFor('ja')).toBe('ja');
    expect(targetFor('zh')).toBe('zh-CN');
    expect(targetFor('zh-TW')).toBe('zh-TW');
    expect(targetFor('pt-BR')).toBe('pt');
    expect(targetFor('tlh')).toBe('en');
    expect(targetFor(null)).toBe('en');
  });

  it('languages are named in themselves', () => {
    const names = new Map(languages().map((l) => [l.code, l.name]));
    expect(names.get('ja')).toBe('日本語');
    expect(names.get('en')).toBe('English');
    expect(names.get('de')).toBe('Deutsch');
  });
});
