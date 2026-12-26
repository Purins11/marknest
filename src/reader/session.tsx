import { useEffect, useSyncExternalStore } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { findHighlight, partIn, planHighlight, unionSpots } from '../anchor/anchor';
import { readBlock, rangeSpots, textRects, type BlockText, type Spot } from '../anchor/text';
import { isEditable, modChord, modHint } from '../lib/keys';
import { watchTouchSelection } from '../lib/touchSelection';
import { useUndoToast } from '../lib/useUndoToast';
import { newId } from '../store/merge';
import type { NoteStore } from '../store/noteStore';
import { asHighlight, type Color, type Highlight, type StoredRecord } from '../store/types';
import { Popover } from './Popover';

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
}

type PopoverState = { kind: 'new'; rect: DOMRect; range: Range } | { kind: 'existing'; id: string; rect: DOMRect };

interface UiState {
  popover: PopoverState | null;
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
  private state: UiState = { popover: null };
  private uiListeners = new Set<() => void>();
  private onDeleted: ((h: Highlight) => void) | null = null;

  constructor(
    private store: NoteStore,
    private view: ReadingViewLike,
  ) {
    const doc = view.readingEl.ownerDocument;
    this.layer = doc.createElement('div');
    this.layer.className = 'mn-layer';
    this.layer.setAttribute('aria-hidden', 'true');
    this.ui = doc.createElement('div');
    this.ui.className = 'mn-ui';
    view.uiParent.appendChild(this.ui);
    view.readingEl.classList.add('mn-reader');
    this.react = createRoot(this.ui);
    this.react.render(<Overlay session={this} />);

    const win = doc.defaultView ?? window;
    this.mutations = new win.MutationObserver((records) => {
      // A section whose content changed (math or an embed finished rendering) is read again.
      for (const r of records) {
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
    };
    const onLeave = () => this.setHover(null);
    const onClick = (e: MouseEvent) => this.onClick(e);
    const onScroll = () => this.repositionSoon();
    const onDocDown = (e: PointerEvent) => {
      const t = e.target;
      if (!(t instanceof Node) || this.ui.contains(t) || el.contains(t)) return;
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
    if (this.frame) cancelAnimationFrame(this.frame);
    this.react.unmount();
    this.ui.remove();
    this.layer.remove();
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
      if (!b) this.texts.set(el, (b = readBlock(el)));
      return b;
    });
  }

  private highlights(): Highlight[] {
    if (!this.path) return [];
    return this.store.records(this.path).map(asHighlight).filter((h): h is Highlight => h !== null);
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
    this.frame = requestAnimationFrame(() => {
      this.frame = 0;
      this.paint();
    });
  }

  private clearPaint(): void {
    for (const d of this.els.values()) d.remove();
    this.els.clear();
    this.painted.clear();
    this.boxes = [];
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
    if (this.watchedSizer !== sizer) {
      this.mutations.disconnect();
      this.resizes.disconnect();
      this.mutations.observe(sizer, { childList: true, subtree: true, characterData: true });
      this.resizes.observe(sizer);
      this.watchedSizer = sizer;
    }
    const blocks = this.blocks(sizer);
    this.painted = this.locate(blocks);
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
        for (const r of textRects(blocks[s.block], s.start, s.end)) {
          const key = `${h.id}:${i}`;
          seen.add(key);
          let d = this.els.get(key);
          if (!d) {
            d = scroller.ownerDocument.createElement('div');
            this.els.set(key, d);
            this.layer.appendChild(d);
          }
          d.className = ['mn-hl', `mn-hl-${h.color}`, h.id === this.hoverId && 'is-hover', h.id === activeId && 'is-active', isNew && 'is-new']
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
    if (this.hoverId && !this.painted.has(this.hoverId)) this.setHover(null);
    if (this.state.popover?.kind === 'existing' && !this.painted.has(this.state.popover.id)) this.closePopover(false);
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
    this.setUi({ popover: { kind: 'new', rect: selectionRect(range), range: range.cloneRange() } });
  }

  private onClick(e: MouseEvent): void {
    const sel = this.view.readingEl.ownerDocument.getSelection();
    if (sel && !sel.isCollapsed) return;
    // A link keeps its own click; it isn't a highlight click either.
    if (e.target instanceof Element && e.target.closest('a, button, input, .internal-embed')) return;
    const id = this.hitAt(e.clientX, e.clientY);
    if (!id) {
      if (this.state.popover?.kind === 'existing') this.closePopover(false);
      return;
    }
    const rect = this.boxRect(id, e.clientX, e.clientY);
    if (!rect) return;
    this.setUi({ popover: { kind: 'existing', id, rect } });
    this.schedule();
  }

  private repositionSoon(): void {
    const p = this.state.popover;
    if (!p) return;
    requestAnimationFrame(() => {
      const q = this.state.popover;
      if (q !== p) return;
      const rect = p.kind === 'new' ? selectionRect(p.range) : this.boxRect(p.id);
      if (rect) this.setUi({ popover: { ...p, rect } as PopoverState });
    });
  }

  closePopover(clearSelection: boolean): void {
    if (!this.state.popover) return;
    const wasExisting = this.state.popover.kind === 'existing';
    this.setUi({ popover: null });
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

  color(color: Color): void {
    const p = this.state.popover;
    const sizer = this.sizer();
    if (!p || !sizer) return;
    const now = nowIso();
    if (p.kind === 'existing') {
      const h = this.painted.get(p.id)?.h;
      if (h && h.color !== color) this.put({ ...h, color, updatedAt: now });
      this.closePopover(true);
      return;
    }
    const blocks = this.blocks(sizer);
    const spots = rangeSpots(p.range, blocks);
    if (spots.length === 0) {
      this.closePopover(true);
      return;
    }
    const plan = planHighlight(spots, this.locate(blocks));
    const partsOf = (ss: readonly Spot[]) => unionSpots(ss).map((s) => partIn(blocks, s));
    if (plan.kind === 'create') {
      const h: Highlight = { id: newId(), type: 'highlight', color, parts: partsOf(spots), note: null, createdAt: now, updatedAt: now };
      this.fresh.set(h.id, Date.now());
      this.put(h);
    } else if (plan.kind === 'update') {
      this.put({ ...plan.target, color, updatedAt: now });
    } else {
      const notes = [plan.keep, ...plan.drop].map((h) => h.note).filter((n): n is string => !!n && n.trim() !== '');
      const kept: Highlight = { ...plan.keep, color, parts: partsOf(plan.spots), note: notes.length ? notes.join('\n\n') : null, updatedAt: now };
      this.fresh.set(kept.id, Date.now());
      this.put(kept, ...plan.drop.map((h) => ({ id: h.id, type: 'highlight', deleted: true as const, updatedAt: now })));
    }
    setTimeout(() => this.schedule(), FRESH_MS + 50);
    this.closePopover(true);
  }

  copy(): void {
    const p = this.state.popover;
    if (!p) return;
    const text = p.kind === 'new' ? p.range.toString() : (this.painted.get(p.id)?.h.parts.map((x) => x.quote).join('\n') ?? '');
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

  popoverMode(p: PopoverState): { kind: 'new' } | { kind: 'existing'; color: Color; note: string | null } | null {
    if (p.kind === 'new') return { kind: 'new' };
    const h = this.painted.get(p.id)?.h;
    return h ? { kind: 'existing', color: h.color, note: h.note } : null;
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
          onCopy={() => session.copy()}
          onDelete={() => session.delete()}
          onClose={() => session.closePopover(true)}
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
