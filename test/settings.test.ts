import { describe, expect, it } from 'vitest';
import { readSettings } from '../src/settings';
import { languages, targetFor } from '../src/translate/languages';

describe('settings (data.json)', () => {
  it('keeps only the target and the secret’s name: anything else, such as a key, is dropped', () => {
    const s = readSettings({ translateTarget: 'de', googleApiKeySecret: 'google-translate', googleApiKey: 'fake-value', extra: 1 }, 'ja');
    expect(s).toEqual({ translateTarget: 'de', googleApiKeySecret: 'google-translate' });
  });

  it('a value that can’t be right becomes the default', () => {
    expect(readSettings({ translateTarget: 'xx', googleApiKeySecret: 'Not A Secret Name' }, 'ja')).toEqual({ translateTarget: 'ja', googleApiKeySecret: '' });
    expect(readSettings(null, 'en')).toEqual({ translateTarget: 'en', googleApiKeySecret: '' });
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
