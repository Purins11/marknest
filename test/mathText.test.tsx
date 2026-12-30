import { render } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { MathText, type MathDraw } from '../src/lib/MathText';
import { notebookGroups } from '../src/notebook/model';
import { NotebookPanel, type NotebookActions } from '../src/notebook/NotebookPanel';
import type { Highlight } from '../src/store/types';
import { highlight } from './sample';

/** The notes' mock of Obsidian's MathJax: a `.math` element holding the source; `\bad` gets an error mark. */
const flush = () => new Promise((r) => setTimeout(r, 0));

describe('a Note’s formulas', () => {
  it('`$…$` is drawn in the line; the text around it is as typed', async () => {
    const { container } = render(<MathText text={'Since $N_j > 0$, each *term* is   kept.'} />);
    await flush();
    const f = container.querySelector('.mn-math')!;
    expect(f.classList.contains('is-drawn')).toBe(true);
    expect(f.classList.contains('is-display')).toBe(false);
    expect(f.querySelector('.math-inline')!.textContent).toBe('N_j > 0');
    // The rest stays as it was: no Markdown, the spaces kept.
    expect(container.textContent).toBe('Since N_j > 0, each *term* is   kept.');
  });

  it('`$$…$$` is a line of its own: the line breaks typed around it go with it', async () => {
    const { container } = render(<MathText text={'Sum:\n$$\n\\sum_i x_i\n$$\nso.'} />);
    await flush();
    const f = container.querySelector('.mn-math.is-display.is-drawn')!;
    expect(f.querySelector('.math-block')!.textContent).toBe('\\sum_i x_i');
    expect(container.textContent).toBe('Sum:\\sum_i x_iso.');
  });

  it('a formula MathJax can’t read stays as typed', async () => {
    const { container } = render(<MathText text={'A $\\bad{x}$ here and $y$ there'} />);
    await flush();
    const [bad, good] = Array.from(container.querySelectorAll('.mn-math'));
    expect(bad.classList.contains('is-drawn')).toBe(false);
    expect(bad.textContent).toBe('$\\bad{x}$');
    expect(good.classList.contains('is-drawn')).toBe(true);
  });

  it('one whose drawing fails stays as typed too', async () => {
    const math: MathDraw = { render: () => Promise.reject(new Error('no MathJax')) };
    const { container } = render(<MathText text={'$$x$$'} math={math} />);
    await flush();
    expect(container.textContent).toBe('$$x$$');
  });

  it('dollars that aren’t a formula stay as typed, with no element of their own', () => {
    const { container } = render(<MathText text={'$5 and $6, and \\$x\\$'} />);
    expect(container.querySelector('.mn-math')).toBeNull();
    expect(container.textContent).toBe('$5 and $6, and \\$x\\$');
  });

  it('the notebook draws a highlight’s Note with its formulas; what is stored stays as typed', async () => {
    const h = { ...(highlight('h1', 'The river was low', 1) as Highlight), note: 'Rate $r_t$ here' };
    const actions = { navigate: vi.fn(), renderMarkdown: vi.fn() } as unknown as NotebookActions;
    const groups = notebookGroups({ highlights: [h], thoughts: [], place: new Map([['h1', { block: 1, start: 0 }]]), sections: ['', 'A'] });
    const { container } = render(
      <NotebookPanel title="walk" groups={groups} placesKnown focusId={null} focusSeq={1} fresh={new Set()} drafts={new Set()} phone={false} actions={actions} />,
    );
    await flush();
    const note = container.querySelector('.mn-nb-note')!;
    expect(note.querySelector('.mn-math.is-drawn .math-inline')!.textContent).toBe('r_t');
    expect(h.note).toBe('Rate $r_t$ here');
  });
});
