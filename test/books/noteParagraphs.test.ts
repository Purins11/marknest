// Adapted from Readside (https://github.com/bilskyi/obsidian-readside), as changed in a personal fork
// at commit 51f9634: obsidian/test/paragraphs.test.ts.
// Copyright (c) 2026 bilskyi. MIT License; see LICENSE.
// Changed for Marknest: import paths, and another English sample.
import { describe, expect, it } from 'vitest';
import { quoteParagraphs } from '../../src/books/notes/paragraphs';

const pdf = (quote: string, fromLineStart = false) => quoteParagraphs(quote, 'pdf', fromLineStart);

describe('quoteParagraphs: a PDF quote’s line ends (fork)', () => {
  it('Japanese lines run on without a space', () => {
    expect(pdf('実行環境としては LATEX 2ε を前提としているので，準\n備されたい．')).toEqual(['実行環境としては LATEX 2ε を前提としているので，準備されたい．']);
  });

  it('English lines get one space; a Japanese side on either end gets none', () => {
    expect(pdf('This page explains how the reader keeps a highlight on\nthe page it was made on')).toEqual([
      'This page explains how the reader keeps a highlight on the page it was made on',
    ]);
    expect(pdf('業者が LATEX に変換して組版を行うので，あくまでも LATEX\nに変換')).toEqual(['業者が LATEX に変換して組版を行うので，あくまでも LATEXに変換']);
    expect(pdf('한국어 문장은 단어 사이에 띄어쓰기를 합니다 그래서\n공백이 필요합니다')).toEqual(['한국어 문장은 단어 사이에 띄어쓰기를 합니다 그래서 공백이 필요합니다']);
  });

  it('a hyphen at a line end is kept and joins without a space; a soft hyphen goes', () => {
    expect(pdf('the final camera-\nready manuscript')).toEqual(['the final camera-ready manuscript']);
    expect(pdf('a long word: docu\u00AD\nment')).toEqual(['a long word: document']);
  });

  it('a line much shorter than the widest ends its paragraph; a blank line always does', () => {
    const quote = [
      'which is distributed with the style files. It is a long line.',
      'Short last line.',
      'A new paragraph starts here and it runs on to the',
      'next line.',
    ].join('\n');
    expect(pdf(quote)).toEqual([
      'which is distributed with the style files. It is a long line. Short last line.',
      'A new paragraph starts here and it runs on to the next line.',
    ]);
    expect(pdf('one\n\ntwo')).toEqual(['one', 'two']);
    expect(pdf('  one  \n   \n\n two ')).toEqual(['one', 'two']);
  });

  it('a highlight’s first line may start mid-line, so it is never short; a box’s first line can be a heading', () => {
    const quote = '行送り\n2 段組を採用しており，左右の段で行の基準線の位置が一致\nすることを原則としている．';
    expect(pdf(quote)).toEqual(['行送り2 段組を採用しており，左右の段で行の基準線の位置が一致することを原則としている．']);
    expect(pdf(quote, true)).toEqual(['行送り', '2 段組を採用しており，左右の段で行の基準線の位置が一致することを原則としている．']);
  });

  it('spacing inside a line is kept; an empty quote has no paragraphs', () => {
    expect(pdf('Wow!  two  spaces')).toEqual(['Wow!  two  spaces']);
    expect(pdf('')).toEqual([]);
    expect(pdf('\n\n')).toEqual([]);
  });
});

describe('quoteParagraphs: other kinds keep their line breaks', () => {
  it('an EPUB quote: each line one paragraph, its whitespace runs one space, blank lines dropped', () => {
    expect(quoteParagraphs('end.\n\t\t\tNext   para.\r\n   \n\nLast\tone ', 'epub')).toEqual(['end.', 'Next para.', 'Last one']);
  });

  it('a text location does the same', () => {
    expect(quoteParagraphs('line one\nline two', 'text')).toEqual(['line one', 'line two']);
  });
});
