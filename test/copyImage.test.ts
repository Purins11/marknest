import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { canCopyImage, copyImage } from '../src/lib/copyImage';

/** A clipboard that records what it is given, the way Chromium's does: the item's promise is awaited. */
class FakeClipboardItem {
  constructor(readonly items: Record<string, Blob | Promise<Blob>>) {}
}

describe('copyImage: Copy image on a PDF box', () => {
  const written: Blob[] = [];
  let write: ReturnType<typeof vi.fn>;
  beforeEach(() => {
    written.length = 0;
    write = vi.fn(async (items: FakeClipboardItem[]) => {
      for (const it of items) written.push(await it.items['image/png']!);
    });
    vi.stubGlobal('ClipboardItem', FakeClipboardItem);
    Object.defineProperty(navigator, 'clipboard', { configurable: true, value: { write, writeText: vi.fn() } });
  });
  afterEach(() => {
    vi.unstubAllGlobals();
    Reflect.deleteProperty(navigator, 'clipboard');
  });

  it('starts the write at once, in the same turn as the tap, and the picture follows', async () => {
    let draw!: (b: Blob) => void;
    const picture = new Promise<Blob | null>((resolve) => (draw = resolve));
    const copying = copyImage(picture);
    expect(write).toHaveBeenCalledTimes(1);
    const png = new Blob(['png'], { type: 'image/png' });
    draw(png);
    await copying;
    expect(written).toEqual([png]);
  });

  it('fails when the picture can’t be drawn, or the clipboard refuses it', async () => {
    await expect(copyImage(Promise.resolve(null))).rejects.toThrow('could not be drawn');
    write.mockRejectedValueOnce(new Error('NotAllowedError'));
    await expect(copyImage(Promise.resolve(new Blob(['png'], { type: 'image/png' })))).rejects.toThrow('NotAllowedError');
  });

  it('an app with no picture clipboard says so, and nothing is written', async () => {
    vi.unstubAllGlobals();
    expect(canCopyImage()).toBe(false);
    await expect(copyImage(Promise.resolve(new Blob(['png'])))).rejects.toThrow('cannot copy pictures');
    expect(write).not.toHaveBeenCalled();
  });

  it('an older ClipboardItem that takes no promise gets the drawn picture', async () => {
    class OldItem extends FakeClipboardItem {
      constructor(items: Record<string, Blob | Promise<Blob>>) {
        if (items['image/png'] instanceof Promise) throw new TypeError('no promises');
        super(items);
      }
    }
    vi.stubGlobal('ClipboardItem', OldItem);
    const png = new Blob(['png'], { type: 'image/png' });
    await copyImage(Promise.resolve(png));
    expect(written).toEqual([png]);
  });
});
