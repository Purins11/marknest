// A picture to the clipboard: the book reader's Copy image, on a PDF box.

/** Whether this app can put a picture on the clipboard at all (Obsidian on a computer can; a phone may not). */
export const canCopyImage = (): boolean => typeof ClipboardItem !== 'undefined' && typeof navigator.clipboard?.write === 'function';

/**
 * Puts a PNG on the clipboard. The write starts at once, while the tap or click that asked for it still counts
 * (a browser refuses a write that comes later), and the picture follows when it is drawn. Rejects when the
 * picture can't be drawn or the clipboard refuses it.
 */
export async function copyImage(picture: Promise<Blob | null>): Promise<void> {
  const png = picture.then((blob) => {
    if (!blob) throw new Error('the picture could not be drawn');
    return blob;
  });
  // Its failure is the write's (or is thrown below): never an unhandled rejection besides.
  png.catch(() => {});
  if (!canCopyImage()) throw new Error('this app cannot copy pictures');
  let item: ClipboardItem;
  try {
    item = new ClipboardItem({ 'image/png': png });
  } catch {
    // An older ClipboardItem that takes no promise: the drawn picture itself.
    item = new ClipboardItem({ 'image/png': await png });
  }
  await navigator.clipboard.write([item]);
}
