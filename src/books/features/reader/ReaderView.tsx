// Adapted from Readside (https://github.com/bilskyi/obsidian-readside), as changed in a personal fork
// at commit 51f9634: src/features/reader/ReaderView.tsx.
// Copyright (c) 2026 bilskyi. MIT License; see LICENSE.
// Changed for Marknest: import paths, the container name in a comment, the notebook's back button (onBack), a PDF box's Copy image and Copy text (copied right after boxing, with copyBoxOnDraw),
// no page menu on a touch long-press (the selection and its handles come first), and Copy quote with link under the popover's …; a reload of the thoughts is let run on its own (void); timers are the window's (window.setTimeout and the like); in a popout window its nodes, selection and listeners are that window's (lib/dom.ts); a text box's text size, the last one chosen kept on this device for the next box; a PDF highlight's part on the next
// page is in what it copies and translates (fullQuote); practice mode on a PDF's text boxes (lib/practice.ts); covers, drawn in Cover
// mode and hidden in practice mode with the text boxes (cover/).
import { asNode, asElement, asHTMLElement } from '../../../lib/dom';
import { answerNumbers, type PracticeView } from '../../lib/practice';
import { PracticeBar } from './practice/PracticeBar';
import { CoverLayer } from './cover/CoverLayer';
import { useCovers } from './cover/useCovers';
import { STORAGE } from '../../../names';
import { readDevice, writeDevice } from '../../lib/deviceStorage';
import { backend } from '../../lib/backend';
import { buildMarginUrl, parseMarginUrl } from '../../lib/deeplink';
import { ariaKeys, isEditable, keyText, modKey, type ReaderCommand, shortcutKey } from '../../lib/keys';
import { touchPress } from '../../lib/touchSelection';
import { useCallback, useEffect, useLayoutEffect, useMemo, useReducer, useRef, useState } from 'react';
import { boxShownAs, listedQuote } from '../../lib/boxes';
import { boxOf, isBlankBox, pageLocation, parseLocation, pdfLocation, spotOf, startLocation, withSpot } from '../../model/location';
import { fullQuote, plainQuote, quoteWithLink } from '../../lib/quote';
import { copyImage } from '../../../lib/copyImage';
import { bookDisplayTitle } from '../../model/titles';
import type { Annotation, Book, BoxAs, Color, Location, Mask, PdfBox, TextBoxSize, Thought, ThoughtSource } from '../../model/types';
import { stepZoom } from '../../renderers/pdf/zoom';
import type { SelectionInfo, TextPlacement } from '../../renderers/types';
import { isTextBox, isTextBoxSize, TEXT_BOX_COLOR, textBoxOf } from '../../lib/textBoxes';
import { TextBoxLayer, type ShownTextBox, type TextBoxDraft } from './textBox/TextBoxLayer';
import { linkingNotes, type Backlink } from '../marginalia/backlinks';
import { MarginColumn, type MarginActions } from '../marginalia/MarginColumn';
import { marginReserve, type MarginMode } from '../marginalia/marginLayout';
import { marginEntries } from '../marginalia/marginModel';
import { useHeld, useMarginMode } from '../marginalia/useMarginMode';
import { createEditorOwners, EditorOwnersContext } from '../notebook/editorOwners';
import { LinkSuggestContext, type LinkSuggestSource } from '../notebook/linkSuggest';
import { NotebookPanel } from '../notebook/NotebookPanel';
import { ThoughtSessionContext } from '../notebook/thoughtSession';
import { WritingSheetContext, type WritingSheetOpener } from '../notebook/sheetContext';
import { WritingSheet } from '../notebook/WritingSheet';
import { unlinkPatch } from '../notebook/notebookModel';
import { ResizeHandle } from '../notebook/ResizeHandle';
import { MIN_WIDTH as NOTEBOOK_MIN, useNotebookLayout } from '../notebook/useNotebookLayout';
import { fitPanels, type FitPanelsInput, type FitPanelsResult } from '../panels/fitPanels';
import { ContentsPanel } from './contents/ContentsPanel';
import { FocusPill } from './focus/FocusPill';
import { useFocusMode } from './focus/useFocusMode';
import { useThoughtPages } from './contents/useThoughtPages';
import { CONTENTS_MAX, CONTENTS_MIN, useContentsLayout } from './contents/useContentsLayout';
import { useThoughts } from '../notebook/useThoughts';
import { SelectionPopover } from './SelectionPopover';
import { TranslationCard } from '../translate/TranslationCard';
import { contextAround } from '../translate/useTranslation';
import { HOVER_BACKOFF_MAX_MS, HOVER_BACKOFF_MS, HOVER_ENGINE_TIP, useAltHoverWord, type HoverResult } from '../translate/useAltHoverWord';
import type { WordHit } from '../translate/wordAt';
import { WordTooltip } from '../translate/WordTooltip';
import type { TranslateHost, WordOutcome } from '../../translate/types';
import { PageMenu } from './PageMenu';
import type { PageMenuItem } from './pageMenuItems';
import { useNewThoughts, type DraftOrigin, type RemovedDraft } from './useNewThoughts';
import { SearchBar } from './search/SearchBar';
import { useAutoLabels } from './useAutoLabels';
import { applyHighlight, distinctBoxLocation, planHighlight } from './highlightRules';
import { useFreshIds } from './useFreshIds';
import { useUndoToast } from './useUndoToast';
import { isPresent, toPaintable, useAnnotations } from './useAnnotations';
import { ReaderToolbar, type BackButton } from './toolbar/ReaderToolbar';
import { retireHint } from '../marginalia/MarginHint';
import {
  OPENING_DELAY_MS,
  ReaderOpenFailed,
  ReaderOpening,
  StatusRegion,
  openedAnnouncement,
  openingAnnouncement,
  useShownAfter,
} from './ReaderState';
import { rendersPaged, useReaderRenderer } from './useReaderRenderer';
import { useReaderShortcuts } from './useReaderShortcuts';
import { appName } from '../../lib/appName';

/** Language detection (franc) for ⌥-hover, loaded on first use: desktop, with no translate host, never loads it. */
let detectModule: Promise<typeof import('../../translate/detect')> | null = null;
const loadDetect = () => (detectModule ??= import('../../translate/detect'));

type PopoverState =
  | { mode: 'new'; rect: DOMRect; selection: SelectionInfo }
  | { mode: 'existing'; rect: DOMRect; annotationId: string };

/** The translation card: what it translates, and what "Save translation" hangs the thought on. */
/** A deleted highlight (or box) and the thoughts that hung off it, with their own places then. */
interface DeletedHighlight {
  annotation: Annotation;
  thoughts: { id: string; location: string | null }[];
}

interface CardState {
  rect: DOMRect;
  text: string;
  context: string | undefined;
  /** A live selection (Save translation makes its highlight first), or … */
  selection: SelectionInfo | null;
  /** … the highlight whose popover it came from. */
  annotationId: string | null;
}
/** How much page text around the selection helps detect its language (spec §A4). */
const CONTEXT_CHARS = 400;

/** A deep-link navigation request; a new `id` re-runs it even for the same place. */
export interface NavRequest {
  id: number;
  location: Location;
}

const NOTICE_MS = 1600;
/** An EPUB line at 100 % (18 px × 1.6, epub.css): what a screen scroll keeps in view. */
const EPUB_LINE_PX = 29;
/** How far ↑/↓ scroll a press (fork): the browser's own arrow step. */
const ARROW_LINE_PX = 40;
/** A margin focus request for a thought that never gets a margin note is dropped after this long. */
export const MARGIN_FOCUS_MS = 3000;
/** The text size last chosen on a text box on this device (Marknest); medium before any. */
function lastTextSize(): TextBoxSize {
  const v = readDevice(STORAGE.textBoxSize);
  return isTextBoxSize(v) ? v : 'medium';
}

/** The reader body width up to which the notebook and contents open over the page (App.css, mn-reader-body). */
export const PANEL_OVERLAY_MAX = 560;

const saveFailed = () => `Couldn't save your thought. ${appName()} will retry.`;
const UNLINK_UNAVAILABLE = "Couldn't unlink this thought: its highlight isn't loaded.";
const LINK_UNAVAILABLE = "Couldn't copy the link: its highlight isn't loaded.";

/** Where a margin:// link points, for a host that writes its own link: a highlight link resolves to the highlight. */
function hostLinkTarget(url: string, annotations: Annotation[]): { location: Location; quote: string | null } | null {
  const parsed = parseMarginUrl(url);
  if (!parsed.ok) return null;
  const target = parsed.link.target;
  if ('location' in target) return { location: target.location, quote: null };
  const a = annotations.find((x) => x.id === target.annotationId);
  const location = a ? parseLocation(a.location) : null;
  // An image box's text names nothing: the link is named by its caption.
  return a && location ? { location, quote: listedQuote(a) } : null;
}
const isNotFound = (e: unknown) => String(e).startsWith('not found');
/** Equal keys = the same rendered panel widths. */
const fitKey = (f: FitPanelsResult) => `${f.contents ?? '-'}:${f.notebook ?? '-'}`;

/** Runs a reader command for the host (Obsidian's command palette); `checking` only asks whether it would run. */
/**
 * Runs (or with `checking`, only asks for) a reader command. `event`: the key that asked for it, when a
 * host's key scope runs it (EPUB PageUp/PageDown then scroll a screen, as the reader's own keys do).
 */
export type ReaderCommandRunner = (cmd: ReaderCommand, checking?: boolean, event?: KeyboardEvent) => boolean;

export interface ReaderViewProps {
  book: Book;
  /** Bumped when this book's thoughts were written elsewhere (the shelf's notes hub): they are read again. */
  externalEdits?: number;
  /** Shows "‹ Library" when given (desktop); Obsidian's goes to its shelf. */
  onBack?: () => void;
  /** The back button's label, tooltip and icon (Obsidian: "Shelf"); default "‹ Library". */
  backButton?: BackButton;
  nav?: NavRequest | null;
  /** Replaces the margin:// clipboard link: the host writes its own. `quote` is the highlight's text for a highlight link. */
  onCopyLink?: (location: Location, quote: string | null) => Promise<void> | void;
  /** Where reader shortcuts listen: the window (desktop, default) or the host's element. */
  hostKeys?: 'window' | HTMLElement;
  /** Filled with a runner for the host's own commands while mounted. */
  commands?: { current: ReaderCommandRunner | null };
  /** Shows the book title in the toolbar (default). The Obsidian view hides it: its own header shows the title. */
  showTitle?: boolean;
  /** Offered when the book can't be opened: the host opens the file another way (Obsidian: its own PDF viewer). */
  onOpenElsewhere?: () => void;
  /** The button's label for onOpenElsewhere. */
  openElsewhereLabel?: string;
  /** Kept at the page-level location on screen while mounted (the host's "Copy link to this page"); null before the book opens. */
  locationRef?: { current: Location | null };
  /**
   * How long the book must be opening before the opening state shows (default OPENING_DELAY_MS). 0: at once,
   * for a host whose own opening state was already on screen, so the hand-over doesn't blink.
   */
  openingDelayMs?: number;
  /**
   * The host keeps the opening status region itself (one region across its own loading state and the reader):
   * the reader reports what it would say there instead of rendering its own region.
   */
  announce?: (text: string) => void;
  /** `[[` link suggestions in thought editors (Obsidian: the vault's notes). None: `[[` is plain text. */
  linkSuggest?: LinkSuggestSource;
  /** Notes linking into this book (Obsidian: vault notes), shown as margin markers and counted in the notebook. */
  backlinks?: readonly Backlink[];
  /** Opens a linking note (`newTab`: ⌘ or Ctrl was held). Markers show only with this. */
  onOpenBacklink?: (link: Backlink, newTab: boolean) => void;
  /** The pointer is over a linking note in a marker's list (Obsidian: its page preview). */
  onHoverBacklink?: (link: Backlink, event: MouseEvent, targetEl: HTMLElement) => void;
  /** Told how many pages the open book has, once it knows (Obsidian: the shelf's "p. N of M"). */
  onPageCount?: (pageCount: number) => void;
  /**
   * Shows the page's right-click menu in the host's own menu (Obsidian: its Menu), calling `onClose` when it
   * goes. None: the reader shows its own small menu (PageMenu).
   */
  onPageMenu?: (event: MouseEvent, items: PageMenuItem[], onClose: () => void) => void;
  /** Replaces the clipboard text of "Copy quote with link": the host writes its own (Obsidian: its link). */
  onCopyQuote?: (location: Location, quote: string) => Promise<void> | void;
  /** Offline translation (Obsidian). None (desktop for now): no Translate in the popover. */
  translate?: TranslateHost;
  /** PDF boxes in notes (Obsidian): the default for new boxes and the pictures made of them. None: text, no pictures. */
  boxes?: BoxHost;
  /** Marknest: whether a box just drawn goes to the clipboard as a picture at once (Settings → Books). None: it doesn't. */
  copyBoxOnDraw?: () => boolean;
  /** Formulas in PDF text boxes (Obsidian: its MathJax). None: a text box shows its `$…$` as typed. */
  math?: MathHost;
}

/** Draws a formula (fork): `source` without its dollars, `display` for `$$…$$`. Rejects if it can't. */
export interface MathHost {
  render: (source: string, display: boolean) => Promise<HTMLElement>;
}

/** A box's picture as lists show it (fork). */
export interface BoxPictureRef {
  url: string;
  /** CSS px: the same width as in the note, never wider than the list. */
  width: number;
}

/** What the host does with PDF boxes in notes (fork). */
export interface BoxHost {
  /** How a box drawn now goes into notes (Settings → New PDF boxes in notes). */
  defaultAs: () => BoxAs;
  /** The picture of an image box: a URL the page can load and the width notes show it at (CSS px); null while there is none. */
  image: (a: Annotation) => BoxPictureRef | null;
  /** Calls back when pictures were made or went; returns the unsubscribe. */
  onImagesChange: (cb: () => void) => () => void;
}

export function ReaderView({
  externalEdits = 0,
  book,
  onBack,
  backButton,
  nav = null,
  onCopyLink,
  hostKeys = 'window',
  commands,
  showTitle = true,
  onOpenElsewhere,
  openElsewhereLabel = 'Open elsewhere',
  locationRef,
  openingDelayMs = OPENING_DELAY_MS,
  announce,
  linkSuggest,
  backlinks,
  onOpenBacklink,
  onHoverBacklink,
  onPageCount,
  onPageMenu,
  onCopyQuote,
  translate,
  boxes,
  copyBoxOnDraw,
  math,
}: ReaderViewProps) {
  const hostRef = useRef<HTMLDivElement>(null);
  /** The same element as state, for hooks that must see it mount (⌥-hover's listeners). */
  const [hostEl, setHostEl] = useState<HTMLDivElement | null>(null);
  const setHost = useCallback((el: HTMLDivElement | null) => {
    hostRef.current = el;
    setHostEl(el);
  }, []);
  const [readerEl, setReaderEl] = useState<HTMLDivElement | null>(null);
  const { items, error, create, update, remove, restore, collapsed, ready: annotationsReady, reload: reloadAnnotations } = useAnnotations(book.id);
  const {
    items: thoughts,
    error: thoughtsError,
    create: createThoughtRaw,
    update: updateThought,
    remove: removeThought,
    reload: reloadThoughts,
    setAutoLabels: setThoughtAutoLabels,
  } = useThoughts(book.id);
  // Marknest: the book's covers (PDF), areas hidden in practice mode.
  const {
    covers,
    available: canCover,
    create: createCover,
    place: placeCoverRaw,
    remove: removeCover,
    restore: restoreCoverRaw,
    reload: reloadCovers,
  } = useCovers(book.id, book.format === 'pdf');
  // The notes hub wrote this book's thoughts, or (fork) another device's changes were merged into the book:
  // read them again (an editor with unsaved text keeps its own).
  const seenEdits = useRef(externalEdits);
  useEffect(() => {
    if (externalEdits === seenEdits.current) return;
    seenEdits.current = externalEdits;
    void reloadThoughts();
    reloadAnnotations().catch(() => {});
    reloadCovers().catch(() => {});
  }, [externalEdits, reloadThoughts, reloadAnnotations, reloadCovers]);
  // The first thought ever made retires the first-run hint for good (on this device), whichever way it was made.
  const createThought = useCallback(
    async (input: Parameters<typeof createThoughtRaw>[0]) => {
      const t = await createThoughtRaw(input);
      retireHint();
      return t;
    },
    [createThoughtRaw],
  );
  const {
    open: notebookOpen,
    setOpen: setNotebookOpen,
    toggle: toggleNotebook,
    width: notebookWidth,
    setWidth: setNotebookWidth,
  } = useNotebookLayout();
  const {
    open: contentsOpen,
    setOpen: setContentsOpen,
    toggle: toggleContents,
    width: contentsWidth,
    setWidth: setContentsWidth,
  } = useContentsLayout();
  const [focusThoughtId, setFocusThoughtId] = useState<string | null>(null);
  const [popover, setPopover] = useState<PopoverState | null>(null);
  const [card, setCard] = useState<CardState | null>(null);
  /** Bumped by every card opened or closed, so a card whose page text arrives late doesn't open over a newer one. */
  const cardTicket = useRef(0);
  const closeCardRef = useRef(() => {
    cardTicket.current++;
    setCard(null);
  });
  /** The page's right-click menu (this reader's or the host's) is open. */
  const pageMenuOpen = useRef(false);
  const [problem, setProblem] = useState<string | null>(null);
  const [dismissedErrors, setDismissedErrors] = useState<string[]>([]);
  const [notice, setNotice] = useState<string | null>(null);
  const [searchOpen, setSearchOpen] = useState(false);
  /** Bumped by ⌘F so an open bar refocuses its field. */
  const [searchFocus, setSearchFocus] = useState(0);

  const {
    goTo,
    paint,
    currentLocation,
    pageCount,
    zoom,
    setZoom,
    search,
    showSearchHits,
    clearSearch,
    outline,
    outlineFailed,
    getPageText,
    quoteAt,
    readingLinePoint,
    marginHost,
    setMarginWidth,
    anchorPoints,
    onPageLayout,
    pointAt,
    currentSelection,
    setActiveHighlight,
    setBoxMode,
    boxPicture,
    setTextMode,
    textBoxLayer,
    textBoxLocation,
    setCoverMode,
    setHiddenAreas,
    pageWidth,
    epubFraction,
    status: openStatus,
    openError,
  } = useReaderRenderer(book, hostRef, {
    onSelection: (sel) => {
      // A page menu is open: the selection popover must not come up over it.
      if (pageMenuOpen.current) return;
      // A new selection takes over from an open translation card.
      if (sel) closeCardRef.current();
      setPopover((p) => (sel ? { mode: 'new', rect: sel.rect, selection: sel } : p?.mode === 'new' ? null : p));
    },
    onHighlightClick: ({ id, rect }) => {
      closeCardRef.current();
      setPopover({ mode: 'existing', rect, annotationId: id });
    },
    onReanchor: update,
    onError: setProblem,
    onInternalLink: (to) => internalLink.current(to),
    onBoxDrawn: (box) => boxDrawn.current(box),
    onTextPlaced: (placed) => textPlaced.current(placed),
    onCoverDrawn: (drawn) => coverDrawn.current(drawn),
  });
  /** An internal link (EPUB) jumps like any other navigation; set once jumpTo exists. */
  const internalLink = useRef<(to: Location) => void>(() => {});
  /** A box drawn in box mode becomes a highlight; set once `highlight` exists. */
  const boxDrawn = useRef<(box: SelectionInfo) => void>(() => {});
  /** A text box placed in Text mode (fork) is written in at once; set with Text mode below. */
  const textPlaced = useRef<(placed: TextPlacement) => void>(() => {});
  /** A cover drawn in Cover mode (Marknest) is saved; set with Cover mode below. */
  const coverDrawn = useRef<(drawn: { page: number; box: PdfBox }) => void>(() => {});

  // ---- side panels: the reading column keeps its minimum width (fitPanels) ----
  const bodyRef = useRef<HTMLDivElement>(null);
  /** A paged book the reader can render: it has pages (sections) and an outline to list. */
  const paged = rendersPaged(book.format);
  /** What a page is here: a PDF page or an EPUB section (`§ N`). Only read for a paged book. */
  const placeFormat: 'pdf' | 'epub' = book.format === 'epub' ? 'epub' : 'pdf';
  const isEpub = paged && placeFormat === 'epub';
  /** The top of page (section) `page`, as this book's kind of location. */
  const pageStart = (page: number): Location => withSpot(startLocation(placeFormat), { page, start: 0, end: 0 });
  const hasContents = paged;
  // ---- focus mode: the page alone, thoughts as dots, one floating pill (only a PDF has pages to focus on) ----
  const { focus: focusWanted, setFocus } = useFocusMode();
  // A book that failed to open has no page to focus on: the toolbar (Library, Open elsewhere…) comes back,
  // while the remembered wish stays for the next book.
  const focusAvailable = paged && openStatus !== 'failed';
  const focus = focusWanted && focusAvailable;
  // Focus mode hides the panels without touching their stored state, so leaving it restores them exactly.
  const showContents = contentsOpen && hasContents && !focus;
  const showNotebook = notebookOpen && !focus;
  /** Anything that must show the notebook (a thought it alone can take) leaves focus mode first. */
  const revealNotebook = useCallback(() => {
    setFocus(false);
    setNotebookOpen(true);
  }, [setFocus, setNotebookOpen]);
  const panelSizes: FitPanelsInput = {
    contents: showContents ? { width: contentsWidth, min: CONTENTS_MIN } : undefined,
    notebook: showNotebook ? { width: notebookWidth, min: NOTEBOOK_MIN } : undefined,
  };
  /**
   * The width the panels and the reading column share; 0 until measured. It is the latest measurement,
   * but a resize re-renders the reader only when it changes what fitPanels gives (fitKey), not per frame.
   */
  const bodyWidth = useRef(0);
  const [, rerenderForFit] = useReducer((n: number) => n + 1, 0);
  const panelSizesRef = useRef(panelSizes);
  /** fitKey of the widths last rendered (set below, after `fitted`). */
  const renderedFit = useRef<string | null>(null);
  useLayoutEffect(() => {
    panelSizesRef.current = panelSizes;
  });
  useLayoutEffect(() => {
    const body = bodyRef.current;
    if (!body) return;
    const measure = () => {
      bodyWidth.current = body.getBoundingClientRect().width;
      if (fitKey(fitPanels(bodyWidth.current, panelSizesRef.current)) !== renderedFit.current) rerenderForFit();
    };
    measure();
    const ro = typeof ResizeObserver === 'undefined' ? null : new ResizeObserver(measure);
    ro?.observe(body);
    window.addEventListener('resize', measure);
    return () => {
      ro?.disconnect();
      window.removeEventListener('resize', measure);
    };
  }, []);
  // ---- margin column (spec §5.2): notes (or, when narrow, tabs) beside their lines, inside the page scroller ----
  const columnRef = useRef<HTMLDivElement>(null);
  // Focus mode's dots need far less room than tabs: a pane too narrow for tabs may still have dots.
  const measuredMode = useMarginMode(columnRef, paged, pageWidth, { dots: focus });
  /**
   * The thought whose margin note (or card) has focus: marked in the notebook, its highlight filled. Only
   * the id is kept; its highlight is derived each render, so an unlink or a move shows at once.
   */
  const [marginFocus, setMarginFocus] = useState<string | null>(null);
  // While a margin note has focus the mode (and its reserve) stays put: ⌘\, ⌘⇧C or a resize while typing
  // must never unmount the editor. The newly measured mode applies once focus leaves.
  // Focus mode turns a showing margin into dots; the hold applies to that too (a note being written in when
  // focus mode starts stays a note until focus leaves it, and a card being written in outlives focus mode).
  const wantedMode: MarginMode = focus && measuredMode !== 'off' ? 'dots' : measuredMode;
  const marginMode = useHeld(wantedMode, marginFocus !== null);
  /** Focus mode: the thought whose card a dot shows (its highlight takes the full fill, like a focused note's). */
  const [shownDot, setShownDot] = useState<string | null>(null);
  /** The margin shows, as notes or as tabs: only 'off' leaves the notebook as the thoughts' one surface. */
  const showMargin = marginMode !== 'off';
  const reserve = marginReserve(marginMode);
  // Before paint, so the pages never show a frame laid out for the other reserve.
  useLayoutEffect(() => setMarginWidth(reserve), [reserve, setMarginWidth]);
  /** showMargin for code that reads it after an await (a new thought opens where it shows by then). */
  const showMarginRef = useRef(showMargin);
  useLayoutEffect(() => {
    showMarginRef.current = showMargin;
  });
  /** One editor per thought across the notebook and the margin (editorOwners.ts). */
  const [owners] = useState(createEditorOwners);
  /** The thought open in the writing sheet; it owns that thought's editor while open. */
  const [sheetId, setSheetId] = useState<string | null>(null);
  const sheetOpener = useMemo<WritingSheetOpener>(() => ({ open: setSheetId }), []);
  useLayoutEffect(() => owners.setSheet(sheetId), [owners, sheetId]);
  /** A thought the margin should focus once its note is on screen. */
  const [marginFocusId, setMarginFocusId] = useState<string | null>(null);
  const onMarginFocusHandled = useCallback(() => setMarginFocusId(null), []);
  /** Thoughts and highlights created moments ago: they arrive with motion (notes drop in, highlights ink in). */
  const [fresh, markFresh] = useFreshIds();
  /**
   * The page takes the keyboard: after a typed page or a zoom choice (so PgUp/PgDn keep working), and when
   * a thought editor is done (Esc, ⌘Enter).
   */
  const focusPage = useCallback(() => {
    const host = hostRef.current;
    if (!host) return;
    const target = host.querySelector<HTMLElement>('.pdf-scroller') ?? host;
    if (!target.hasAttribute('tabindex')) target.tabIndex = -1;
    target.focus({ preventScroll: true });
  }, []);
  // Thoughts made in this session: the "Esc when done" hint, and an empty one cleans itself up (with Undo).
  const {
    track: trackThought,
    releaseHighlights,
    session: thoughtSession,
    removed: removedDraft,
    dismissRemoved,
    holdRemoved,
  } = useNewThoughts({
    thoughts,
    annotations: items,
    removeThought,
    removeAnnotation: remove,
    onError: setProblem,
    finish: focusPage,
    root: readerEl,
    popoverAnnotationId: popover?.mode === 'existing' ? popover.annotationId : null,
  });
  // The margin went away (its mode turned 'off': a window or panels too narrow even for tabs) before the
  // requested note showed: the notebook takes the request, so the thought still gets the caret. Nothing is
  // left pending for the margin to grab later. A dip into tabs keeps the request: its card opens instead.
  useEffect(() => {
    if (marginFocusId === null || showMargin) return;
    revealNotebook();
    setFocusThoughtId(marginFocusId);
    setMarginFocusId(null);
  }, [marginFocusId, showMargin, revealNotebook]);
  // A request waits for its note only while the thought has a place in the margin (its note then mounts
  // as soon as the pages report a layout). A thought that never gets one (a general thought, an
  // unanchored highlight, a highlight that never arrived) must not leave the request to fire much later
  // and steal the caret, so it expires — like MarginNote's WANT_FOCUS_MS.
  const requestInMargin = useMemo(
    () => marginFocusId !== null && marginEntries(thoughts, items).some((e) => e.thought.id === marginFocusId),
    [marginFocusId, thoughts, items],
  );
  useEffect(() => {
    if (marginFocusId === null || requestInMargin) return;
    const id = marginFocusId;
    const t = window.setTimeout(() => setMarginFocusId((cur) => (cur === id ? null : cur)), MARGIN_FOCUS_MS);
    return () => window.clearTimeout(t);
  }, [marginFocusId, requestInMargin]);

  /**
   * The newest reader jump (a page key, the page field, a notebook entry, a search hit, a contents
   * entry, a deep link). Held keys step from `target` until the reader reports that page, or reports
   * anything after the newest jump has settled (its scroll event comes a frame after the jump resolves).
   * A late report of an earlier page while jumps are in flight never pulls the target back.
   * `seq` marks older jumps superseded, so an older jump still waiting for its page never scrolls last.
   */
  const pageJump = useRef<{ target: number | null; seq: number; settled: boolean }>({
    target: null,
    seq: 0,
    settled: false,
  });
  /** pageJump.target as state, for the toolbar arrows' disabled state. */
  const [jumpTarget, setJumpTarget] = useState<number | null>(null);
  /** Every navigation goes through here, so a newer one always supersedes an older one still waiting. */
  const jumpTo = useCallback(
    async (location: Location, opts: { flash?: boolean } = {}) => {
      const jump = pageJump.current;
      const seq = ++jump.seq;
      jump.target = spotOf(location)?.page ?? null;
      jump.settled = false;
      setJumpTarget(jump.target);
      const superseded = () => jump.seq !== seq;
      try {
        await goTo(location, opts.flash ? { flash: true, superseded } : { superseded });
      } finally {
        if (!superseded()) jump.settled = true;
      }
    },
    [goTo],
  );

  /** The latest reported location, for code that reads it after an await. */
  const currentLocationRef = useRef(currentLocation);
  useLayoutEffect(() => {
    currentLocationRef.current = currentLocation;
  });
  // Only once the book is open: before that, currentLocation is where the reader means to start, not a page on screen.
  const shownLocation = openStatus === 'open' ? currentLocation : null;
  useLayoutEffect(() => {
    if (!locationRef) return;
    locationRef.current = shownLocation;
  }, [locationRef, shownLocation]);
  useLayoutEffect(() => {
    if (!locationRef) return;
    return () => {
      locationRef.current = null;
    };
  }, [locationRef]);

  // Deep-link navigation (spec §5). The target arrives as a prop, so a reader remounted for another
  // book (App keys it by book id) applies it after its own open; a goTo issued into a previous
  // instance would be dropped. Under StrictMode the first run is dropped the same way, so it happens once.
  const navRef = useRef(nav);
  useLayoutEffect(() => {
    navRef.current = nav;
  });
  const navId = nav?.id;
  useEffect(() => {
    const n = navRef.current;
    if (n) jumpTo(n.location, { flash: true }).catch((e) => setProblem(String(e)));
  }, [navId, jumpTo]);

  // Opening the book collapsed stacked duplicates and moved their thoughts: show the thoughts where they are now.
  useEffect(() => {
    if (collapsed) reloadThoughts().catch((e) => setProblem(String(e)));
  }, [collapsed, reloadThoughts]);

  // Drop popover state for an annotation that no longer exists.
  useEffect(() => {
    if (popover?.mode === 'existing' && !items.some((a) => a.id === popover.annotationId)) setPopover(null);
  }, [items, popover]);

  // Repaint whenever annotations change; a highlight made moments ago is painted fresh, so it inks in.
  // Keyed by which highlights are fresh, not by the shared set: a thought turning fresh (or expiring)
  // must not rebuild the rects, which would restart a highlight's ink-in.
  const freshHighlightKey = useMemo(() => items.filter((a) => fresh.has(a.id)).map((a) => a.id).join(','), [items, fresh]);
  useEffect(() => {
    const ids = new Set(freshHighlightKey ? freshHighlightKey.split(',') : []);
    paint(items.map(toPaintable).filter(isPresent).map((a) => (ids.has(a.id) ? { ...a, fresh: true } : a)));
  }, [items, paint, freshHighlightKey]);

  // The highlight whose popover is open, else the one whose margin note has focus, shows its full fill (§5.3).
  const activeThought = marginFocus ?? shownDot;
  const focusedAnchorId = activeThought === null ? null : (thoughts.find((t) => t.id === activeThought)?.anchorId ?? null);
  const focusedAnchor = focusedAnchorId !== null && items.some((a) => a.id === focusedAnchorId) ? focusedAnchorId : null;
  const activeHighlight = popover?.mode === 'existing' ? popover.annotationId : focusedAnchor;
  useEffect(() => setActiveHighlight(activeHighlight), [activeHighlight, setActiveHighlight]);

  // Close the popover when the reader scrolls (the scroller lives inside the host,
  // so listen in the capture phase).
  const popoverOpen = popover !== null;
  const popoverMode = popover?.mode;
  useEffect(() => {
    const host = hostRef.current;
    if (!popoverOpen || !host) return;
    const onScroll = () => setPopover(null);
    host.addEventListener('scroll', onScroll, { capture: true, passive: true });
    return () => host.removeEventListener('scroll', onScroll, { capture: true });
  }, [popoverOpen]);

  // A popover closes on a mousedown outside it. For a new-selection popover, presses inside
  // the reader host belong to the selection itself (it closes when the selection collapses);
  // presses anywhere else, such as notebook controls, leave the selection stale.
  useEffect(() => {
    if (!popoverOpen) return;
    const existing = popoverMode === 'existing';
    const onDown = (e: MouseEvent) => {
      const t = asNode(e.target);
      if (asElement(t)?.closest('.popover')) return;
      if (!existing && t && hostRef.current?.contains(t)) return;
      setPopover(null);
    };
    const doc = hostRef.current?.doc ?? activeDocument;
    doc.addEventListener('mousedown', onDown, true);
    return () => doc.removeEventListener('mousedown', onDown, true);
  }, [popoverOpen, popoverMode]);

  // The translation card closes like the popover: when the reader scrolls (its anchor moved) and on a press
  // outside it. A download it was showing carries on in the background (useTranslation hands it to the host).
  const cardOpen = card !== null;
  useEffect(() => {
    const host = hostRef.current;
    if (!cardOpen || !host) return;
    const close = () => closeCardRef.current();
    const onDown = (e: MouseEvent) => {
      if (asElement(e.target)?.closest('.translation-card')) return;
      close();
    };
    host.addEventListener('scroll', close, { capture: true, passive: true });
    host.doc.addEventListener('mousedown', onDown, true);
    return () => {
      host.removeEventListener('scroll', close, { capture: true });
      host.doc.removeEventListener('mousedown', onDown, true);
    };
  }, [cardOpen]);

  // Transient confirmation such as "Link copied".
  useEffect(() => {
    if (!notice) return;
    const t = window.setTimeout(() => setNotice(null), NOTICE_MS);
    return () => window.clearTimeout(t);
  }, [notice]);

  const selected = popover?.mode === 'existing' ? items.find((a) => a.id === popover.annotationId) : undefined;
  /** The clicked highlight is a box around no text (a figure): its quote is a placeholder. */
  const selectedIsBlankBox = !!selected && isBlankBox(selected);

  const closePopover = () => {
    setPopover(null);
    // Only clear a selection made in the page. A blanket removeAllRanges would also wipe the caret of a
    // thought editor focused in the same turn: in the notebook, or in the margin, which lives inside the
    // reader host (in the page scroller's .pdf-margin layer).
    const sel = (hostRef.current?.doc ?? activeDocument).getSelection();
    const node = sel?.anchorNode ?? null;
    const el = asElement(node) ?? node?.parentElement ?? null;
    if (sel && el && hostRef.current?.contains(el) && !el.closest('.pdf-margin')) sel.removeAllRanges();
  };

  // One popover action at a time: pressing 1 then 2 quickly must not create two highlights.
  const busyRef = useRef(false);
  /** Runs `fn` unless another action is still running; says whether it started. */
  const run = (fn: () => Promise<unknown>): boolean => {
    if (busyRef.current) return false;
    busyRef.current = true;
    fn()
      .then(closePopover)
      .catch((e) => setProblem(String(e)))
      .finally(() => {
        busyRef.current = false;
      });
    return true;
  };

  /**
   * Every selection becomes a highlight here (highlightRules): over an existing highlight it recolours or
   * merges, so highlights never stack and one Delete removes what the reader sees. A new or reshaped
   * highlight inks in; a recoloured one doesn't.
   */
  const highlight = async (sel: { location: Location; quote: string }, opts: { color?: Color; note?: string; boxAs?: BoxAs } = {}) => {
    // Planned against the loaded list (with stacked duplicates collapsed), never an empty one still loading.
    const current = annotationsReady ? await annotationsReady() : items;
    const out = await applyHighlight(current, book.id, { location: sel.location, quote: sel.quote, ...opts }, {
      create,
      update,
      remove,
      updateThought,
      thoughts,
      quoteAt,
      patchesQuote: backend().patchesQuote === true,
    });
    if (out.kind !== 'updated') markFresh(out.annotation.id);
    if (out.reshaped) releaseHighlights(out.reshaped, out.annotation.id);
    return out;
  };

  // ---- box mode (PDF): the toolbar's Box button, then a drag on a page boxes an area; Esc stops ----
  const [boxModeWanted, setBoxModeWanted] = useState(false);
  const canBox = book.format === 'pdf' && pageCount > 0 && openStatus !== 'failed';
  const boxMode = boxModeWanted && canBox;
  useEffect(() => setBoxMode(boxMode), [boxMode, setBoxMode]);
  const toggleBoxMode = () => {
    if (!boxMode) {
      // The page's own popover and card go away: the next drag draws.
      setPopover(null);
      closeCardRef.current();
      setTextModeWanted(false);
      setCoverModeWanted(false);
    }
    setBoxModeWanted(!boxMode);
  };

  // ---- Text mode (PDF, fork): the toolbar's Text button, then a click or a drag on a page places a text
  // box, written in at once. One box per press, like Box; Esc stops. Saved (a thought with a `textBox`)
  // once it is left with text in it.
  const [textModeWanted, setTextModeWanted] = useState(false);
  // ---- Practice mode (PDF, Marknest; lib/practice.ts): every text box covered until tapped. Not saved: it lasts
  // while the book is open. Nothing in a box changes meanwhile, and no box is placed (Text mode is off).
  const [practiceWanted, setPracticeWanted] = useState(false);
  const practice = practiceWanted && canBox;
  const [revealed, setRevealed] = useState<ReadonlySet<string>>(() => new Set());
  const togglePractice = () => {
    if (!practice) {
      setTextModeWanted(false);
      setCoverModeWanted(false);
      setPopover(null);
    }
    setRevealed(new Set());
    setPracticeWanted(!practice);
  };
  const textMode = textModeWanted && canBox && !practice;
  useEffect(() => setTextMode(textMode), [textMode, setTextMode]);
  const toggleTextMode = () => {
    if (!textMode) {
      setPopover(null);
      closeCardRef.current();
      setBoxModeWanted(false);
      setCoverModeWanted(false);
    }
    setTextModeWanted(!textMode);
  };
  // ---- Cover mode (PDF, Marknest): the toolbar's Cover button, then each drag on a page draws a cover, to be hidden in
  // practice mode. It stays on for the next one; the button again, or Esc, stops it. Not while practising.
  const [coverModeWanted, setCoverModeWanted] = useState(false);
  const coverMode = coverModeWanted && canBox && canCover && !practice;
  useEffect(() => setCoverMode(coverMode), [coverMode, setCoverMode]);
  const toggleCoverMode = () => {
    if (!coverMode) {
      setPopover(null);
      closeCardRef.current();
      setBoxModeWanted(false);
      setTextModeWanted(false);
    }
    setCoverModeWanted(!coverMode);
  };
  coverDrawn.current = ({ page, box }) => {
    // Only in Cover mode (never while practising): a late drag of a mode just left draws nothing.
    if (!coverMode) return;
    createCover(page, box).catch((e) => setProblem(String(e)));
  };
  const placeCover = async (m: Mask, box: PdfBox) => {
    try {
      await placeCoverRaw(m.id, box);
    } catch (e) {
      setProblem(String(e));
      throw e;
    }
  };
  const [textDraft, setTextDraft] = useState<TextBoxDraft | null>(null);
  const textDraftKey = useRef(0);
  textPlaced.current = (placed) => {
    setTextModeWanted(false);
    const box = boxOf(placed.location);
    if (!box || placed.location.kind !== 'pdf') return;
    // Marknest: at the text size last chosen on a box (this device).
    setTextDraft({ key: ++textDraftKey.current, location: placed.location, page: placed.location.value.page, box, size: lastTextSize() });
  };
  const createTextBox = async (draft: TextBoxDraft, body: string) => {
    try {
      const size = draft.size ?? 'medium';
      await createThought({ body, location: draft.location, textBox: { color: TEXT_BOX_COLOR, ...(size !== 'medium' ? { size } : {}) } });
      setTextDraft((d) => (d?.key === draft.key ? null : d));
    } catch (e) {
      setProblem(String(e));
      throw e;
    }
  };
  const discardTextBox = (draft: TextBoxDraft) => setTextDraft((d) => (d?.key === draft.key ? null : d));
  const colorTextBox = (t: Thought, color: Color) => attempt(() => updateThought(t.id, { textBox: { color } }));
  /** No background (fork): the box's ground and frame go, or come back. */
  const clearTextBox = (t: Thought, clear: boolean) => attempt(() => updateThought(t.id, { textBox: { background: clear ? 'none' : null } }));
  /** A text size chosen (Marknest): the box's, and the next new box's on this device. */
  const sizeTextBox = (t: Thought, size: TextBoxSize) => {
    writeDevice(STORAGE.textBoxSize, size);
    attempt(() => updateThought(t.id, { textBox: { size } }));
  };
  /**
   * A text box moved or resized: its new box, at the text nearest its new top left (where versions without
   * text boxes show it). Before the page has rendered, the old offset stays with the new box.
   */
  const placeTextBox = async (t: Thought, box: PdfBox) => {
    const old = parseLocation(t.location);
    if (old?.kind !== 'pdf') return;
    const location = textBoxLocation(old.value.page, box) ?? pdfLocation({ ...old.value, y: box.y, box });
    try {
      await updateThought(t.id, { location });
    } catch (e) {
      setProblem(String(e));
      throw e;
    }
  };
  /** The saved text boxes, each where it was placed; they are on the page, so never in the margin too. */
  const textBoxes = useMemo<ShownTextBox[]>(
    () =>
      thoughts.flatMap((t) => {
        const place = textBoxOf(t);
        return place ? [{ ...place, thought: t }] : [];
      }),
    [thoughts],
  );
  const marginThoughts = useMemo(() => (textBoxes.length ? thoughts.filter((t) => !textBoxOf(t)) : thoughts), [thoughts, textBoxes]);
  /** Practice mode: each box's and cover's number (one reading order), and what shows it or covers it. */
  const answerNo = useMemo(
    () => answerNumbers([...textBoxes.map((b) => ({ id: b.thought.id, page: b.page, box: b.box })), ...covers.map((m) => ({ id: m.id, page: m.page, box: m.box }))]),
    [textBoxes, covers],
  );
  const toggleAnswer = useCallback((id: string) => {
    setRevealed((r) => {
      const next = new Set(r);
      if (!next.delete(id)) next.add(id);
      return next;
    });
  }, []);
  const showAllAnswers = () => setRevealed(new Set(answerNo.keys()));
  const hideAllAnswers = () => setRevealed(new Set());
  const boxPractice = useMemo(() => (practice ? { numbers: answerNo, revealed, onToggle: toggleAnswer } : null), [practice, answerNo, revealed, toggleAnswer]);
  const practiceView = useMemo<PracticeView | null>(
    () => (practice ? { number: (id) => answerNo.get(id) ?? null, hidden: (id) => answerNo.has(id) && !revealed.has(id) } : null),
    [practice, answerNo, revealed],
  );
  const hiddenCount = practice ? [...answerNo.keys()].filter((id) => !revealed.has(id)).length : 0;
  const coverPractice = useMemo(() => (practice ? { revealed, onToggle: toggleAnswer } : null), [practice, revealed, toggleAnswer]);
  /** Practice mode's covered areas, by page: the page text under them can't be selected, copied or found. */
  const hiddenAreas = useMemo(() => {
    if (!practice) return null;
    const byPage = new Map<number, PdfBox[]>();
    for (const m of covers) if (!revealed.has(m.id)) byPage.set(m.page, [...(byPage.get(m.page) ?? []), m.box]);
    return byPage;
  }, [practice, covers, revealed]);
  useEffect(() => setHiddenAreas(hiddenAreas), [hiddenAreas, setHiddenAreas]);
  const hiddenKey = useMemo(() => (hiddenAreas ? JSON.stringify([...hiddenAreas]) : ''), [hiddenAreas]);
  // One box per press of the button: drawn, it is saved (yellow, like a selection's first colour) and the
  // page selects text again. Planned like a selection (highlightRules), which always makes a new one.
  // Boxes are saved one after another, never dropped: a box drawn while the one before is still being
  // saved (or another action runs) waits its turn, planned against the list that includes the earlier one.
  const boxSaves = useRef<Promise<void>>(Promise.resolve());
  boxDrawn.current = (box) => {
    // Marknest: copied now, in the same turn as the drag that drew it (later, the clipboard would refuse).
    if (copyBoxOnDraw?.()) copyBoxImage(box.location);
    setBoxModeWanted(false);
    // It keeps the default it was drawn with: changing the setting later leaves it as it is.
    const boxAs = boxes?.defaultAs() ?? 'image';
    boxSaves.current = boxSaves.current
      .then(async () => {
        const current = annotationsReady ? await annotationsReady() : items;
        await highlight({ location: distinctBoxLocation(current, book.id, box.location, box.quote), quote: box.quote }, { boxAs });
      })
      .catch((e) => setProblem(String(e)));
  };
  /** Pictures of boxes made or gone: the notebook shows them again. */
  const [, setBoxImagesSeen] = useState(0);
  useEffect(() => boxes?.onImagesChange(() => setBoxImagesSeen((n) => n + 1)), [boxes]);
  const boxImage = boxes ? (a: Annotation) => boxes.image(a) : undefined;
  const onBoxAs = (v: BoxAs) =>
    run(async () => {
      if (popover?.mode === 'existing') await update(popover.annotationId, { boxAs: v });
    });
  /** Esc in box mode stops it (before any other use of Esc). */
  const escapeBox = useRef<() => boolean>(() => false);
  useLayoutEffect(() => {
    escapeBox.current = () => {
      if (textMode) {
        setTextModeWanted(false);
        return true;
      }
      if (coverMode) {
        setCoverModeWanted(false);
        return true;
      }
      if (!boxMode) return false;
      setBoxModeWanted(false);
      return true;
    };
  });
  // A box is placed by its rectangle, never by its quote. Another version (one without boxes) may have
  // marked one unanchored after its quote check: cleared once, so it shows and jumps like any other.
  const restoredBoxes = useRef(new Set<string>());
  useEffect(() => {
    for (const a of items) {
      if (!a.unanchored || restoredBoxes.current.has(a.id) || !boxOf(parseLocation(a.location))) continue;
      restoredBoxes.current.add(a.id);
      void update(a.id, { unanchored: false }).catch(() => {});
    }
  }, [items, update]);

  const onColor = (color: Color) =>
    run(async () => {
      if (popover?.mode === 'new') {
        await highlight(popover.selection, { color });
      } else if (popover?.mode === 'existing') {
        await update(popover.annotationId, { color });
      }
    });

  const onNote = (note: string) =>
    run(async () => {
      if (popover?.mode === 'new') {
        await highlight(popover.selection, { note });
      } else if (popover?.mode === 'existing') {
        await update(popover.annotationId, { note });
      }
    });

  const onCopy = () =>
    run(async () => {
      const text = popover?.mode === 'new' ? fullQuote(popover.selection) : selected ? fullQuote(selected) : '';
      await navigator.clipboard.writeText(isEpub ? plainQuote(text) : text);
    });
  /** Marknest: the popover's … → Copy quote with link, for the selection or the clicked highlight (as the page menu's). */
  const onPopoverCopyQuote = () => {
    if (popover?.mode === 'new') return copyQuote(popover.selection);
    const location = selected ? parseLocation(selected.location) : null;
    if (selected && location) return copyQuote({ location, quote: selected.quote });
  };
  /**
   * Marknest: a PDF box's picture, drawn from the PDF as notes get it, to the clipboard. Called in the tap or
   * click itself, so the write starts while it still counts. The box stays whatever happens; a failure is said.
   */
  function copyBoxImage(location: Location | null): void {
    const box = boxOf(location);
    if (!box || location?.kind !== 'pdf') return;
    copyImage(boxPicture(location.value.page, box)).then(
      () => setNotice('Image copied'),
      (e: unknown) => {
        console.warn('marknest: could not copy a box’s picture', e);
        setNotice('Couldn’t copy the image');
      },
    );
  }
  const copyBoxText = (a: Annotation) =>
    attempt(async () => {
      await navigator.clipboard.writeText(a.quote);
      setNotice('Copied');
    });
  const selectedBox = popover?.mode !== 'new' && selected ? boxOf(parseLocation(selected.location)) : null;

  const onDelete = () =>
    run(async () => {
      if (popover?.mode !== 'existing') return;
      await removeWithUndo(popover.annotationId);
    });

  // ---- new thoughts ----
  /**
   * Focuses a new thought where it shows: its margin note when the margin is on and the thought has a
   * place in the PDF (spec §5.2), otherwise the notebook (opened if closed). `place` is passed in because
   * a highlight created a moment ago isn't in `items` yet.
   */
  const openThought = (t: Thought, place: Location | null) => {
    markFresh(t.id);
    if (showMarginRef.current && place && spotOf(place)) {
      setMarginFocusId(t.id);
      return;
    }
    revealNotebook();
    setFocusThoughtId(t.id);
  };
  /** A thought just made here: noted for this session (`origin`: it may clean itself up while empty), then focused. */
  const openNewThought = (t: Thought, place: Location | null, origin: DraftOrigin | null) => {
    trackThought(t.id, origin);
    openThought(t, place);
  };
  /** A loaded, anchored highlight's place; null otherwise. */
  const highlightPlace = (id: string) => {
    const a = items.find((x) => x.id === id);
    return a && !a.unanchored ? parseLocation(a.location) : null;
  };
  // A live selection becomes a yellow highlight first (or, over a highlight, that highlight or the merged
  // one); the thought hangs off it. With a `body` (a saved translation) the thought starts with text: it
  // is no empty draft, so it never cleans itself up.
  const thoughtFromSelection = async (
    sel: SelectionInfo,
    rect: DOMRect,
    opts: { body?: string; source?: ThoughtSource; onHighlight?: (annotationId: string) => void } = {},
  ) => {
    const { annotation: a, kind } = await highlight(sel);
    // The highlight exists now. If the thought fails, the popover (or the caller's own UI) is on that
    // highlight, so a retry adds only the thought instead of a second highlight.
    if (opts.onHighlight) opts.onHighlight(a.id);
    else setPopover({ mode: 'existing', rect, annotationId: a.id });
    // A blank body is no body: the thought is an empty draft like any other, and cleans itself up.
    const body = opts.body?.trim() ? opts.body : undefined;
    const t = await createThought(body === undefined ? { anchorId: a.id } : { anchorId: a.id, body, ...(opts.source ? { source: opts.source } : {}) });
    // A highlight made only for this thought: while both stay untouched, an empty thought takes it along.
    // One that was already there (or merged from ones that were) was made on purpose and stays.
    const place = parseLocation(a.location) ?? sel.location;
    openNewThought(
      t,
      place,
      body === undefined && kind === 'created'
        ? { kind: 'selection', annotationId: a.id, location: sel.location, quote: sel.quote }
        : null,
    );
  };
  const onThought = () =>
    run(async () => {
      if (popover?.mode === 'new') await thoughtFromSelection(popover.selection, popover.rect);
      else if (popover?.mode === 'existing') {
        const id = popover.annotationId;
        // A highlight that was already there was made on purpose: its thought never removes itself.
        openNewThought(await createThought({ anchorId: id }), highlightPlace(id), null);
      }
    });
  // ---- translation (a host only: Obsidian) ----
  /** Translate (L): the card replaces the popover, over the same place. */
  const openTranslation = () => {
    if (!popover) return;
    const fromSelection = popover.mode === 'new' ? popover.selection : null;
    const annotationId = popover.mode === 'existing' ? popover.annotationId : null;
    const text = fromSelection ? fullQuote(fromSelection) : selected ? fullQuote(selected) : '';
    if (!text.trim()) return;
    const location = fromSelection ? fromSelection.location : annotationId ? highlightPlace(annotationId) : null;
    const page = (location && spotOf(location)?.page) ?? null;
    const rect = popover.rect;
    setPopover(null);
    const ticket = ++cardTicket.current;
    // The page text around the selection helps detect a short selection's language.
    const pageText = page !== null ? getPageText(page).catch(() => '') : Promise.resolve('');
    void pageText.then((t) => {
      if (cardTicket.current !== ticket) return;
      setCard({ rect, text, context: t ? contextAround(t, text, CONTEXT_CHARS) : undefined, selection: fromSelection, annotationId });
    });
  };
  // ---- ⌥-hover word lookup (a host with translateWord, and its setting on) ----
  const translateRef = useRef(translate);
  translateRef.current = translate;
  const getPageTextRef = useRef(getPageText);
  getPageTextRef.current = getPageText;
  /** Each page's detected language, read once per page of this book. */
  const pageLangs = useRef<{ bookId: string; langs: Map<number, Promise<string | null>> }>({ bookId: book.id, langs: new Map() });
  /** ⌥-hover after a failed lookup: no engine call before `until`; the tip is shown once per reader. */
  const hoverFail = useRef({ until: 0, delay: 0, tipped: false });
  const hoverLookup = useCallback(async (word: string, hit: WordHit, signal: AbortSignal): Promise<HoverResult | null> => {
    const host = translateRef.current;
    if (!host?.translateWord) return null;
    // Page text only (not the margin, a note or the toolbar): a node inside a rendered page.
    const pageEl = hit.node.parentElement?.closest<HTMLElement>('[data-page]');
    const page = Number(pageEl?.dataset.page);
    if (!pageEl || !Number.isInteger(page) || page < 1) return null;
    if (pageLangs.current.bookId !== book.id) pageLangs.current = { bookId: book.id, langs: new Map() };
    const langs = pageLangs.current.langs;
    let lang = langs.get(page);
    if (!lang) {
      lang = getPageTextRef
        .current(page)
        .then(async (t) => (await loadDetect()).detectLanguage(t))
        .catch(() => null);
      langs.set(page, lang);
    }
    const from = await lang;
    const to = host.target();
    if (!from || from === to || signal.aborted) return null;
    // A failed engine is not asked again on every word: one tip, then quiet until the backoff passes.
    const fail = hoverFail.current;
    if (Date.now() < fail.until) return null;
    let out: WordOutcome;
    try {
      out = await host.translateWord(word, from, to, signal);
    } catch (e) {
      if (signal.aborted || (e as { name?: unknown } | null)?.name === 'AbortError') return null;
      fail.delay = Math.min(fail.delay ? fail.delay * 2 : HOVER_BACKOFF_MS, HOVER_BACKOFF_MAX_MS);
      fail.until = Date.now() + fail.delay;
      if (fail.tipped) return null;
      fail.tipped = true;
      return { hint: HOVER_ENGINE_TIP };
    }
    fail.delay = 0;
    fail.until = 0;
    if (signal.aborted) return null;
    if (out.kind === 'done') return out.text.trim() ? { text: out.text, from, to } : null;
    // Hover never downloads. Not installed: every rested word says where the download is (a hint
    // shown once would leave ⌥-hover looking broken). Downloading now, or no such pair: nothing.
    if (out.kind !== 'notInstalled') return null;
    const name = (c: string) => host.languages().find((l) => l.code === c)?.name ?? c;
    return { hint: `Select text and press L to set up ${name(from)} → ${name(to)}` };
  }, [book.id]);
  const hover = useAltHoverWord(hostEl, {
    enabled: () => !!translateRef.current?.translateWord && translateRef.current.hoverEnabled?.() !== false,
    lookup: hoverLookup,
  });

  /**
   * Esc, ×, Not now: the card goes and the page takes the keyboard again, but only when the card had it
   * (or nobody did). Esc pressed while focus is elsewhere (the toolbar, the margin) leaves it there.
   */
  const closeCard = () => {
    const doc = hostRef.current?.ownerDocument ?? activeDocument;
    const active = doc.activeElement;
    const cardHadFocus = !active || active === doc.body || !!active.closest('.translation-card');
    closeCardRef.current();
    if (cardHadFocus) focusPage();
  };
  /**
   * Save translation: a highlight on the selection (or the clicked one) with an anchored thought whose body is
   * the translation, marked as one (fork) so the notebook and the note can tell it from the reader's own.
   */
  const saveTranslation = (translation: string) => {
    const c = card;
    if (!c) return;
    run(async () => {
      if (c.selection) {
        // Once the highlight exists the card is on it: a retry after a failed thought adds only the thought.
        const onHighlight = (id: string) => setCard((now) => (now ? { ...now, selection: null, annotationId: id } : now));
        await thoughtFromSelection(c.selection, c.rect, { body: translation, source: 'translation', onHighlight });
      }
      else if (c.annotationId) {
        const id = c.annotationId;
        openNewThought(await createThought({ anchorId: id, body: translation, source: 'translation' }), highlightPlace(id), null);
      }
      // The new thought has focus now.
      closeCardRef.current();
    });
  };

  // ⌘⇧M / "New Thought": the current selection if any, otherwise a pin at the reading line (the
  // current page only if the reading line has no rendered page). Also from inside a thought editor:
  // focus moves to the new thought, and the old editor's blur flushes its text. Its label is added
  // by useAutoLabels.
  const newThought = () => {
    // Until the book is open there is no page to put the thought on.
    if (popover?.mode !== 'new' && pageCount < 1) return;
    run(async () => {
      if (popover?.mode === 'new') await thoughtFromSelection(popover.selection, popover.rect);
      else await pinAtReadingLine();
    });
  };
  const pinAtReadingLine = async () => {
    // Waits for the reading-line page to render, so the pin gets a real line offset. The fallback
    // reads the location after the wait (the reader may have scrolled meanwhile).
    const point = await readingLinePoint();
    const here = currentLocationRef.current;
    const at = point ?? (here ? pageLocation(here) : null);
    openNewThought(await createThought({ location: at }), at, { kind: 'pin', location: at });
  };
  /** The margin's "Add thought at reading line" (keyboard): a pin at the reading line, never the selection. */
  const addAtReadingLine = () => {
    if (pageCount < 1) return;
    run(pinAtReadingLine);
  };
  /** The margin "+", a click in the empty margin, the page menu: a pin at that line, focused in its new margin note. */
  const addPin = (location: Location) => {
    if (pageCount < 1) return;
    run(async () => openNewThought(await createThought({ location }), location, { kind: 'pin', location }));
  };
  /**
   * Undo for "Empty thought removed": the thought (and the highlight it took along) back where it was, in
   * its old place in the notebook's order. The toast goes only once the undo has started: while another
   * action runs it stays, so the undo is not lost.
   */
  const restoreDraft = (r: RemovedDraft) => {
    const started = run(async () => {
      const o = r.origin;
      /** The thought's old `position` (a new thought is put last). Failing that keeps it, out of order. */
      const backInPlace = async (t: Thought) => {
        if (t.position === r.position) return;
        await updateThought(t.id, { position: r.position }).catch((e) => setProblem(String(e)));
      };
      if (o.kind === 'pin') {
        const t = await createThought({ location: o.location });
        await backInPlace(t);
        openNewThought(t, o.location, o);
        return;
      }
      let anchorId = o.annotationId;
      let made = true;
      if (r.highlightRemoved) {
        const { annotation: a, kind } = await highlight(o);
        anchorId = a.id;
        made = kind === 'created';
      }
      const t = await createThought({ anchorId });
      await backInPlace(t);
      // Restored onto a highlight made since (the text is highlighted again): that one stays when this empties.
      openNewThought(t, o.location, made ? { ...o, annotationId: anchorId } : null);
    });
    if (started) dismissRemoved();
  };
  // ⌘Z (Ctrl+Z off macOS) on the page while the toast shows: Undo. Never in a text field (editors keep their own undo).
  const undoKey = useRef<(e: KeyboardEvent) => void>(() => {});
  useLayoutEffect(() => {
    undoKey.current = (e) => {
      if ((!removedDraft && !deleted.value && !deletedHighlight.value && !deletedCover.value) || e.defaultPrevented || e.repeat || e.isComposing) return;
      if (!modKey(e) || e.altKey || e.shiftKey || shortcutKey(e).toLowerCase() !== 'z') return;
      if (isEditable(e.target)) return;
      e.preventDefault();
      // The latest delete first, when a thought and a highlight both wait.
      if (deletedCover.value && (lastDelete.current === 'cover' || (!deleted.value && !deletedHighlight.value))) restoreCover(deletedCover.value);
      else if (deletedHighlight.value && (lastDelete.current === 'highlight' || !deleted.value)) restoreHighlight(deletedHighlight.value);
      else if (deleted.value) restoreThought(deleted.value);
      else if (removedDraft) restoreDraft(removedDraft);
    };
  });
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => undoKey.current(e);
    const el: Window | HTMLElement = hostKeys === 'window' ? window : hostKeys;
    el.addEventListener('keydown', onKey as EventListener);
    return () => el.removeEventListener('keydown', onKey as EventListener);
  }, [hostKeys]);

  // ---- the page's right-click menu ----
  const [pageMenu, setPageMenu] = useState<{ x: number; y: number; items: PageMenuItem[] } | null>(null);
  const highlightSelection = (sel: SelectionInfo, color: Color) => run(() => highlight(sel, { color }));
  const copyPlain = (sel: SelectionInfo) =>
    attempt(async () => {
      // An EPUB's source indentation and block breaks are layout, not text: one space between words. A PDF
      // quote is copied as it is.
      await navigator.clipboard.writeText(isEpub ? plainQuote(sel.quote) : fullQuote(sel));
      setNotice('Copied');
    });
  const copyQuote = (sel: { location: Location; quote: string }) =>
    attempt(async () => {
      const quote = isEpub ? plainQuote(sel.quote) : fullQuote(sel);
      if (onCopyQuote) await onCopyQuote(sel.location, quote);
      else await navigator.clipboard.writeText(quoteWithLink(quote, buildMarginUrl(book.id, { location: sel.location })));
      setNotice('Quote copied');
    });
  /**
   * What a right-click offers: the selection's actions while text is selected, otherwise the clicked line's.
   * The selection is read live: a right-click selects the word under it (macOS) before `contextmenu`, and
   * the selection the popover last showed may be an older one elsewhere.
   */
  const pageMenuItems = (target: Element, clientY: number): PageMenuItem[] | null => {
    const sel = currentSelection();
    if (sel) {
      const { rect } = sel;
      return [
        { id: 'highlight', label: 'Highlight', icon: 'highlighter', onSelect: () => highlightSelection(sel, 'yellow'), onColor: (c) => highlightSelection(sel, c) },
        { id: 'thought-on-selection', label: 'Add thought on selection', icon: 'message-square-plus', onSelect: () => run(() => thoughtFromSelection(sel, rect)) },
        { id: 'copy', label: 'Copy', icon: 'copy', onSelect: () => copyPlain(sel) },
        { id: 'copy-quote', label: 'Copy quote with link', icon: 'quote', onSelect: () => copyQuote(sel) },
      ];
    }
    const pageEl = target.closest<HTMLElement>('.pdf-page');
    const page = Number(pageEl?.dataset.page);
    if (!pageEl || !Number.isInteger(page) || page < 1) return null;
    // An unrendered page has no lines yet: its top.
    const location = pointAt(clientY, page) ?? pageStart(page);
    return [
      { id: 'add-thought-here', label: 'Add thought here', icon: 'message-square-plus', onSelect: () => addPin(location) },
      { id: 'copy-spot-link', label: 'Copy link to this spot', icon: 'link', onSelect: () => copyLink(buildMarginUrl(book.id, { location })) },
    ];
  };
  const onPageContextMenu = useRef<(e: MouseEvent) => void>(() => {});
  /** Marknest: the kind of pointer that last went down on the page, for a contextmenu that doesn't say (touchPress). */
  const lastPointer = useRef('');
  useLayoutEffect(() => {
    onPageContextMenu.current = (e) => {
      if (e.defaultPrevented || pageCount < 1) return;
      const t = asElement(e.target);
      // Text fields keep the native menu; the margin's notes are not the page.
      if (!t || isEditable(t) || t.closest('.pdf-margin')) return;
      const menuItems = pageMenuItems(t, e.clientY);
      if (!menuItems) return;
      e.preventDefault();
      // Marknest: a long-press with a finger or a pen is selecting text, and its handles adjust it next: no menu,
      // and the selection popover stays (it comes, or moves, when the selection settles). The event is still
      // cancelled, as before, so the system's own menu stays away too. A mouse's right-click, on a phone too, opens the menu.
      if (touchPress(e, lastPointer.current)) return;
      // The menu takes over from the selection popover (the selection itself stays, for the menu's actions),
      // which stays away while the menu is open.
      if (popover?.mode === 'new') setPopover(null);
      pageMenuOpen.current = true;
      if (onPageMenu) onPageMenu(e, menuItems, () => (pageMenuOpen.current = false));
      else setPageMenu({ x: e.clientX, y: e.clientY, items: menuItems });
    };
  });
  useEffect(() => {
    const host = hostRef.current;
    if (!host) return;
    const on = (e: MouseEvent) => onPageContextMenu.current(e);
    const down = (e: PointerEvent) => {
      lastPointer.current = e.pointerType ?? '';
    };
    host.addEventListener('pointerdown', down, true);
    host.addEventListener('contextmenu', on);
    return () => {
      host.removeEventListener('pointerdown', down, true);
      host.removeEventListener('contextmenu', on);
    };
  }, []);

  // ---- toolbar: pages and zoom ----
  const onPageCountRef = useRef(onPageCount);
  onPageCountRef.current = onPageCount;
  useEffect(() => {
    if (pageCount > 0) onPageCountRef.current?.(pageCount);
  }, [pageCount]);
  const currentPage = (currentLocation && spotOf(currentLocation)?.page) ?? null;
  /**
   * EPUB reading progress for the bars: the saved place's fraction while it is inside the section on
   * screen, else the sections before this one. PDF: undefined (the bars use page / pageCount).
   */
  const progress =
    isEpub && pageCount > 0 && currentPage !== null
      ? epubFraction !== null && epubFraction >= (currentPage - 1) / pageCount && epubFraction <= currentPage / pageCount
        ? epubFraction
        : (currentPage - 1) / pageCount
      : undefined;
  useEffect(() => {
    const jump = pageJump.current;
    if (jump.target !== null && (jump.settled || currentPage === jump.target)) {
      jump.target = null;
      setJumpTarget(null);
    }
  }, [currentLocation, currentPage]);
  const goToPage = (page: number) => {
    if (pageCount < 1) return;
    const p = Math.min(pageCount, Math.max(1, Math.round(page)));
    attempt(() => jumpTo(pageStart(p)));
  };
  const stepPage = (dir: 1 | -1) => {
    const from = pageJump.current.target ?? currentPage;
    if (from !== null) goToPage(from + dir);
  };
  /**
   * EPUB PageUp/PageDown: a screen less one line, as the browser scrolls. With the scroller focused the
   * browser does it itself (leaveToBrowser); otherwise (focus on the page's text, the body, the host root)
   * the scroller is scrolled by that much here.
   */
  const scrollScreen = (dir: 1 | -1) => {
    const scroller = hostRef.current?.querySelector<HTMLElement>('.pdf-scroller');
    if (!scroller) return;
    const line = Math.round(EPUB_LINE_PX * ((zoom?.percent ?? 100) / 100));
    scroller.scrollBy({ top: dir * Math.max(line, scroller.clientHeight - line) });
  };
  /**
   * ↑/↓ (fork): a little further, as the browser's arrows scroll. Never while a box or text box is being
   * drawn or moved.
   */
  const scrollLine = (dir: 1 | -1) => {
    const scroller = hostRef.current?.querySelector<HTMLElement>('.pdf-scroller');
    if (!scroller || dragging()) return;
    scroller.scrollBy({ top: dir * ARROW_LINE_PX });
  };
  /** A held → scrolled sideways in this hold: at the edge it stops there; the next press turns the page. */
  const sideScrolled = useRef(false);
  /**
   * →/← (fork). EPUB: a screen on or back (as PageDown/PageUp; never a section's jump). PDF: a page wider
   * than the view scrolls sideways first, half the view a press, to its edge; at the edge the page turns,
   * the next one shown from the side the reading comes in at (→ its left edge, ← its right).
   */
  const sideStep = (dir: 1 | -1, e?: KeyboardEvent) => {
    if (dragging()) return;
    if (isEpub) {
      scrollScreen(dir);
      return;
    }
    if (!e?.repeat) sideScrolled.current = false;
    const scroller = hostRef.current?.querySelector<HTMLElement>('.pdf-scroller');
    const wide = scroller ? scroller.scrollWidth - scroller.clientWidth : 0;
    if (scroller && wide > 1) {
      const room = dir > 0 ? wide - scroller.scrollLeft : scroller.scrollLeft;
      if (room > 1) {
        const step = Math.min(room, Math.max(ARROW_LINE_PX, Math.round(scroller.clientWidth / 2)));
        scroller.scrollLeft += dir * step;
        sideScrolled.current = true;
        return;
      }
      if (e?.repeat && sideScrolled.current) return;
    }
    const from = pageJump.current.target ?? currentPage;
    if (from === null || from + dir < 1 || from + dir > pageCount) return;
    stepPage(dir);
    if (scroller && wide > 1) scroller.scrollLeft = dir > 0 ? 0 : wide;
  };
  /** A box or text box being drawn or moved (fork): the arrows wait. */
  const dragging = () => hostRef.current?.querySelector('.box-draft, .pdf-tb.is-moving') != null;
  const leaveToBrowser = (e: KeyboardEvent, cmd: ReaderCommand) =>
    isEpub &&
    (cmd === 'nextPage' || cmd === 'prevPage') &&
    (e.key === 'PageDown' || e.key === 'PageUp') &&
    !!asElement(e.target)?.closest('.pdf-scroller');
  const zoomBy = (dir: 1 | -1) => {
    if (zoom) setZoom(stepZoom(zoom.percent, dir));
  };

  // ---- contents ----
  /** Stable across body keystrokes, so the contents counts aren't recomputed per key. */
  const thoughtPages = useThoughtPages(thoughts, items);
  const jumpToPage = (page: number) => attempt(() => jumpTo(pageStart(page), { flash: true }));
  /** A contents entry that names its own spot (an EPUB fragment): there, not the section top. */
  const jumpToEntry = (at: Location) => attempt(() => jumpTo(at, { flash: true }));

  // ---- automatic labels: new thoughts and the post-migration backfill (spec §3.2) ----
  useAutoLabels(thoughts, items, {
    // A failed outline read would store labels without their section for good: wait for the next open.
    ready: pageCount > 0 && outline !== null && !outlineFailed,
    outline: outline ?? [],
    getPageText,
    setAutoLabels: setThoughtAutoLabels,
  });

  // ---- search ----
  /** Only a rendered paged book has a reading column to search (and to hold the bar). */
  const canSearch = paged;
  /** The thought editor ⌘F opened the bar from, to hand focus back to on close; null: the page. */
  const searchOpener = useRef<HTMLElement | null>(null);
  const openSearch = () => {
    if (!searchOpen) {
      const from = asHTMLElement(activeDocument.activeElement);
      searchOpener.current = from?.closest('.thought-editor') ? from : null;
    }
    setSearchOpen(true);
    setSearchFocus((n) => n + 1);
  };
  /**
   * Focus in the bar (Escape, Close) goes back to the thought editor it was opened from, or to the page.
   * Focus elsewhere (the toolbar's Search toggle) stays where it is.
   */
  const closeSearch = () => {
    const active = activeDocument.activeElement;
    const focusInBar = !active || active === activeDocument.body || active.closest('.search-bar') !== null;
    setSearchOpen(false);
    if (!focusInBar) return;
    const opener = searchOpener.current;
    searchOpener.current = null;
    if (opener?.isConnected) opener.focus({ preventScroll: true });
    else focusPage();
  };
  const toggleSearch = () => {
    if (searchOpen) closeSearch();
    else {
      searchOpener.current = null;
      setSearchOpen(true);
    }
  };
  // Focus mode: on and off from ⌘., the command, the toolbar button and the pill. An open search bar
  // closes on the way in (⌘F still brings it back).
  const toggleFocus = () => {
    if (!focus && searchOpen) closeSearch();
    setFocus(!focus);
  };
  /** ⌘\ and ⌘⇧C in focus mode: leave it, with that panel open. */
  const onToggleNotebook = () => (focus ? revealNotebook() : toggleNotebook());
  const onToggleContents = () => {
    if (!focus) return toggleContents();
    setFocus(false);
    setContentsOpen(true);
  };
  // The toolbar or a panel had focus and went away (or the pill did): the page takes the keyboard, so the
  // keys (Esc, page keys) keep working in a host that listens on its own element.
  // Only on a change (not on mount, nor StrictMode's second mount run).
  const lastFocus = useRef(focus);
  useEffect(() => {
    if (lastFocus.current === focus) return;
    lastFocus.current = focus;
    const active = activeDocument.activeElement;
    if (!active || active === activeDocument.body) focusPage();
    // focusPage reads only refs.
  }, [focus]);
  /** Esc in focus mode, when nothing nearer used it: an open search bar closes first, then focus mode ends. */
  const escapeFocus = useRef<() => boolean>(() => false);
  useLayoutEffect(() => {
    escapeFocus.current = () => {
      // The selection popover closes on this Esc (its own window listener).
      if (!focus || popover || card) return false;
      if (searchOpen) closeSearch();
      else setFocus(false);
      return true;
    };
  });
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== 'Escape' || e.defaultPrevented || e.isComposing) return;
      if (e.metaKey || e.ctrlKey || e.altKey || e.shiftKey) return;
      if (escapeBox.current() || escapeFocus.current()) e.preventDefault();
    };
    const el: Window | HTMLElement = hostKeys === 'window' ? window : hostKeys;
    el.addEventListener('keydown', onKey as EventListener);
    return () => el.removeEventListener('keydown', onKey as EventListener);
  }, [hostKeys]);
  const searchDeps = {
    search,
    showSearchHits,
    clearSearch,
    goTo: (location: Location) => jumpTo(location),
    fromPage: () => currentPage ?? 1,
    format: placeFormat,
    hidden: hiddenKey,
  };

  // Reader-wide shortcuts (spec §5.1). Bare keys never fire in a text field; ⌘ chords also work in
  // the reader's own fields (thought editors, search, page number).
  const shortcutHandlers: Partial<Record<ReaderCommand, (e?: KeyboardEvent) => void>> = {
    toggleNotebook: onToggleNotebook,
    newThought,
    // EPUB: PageUp/PageDown scroll a screen (spec B6); ⌥←/⌥→ and the host's commands step a section.
    nextPage: (e) => (isEpub && e?.key === 'PageDown' ? scrollScreen(1) : stepPage(1)),
    prevPage: (e) => (isEpub && e?.key === 'PageUp' ? scrollScreen(-1) : stepPage(-1)),
    // The bare arrows (fork): → ← as above, ↑ ↓ a little.
    forward: (e) => sideStep(1, e),
    backward: (e) => sideStep(-1, e),
    lineDown: () => scrollLine(1),
    lineUp: () => scrollLine(-1),
    zoomIn: () => zoomBy(1),
    zoomOut: () => zoomBy(-1),
    zoomFit: () => setZoom('fit-width'),
    find: canSearch ? openSearch : undefined,
    toggleContents: hasContents ? onToggleContents : undefined,
    toggleFocus: focusAvailable ? toggleFocus : undefined,
    // Practice mode (Marknest): no keys of their own, the host's commands run them.
    togglePractice: canBox ? togglePractice : undefined,
    showAllAnswers: practice ? showAllAnswers : undefined,
    hideAllAnswers: practice ? hideAllAnswers : undefined,
    toggleCover: canBox && canCover ? toggleCoverMode : undefined,
    // Not a key of its own (readerCommand never returns it): the Obsidian view's scope runs it for an Esc
    // pressed with focus outside the reader. Offered only when that Esc would leave focus mode itself.
    leaveFocus: focus && !popover && !searchOpen ? () => setFocus(false) : undefined,
  };
  useReaderShortcuts(shortcutHandlers, hostKeys, leaveToBrowser);
  // The host's commands run the same handlers as the keys.
  const shortcutsRef = useRef(shortcutHandlers);
  useLayoutEffect(() => {
    shortcutsRef.current = shortcutHandlers;
  });
  useLayoutEffect(() => {
    if (!commands) return;
    commands.current = (cmd, checking = false, event) => {
      const run = shortcutsRef.current[cmd];
      if (!run) return false;
      if (!checking) run(event);
      return true;
    };
    return () => {
      commands.current = null;
    };
  }, [commands]);

  // ---- notebook actions (failures go to the error toast) ----
  const attempt = (fn: () => Promise<unknown>) => {
    fn().catch((e) => setProblem(String(e)));
  };
  const navigate = (location: Location) => attempt(() => jumpTo(location, { flash: true }));
  /**
   * On a phone the notebook and contents cover the page (App.css, reader body up to PANEL_OVERLAY_MAX):
   * once one of them has sent the reader somewhere it closes, so the place it went to shows.
   */
  const closeOverlayPanel = (close: (open: boolean) => void) => {
    const width = bodyRef.current?.clientWidth ?? 0;
    if (width > 0 && width <= PANEL_OVERLAY_MAX) close(false);
  };
  const navigateFromNotebook = (location: Location) => {
    navigate(location);
    closeOverlayPanel(setNotebookOpen);
  };
  useLayoutEffect(() => {
    internalLink.current = navigate;
  });
  const thoughtsRef = useRef(thoughts);
  useLayoutEffect(() => {
    thoughtsRef.current = thoughts;
  });
  /** Thoughts whose save failure was already reported; cleared by their next successful save. */
  const failureShown = useRef(new Set<string>());
  // The editor treats a rejection as unsaved and retries, so failures are rethrown.
  const saveThought = useCallback(
    (id: string, body: string) =>
      updateThought(id, { body }).then(
        () => {
          failureShown.current.delete(id);
        },
        (e) => {
          // A save that lands after its thought was deleted has nothing left to save.
          if (isNotFound(e) && !thoughtsRef.current.some((t) => t.id === id)) return;
          // One toast per failing thought, not one per retry.
          if (!failureShown.current.has(id)) {
            failureShown.current.add(id);
            setProblem(saveFailed());
          }
          throw e;
        },
      ),
    [updateThought],
  );
  const onFocusHandled = useCallback(() => setFocusThoughtId(null), []);
  const copyLink = (url: string) => {
    if (!onCopyLink) {
      attempt(async () => {
        await navigator.clipboard.writeText(url);
        setNotice('Link copied');
      });
      return;
    }
    const target = hostLinkTarget(url, items);
    if (!target) {
      setProblem(LINK_UNAVAILABLE);
      return;
    }
    attempt(async () => {
      await onCopyLink(target.location, target.quote);
      setNotice('Link copied');
    });
  };
  const unlinkThought = (t: Thought, anchor: Annotation | null) => {
    const patch = unlinkPatch(t, anchor);
    if (!patch) setProblem(UNLINK_UNAVAILABLE);
    else attempt(() => updateThought(t.id, patch));
  };
  /** A custom name replaces the automatic label; null (a cleared name) brings the automatic one back. */
  const renameThought = (id: string, label: string | null) => attempt(() => updateThought(id, { labelCustom: label }));
  /** A deleted thought, offered back by the "Thought deleted · Undo" toast (no confirmation first). */
  const deleted = useUndoToast<Thought>();
  const deleteThought = (t: Thought) =>
    attempt(async () => {
      await removeThought(t.id);
      if (t.body.trim()) {
        lastDelete.current = 'thought';
        deleted.show(t);
      }
    });
  /** Undo for "Thought deleted": the same text, name and place, in its old place in the notebook's order. */
  const restoreThought = (t: Thought) => {
    const started = run(async () => {
      const anchorAlive = !!t.anchorId && items.some((a) => a.id === t.anchorId);
      // Its highlight went meanwhile: it comes back at the highlight's place, as a pin would be.
      const anchor = t.anchorId ? items.find((a) => a.id === t.anchorId) : undefined;
      const location = anchorAlive ? null : parseLocation(t.location) ?? (anchor ? parseLocation(anchor.location) : null);
      // A saved translation comes back as one, and a text box as a text box (fork).
      const back = await createThought({
        body: t.body,
        anchorId: anchorAlive ? t.anchorId : null,
        location,
        ...(t.source ? { source: t.source } : {}),
        ...(t.textBox ? { textBox: t.textBox } : {}),
      });
      const patch = { position: t.position, ...(t.labelCustom ? { labelCustom: t.labelCustom } : {}) };
      await updateThought(back.id, patch).catch((e) => setProblem(String(e)));
    });
    if (started) deleted.dismiss();
  };
  /** A deleted highlight or box, offered back by its "… deleted · Undo" toast, with the thoughts it held. */
  const deletedHighlight = useUndoToast<DeletedHighlight>();
  /** Which delete came last, for ⌘Z when a thought's and a highlight's toast both show. */
  const lastDelete = useRef<'thought' | 'highlight' | 'cover'>('thought');
  /** A deleted cover (Marknest), offered back by its "Cover deleted · Undo" toast. */
  const deletedCover = useUndoToast<Mask>();
  const deleteCover = (m: Mask) =>
    attempt(async () => {
      await removeCover(m.id);
      lastDelete.current = 'cover';
      deletedCover.show(m);
    });
  const restoreCover = (m: Mask) => {
    deletedCover.dismiss();
    attempt(() => restoreCoverRaw(m));
  };
  /**
   * Deletes a highlight (or box), its thoughts keeping its place (the backend unlinks them in the same
   * write), and offers it back.
   */
  const removeWithUndo = async (id: string) => {
    const annotation = items.find((a) => a.id === id);
    const held = thoughts.filter((t) => t.anchorId === id).map((t) => ({ id: t.id, location: t.location }));
    await remove(id);
    await reloadThoughts();
    if (annotation) {
      lastDelete.current = 'highlight';
      deletedHighlight.show({ annotation, thoughts: held });
    }
  };
  /**
   * Undo for "Highlight deleted" / "Box deleted": back as it was (shape, colour, note, id), and its thoughts
   * on it again where they still sit at its place. A highlight whose text was highlighted again meanwhile
   * goes through the highlight rules instead (merged, never stacked); a box is always its own.
   */
  const restoreHighlight = (d: DeletedHighlight) => {
    const started = run(async () => {
      const a = d.annotation;
      const loc = parseLocation(a.location);
      const overlapped = loc && !boxOf(loc) && planHighlight(items, book.id, loc).kind !== 'create';
      const back = loc && overlapped
        ? (await highlight({ location: loc, quote: a.quote }, { color: a.color, ...(a.note ? { note: a.note } : {}) })).annotation
        : await restore(a);
      markFresh(back.id);
      const now = new Map(thoughts.map((t) => [t.id, t]));
      for (const h of d.thoughts) {
        const t = now.get(h.id);
        if (!t || t.anchorId !== null || t.location !== a.location) continue; // moved or linked since: left alone
        await updateThought(t.id, { anchorId: back.id, location: h.location ? parseLocation(h.location) : null }).catch((e) =>
          setProblem(String(e)),
        );
      }
      await reloadThoughts();
    });
    if (started) deletedHighlight.dismiss();
  };
  const deleteAnnotation = (a: Annotation) => {
    if (busyRef.current) return;
    busyRef.current = true;
    removeWithUndo(a.id)
      .catch((e) => setProblem(String(e)))
      .finally(() => {
        busyRef.current = false;
      });
  };
  /** The sheet's thought; gone (deleted, here or in another window) closes the sheet. */
  const sheetThought = sheetId ? (thoughts.find((t) => t.id === sheetId) ?? null) : null;
  useEffect(() => {
    if (sheetId && !sheetThought) setSheetId(null);
  }, [sheetId, sheetThought]);
  // Practice mode (Marknest): a text box written in the sheet is closed there (its text saved as the sheet goes),
  // and the sheet lists no box's text beside another thought.
  const sheetIsBox = practice && !!sheetThought && answerNo.has(sheetThought.id);
  useEffect(() => {
    if (sheetIsBox) setSheetId(null);
  }, [sheetIsBox]);
  const sheetThoughts = useMemo(() => (practice ? thoughts.filter((t) => !answerNo.has(t.id)) : thoughts), [practice, thoughts, answerNo]);
  /** A thought chosen in the notebook: scroll to its place and, with the margin on, focus its margin note. */
  const openFromNotebook = (t: Thought, location: Location) => {
    navigate(location);
    if (showMargin && spotOf(location)) setMarginFocusId(t.id);
  };
  /** The latest handlers, so the margin's actions stay one object and its notes skip unrelated renders. */
  const marginHandlers = useRef({ saveThought, renameThought, copyLink, unlinkThought, deleteThought, addPin, addAtReadingLine });
  useLayoutEffect(() => {
    marginHandlers.current = { saveThought, renameThought, copyLink, unlinkThought, deleteThought, addPin, addAtReadingLine };
  });
  const marginActions = useMemo<MarginActions>(
    () => ({
      onSaveThought: (id, body) => marginHandlers.current.saveThought(id, body),
      onRenameThought: (id, label) => marginHandlers.current.renameThought(id, label),
      onCopyLink: (url) => marginHandlers.current.copyLink(url),
      onUnlinkThought: (t, anchor) => marginHandlers.current.unlinkThought(t, anchor),
      onDeleteThought: (t) => marginHandlers.current.deleteThought(t),
      onFocusEntry: (entry, id) => setMarginFocus((cur) => (entry ? entry.thought.id : cur === id ? null : cur)),
      onShowEntry: setShownDot,
      // Through the ref like the rest: addPin reads pageCount and the popover of the latest render.
      onAddPin: (location) => marginHandlers.current.addPin(location),
      onAddAtReadingLine: () => marginHandlers.current.addAtReadingLine(),
    }),
    [],
  );

  // Rendered panel widths: the stored preferences, narrowed (notebook first) so the reading column
  // keeps its minimum. The preferences themselves are untouched; a wider window gives the width back.
  // The latest measured width (a ref: a resize that leaves the fit alone doesn't re-render).
  const fitted = fitPanels(bodyWidth.current, panelSizes);
  useLayoutEffect(() => {
    renderedFit.current = fitKey(fitted);
  });
  const shownContentsWidth = fitted.contents ?? contentsWidth;
  const shownNotebookWidth = fitted.notebook ?? notebookWidth;
  const displayTitle = bookDisplayTitle(book);
  const showOpening = useShownAfter(paged && openStatus === 'opening', openingDelayMs);
  // "<title> opened" only after "Opening…" was said: a fast open says nothing.
  const [openingSaid, setOpeningSaid] = useState(false);
  useEffect(() => {
    if (showOpening) setOpeningSaid(true);
  }, [showOpening]);
  const statusText = showOpening
    ? openingAnnouncement(displayTitle)
    : openingSaid && openStatus === 'open'
      ? openedAnnouncement(displayTitle)
      : '';
  useEffect(() => {
    announce?.(statusText);
  }, [announce, statusText]);

  // Show each load error in turn: dismissing one reveals the next.
  const loadError = [error, thoughtsError].find((e): e is string => !!e && !dismissedErrors.includes(e)) ?? null;
  const message = problem ?? loadError;
  const dismiss = () => {
    if (problem) setProblem(null);
    else if (loadError) setDismissedErrors((d) => [...d, loadError]);
  };

  return (
    <div className="reader" ref={setReaderEl} data-focus={focus ? '' : undefined}>
      {!focus && (
        <ReaderToolbar
          title={displayTitle}
          showTitle={showTitle}
          page={currentPage}
          pageCount={pageCount}
          zoom={zoom}
          notebookOpen={notebookOpen}
          canAddThought={paged && pageCount > 0}
          onBack={onBack}
          backButton={backButton}
          onGoToPage={goToPage}
          onStepPage={stepPage}
          pageTarget={jumpTarget}
          onZoom={setZoom}
          onReturnToPage={focusPage}
          onAddThought={newThought}
          onToggleNotebook={onToggleNotebook}
          searchOpen={searchOpen}
          onToggleSearch={canSearch ? toggleSearch : undefined}
          contentsOpen={contentsOpen}
          onToggleContents={hasContents ? onToggleContents : undefined}
          onToggleFocus={focusAvailable ? toggleFocus : undefined}
          boxMode={boxMode}
          onToggleBoxMode={canBox ? toggleBoxMode : undefined}
          textMode={textMode}
          onToggleTextMode={canBox ? toggleTextMode : undefined}
          practice={practice}
          onTogglePractice={canBox ? togglePractice : undefined}
          coverMode={coverMode}
          onToggleCoverMode={canBox && canCover ? toggleCoverMode : undefined}
          unit={isEpub ? 'section' : 'page'}
          progress={progress}
        />
      )}
      <EditorOwnersContext.Provider value={owners}>
        <WritingSheetContext.Provider value={paged ? sheetOpener : null}>
        <ThoughtSessionContext.Provider value={thoughtSession}>
          <LinkSuggestContext.Provider value={linkSuggest ?? null}>
            <div className="reader-body" ref={bodyRef}>
              {showContents && (
                <>
                  <ContentsPanel
                    outline={outline}
                    outlineFailed={outlineFailed}
                    pageCount={pageCount}
                    currentPage={currentPage}
                    thoughtPages={thoughtPages}
                    width={shownContentsWidth}
                    onNavigate={(page) => {
                      jumpToPage(page);
                      closeOverlayPanel(setContentsOpen);
                    }}
                    onNavigateTo={(at) => {
                      jumpToEntry(at);
                      closeOverlayPanel(setContentsOpen);
                    }}
                    format={placeFormat}
                  />
                  <ResizeHandle
                    panel="left"
                    label="Resize contents"
                    min={CONTENTS_MIN}
                    max={CONTENTS_MAX}
                    width={shownContentsWidth}
                    onResize={setContentsWidth}
                  />
                </>
              )}
              {/* A paged book (PDF, EPUB) the reader has a renderer for. */}
              {paged ? (
                // The column holds the bar, so it never covers the notebook or contents panels.
                <div className="reader-column" ref={columnRef}>
                  <div className="reader-host" ref={setHost} />
                  {/* Always mounted, so the text is announced when it changes; the host may keep it instead. */}
                  {!announce && <StatusRegion text={statusText} />}
                  {showOpening && <ReaderOpening title={displayTitle} />}
                  {openStatus === 'failed' && openError && (
                    <ReaderOpenFailed
                      title={displayTitle}
                      error={openError}
                      openElsewhere={onOpenElsewhere ? { label: openElsewhereLabel, onOpen: onOpenElsewhere } : undefined}
                    />
                  )}
                  {searchOpen && (
                    <SearchBar
                      deps={searchDeps}
                      pageCount={pageCount}
                      format={placeFormat}
                      focusSignal={searchFocus}
                      onClose={closeSearch}
                    />
                  )}
                  {/* At once, before the pages exist: a remembered focus mode always has its way out (×). */}
                  {focus && (
                    <FocusPill
                      page={pageCount > 0 ? currentPage : null}
                      pageCount={pageCount}
                      pageTarget={jumpTarget}
                      zoom={zoom}
                      canAddThought={pageCount > 0}
                      onGoToPage={goToPage}
                      onStepPage={stepPage}
                      onZoom={setZoom}
                      onReturnToPage={focusPage}
                      onAddThought={newThought}
                      onExit={toggleFocus}
                      pointerArea={readerEl}
                      keyArea={hostKeys}
                      unit={isEpub ? 'section' : 'page'}
                      progress={progress}
                    />
                  )}
                  {marginMode !== 'off' && marginHost && (
                    <MarginColumn
                      host={marginHost}
                      mode={marginMode}
                      thoughts={marginThoughts}
                      annotations={items}
                      currentPage={currentPage}
                      onPageLayout={onPageLayout}
                      anchorPoints={anchorPoints}
                      pointAt={pointAt}
                      focusThoughtId={marginFocusId}
                      onFocusHandled={onMarginFocusHandled}
                      fresh={fresh}
                      actions={marginActions}
                      backlinks={backlinks}
                      onOpenBacklink={onOpenBacklink}
                      onHoverBacklink={onHoverBacklink}
                    />
                  )}
                  {canBox && canCover && (
                    <CoverLayer layer={textBoxLayer} covers={covers} numbers={answerNo} practice={coverPractice} onPlace={placeCover} onDelete={deleteCover} />
                  )}
                  {canBox && (
                    <TextBoxLayer
                      layer={textBoxLayer}
                      boxes={textBoxes}
                      draft={textDraft}
                      onCreate={createTextBox}
                      onDiscard={discardTextBox}
                      onSave={(t, body) => void saveThought(t.id, body)}
                      onEmptied={deleteThought}
                      onEdit={() => setTextModeWanted(false)}
                      onColor={colorTextBox}
                      onClear={clearTextBox}
                      onSize={sizeTextBox}
                      onPlace={placeTextBox}
                      onDelete={deleteThought}
                      math={math}
                      practice={boxPractice}
                    />
                  )}
                  {practice && (
                    <PracticeBar
                      hidden={hiddenCount}
                      total={answerNo.size}
                      onShowAll={showAllAnswers}
                      onHideAll={hideAllAnswers}
                      onStop={togglePractice}
                    />
                  )}
                </div>
              ) : (
                <p className="notice">{book.format.toUpperCase()} support arrives in Milestone 2.</p>
              )}
              {showNotebook && (
                <>
                  <ResizeHandle width={shownNotebookWidth} onResize={setNotebookWidth} />
                  <NotebookPanel
                    annotations={items}
                    thoughts={thoughts}
                    currentLocation={currentLocation}
                    focusThoughtId={focusThoughtId}
                    onFocusHandled={onFocusHandled}
                    onNavigate={navigateFromNotebook}
                    onSaveThought={saveThought}
                    onCopyLink={copyLink}
                    onCopyBoxImage={(a) => copyBoxImage(parseLocation(a.location))}
                    onCopyBoxText={copyBoxText}
                    onUnlinkThought={unlinkThought}
                    onDeleteThought={deleteThought}
                    onDeleteAnnotation={deleteAnnotation}
                    onRenameThought={renameThought}
                    width={shownNotebookWidth}
                    onOpenThought={openFromNotebook}
                    activeThoughtId={marginFocus}
                    linkedFrom={backlinks ? linkingNotes(backlinks) : 0}
                    fresh={fresh}
                    boxImage={boxImage}
                    practice={practiceView}
                    onBack={() => setNotebookOpen(false)}
                  />
                </>
              )}
              {sheetThought && !sheetIsBox && (
                <WritingSheet
                  key={sheetThought.id}
                  thought={sheetThought}
                  thoughts={sheetThoughts}
                  annotations={items}
                  onSave={saveThought}
                  onSwitch={setSheetId}
                  onShowInBook={(location) => {
                    setSheetId(null);
                    openFromNotebook(sheetThought, location);
                  }}
                  onClose={() => setSheetId(null)}
                />
              )}
            </div>
          </LinkSuggestContext.Provider>
        </ThoughtSessionContext.Provider>
        </WritingSheetContext.Provider>
      </EditorOwnersContext.Provider>
      <div className="toasts">
        {message && (
          <p role="alert" className="toast error" title="Click to dismiss" onClick={dismiss}>
            {message}
          </p>
        )}
        {/* Always mounted, so screen readers announce the text when it appears. */}
        <div role="status">
          {notice && <p className="toast info">{notice}</p>}
          {removedDraft && (
            // Its timer waits while the pointer or the keyboard is on it.
            <p
              className="toast info toast-undo"
              onMouseEnter={() => holdRemoved('hover', true)}
              onMouseLeave={() => holdRemoved('hover', false)}
              onFocus={() => holdRemoved('focus', true)}
              onBlur={() => holdRemoved('focus', false)}
            >
              Empty thought removed
              <span aria-hidden="true">·</span>
              <button
                type="button"
                className="toast-undo-btn"
                aria-keyshortcuts={ariaKeys('Meta+Z')}
                onClick={() => restoreDraft(removedDraft)}
              >
                Undo
                <span className="key-hint" aria-hidden="true">
                  {keyText('(⌘Z)')}
                </span>
              </button>
            </p>
          )}
          {deletedHighlight.value && (
            <p
              className="toast info toast-undo"
              onMouseEnter={() => deletedHighlight.hold('hover', true)}
              onMouseLeave={() => deletedHighlight.hold('hover', false)}
              onFocus={() => deletedHighlight.hold('focus', true)}
              onBlur={() => deletedHighlight.hold('focus', false)}
            >
              {boxOf(parseLocation(deletedHighlight.value.annotation.location)) ? 'Box deleted' : 'Highlight deleted'}
              <span aria-hidden="true">·</span>
              <button
                type="button"
                className="toast-undo-btn"
                aria-keyshortcuts={ariaKeys('Meta+Z')}
                onClick={() => deletedHighlight.value && restoreHighlight(deletedHighlight.value)}
              >
                Undo
                <span className="key-hint" aria-hidden="true">
                  {keyText('(⌘Z)')}
                </span>
              </button>
            </p>
          )}
          {deletedCover.value && (
            <p
              className="toast info toast-undo"
              onMouseEnter={() => deletedCover.hold('hover', true)}
              onMouseLeave={() => deletedCover.hold('hover', false)}
              onFocus={() => deletedCover.hold('focus', true)}
              onBlur={() => deletedCover.hold('focus', false)}
            >
              Cover deleted
              <span aria-hidden="true">·</span>
              <button
                type="button"
                className="toast-undo-btn"
                aria-keyshortcuts={ariaKeys('Meta+Z')}
                onClick={() => deletedCover.value && restoreCover(deletedCover.value)}
              >
                Undo
                <span className="key-hint" aria-hidden="true">
                  {keyText('(⌘Z)')}
                </span>
              </button>
            </p>
          )}
          {deleted.value && (
            <p
              className="toast info toast-undo"
              onMouseEnter={() => deleted.hold('hover', true)}
              onMouseLeave={() => deleted.hold('hover', false)}
              onFocus={() => deleted.hold('focus', true)}
              onBlur={() => deleted.hold('focus', false)}
            >
              {isTextBox(deleted.value) ? 'Text deleted' : 'Thought deleted'}
              <span aria-hidden="true">·</span>
              <button
                type="button"
                className="toast-undo-btn"
                aria-keyshortcuts={ariaKeys('Meta+Z')}
                onClick={() => deleted.value && restoreThought(deleted.value)}
              >
                Undo
                <span className="key-hint" aria-hidden="true">
                  {keyText('(⌘Z)')}
                </span>
              </button>
            </p>
          )}
        </div>
      </div>
      {popover && (popover.mode === 'new' || selected) && (
        <SelectionPopover
          key={popover.mode === 'new' ? 'new' : popover.annotationId}
          rect={popover.rect}
          mode={popover.mode === 'new' ? { kind: 'new' } : { kind: 'existing', annotation: selected! }}
          onColor={onColor}
          onNote={onNote}
          onThought={onThought}
          // A box with no text has only a placeholder quote: nothing to translate or copy.
          onTranslate={translate && !selectedIsBlankBox ? openTranslation : undefined}
          onCopy={selectedIsBlankBox ? undefined : onCopy}
          onCopyQuote={selectedIsBlankBox ? undefined : onPopoverCopyQuote}
          onCopyImage={selectedBox && selected ? () => copyBoxImage(parseLocation(selected.location)) : undefined}
          onDelete={onDelete}
          onClose={closePopover}
          // A box with text goes into notes as a picture or as that text; one around no text is always a picture.
          boxAs={selected && !selectedIsBlankBox && boxShownAs(selected) ? { value: boxShownAs(selected)!, onChange: onBoxAs } : undefined}
        />
      )}
      {card && translate && (
        <TranslationCard
          rect={card.rect}
          host={translate}
          text={card.text}
          context={card.context}
          onSaveThought={saveTranslation}
          onClose={closeCard}
        />
      )}
      {hover.tip && <WordTooltip tip={hover.tip} />}
      {pageMenu && (
        <PageMenu
          x={pageMenu.x}
          y={pageMenu.y}
          items={pageMenu.items}
          onClose={({ restoreFocus }) => {
            pageMenuOpen.current = false;
            setPageMenu(null);
            if (restoreFocus) focusPage();
          }}
        />
      )}
    </div>
  );
}
