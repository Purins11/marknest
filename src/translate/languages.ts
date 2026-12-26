// The languages Google Cloud Translation (Basic) takes, by Google's codes, with each one's own name.
import type { Language } from './types';

export const GOOGLE_LANGUAGES = [
  'af', 'am', 'ar', 'az', 'be', 'bg', 'bn', 'bs', 'ca', 'ceb', 'co', 'cs', 'cy', 'da', 'de', 'el', 'en', 'eo',
  'es', 'et', 'eu', 'fa', 'fi', 'fr', 'fy', 'ga', 'gd', 'gl', 'gu', 'ha', 'haw', 'he', 'hi', 'hmn', 'hr', 'ht',
  'hu', 'hy', 'id', 'ig', 'is', 'it', 'ja', 'jv', 'ka', 'kk', 'km', 'kn', 'ko', 'ku', 'ky', 'la', 'lb', 'lo',
  'lt', 'lv', 'mg', 'mi', 'mk', 'ml', 'mn', 'mr', 'ms', 'mt', 'my', 'ne', 'nl', 'no', 'ny', 'or', 'pa', 'pl',
  'ps', 'pt', 'ro', 'ru', 'rw', 'sd', 'si', 'sk', 'sl', 'sm', 'sn', 'so', 'sq', 'sr', 'st', 'su', 'sv', 'sw',
  'ta', 'te', 'tg', 'th', 'tk', 'tl', 'tr', 'tt', 'ug', 'uk', 'ur', 'uz', 'vi', 'xh', 'yi', 'yo', 'zh-CN',
  'zh-TW', 'zu',
] as const;

const KNOWN: ReadonlySet<string> = new Set(GOOGLE_LANGUAGES);

/** Google's older or other codes for the ones above. */
const ALIASES: Record<string, string> = { iw: 'he', jw: 'jv', fil: 'tl', zh: 'zh-CN', 'zh-Hans': 'zh-CN', 'zh-Hant': 'zh-TW', nb: 'no' };

export const fromGoogleCode = (code: string): string => ALIASES[code] ?? code;

export const isLanguage = (code: unknown): code is string => typeof code === 'string' && KNOWN.has(code);

/** A language's name in itself (日本語, Deutsch), else its code. */
export function languageName(code: string): string {
  try {
    const name = new Intl.DisplayNames([code], { type: 'language' }).of(code);
    if (name && name !== code) return name.charAt(0).toLocaleUpperCase(code) + name.slice(1);
  } catch {
    // An engine without the language's data: the code.
  }
  return code;
}

let list: Language[] | null = null;

/** Every language, by its English name (the order is the same whatever the interface language). */
export function languages(): readonly Language[] {
  if (list) return list;
  let english: Intl.DisplayNames | null = null;
  try {
    english = new Intl.DisplayNames(['en'], { type: 'language' });
  } catch {
    english = null;
  }
  const sortKey = (c: string) => english?.of(c) ?? c;
  list = [...GOOGLE_LANGUAGES].sort((a, b) => sortKey(a).localeCompare(sortKey(b), 'en')).map((code) => ({ code, name: languageName(code) }));
  return list;
}

/** The default target for an interface language (Obsidian's: 'ja', 'zh', 'zh-TW', 'pt-BR'…): it, else English. */
export function targetFor(uiLanguage: string | null | undefined): string {
  const ui = fromGoogleCode((uiLanguage ?? '').trim());
  if (KNOWN.has(ui)) return ui;
  const base = ui.split('-')[0];
  return KNOWN.has(base) ? base : 'en';
}
