// Adapted from Readside (https://github.com/bilskyi/obsidian-readside), as changed in a personal fork
// at commit 51f9634: obsidian/test/fakeRenderer.ts.
// Copyright (c) 2026 bilskyi. MIT License; see LICENSE.
// Changed for Marknest: import paths, a box's picture (boxPicture), the live selection a test sets (selection), and Cover mode and
// practice mode's covered areas (coverMode, emitCover, hidden).
import { vi } from 'vitest';
import { pdfLocation } from '../../src/books/model/location';

/** Calls the tests check. */
export const fake = {
  goTo: vi.fn(async (..._args: unknown[]) => {}),
  /** The open renderers' location listeners: `emitLocation` plays the reader scrolling to a location. */
  locationListeners: new Set<(loc: unknown) => void>(),
  emitLocation(loc: unknown) {
    for (const l of [...this.locationListeners]) l(loc);
  },
  /** The open renderers' selection listeners: `emitSelection` plays the user selecting page text. */
  selectionListeners: new Set<(sel: unknown) => void>(),
  emitSelection(sel: unknown) {
    for (const l of [...this.selectionListeners]) l(sel);
  },
  /** The open renderers' highlight-click listeners: `emitClick` plays a click on a painted highlight or box. */
  clickListeners: new Set<(hit: unknown) => void>(),
  emitClick(hit: unknown) {
    for (const l of [...this.clickListeners]) l(hit);
  },
  /** Marknest: the live selection `currentSelection` reads (the page menu's items): none unless a test sets one. */
  selection: null as unknown,
  /** The last box mode the reader asked for (setBoxMode). */
  boxMode: false,
  /** Marknest: a box's picture for Copy image (boxPicture): a PNG unless a test says otherwise. */
  boxPicture: vi.fn(async (_page: number, _box: unknown): Promise<Blob | null> => new Blob(['png'], { type: 'image/png' })),
  /** The open renderers' drawn-box listeners: `emitBox` plays the user drawing a box in box mode. */
  boxListeners: new Set<(box: unknown) => void>(),
  emitBox(box: unknown) {
    for (const l of [...this.boxListeners]) l(box);
  },
  /** The last Text mode the reader asked for (setTextMode, fork). */
  textMode: false,
  /** The open renderers' text-placed listeners: `emitText` plays the user placing a text box in Text mode. */
  textListeners: new Set<(placed: unknown) => void>(),
  emitText(placed: unknown) {
    for (const l of [...this.textListeners]) l(placed);
  },
  /** Marknest: the last Cover mode the reader asked for (setCoverMode). */
  coverMode: false,
  /** Marknest: the open renderers' cover listeners: `emitCover` plays the user drawing a cover in Cover mode. */
  coverListeners: new Set<(drawn: unknown) => void>(),
  emitCover(drawn: unknown) {
    for (const l of [...this.coverListeners]) l(drawn);
  },
  /** Marknest: the last covered areas the reader gave (setHiddenAreas). */
  hidden: null as ReadonlyMap<number, readonly unknown[]> | null,
};

const off = () => () => {};

/** Stands in for src/renderers/pdf/PdfRenderer in plugin tests (vi.mock). */
export class FakePdfRenderer {
  private marginEl: HTMLDivElement;
  private host: HTMLElement;
  /** Each page's text box layer (fork), made when first asked for: `.tb-layer` with `data-page`. */
  private tbLayers = new Map<number, HTMLDivElement>();
  constructor(host: HTMLElement) {
    this.host = host;
    this.marginEl = document.createElement('div');
    this.marginEl.className = 'pdf-margin';
    host.appendChild(this.marginEl);
  }
  onSelection = (cb: (sel: unknown) => void) => {
    fake.selectionListeners.add(cb);
    return () => {
      fake.selectionListeners.delete(cb);
    };
  };
  currentSelection() {
    return fake.selection;
  }
  onHighlightClick = (cb: (hit: unknown) => void) => {
    fake.clickListeners.add(cb);
    return () => {
      fake.clickListeners.delete(cb);
    };
  };
  onLocationChange = (cb: (loc: unknown) => void) => {
    fake.locationListeners.add(cb);
    return () => {
      fake.locationListeners.delete(cb);
    };
  };
  onAnchorMismatch = off;
  onZoomChange = off;
  onPageLayout = off;
  findQuote = async () => null;
  paintHighlights() {}
  goTo = (...args: unknown[]) => fake.goTo(...args);
  async open() {}
  close() {}
  pageCount() {
    return 3;
  }
  getZoom() {
    return { zoom: 'fit-width', percent: 100 };
  }
  setZoom() {}
  async getOutline() {
    return [];
  }
  async getPageText() {
    return '';
  }
  async readingLinePoint() {
    return null;
  }
  pointAt() {
    return null;
  }
  search() {
    return (async function* () {})();
  }
  showSearchHits() {}
  clearSearch() {}
  marginLayer() {
    return this.marginEl;
  }
  setMarginWidth() {}
  anchorPoints(locations: unknown[]) {
    return locations.map(() => null);
  }
  setActiveHighlight() {}
  setBoxMode(on: boolean) {
    fake.boxMode = on;
  }
  boxPicture(page: number, box: unknown) {
    return fake.boxPicture(page, box);
  }
  onBoxDrawn = (cb: (box: unknown) => void) => {
    fake.boxListeners.add(cb);
    return () => {
      fake.boxListeners.delete(cb);
    };
  };
  pageSize() {
    return { width: 600, height: 800 };
  }
  setTextMode(on: boolean) {
    fake.textMode = on;
  }
  onTextPlaced = (cb: (placed: unknown) => void) => {
    fake.textListeners.add(cb);
    return () => {
      fake.textListeners.delete(cb);
    };
  };
  /** Where a moved text box sits: offset 42 stands for "the text nearest its top left". */
  textBoxLocation(page: number, box: { x: number; y: number; w: number; h: number }) {
    return pdfLocation({ page, start: 42, end: 42, y: box.y, box });
  }
  setCoverMode(on: boolean) {
    fake.coverMode = on;
  }
  onCoverDrawn = (cb: (drawn: unknown) => void) => {
    fake.coverListeners.add(cb);
    return () => {
      fake.coverListeners.delete(cb);
    };
  };
  setHiddenAreas(areas: ReadonlyMap<number, readonly unknown[]> | null) {
    fake.hidden = areas;
  }
  textBoxLayer(page: number) {
    if (page < 1 || page > this.pageCount()) return null;
    let layer = this.tbLayers.get(page);
    if (!layer) {
      layer = document.createElement('div');
      layer.className = 'tb-layer';
      layer.dataset.page = String(page);
      this.host.appendChild(layer);
      this.tbLayers.set(page, layer);
    }
    return layer;
  }
}

/**
 * Stands in for src/renderers/epub/EpubRenderer in plugin tests (vi.mock): the fake PDF renderer plus the
 * `.pdf-scroller` an EPUB's PageUp/PageDown scroll (`fake.scrollBy` records each scroll).
 */
export class FakeEpubRenderer extends FakePdfRenderer {
  constructor(host: HTMLElement) {
    super(host);
    const scroller = document.createElement('div');
    scroller.className = 'pdf-scroller';
    Object.defineProperty(scroller, 'clientHeight', { value: 600, configurable: true });
    scroller.scrollBy = ((opts: ScrollToOptions) => epubFake.scrollBy(opts)) as typeof scroller.scrollBy;
    host.appendChild(scroller);
  }
}

export const epubFake = { scrollBy: vi.fn((_opts: ScrollToOptions) => {}) };
