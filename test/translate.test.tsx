import { act, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { GOOGLE_NO_KEY, GOOGLE_OFFLINE } from '../src/translate/google';
import { languages } from '../src/translate/languages';
import { MAX_INPUT, TranslationCard } from '../src/translate/TranslationCard';
import { TranslateError, type TranslateHost, type TranslateResult } from '../src/translate/types';

type Call = { text: string; from: string | null; to: string };

/** A fake service: answers from `answer`, in order of the calls. */
function host(answer: (c: Call) => TranslateResult | Error, target = 'ja') {
  const calls: Call[] = [];
  let tgt = target;
  const h: TranslateHost = {
    translate: vi.fn(async (text: string, from: string | null, to: string) => {
      const c = { text, from, to };
      calls.push(c);
      const a = answer(c);
      if (a instanceof Error) throw a;
      return a;
    }),
    target: () => tgt,
    setTarget: vi.fn((code: string) => {
      tgt = code;
    }),
    languages,
  };
  return { h, calls };
}

const rect = new DOMRect(100, 100, 200, 20);

async function open(h: TranslateHost, text = 'The river was low that morning.') {
  const onSave = vi.fn();
  const onClose = vi.fn();
  render(<TranslationCard rect={rect} host={h} text={text} onSave={onSave} onClose={onClose} />);
  await act(async () => {});
  return { onSave, onClose };
}

afterEach(() => {
  document.body.replaceChildren();
});

describe('the translation card', () => {
  it('the translation, with the languages (detected) → target; Copy, Save translation', async () => {
    const { h, calls } = host(() => ({ text: 'その朝、川は低かった。', from: 'en' }));
    const { onSave } = await open(h);
    expect(calls).toEqual([{ text: 'The river was low that morning.', from: null, to: 'ja' }]);
    expect(screen.getByRole('heading').textContent).toBe('English (detected) →  to 日本語');
    expect(screen.getByLabelText('Translation in 日本語').textContent).toBe('その朝、川は低かった。');
    const write = vi.fn(async () => {});
    Object.defineProperty(navigator, 'clipboard', { value: { writeText: write }, configurable: true });
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: 'Copy' }));
    });
    expect(write).toHaveBeenCalledWith('その朝、川は低かった。');
    expect(screen.getByRole('button', { name: 'Copied' })).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Save translation' }));
    expect(onSave).toHaveBeenCalledWith('その朝、川は低かった。');
  });

  it('Swap: from the target back to the detected language', async () => {
    const { h, calls } = host((c) => ({ text: c.to === 'ja' ? 'その朝' : 'That morning', from: c.from ?? 'en' }));
    await open(h);
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: /Swap/ }));
    });
    expect(calls[1]).toEqual({ text: 'The river was low that morning.', from: 'ja', to: 'en' });
    expect(screen.getByRole('heading').textContent).toBe('日本語 →  to English');
  });

  it('text already in the target language: says so, and offers English', async () => {
    const { h, calls } = host((c) => (c.to === 'ja' ? { text: '川', from: 'ja' } : { text: 'River', from: 'ja' }));
    await open(h, '川は低かった。');
    expect(screen.getByText('Already in 日本語.')).toBeTruthy();
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: 'Translate to English' }));
    });
    expect(calls[1].to).toBe('en');
    expect(screen.getByLabelText('Translation in English').textContent).toBe('River');
  });

  it('no key: the message says where to set one, without Retry', async () => {
    const { h } = host(() => new TranslateError('noKey', GOOGLE_NO_KEY));
    await open(h);
    expect(screen.getByRole('alert').textContent).toBe(GOOGLE_NO_KEY);
    expect(screen.queryByRole('button', { name: 'Retry' })).toBeNull();
  });

  it('no connection: Retry asks again', async () => {
    let n = 0;
    const { h, calls } = host(() => (n++ === 0 ? new TranslateError('offline', GOOGLE_OFFLINE) : { text: 'その朝', from: 'en' }));
    await open(h);
    expect(screen.getByRole('alert').textContent).toBe(GOOGLE_OFFLINE);
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: 'Retry' }));
    });
    expect(calls).toHaveLength(2);
    expect(screen.getByLabelText('Translation in 日本語')).toBeTruthy();
  });

  it('a long selection: the first 5,000 characters, and the card says so', async () => {
    const { h, calls } = host(() => ({ text: 'x', from: 'en' }));
    await open(h, 'a'.repeat(MAX_INPUT + 100));
    expect(calls[0].text).toHaveLength(MAX_INPUT);
    expect(screen.getByText('Only the first 5,000 characters were translated.')).toBeTruthy();
  });

  it('More ▾: another target for this card, or as the default', async () => {
    const { h, calls } = host((c) => ({ text: `in ${c.to}`, from: 'en' }));
    await open(h);
    fireEvent.click(screen.getByRole('button', { name: /More/ }));
    await act(async () => {
      fireEvent.change(screen.getByLabelText('To'), { target: { value: 'de' } });
    });
    expect(calls[1].to).toBe('de');
    fireEvent.click(screen.getByRole('button', { name: 'Make Deutsch the default' }));
    expect(h.setTarget).toHaveBeenCalledWith('de');
    expect(screen.getByRole('button', { name: 'Deutsch is the default' })).toBeTruthy();
  });

  it('Esc closes (an open More ▾ first)', async () => {
    const { h } = host(() => ({ text: 'x', from: 'en' }));
    const { onClose } = await open(h);
    fireEvent.click(screen.getByRole('button', { name: /More/ }));
    fireEvent.keyDown(document.activeElement ?? document.body, { key: 'Escape' });
    expect(onClose).not.toHaveBeenCalled();
    expect(screen.queryByLabelText('To')).toBeNull();
    fireEvent.keyDown(document.activeElement ?? document.body, { key: 'Escape' });
    expect(onClose).toHaveBeenCalled();
  });
});
