import { asNode, asElement } from '../lib/dom';
import { useEffect, useSyncExternalStore } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { findHighlight, findPart, partIn, partText, placeOf, planHighlight, unionSpots } from '../anchor/anchor';
import { readBlock, rangeSpots, spotRects, textRects, type BlockText, type Spot } from '../anchor/text';
import { isEditable, modChord, modHint } from '../lib/keys';
import { dateSpan, localDateTime } from '../lib/dates';
import { watchTouchSelection } from '../lib/touchSelection';
import { useUndoToast } from '../lib/useUndoToast';
import { newId } from '../store/merge';
import type { NoteStore } from '../store/noteStore';
import type { Placed } from '../notebook/model';
import { asHighlight, asThought, type Color, type Highlight, type StoredRecord, type Thought } from '../store/types';
import { TranslationCard } from '../translate/TranslationCard';
import type { TranslateHost } from '../translate/types';
import { Popover, type PopoverMode } from './Popover';

/** What a reading session needs from Obsidian's MarkdownView (the plugin passes the view itself). */
export interface ReadingViewLike {
  /** The reading view's own element (MarkdownView.previewMode.containerEl). */
  readingEl: HTMLElement;
  /** Where floating UI goes: the leaf's content (it is the containing block of fixed boxes). */
  uiParent: HTMLElement;
  /**
   * Every rendered section of the note, in order, also those not in the page: in a long note Obsidian keeps
   * only the sections near the screen in it. Highlights are placed against the whole note, so one whose
   * paragraph is off screen is not put on a look-alike that is on screen. Without it: the page's sections.
   */
  sections?: () => readonly Element[] | null | undefined;
  /** Scrolls the reading view to a section (one of `sections`) that is not in the page now. */
  scrollToSection?: (section: Element) => void;
}

/** A thought just made, which removes itself if it stays empty (as in Readside). */
export interface Draft {
  thoughtId: string;
  /** A highlight made only for this thought, as it was made: it goes too, if nobody changed it since. */
  highlight?: Highlight;
}

/** What the plugin does for a reading session: the notebook beside the note. */
export interface SessionHost {
  /** A thought just made in this note: the notebook shows it, its editor focused. */
  openThought(path: string, id: string, draft: Draft): void;
  /** The notebook for this note, at this entry (a highlight or thought id) if given. */
  openNotebook(path: string, focusId?: string): void;
  /** A phone: no "+" in the margin (no hover); the notebook is the header's button away. */
  phone?: boolean;
  /** Translation (stage 3). None: no Translate in the menu. */
  translator?: TranslateHost;
  /** Settings → Show dates: the day a note or thought was made, on the marks' tooltips and the popover. None: off. */
  showDates?: () => boolean;
}

/** How many characters of a paragraph's opening a paragraph thought keeps to find it again. */
const PARAGRAPH_QUOTE = 40;
/** The margin column's width (a mark or the "+"), and the gap from the text. */
const MARK = 22;
const MARK_GAP = 6;

type PopoverState = { kind: 'new'; rect: DOMRect; range: Range } | { kind: 'existing'; id: string; rect: DOMRect };

/** The translation card: what it translates, and what Save translation hangs the thought on. */
type CardState = { rect: DOMRect; text: string; range: Range | null; id: string | null; seq: number };

interface UiState {
  popover: PopoverState | null;
  card: CardState | null;
  /** Highlights and thoughts in the note (a phone's notebook button, in the note's header, shows it). */
  count: number;
}

/** How long a new highlight counts as new (its ink-in animation). */
const FRESH_MS = 1200;

/**
 * The blocks of the rendered note, in order: its sections (all of them, when given), else the reading
 * view's children that are sections (not its header, footer or spacer).
 */
export function noteBlocks(sizer: Element, sections?: readonly Element[] | null, read: (el: Element) => BlockText = readBlock): BlockText[] {
  const els = sections?.length
    ? sections.filter((el) => !el.matches('.mn-ignore'))
    : Array.from(sizer.children).filter((el) => !el.matches('.mod-header, .mod-footer, .markdown-preview-pusher, .mn-ignore'));
  return els.map(read);
}

const nowIso = () => new Date().toISOString();

/** A thought on a highlight: its id, and its place (its first words) when it has words. */
function onHighlight(h: Highlight): { on: string; at?: Thought['at'] } {
  const at = placeOf(h);
  return at ? { on: h.id, at } : { on: h.id };
}

/**
 * One reading view showing one note: paints the note's highlights over its text, opens the selection menu
 * (on a mouse release, or once a touch selection holds still), and makes, changes and deletes highlights.
 * The note's text and the reading view's own elements are never changed: the paint is a layer of boxes
 * behind the text, inside the view's scroller.
 */
export class ReadingSession {
  private path: string | null = null;
  private unsubscribe: (() => void) | null = null;
  private layer: HTMLDivElement;
  private ui: HTMLDivElement;
  private react: Root;
  private frame = 0;
  private mutations: MutationObserver;
  /** Each section's text, read once: a long note has hundreds, and it is repainted on every scroll. */
  private texts = new WeakMap<Element, BlockText>();
  private resizes: ResizeObserver;
  private watchedSizer: Element | null = null;
  private cleanups: (() => void)[] = [];
  /** Highlights painted in the last paint, by id, with where they were found. */
  private painted = new Map<string, { h: Highlight; spots: Spot[] }>();
  /** Their line boxes, in the scroller's content coordinates, for hover and click. */
  private boxes: { id: string; left: number; top: number; right: number; bottom: number }[] = [];
  private els = new Map<string, HTMLDivElement>();
  private fresh = new Map<string, number>();
  private hoverId: string | null = null;
  private state: UiState = { popover: null, card: null, count: 0 };
  private cardSeq = 0;
  /** The margin column: marks beside highlights and paragraphs with thoughts or notes, and the "+". */
  private marks: HTMLDivElement;
  private plus: HTMLButtonElement;
  private markEls = new Map<string, HTMLButtonElement>();
  /** The block the "+" is on, while the pointer is over it. */
  private plusBlock: number | null = null;
  /** Where each highlight and thought was found in the last paint, and each block's section. */
  private placed = new Map<string, Placed>();
  private sectionLabels: string[] = [];
  private placeKey = '';
  private placeListeners = new Set<() => void>();
  private lastBlocks: BlockText[] = [];
  /** A highlight or mark that flashes once (the notebook went to it). */
  private flashId: string | null = null;
  private uiListeners = new Set<() => void>();
  private onDeleted: ((h: Highlight) => void) | null = null;

  constructor(
    private store: NoteStore,
    private view: ReadingViewLike,
    private host: SessionHost | null = null,
  ) {
    const doc = view.readingEl.ownerDocument;
    this.layer = doc.createElement('div');
    this.layer.className = 'mn-layer';
    this.layer.setAttribute('aria-hidden', 'true');
    this.marks = doc.createElement('div');
    this.marks.className = 'mn-marks';
    this.plus = doc.createElement('button');
    this.plus.type = 'button';
    this.plus.className = 'mn-plus';
    this.plus.setAttribute('aria-label', 'Add a thought to this paragraph');
    this.plus.title = 'Add a thought to this paragraph';
    this.plus.hidden = true;
    this.plus.addEventListener('click', (e) => {
      e.preventDefault();
      if (this.plusBlock !== null) this.addParagraphThought(this.plusBlock);
    });
    this.marks.appendChild(this.plus);
    this.marks.addEventListener('click', (e) => {
      const mark = asElement(e.target)?.closest<HTMLElement>('.mn-mark') ?? null;
      if (!mark || !this.path) return;
      e.preventDefault();
      this.host?.openNotebook(this.path, mark.dataset.focus);
    });
    this.ui = doc.createElement('div');
    this.ui.className = 'mn-ui';
    view.uiParent.appendChild(this.ui);
    view.readingEl.classList.add('mn-reader');
    this.react = createRoot(this.ui);
    this.react.render(<Overlay session={this} />);

    const win = doc.defaultView ?? window;
    this.mutations = new win.MutationObserver((records) => {
      // A section whose content changed (math or an embed finished rendering) is read again; so is one put
      // (back) into the page, which the renderer may have filled while it was out of it, unseen here.
      for (const r of records) {
        if (r.target === this.watchedSizer) {
          for (const added of r.addedNodes) if (added instanceof win.Element) this.texts.delete(added);
          continue;
        }
        let n: Node | null = r.target;
        while (n && n.parentNode !== this.watchedSizer) n = n.parentNode;
        if (n) this.texts.delete(n as Element);
      }
      this.schedule();
    });
    this.resizes = new win.ResizeObserver(() => this.schedule());

    const el = view.readingEl;
    const onMouseUp = (e: MouseEvent) => {
      if (e.button !== 0) return;
      win.setTimeout(() => this.checkSelection(), 0);
    };
    const onMove = (e: PointerEvent) => {
      if (e.pointerType !== 'mouse' || e.buttons !== 0) return;
      this.setHover(this.hitAt(e.clientX, e.clientY));
      this.movePlus(e.clientY);
    };
    const onLeave = () => {
      this.setHover(null);
      this.movePlus(null);
    };
    const onClick = (e: MouseEvent) => this.onClick(e);
    const onScroll = () => this.repositionSoon();
    const onDocDown = (e: PointerEvent) => {
      const t = asNode(e.target);
      if (!t) return;
      // The card closes on a press anywhere but on it (a new selection, a highlight, another pane).
      if (this.state.card && !asElement(t)?.closest('.mn-tc')) this.closeCard();
      if (this.ui.contains(t) || el.contains(t)) return;
      if (this.state.popover) this.closePopover(false);
    };
    el.addEventListener('mouseup', onMouseUp);
    el.addEventListener('pointermove', onMove);
    el.addEventListener('pointerleave', onLeave);
    el.addEventListener('click', onClick);
    el.addEventListener('scroll', onScroll, true);
    doc.addEventListener('pointerdown', onDocDown, true);
    const stopTouch = watchTouchSelection(el, () => this.checkSelection());
    this.cleanups.push(() => {
      el.removeEventListener('mouseup', onMouseUp);
      el.removeEventListener('pointermove', onMove);
      el.removeEventListener('pointerleave', onLeave);
      el.removeEventListener('click', onClick);
      el.removeEventListener('scroll', onScroll, true);
      doc.removeEventListener('pointerdown', onDocDown, true);
      stopTouch();
    });
  }

  /** Shows `path`'s highlights (another note opened in the view), or none. */
  bind(path: string | null): void {
    if (path === this.path) return;
    this.unsubscribe?.();
    this.unsubscribe = null;
    this.path = path;
    this.closePopover(false);
    this.closeCard();
    this.clearPaint();
    if (!path) return;
    this.unsubscribe = this.store.subscribe(path, () => this.schedule());
    void this.store.load(path).then(() => this.schedule());
    this.schedule();
  }

  get boundPath(): string | null {
    return this.path;
  }

  destroy(): void {
    this.unsubscribe?.();
    for (const c of this.cleanups) c();
    this.mutations.disconnect();
    this.resizes.disconnect();
    if (this.frame) window.cancelAnimationFrame(this.frame);
    this.react.unmount();
    this.ui.remove();
    this.layer.remove();
    this.marks.remove();
    this.view.readingEl.classList.remove('mn-reader');
    this.scroller()?.classList.remove('mn-host');
  }

  // ---- the rendered note ----

  private scroller(): HTMLElement | null {
    return this.view.readingEl.querySelector<HTMLElement>('.markdown-preview-view');
  }

  private sizer(): HTMLElement | null {
    return this.scroller()?.querySelector<HTMLElement>('.markdown-preview-sizer') ?? null;
  }

  private blocks(sizer: Element): BlockText[] {
    return noteBlocks(sizer, this.view.sections?.(), (el) => {
      let b = this.texts.get(el);
      if (!b) {
        b = readBlock(el);
        // A section out of the page and not yet rendered is empty for now: not kept.
        if (b.raw || el.isConnected) this.texts.set(el, b);
      }
      return b;
    });
  }

  private highlights(): Highlight[] {
    if (!this.path) return [];
    return this.store.records(this.path).map(asHighlight).filter((h): h is Highlight => h !== null);
  }

  private thoughts(): Thought[] {
    if (!this.path) return [];
    return this.store.records(this.path).map(asThought).filter((t): t is Thought => t !== null);
  }

  /** Where each highlight is in these blocks (the ones found). */
  private locate(blocks: readonly BlockText[]): Map<string, { h: Highlight; spots: Spot[] }> {
    const out = new Map<string, { h: Highlight; spots: Spot[] }>();
    for (const h of this.highlights()) {
      const found = findHighlight(h, blocks);
      if (found.length) out.set(h.id, { h, spots: found });
    }
    return out;
  }

  /** Paints on the next frame (once, however many changes come before it). */
  schedule(): void {
    if (this.frame) return;
    this.frame = window.requestAnimationFrame(() => {
      this.frame = 0;
      this.paint();
    });
  }

  private clearPaint(): void {
    for (const d of this.els.values()) d.remove();
    this.els.clear();
    this.painted.clear();
    this.boxes = [];
    for (const m of this.markEls.values()) m.remove();
    this.markEls.clear();
    this.plus.hidden = true;
    this.plusBlock = null;
    this.lastBlocks = [];
    this.setPlaces(new Map(), []);
  }

  private paint(): void {
    const scroller = this.scroller();
    const sizer = this.sizer();
    if (!scroller || !sizer || !this.path) {
      this.clearPaint();
      return;
    }
    scroller.classList.add('mn-host');
    if (this.layer.parentElement !== scroller) scroller.prepend(this.layer);
    if (this.marks.parentElement !== scroller) scroller.appendChild(this.marks);
    if (this.watchedSizer !== sizer) {
      this.mutations.disconnect();
      this.resizes.disconnect();
      this.mutations.observe(sizer, { childList: true, subtree: true, characterData: true });
      this.resizes.observe(sizer);
      this.watchedSizer = sizer;
    }
    const blocks = this.blocks(sizer);
    this.lastBlocks = blocks;
    this.painted = this.locate(blocks);
    const thoughts = this.thoughts();
    this.placeAll(blocks, thoughts);
    const count = this.highlights().length + thoughts.length;
    if (count !== this.state.count) this.setUi({ ...this.state, count });
    const sr = scroller.getBoundingClientRect();
    const ox = scroller.scrollLeft - sr.left;
    const oy = scroller.scrollTop - sr.top;
    const now = Date.now();
    const activeId = this.state.popover?.kind === 'existing' ? this.state.popover.id : null;
    const seen = new Set<string>();
    this.boxes = [];
    for (const { h, spots } of this.painted.values()) {
      const born = this.fresh.get(h.id);
      const isNew = born !== undefined && now - born < FRESH_MS;
      let i = 0;
      for (const s of spots) {
        if (!blocks[s.block].el.isConnected) continue; // off screen: not in the page now
        for (const r of spotRects(blocks[s.block], s)) {
          const key = `${h.id}:${i}`;
          seen.add(key);
          let d = this.els.get(key);
          if (!d) {
            d = scroller.ownerDocument.createElement('div');
            this.els.set(key, d);
            this.layer.appendChild(d);
          }
          d.className = ['mn-hl', `mn-hl-${h.color}`, h.id === this.hoverId && 'is-hover', h.id === activeId && 'is-active', isNew && 'is-new', h.id === this.flashId && 'is-flash']
            .filter(Boolean)
            .join(' ');
          d.dataset.id = h.id;
          d.style.left = `${r.left + ox}px`;
          d.style.top = `${r.top + oy}px`;
          d.style.width = `${r.width}px`;
          d.style.height = `${r.height}px`;
          d.style.setProperty('--i', String(i));
          this.boxes.push({ id: h.id, left: r.left + ox, top: r.top + oy, right: r.right + ox, bottom: r.bottom + oy });
          i++;
        }
      }
    }
    for (const [key, d] of this.els) {
      if (!seen.has(key)) {
        d.remove();
        this.els.delete(key);
      }
    }
    this.paintMarks(scroller, sizer, blocks, thoughts, ox, oy);
    if (this.hoverId && !this.painted.has(this.hoverId)) this.setHover(null);
    if (this.state.popover?.kind === 'existing' && !this.painted.has(this.state.popover.id)) this.closePopover(false);
  }

  // ---- places, for the notebook ----

  /** Where each highlight and thought is now, and each block's section (the heading it is under). */
  private placeAll(blocks: readonly BlockText[], thoughts: readonly Thought[]): void {
    const place = new Map<string, Placed>();
    for (const [id, { spots }] of this.painted) place.set(id, { block: spots[0].block, start: spots[0].start });
    for (const t of thoughts) {
      const on = t.on ? place.get(t.on) : undefined;
      if (on && this.painted.has(t.on!)) place.set(t.id, on);
      else if (t.at) {
        const f = findPart(t.at, blocks);
        if (f) place.set(t.id, { block: f.block, start: f.start });
      }
    }
    const sections: string[] = [];
    let label = '';
    for (const b of blocks) {
      if (b.el.matches('.el-h1, .el-h2, .el-h3, .el-h4, .el-h5, .el-h6') || b.el.querySelector(':scope > h1, :scope > h2, :scope > h3, :scope > h4, :scope > h5, :scope > h6')) {
        label = b.text;
      }
      sections.push(label);
    }
    this.setPlaces(place, sections);
  }

  private setPlaces(place: Map<string, Placed>, sections: string[]): void {
    const key = JSON.stringify([[...place].sort(([a], [b]) => (a < b ? -1 : 1)), sections]);
    this.placed = place;
    this.sectionLabels = sections;
    if (key === this.placeKey) return;
    this.placeKey = key;
    for (const fn of [...this.placeListeners]) fn();
  }

  /** Places of the last paint (null: nothing painted yet, as before the note's view has rendered). */
  places(): { place: ReadonlyMap<string, Placed>; sections: readonly string[] } | null {
    return this.lastBlocks.length ? { place: this.placed, sections: this.sectionLabels } : null;
  }

  readonly subscribePlaces = (fn: () => void): (() => void) => {
    this.placeListeners.add(fn);
    return () => this.placeListeners.delete(fn);
  };

  // ---- the margin: marks and the "+" ----

  /** The margin column's left edge, in the scroller's content coordinates: just right of the text. */
  private marginX(scroller: HTMLElement, sizer: HTMLElement, ox: number): number {
    const r = sizer.getBoundingClientRect();
    const pad = parseFloat(getComputedStyle(sizer).paddingRight) || 0;
    const x = r.right - pad + MARK_GAP + ox;
    // No room beside the text (a narrow pane): over its right edge instead.
    const max = scroller.clientWidth + scroller.scrollLeft - MARK - 2;
    return Math.min(x, max);
  }

  /** The first line's box of text [start, end) of a block, in viewport coordinates. */
  private lineAt(b: BlockText, start: number): DOMRect | null {
    const r = textRects(b, start, Math.min(b.text.length, start + 1))[0];
    return r ?? (b.el.isConnected ? b.el.getBoundingClientRect() : null);
  }

  /**
   * A mark beside each highlight that has a note or thoughts, and beside each paragraph with its own
   * thoughts: a click opens the notebook there. Marks on one line sit side by side.
   */
  private paintMarks(scroller: HTMLElement, sizer: HTMLElement, blocks: readonly BlockText[], thoughts: readonly Thought[], ox: number, oy: number): void {
    const x0 = this.marginX(scroller, sizer, ox);
    type Mark = { key: string; focus: string; color: Color | null; top: number; height: number; label: string; anchor: string; made: string[] };
    const wanted: Mark[] = [];
    const byHighlight = new Map<string, Thought[]>();
    const paragraph = new Map<number, Thought[]>();
    for (const t of thoughts) {
      if (t.on && this.painted.has(t.on)) byHighlight.set(t.on, [...(byHighlight.get(t.on) ?? []), t]);
      else {
        const at = this.placed.get(t.id);
        if (at) paragraph.set(at.block, [...(paragraph.get(at.block) ?? []), t]);
      }
    }
    for (const [id, { h, spots }] of this.painted) {
      const ts = byHighlight.get(id) ?? [];
      if (!ts.length && !h.note?.trim()) continue;
      const s = spots[0];
      if (!blocks[s.block].el.isConnected) continue;
      const r = this.lineAt(blocks[s.block], s.start);
      if (!r) continue;
      const n = ts.length + (h.note?.trim() ? 1 : 0);
      // A note is dated by its highlight (the record keeps no time of its own for the note).
      const made = [...(h.note?.trim() ? [h.createdAt] : []), ...ts.map((t) => t.createdAt)];
      wanted.push({ key: `h:${id}`, focus: ts[0]?.id ?? id, color: h.color, top: r.top + oy, height: r.height, label: n === 1 ? (ts.length ? 'Thought' : 'Note') : `${n} notes and thoughts`, anchor: id, made });
    }
    for (const [block, ts] of paragraph) {
      if (!blocks[block].el.isConnected) continue;
      const r = this.lineAt(blocks[block], 0);
      if (!r) continue;
      wanted.push({ key: `p:${block}`, focus: ts[0].id, color: null, top: r.top + oy, height: r.height, label: ts.length === 1 ? 'Thought' : `${ts.length} thoughts`, anchor: ts[0].id, made: ts.map((t) => t.createdAt) });
    }
    wanted.sort((a, b) => a.top - b.top);
    const seen = new Set<string>();
    const lines: { top: number; n: number }[] = [];
    const dates = this.host?.showDates?.() ?? false;
    for (const m of wanted) {
      const line = lines.find((l) => Math.abs(l.top - m.top) < 4);
      const slot = line ? line.n++ : 0;
      if (!line) lines.push({ top: m.top, n: 1 });
      seen.add(m.key);
      let el = this.markEls.get(m.key);
      if (!el) {
        el = scroller.ownerDocument.createElement('button');
        el.type = 'button';
        this.markEls.set(m.key, el);
        this.marks.appendChild(el);
      }
      const flash = this.flashId !== null && (this.flashId === m.anchor || this.flashId === m.focus);
      el.className = ['mn-mark', m.color ? `mn-mark-${m.color}` : 'mn-mark-ink', flash && 'is-flash'].filter(Boolean).join(' ');
      el.dataset.focus = m.focus;
      el.setAttribute('aria-label', `${m.label}: open in the notebook`);
      // Its day on the tooltip (with the time when it is one); a phone, which has no hover, shows none.
      const when = dates ? (m.made.length === 1 ? localDateTime(m.made[0]) : dateSpan(m.made)) : null;
      el.title = when ? `${m.label} · ${when}` : m.label;
      el.style.left = `${x0 + slot * (MARK + 2)}px`;
      el.style.top = `${m.top + (m.height - MARK) / 2}px`;
    }
    for (const [key, el] of this.markEls) {
      if (!seen.has(key)) {
        el.remove();
        this.markEls.delete(key);
      }
    }
    this.markLines = lines.map((l) => ({ top: l.top, n: l.n }));
    if (this.plusBlock !== null) this.placePlus(this.plusBlock);
  }

  private markLines: { top: number; n: number }[] = [];

  /** The "+" on the paragraph under the pointer (a mouse only: not on a phone, which has no hover). */
  private movePlus(clientY: number | null): void {
    if (this.host?.phone || clientY === null || !this.host) {
      this.plusBlock = null;
      this.plus.hidden = true;
      return;
    }
    const i = this.lastBlocks.findIndex((b) => {
      if (!b.el.isConnected || !b.text) return false;
      const r = b.el.getBoundingClientRect();
      return clientY >= r.top && clientY <= r.bottom;
    });
    if (i < 0) {
      // Over the "+" itself (in the margin, maybe below the paragraph's box): it stays.
      if (this.plus.matches(':hover')) return;
      this.plusBlock = null;
      this.plus.hidden = true;
      return;
    }
    if (i === this.plusBlock && !this.plus.hidden) return;
    this.plusBlock = i;
    this.placePlus(i);
  }

  private placePlus(block: number): void {
    const scroller = this.scroller();
    const sizer = this.sizer();
    const b = this.lastBlocks[block];
    if (!scroller || !sizer || !b || !b.el.isConnected) {
      this.plus.hidden = true;
      return;
    }
    const sr = scroller.getBoundingClientRect();
    const ox = scroller.scrollLeft - sr.left;
    const oy = scroller.scrollTop - sr.top;
    const r = this.lineAt(b, 0);
    if (!r) return;
    const top = r.top + oy;
    const taken = this.markLines.find((l) => Math.abs(l.top - top) < 4)?.n ?? 0;
    this.plus.style.left = `${this.marginX(scroller, sizer, ox) + taken * (MARK + 2)}px`;
    this.plus.style.top = `${top + (r.height - MARK) / 2}px`;
    this.plus.hidden = false;
  }

  // ---- going to a highlight or thought (from the notebook) ----

  /** Scrolls to a highlight or thought (its highlight, or its paragraph) and flashes it once. */
  reveal(id: string): void {
    const at = this.placed.get(id);
    const scroller = this.scroller();
    if (!at || !scroller) return;
    const b = this.lastBlocks[at.block];
    const flash = () => {
      this.flashId = id;
      const t = this.thoughts().find((x) => x.id === id);
      if (t?.on && this.painted.has(t.on)) this.flashId = t.on;
      this.schedule();
      window.setTimeout(() => {
        this.flashId = null;
        this.schedule();
      }, 1600);
    };
    if (b?.el.isConnected) {
      const r = this.lineAt(b, at.start) ?? b.el.getBoundingClientRect();
      const sr = scroller.getBoundingClientRect();
      scroller.scrollTo({ top: scroller.scrollTop + r.top - sr.top - sr.height / 3 });
      flash();
      return;
    }
    // Off screen: Obsidian brings the section into the page first.
    if (b) this.view.scrollToSection?.(b.el);
    window.setTimeout(() => {
      const again = this.lastBlocks[at.block];
      if (again?.el.isConnected) {
        const r = this.lineAt(again, at.start) ?? again.el.getBoundingClientRect();
        const sr = scroller.getBoundingClientRect();
        scroller.scrollTo({ top: scroller.scrollTop + r.top - sr.top - sr.height / 3 });
      }
      flash();
    }, 120);
  }

  /** The highlight under a viewport point, or null. */
  private hitAt(x: number, y: number): string | null {
    const scroller = this.scroller();
    if (!scroller) return null;
    const sr = scroller.getBoundingClientRect();
    const cx = x - sr.left + scroller.scrollLeft;
    const cy = y - sr.top + scroller.scrollTop;
    const hit = this.boxes.find((b) => cx >= b.left && cx <= b.right && cy >= b.top && cy <= b.bottom);
    return hit?.id ?? null;
  }

  /** A highlight's line box under the point, or its first one, in viewport coordinates. */
  private boxRect(id: string, x?: number, y?: number): DOMRect | null {
    const scroller = this.scroller();
    if (!scroller) return null;
    const sr = scroller.getBoundingClientRect();
    const ox = scroller.scrollLeft - sr.left;
    const oy = scroller.scrollTop - sr.top;
    const own = this.boxes.filter((b) => b.id === id);
    const at = x !== undefined && y !== undefined ? own.find((b) => x + ox >= b.left && x + ox <= b.right && y + oy >= b.top && y + oy <= b.bottom) : undefined;
    const b = at ?? own[0];
    return b ? new DOMRect(b.left - ox, b.top - oy, b.right - b.left, b.bottom - b.top) : null;
  }

  private setHover(id: string | null): void {
    if (id === this.hoverId) return;
    this.hoverId = id;
    for (const d of this.els.values()) d.classList.toggle('is-hover', d.dataset.id === id);
    this.scroller()?.toggleAttribute('data-mn-hover', id !== null);
  }

  // ---- selection and clicks ----

  private checkSelection(): void {
    const doc = this.view.readingEl.ownerDocument;
    const sel = doc.getSelection();
    if (!sel || sel.rangeCount === 0 || sel.isCollapsed) {
      if (this.state.popover?.kind === 'new') this.closePopover(false);
      return;
    }
    const range = sel.getRangeAt(0);
    const sizer = this.sizer();
    if (!sizer || !this.path || !sizer.contains(range.startContainer) || !sizer.contains(range.endContainer)) return;
    if (rangeSpots(range, this.blocks(sizer)).length === 0) return;
    this.setUi({ ...this.state, popover: { kind: 'new', rect: selectionRect(range), range: range.cloneRange() } });
  }

  private onClick(e: MouseEvent): void {
    const sel = this.view.readingEl.ownerDocument.getSelection();
    if (sel && !sel.isCollapsed) return;
    // A link keeps its own click; it isn't a highlight click either.
    if (asElement(e.target)?.closest('a, button, input, .internal-embed')) return;
    const id = this.hitAt(e.clientX, e.clientY);
    if (!id) {
      if (this.openOnFormula(asElement(e.target))) return;
      if (this.state.popover?.kind === 'existing') this.closePopover(false);
      return;
    }
    const rect = this.boxRect(id, e.clientX, e.clientY);
    if (!rect) return;
    this.setUi({ ...this.state, popover: { kind: 'existing', id, rect } });
    this.schedule();
  }

  /**
   * A tap or click on a formula on a line of its own (`$$…$$`) selects it: the menu opens over it, as over
   * a selection (a formula can't be selected by dragging the way words are).
   */
  private openOnFormula(target: Element | null): boolean {
    const f = target?.closest('.math-block');
    const sizer = this.sizer();
    if (!f || !sizer || !this.path || !sizer.contains(f)) return false;
    const range = f.ownerDocument.createRange();
    range.selectNodeContents(f.querySelector('mjx-math') ?? f);
    if (rangeSpots(range, this.blocks(sizer)).length === 0) return false;
    this.setUi({ ...this.state, popover: { kind: 'new', rect: selectionRect(range), range } });
    return true;
  }

  private repositionSoon(): void {
    const p = this.state.popover;
    const c = this.state.card;
    if (!p && !c) return;
    window.requestAnimationFrame(() => {
      if (p && this.state.popover === p) {
        const rect = p.kind === 'new' ? selectionRect(p.range) : this.boxRect(p.id);
        if (rect) this.setUi({ ...this.state, popover: { ...p, rect } });
      }
      if (c && this.state.card === c) {
        const rect = c.id ? this.boxRect(c.id) : c.range ? selectionRect(c.range) : null;
        if (rect) this.setUi({ ...this.state, card: { ...c, rect } });
      }
    });
  }

  closePopover(clearSelection: boolean): void {
    if (!this.state.popover) return;
    const wasExisting = this.state.popover.kind === 'existing';
    this.setUi({ ...this.state, popover: null });
    if (clearSelection) {
      const sel = this.view.readingEl.ownerDocument.getSelection();
      const node = sel?.anchorNode ?? null;
      if (sel && node && this.view.readingEl.contains(node)) sel.removeAllRanges();
    }
    if (wasExisting) this.schedule();
  }

  // ---- actions ----

  private put(...records: StoredRecord[]): void {
    if (this.path) this.store.put(this.path, ...records);
  }

  /**
   * The selection as a highlight, by Readside's rules: a new one (yellow unless a colour is given), the
   * highlight it is inside (changed), or one merged from the highlights it overlaps (the oldest stays; their
   * notes are joined and their thoughts move to it). Null when the selection holds no note text.
   */
  private fromSelection(range: Range, change: { color?: Color; note?: string | null }): { h: Highlight; kind: 'created' | 'updated' | 'merged' } | null {
    const sizer = this.sizer();
    if (!sizer) return null;
    const blocks = this.blocks(sizer);
    const spots = rangeSpots(range, blocks);
    if (spots.length === 0) return null;
    const now = nowIso();
    const plan = planHighlight(spots, this.locate(blocks));
    const partsOf = (ss: readonly Spot[]) => unionSpots(ss).map((s) => partIn(blocks, s));
    window.setTimeout(() => this.schedule(), FRESH_MS + 50);
    if (plan.kind === 'create') {
      const h: Highlight = { id: newId(), type: 'highlight', color: change.color ?? 'yellow', parts: partsOf(spots), note: change.note ?? null, createdAt: now, updatedAt: now };
      this.fresh.set(h.id, Date.now());
      this.put(h);
      return { h, kind: 'created' };
    }
    if (plan.kind === 'update') {
      const t = plan.target;
      const color = change.color ?? t.color;
      const note = change.note !== undefined ? change.note : t.note;
      if (color === t.color && note === t.note) return { h: t, kind: 'updated' };
      const h: Highlight = { ...t, color, note, updatedAt: now };
      this.put(h);
      return { h, kind: 'updated' };
    }
    const notes = [plan.keep, ...plan.drop].map((h) => h.note).filter((n): n is string => !!n && n.trim() !== '');
    const joined = notes.length ? notes.join('\n\n') : null;
    const h: Highlight = {
      ...plan.keep,
      color: change.color ?? plan.keep.color,
      parts: partsOf(plan.spots),
      note: change.note !== undefined ? change.note : joined,
      updatedAt: now,
    };
    this.fresh.set(h.id, Date.now());
    const dropped = new Set(plan.drop.map((d) => d.id));
    const moved = this.thoughts()
      .filter((t) => t.on && dropped.has(t.on))
      .map((t): Thought => {
        const moved: Thought = { ...t, ...onHighlight(h), updatedAt: now };
        if (!placeOf(h)) delete moved.at; // its old place was the dropped highlight's
        return moved;
      });
    this.put(h, ...plan.drop.map((d) => ({ id: d.id, type: 'highlight', deleted: true as const, updatedAt: now })), ...moved);
    return { h, kind: 'merged' };
  }

  color(color: Color): void {
    const p = this.state.popover;
    if (!p) return;
    if (p.kind === 'existing') {
      const h = this.painted.get(p.id)?.h;
      if (h && h.color !== color) this.put({ ...h, color, updatedAt: nowIso() });
    } else this.fromSelection(p.range, { color });
    this.closePopover(true);
  }

  /** Note (N): the highlight's own short note; an empty one clears it. A selection becomes a highlight first. */
  note(text: string): void {
    const p = this.state.popover;
    if (!p) return;
    const note = text.trim() ? text : null;
    if (p.kind === 'existing') {
      const h = this.painted.get(p.id)?.h;
      if (h && h.note !== note) this.put({ ...h, note, updatedAt: nowIso() });
    } else this.fromSelection(p.range, { note });
    this.closePopover(true);
  }

  /**
   * Thought (T): a thought on the highlight, opened in the notebook. A selection becomes a (yellow)
   * highlight first; a highlight made only for the thought goes with it if the thought stays empty.
   */
  thought(): void {
    const p = this.state.popover;
    if (!p || !this.path) return;
    let made: { h: Highlight; kind: 'created' | 'updated' | 'merged' } | null;
    if (p.kind === 'existing') {
      const h = this.painted.get(p.id)?.h;
      made = h ? { h, kind: 'updated' } : null;
    } else made = this.fromSelection(p.range, {});
    this.closePopover(true);
    if (!made) return;
    const t = this.newThought(onHighlight(made.h));
    this.host?.openThought(this.path, t.id, made.kind === 'created' ? { thoughtId: t.id, highlight: made.h } : { thoughtId: t.id });
  }

  private newThought(place: { on?: string; at?: Thought['at']; body?: string; source?: string }): Thought {
    const now = nowIso();
    const t: Thought = { id: newId(), type: 'thought', body: '', ...place, createdAt: now, updatedAt: now };
    this.put(t);
    this.schedule();
    return t;
  }

  /** A thought on a paragraph (the margin's "+"), kept by the paragraph's opening words. */
  addParagraphThought(block: number): void {
    const b = this.lastBlocks[block];
    if (!b || !b.text || !this.path) return;
    // Its opening words, from the first letter (not a list bullet's or a link icon's symbol).
    const first = b.text.search(/[\p{L}\p{N}]/u);
    const start = first > 0 && first < 8 ? first : 0;
    let end = Math.min(b.text.length, start + PARAGRAPH_QUOTE);
    while (end > start + 1 && b.text[end - 1] === ' ') end--;
    const t = this.newThought({ at: partIn(this.lastBlocks, { block, start, end }) });
    this.host?.openThought(this.path, t.id, { thoughtId: t.id });
  }

  /** The paragraph at the top of the reading view (the reading line), or null when none is shown. */
  readingBlock(): number | null {
    const scroller = this.scroller();
    if (!scroller) return null;
    const top = scroller.getBoundingClientRect().top + 24;
    const i = this.lastBlocks.findIndex((b) => b.el.isConnected && !!b.text && b.el.getBoundingClientRect().bottom > top);
    return i >= 0 ? i : null;
  }

  /** A thought on the paragraph at the reading line; a general one when no paragraph is shown. */
  addThoughtHere(): void {
    const i = this.readingBlock();
    if (i !== null) this.addParagraphThought(i);
    else this.addGeneralThought();
  }

  /** A thought on the whole note. */
  addGeneralThought(): void {
    if (!this.path) return;
    const t = this.newThought({});
    this.host?.openThought(this.path, t.id, { thoughtId: t.id });
  }

  /** The live selection's thought (the "New thought" command), when the menu is open on one. */
  thoughtFromMenu(): boolean {
    if (!this.state.popover) return false;
    this.thought();
    return true;
  }

  // ---- translation ----

  /** Translate (L): the card takes the menu's place, over the same text. */
  translate(): void {
    const p = this.state.popover;
    if (!p || !this.host?.translator) return;
    const text = p.kind === 'new' ? this.selectionText(p.range) : (this.painted.get(p.id)?.h.parts.map(partText).join('\n') ?? '');
    if (!text.trim()) return;
    const card: CardState = { rect: p.rect, text, range: p.kind === 'new' ? p.range.cloneRange() : null, id: p.kind === 'existing' ? p.id : null, seq: ++this.cardSeq };
    this.closePopover(true);
    this.setUi({ ...this.state, card });
  }

  /** Esc, ×, a press elsewhere: the card goes; the keyboard goes back to the note if the card had it. */
  closeCard(): void {
    if (!this.state.card) return;
    const doc = this.view.readingEl.ownerDocument;
    const hadFocus = !!doc.activeElement?.closest('.mn-tc');
    this.setUi({ ...this.state, card: null });
    if (hadFocus) this.view.readingEl.querySelector<HTMLElement>('.markdown-preview-view')?.focus({ preventScroll: true });
  }

  /**
   * Save translation: a highlight on the text (the one clicked, or a new or merged one from the selection)
   * with a thought on it whose text is the translation, marked as one, open in the notebook.
   */
  saveTranslation(translation: string): void {
    const c = this.state.card;
    if (!c || !this.path) return;
    let made: { h: Highlight; kind: 'created' | 'updated' | 'merged' } | null = null;
    if (c.id) {
      const h = this.painted.get(c.id)?.h;
      made = h ? { h, kind: 'updated' } : null;
    } else if (c.range) made = this.fromSelection(c.range, {});
    this.setUi({ ...this.state, card: null });
    if (!made) return;
    const t = this.newThought({ ...onHighlight(made.h), body: translation, source: 'translation' });
    this.host?.openThought(this.path, t.id, made.kind === 'created' ? { thoughtId: t.id, highlight: made.h } : { thoughtId: t.id });
  }

  get translator(): TranslateHost | null {
    return this.host?.translator ?? null;
  }

  /**
   * A selection's text as copied and translated: as the page gives it, or, when it takes in formulas, its
   * parts with each formula as typed (`$…$`), not MathJax's glyphs.
   */
  private selectionText(range: Range): string {
    const sizer = this.sizer();
    if (!sizer) return range.toString();
    const blocks = this.blocks(sizer);
    const spots = rangeSpots(range, blocks);
    if (!spots.some((s) => s.math?.length)) return range.toString();
    return spots.map((s) => partText(partIn(blocks, s))).join('\n');
  }

  copy(): void {
    const p = this.state.popover;
    if (!p) return;
    const text = p.kind === 'new' ? this.selectionText(p.range) : (this.painted.get(p.id)?.h.parts.map(partText).join('\n') ?? '');
    if (text) void navigator.clipboard?.writeText(text);
    this.closePopover(true);
  }

  delete(): void {
    const p = this.state.popover;
    if (!p || p.kind !== 'existing') return;
    const h = this.painted.get(p.id)?.h;
    this.closePopover(true);
    if (!h) return;
    this.put({ id: h.id, type: 'highlight', deleted: true, updatedAt: nowIso() });
    this.onDeleted?.(h);
  }

  /** Undo of a delete: the highlight back as it was (same id, colour and note), newer than its deletion. */
  restore(h: Highlight): void {
    this.put({ ...h, updatedAt: nowIso() });
  }

  // ---- UI state, for the overlay ----

  private setUi(next: UiState): void {
    this.state = next;
    for (const fn of [...this.uiListeners]) fn();
  }

  readonly subscribeUi = (fn: () => void): (() => void) => {
    this.uiListeners.add(fn);
    return () => this.uiListeners.delete(fn);
  };

  readonly getUi = (): UiState => this.state;

  setDeletedHandler(fn: ((h: Highlight) => void) | null): void {
    this.onDeleted = fn;
  }

  popoverMode(p: PopoverState): PopoverMode | null {
    if (p.kind === 'new') return { kind: 'new' };
    const h = this.painted.get(p.id)?.h;
    if (!h) return null;
    // A note's day is its highlight's; a highlight without a note shows none here (the notebook lists it).
    const made = this.host?.showDates?.() && h.note?.trim() ? h.createdAt : null;
    return { kind: 'existing', color: h.color, note: h.note, made };
  }

  get rootEl(): HTMLElement {
    return this.view.readingEl;
  }

}

/** A selection's box: its bounding rect, or (when that is empty, as for a selection ending a line) its first line's. */
function selectionRect(range: Range): DOMRect {
  const r = range.getBoundingClientRect();
  if (r.width > 0 || r.height > 0) return r;
  const first = range.getClientRects()[0];
  return first ?? r;
}

function Overlay({ session }: { session: ReadingSession }) {
  const ui = useSyncExternalStore(session.subscribeUi, session.getUi);
  const deleted = useUndoToast<Highlight>();
  const { show } = deleted;
  useEffect(() => {
    session.setDeletedHandler(show);
    return () => session.setDeletedHandler(null);
  }, [session, show]);

  // ⌘Z / Ctrl+Z while the toast shows: undo (not in a text field, which keeps its own undo).
  const value = deleted.value;
  const dismiss = deleted.dismiss;
  useEffect(() => {
    if (!value) return;
    const onKey = (e: KeyboardEvent) => {
      if (isEditable(e.target) || !modChord(e) || e.key.toLowerCase() !== 'z') return;
      e.preventDefault();
      session.restore(value);
      dismiss();
    };
    window.addEventListener('keydown', onKey, true);
    return () => window.removeEventListener('keydown', onKey, true);
  }, [session, value, dismiss]);

  const p = ui.popover;
  const mode = p ? session.popoverMode(p) : null;
  return (
    <>
      {p && mode && (
        <Popover
          key={p.kind === 'new' ? 'new' : p.id}
          rect={p.rect}
          mode={mode}
          root={session.rootEl}
          onColor={(c) => session.color(c)}
          onNote={(text) => session.note(text)}
          onThought={() => session.thought()}
          onTranslate={session.translator ? () => session.translate() : undefined}
          onCopy={() => session.copy()}
          onDelete={() => session.delete()}
          onClose={() => session.closePopover(true)}
        />
      )}
      {ui.card && session.translator && (
        <TranslationCard
          key={ui.card.seq}
          rect={ui.card.rect}
          host={session.translator}
          text={ui.card.text}
          onSave={(t) => session.saveTranslation(t)}
          onClose={() => session.closeCard()}
        />
      )}
      {/* Always mounted, so screen readers announce the text when it appears. */}
      <div className="mn-toasts" role="status">
        {deleted.value && (
          // Its timer waits while the pointer or the keyboard is on it.
          <p
            className="mn-toast mn-toast-undo"
            onMouseEnter={() => deleted.hold('hover', true)}
            onMouseLeave={() => deleted.hold('hover', false)}
            onFocus={() => deleted.hold('focus', true)}
            onBlur={() => deleted.hold('focus', false)}
          >
            Highlight deleted
            <span aria-hidden="true">·</span>
            <button
              type="button"
              className="mn-toast-undo-btn"
              onClick={() => {
                if (deleted.value) session.restore(deleted.value);
                deleted.dismiss();
              }}
            >
              Undo
              <span className="mn-key-hint" aria-hidden="true">
                ({modHint('Z')})
              </span>
            </button>
          </p>
        )}
      </div>
    </>
  );
}
