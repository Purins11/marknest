// Adapted from Readside (https://github.com/bilskyi/obsidian-readside), as changed in a personal fork
// at commit 51f9634: obsidian/test/marginHint.test.tsx.
// Copyright (c) 2026 bilskyi. MIT License; see LICENSE.
// Changed for Marknest: import paths.
import { render, screen } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { HINT_KEYS, HINT_KEYS_TOUCH, HINT_TEXT, HINT_TEXT_TOUCH, MarginHint } from '../../src/books/features/marginalia/MarginHint';

describe('MarginHint', () => {
  it('on a desktop: hover the edge, and the shortcut', () => {
    render(<MarginHint style={{}} onDismiss={() => {}} mac touch={false} />);
    expect(screen.getByRole('note').textContent).toContain(`${HINT_TEXT} ${HINT_KEYS}`);
  });

  it('on a touch screen: tap the margin, and the toolbar +; no hover, no keys', () => {
    render(<MarginHint style={{}} onDismiss={() => {}} mac touch />);
    const text = screen.getByRole('note').textContent ?? '';
    expect(text).toContain(`${HINT_TEXT_TOUCH} ${HINT_KEYS_TOUCH}`);
    expect(text).not.toMatch(/Hover|⌘/);
  });
});
