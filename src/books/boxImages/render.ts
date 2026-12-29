// Adapted from Readside (https://github.com/bilskyi/obsidian-readside), as changed in a personal fork
// at commit 51f9634: obsidian/src/boxImages/render.ts.
// Copyright (c) 2026 bilskyi. MIT License; see LICENSE.
// Changed for Marknest: import paths, the log names, one box's drawing split out (drawBox), so the reader copies a box from the PDF it has open,
// and a picture's note width read from its pixels (pictureWidth), the same on every device; elements are made with createEl and createDiv.
import type { PDFPageProxy } from 'pdfjs-dist';
import type { PdfBox } from '../model/types';
import type { PdfDocOptions, PdfjsLib } from '../renderers/pdf/pdfjsProvider';

/** Drawn at 3× the page's own size (216 dpi), whatever the reader's zoom: crisp on any screen a note is read on. */
export const BOX_IMAGE_SCALE = 3;
/** The longest side a picture gets: a page-sized box is drawn smaller rather than as a giant file. */
export const BOX_IMAGE_MAX_SIDE = 4096;
/** How wide a note shows it, in CSS px per PDF point: the page at 100% (96/72), a quarter larger to read. */
export const BOX_NOTE_PX_PER_PT = (96 / 72) * 1.25;
export const BOX_IMAGE_TYPE = 'image/png';

export interface BoxCrop {
  id: string;
  page: number;
  box: PdfBox;
}

export interface BoxPicture {
  bytes: ArrayBuffer;
  /** How wide the note shows it (CSS px). */
  width: number;
}

/** The drawing scale and pixel size of `box` on a page `natural` points big (the page at scale 1). */
export function cropSize(natural: { width: number; height: number }, box: PdfBox): { scale: number; width: number; height: number } {
  const w = box.w * natural.width;
  const h = box.h * natural.height;
  const scale = Math.min(BOX_IMAGE_SCALE, BOX_IMAGE_MAX_SIDE / Math.max(w, 1e-6), BOX_IMAGE_MAX_SIDE / Math.max(h, 1e-6));
  return { scale, width: Math.max(1, Math.round(w * scale)), height: Math.max(1, Math.round(h * scale)) };
}

/** The note's display width for a box `natural` points wide. */
export const noteWidth = (natural: { width: number }, box: PdfBox): number => Math.max(1, Math.round(box.w * natural.width * BOX_NOTE_PX_PER_PT));

/**
 * The note's display width of a picture, from the PNG's own pixel width (its header), or null for bytes that are not
 * a PNG. A picture drawn at BOX_IMAGE_SCALE gives noteWidth to within a pixel; one capped at BOX_IMAGE_MAX_SIDE gives
 * less, still wider than any note. Every device reads the same file, so every device writes the same width.
 */
export function pictureWidth(png: ArrayBuffer): number | null {
  const b = new Uint8Array(png);
  const signature = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a];
  if (b.length < 24 || signature.some((v, i) => b[i] !== v)) return null;
  // The first chunk is IHDR: its width is the 4 bytes after the chunk's length and type.
  if (String.fromCharCode(b[12], b[13], b[14], b[15]) !== 'IHDR') return null;
  const pixels = new DataView(png).getUint32(16);
  return pixels > 0 ? Math.max(1, Math.round((pixels / BOX_IMAGE_SCALE) * BOX_NOTE_PX_PER_PT)) : null;
}

const toBlob = (canvas: HTMLCanvasElement) => new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, BOX_IMAGE_TYPE));

/**
 * A box drawn straight from the PDF (never from the screen, so no outline, colour or highlight of
 * Readside's is in it) on white paper, as PNG, with the width a note shows it at; null if it can't be
 * drawn. The canvas is emptied before it returns; the page stays the caller's (an open reader's, or
 * renderBoxes' own).
 */
export async function drawBox(page: PDFPageProxy, box: PdfBox): Promise<{ blob: Blob; width: number } | null> {
  const natural = page.getViewport({ scale: 1 });
  if (!(natural.width > 0) || !(natural.height > 0)) return null;
  const { scale, width, height } = cropSize(natural, box);
  const viewport = page.getViewport({ scale });
  const canvas = createEl('canvas');
  try {
    canvas.width = width;
    canvas.height = height;
    const ctx = canvas.getContext('2d');
    if (!ctx) return null;
    ctx.fillStyle = '#ffffff';
    ctx.fillRect(0, 0, width, height);
    // The whole page at `scale`, shifted so the box's top-left corner is the canvas's: only the box lands.
    const transform = [1, 0, 0, 1, -box.x * viewport.width, -box.y * viewport.height];
    await page.render({ canvas, canvasContext: ctx, viewport, transform }).promise;
    const blob = await toBlob(canvas);
    return blob && blob.type === BOX_IMAGE_TYPE ? { blob, width: noteWidth(natural, box) } : null;
  } finally {
    canvas.width = 0;
    canvas.height = 0;
  }
}

/**
 * Each box drawn (drawBox) from a PDF of its own. A box that can't be drawn is left out. The document is
 * destroyed before it returns.
 */
export async function renderBoxes(lib: PdfjsLib, options: PdfDocOptions, pdf: ArrayBuffer, crops: readonly BoxCrop[]): Promise<Map<string, BoxPicture>> {
  const out = new Map<string, BoxPicture>();
  if (crops.length === 0) return out;
  const task = lib.getDocument({ ...options, data: new Uint8Array(pdf) });
  try {
    const doc = await task.promise;
    for (const crop of crops) {
      if (crop.page < 1 || crop.page > doc.numPages) continue;
      const page = await doc.getPage(crop.page);
      try {
        const drawn = await drawBox(page, crop.box);
        if (drawn) out.set(crop.id, { bytes: await drawn.blob.arrayBuffer(), width: drawn.width });
      } catch (e) {
        console.warn(`marknest: could not draw box ${crop.id}`, e);
      } finally {
        page.cleanup();
      }
    }
  } catch (e) {
    console.warn('marknest: could not open the PDF to draw its boxes', e);
  } finally {
    await Promise.resolve()
      .then(() => task.destroy())
      .catch(() => {});
  }
  return out;
}
