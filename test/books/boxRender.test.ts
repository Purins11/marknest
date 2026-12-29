// Adapted from Readside (https://github.com/bilskyi/obsidian-readside), as changed in a personal fork
// at commit 51f9634: obsidian/test/boxImages.test.ts (render).
// Copyright (c) 2026 bilskyi. MIT License; see LICENSE.
// Changed for Marknest: import paths; only the drawing's test, and tests of drawBox and renderBoxes with a stand-in page.
import type { PDFPageProxy } from 'pdfjs-dist';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { BOX_IMAGE_MAX_SIDE, cropSize, drawBox, noteWidth, renderBoxes } from '../../src/books/boxImages/render';
import type { PdfjsLib } from '../../src/books/renderers/pdf/pdfjsProvider';

describe('drawing a box’s picture', () => {
  it('3× the page’s size, whatever the zoom; a huge box is capped at 4096 px; the note shows it a little larger than 100%', () => {
    const page = { width: 600, height: 800 };
    expect(cropSize(page, { x: 0, y: 0, w: 0.5, h: 0.1 })).toEqual({ scale: 3, width: 900, height: 240 });
    const big = cropSize({ width: 2000, height: 3000 }, { x: 0, y: 0, w: 1, h: 1 });
    expect(Math.max(big.width, big.height)).toBe(BOX_IMAGE_MAX_SIDE);
    expect(noteWidth(page, { x: 0, y: 0, w: 0.5, h: 0.1 })).toBe(500);
  });
});

/** A 600 × 800 pt page whose drawing is recorded. */
function standInPage() {
  return {
    getViewport: ({ scale }: { scale: number }) => ({ width: 600 * scale, height: 800 * scale }),
    render: vi.fn(() => ({ promise: Promise.resolve() })),
    cleanup: vi.fn(),
  };
}

/** Canvases that draw nothing and give a PNG (jsdom has no canvas); the ones made, and what was filled. */
function standInCanvas(blob: (type: string) => Blob | null = (type) => new Blob(['png'], { type })) {
  const canvases: HTMLCanvasElement[] = [];
  const fills: string[] = [];
  vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockImplementation(function (this: HTMLCanvasElement) {
    canvases.push(this);
    const ctx = { fillStyle: '', fillRect: () => fills.push(ctx.fillStyle) };
    return ctx as unknown as CanvasRenderingContext2D;
  } as never);
  vi.spyOn(HTMLCanvasElement.prototype, 'toBlob').mockImplementation(function (this: HTMLCanvasElement, cb: BlobCallback, type?: string) {
    cb(blob(type ?? ''));
  });
  return { canvases, fills };
}

describe('drawBox: one box of an open page (Marknest)', () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('draws only the box, at 3×, on white, as PNG with the note’s width; the canvas is emptied, the page left to its owner', async () => {
    const { canvases, fills } = standInCanvas();
    const page = standInPage();
    const drawn = await drawBox(page as unknown as PDFPageProxy, { x: 0.25, y: 0.5, w: 0.5, h: 0.1 });
    expect(drawn?.blob.type).toBe('image/png');
    expect(drawn?.width).toBe(500);
    expect(fills).toEqual(['#ffffff']);
    const params = (page.render.mock.calls[0] as unknown as [{ viewport: { width: number }; transform: number[] }])[0];
    expect(params.viewport.width).toBe(1800);
    expect(params.transform).toEqual([1, 0, 0, 1, -450, -1200]);
    expect(canvases).toHaveLength(1);
    expect([canvases[0]!.width, canvases[0]!.height]).toEqual([0, 0]);
    expect(page.cleanup).not.toHaveBeenCalled();
  });

  it('nothing when the canvas gives no PNG or no context, or the page has no size', async () => {
    standInCanvas(() => null);
    expect(await drawBox(standInPage() as unknown as PDFPageProxy, { x: 0, y: 0, w: 0.5, h: 0.5 })).toBeNull();
    vi.restoreAllMocks();
    standInCanvas((type) => new Blob(['x'], { type: type === 'image/png' ? 'image/jpeg' : type }));
    expect(await drawBox(standInPage() as unknown as PDFPageProxy, { x: 0, y: 0, w: 0.5, h: 0.5 })).toBeNull();
    vi.restoreAllMocks();
    vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue(null);
    expect(await drawBox(standInPage() as unknown as PDFPageProxy, { x: 0, y: 0, w: 0.5, h: 0.5 })).toBeNull();
    const flat = { ...standInPage(), getViewport: () => ({ width: 0, height: 0 }) };
    expect(await drawBox(flat as unknown as PDFPageProxy, { x: 0, y: 0, w: 0.5, h: 0.5 })).toBeNull();
  });

  it('renderBoxes draws each box from a PDF of its own, skips a page the PDF hasn’t, cleans up every page and the document', async () => {
    standInCanvas();
    const page = standInPage();
    const destroy = vi.fn(async () => {});
    const getDocument = vi.fn(() => ({ promise: Promise.resolve({ numPages: 2, getPage: async () => page }), destroy }));
    const lib = { getDocument } as unknown as PdfjsLib;
    const out = await renderBoxes(lib, { verbosity: 0 }, new ArrayBuffer(8), [
      { id: 'a', page: 2, box: { x: 0, y: 0, w: 0.5, h: 0.1 } },
      { id: 'b', page: 3, box: { x: 0, y: 0, w: 0.5, h: 0.1 } },
    ]);
    expect([...out.keys()]).toEqual(['a']);
    expect(out.get('a')?.width).toBe(500);
    expect(new TextDecoder().decode(out.get('a')!.bytes)).toBe('png');
    expect(getDocument).toHaveBeenCalledWith(expect.objectContaining({ verbosity: 0 }));
    expect(page.cleanup).toHaveBeenCalledTimes(1);
    expect(destroy).toHaveBeenCalled();
  });
});
