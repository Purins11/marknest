/**
 * A book's covers (Marknest): read from the backend, drawn, moved, resized, deleted and brought back. Without a
 * backend that keeps them (the desktop app), there are none and nothing can be drawn (`available` is false).
 */
import { useCallback, useEffect, useRef, useState } from 'react';
import { backend } from '../../../lib/backend';
import { byPlace } from '../../../lib/covers';
import type { Mask, PdfBox } from '../../../model/types';

const sorted = (xs: Mask[]) => [...xs].sort(byPlace);

export function useCovers(bookId: string, enabled: boolean) {
  const b = backend();
  const available = enabled && !!(b.listMasks && b.createMask && b.updateMask && b.deleteMask && b.restoreMask);
  const [covers, setCovers] = useState<Mask[]>([]);
  /** Bumped on every book change and on unmount; a read from an older generation is dropped. */
  const generation = useRef(0);

  useEffect(() => {
    const gen = ++generation.current;
    setCovers([]);
    if (!available) return;
    backend()
      .listMasks?.(bookId)
      .then((list) => {
        if (generation.current === gen) setCovers(sorted(list));
      })
      .catch((e) => console.warn('marknest: could not read the covers', e));
    return () => {
      generation.current++;
    };
  }, [bookId, available]);

  /** Reads them again (another device's changes were merged into the book). */
  const reload = useCallback(async () => {
    if (!available) return;
    const gen = generation.current;
    const list = (await backend().listMasks?.(bookId)) ?? [];
    if (generation.current === gen) setCovers(sorted(list));
  }, [bookId, available]);

  const put = (m: Mask) => setCovers((xs) => sorted([...xs.filter((x) => x.id !== m.id), m]));

  const create = useCallback(
    async (page: number, box: PdfBox) => {
      const m = await backend().createMask!({ bookId, page, box });
      put(m);
      return m;
    },
    [bookId],
  );
  const place = useCallback(async (id: string, box: PdfBox) => {
    const m = await backend().updateMask!(id, box);
    put(m);
    return m;
  }, []);
  const remove = useCallback(async (id: string) => {
    await backend().deleteMask!(id);
    setCovers((xs) => xs.filter((x) => x.id !== id));
  }, []);
  const restore = useCallback(
    async (m: Mask) => {
      const back = await backend().restoreMask!({ ...m, bookId });
      put(back);
      return back;
    },
    [bookId],
  );

  return { covers, available, create, place, remove, restore, reload };
}
