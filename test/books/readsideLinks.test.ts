// Readside's links opened by Marknest while Readside is off (src/books/readsideLinks.ts), against a registry that
// behaves as Obsidian 1.16's does: a second handler for a name throws, and unregister removes only the handler given.
import { describe, expect, it, vi } from 'vitest';
import { ReadsideLinks, type LinkRegistry } from '../../src/books/readsideLinks';

type Handler = (params: Record<string, string>) => unknown;

function obsidianRegistry(): LinkRegistry {
  const r = {
    handlers: new Map<string, Handler>(),
    register(action: string, handler: Handler) {
      if (r.handlers.has(action)) throw new Error(`Action "${action}" is already registered as a handler.`);
      r.handlers.set(action, handler);
    },
    unregister(action: string, handler?: Handler) {
      if (!handler || r.handlers.get(action) === handler) r.handlers.delete(action);
    },
  };
  return r as unknown as LinkRegistry;
}

function setup(readsideOn = false, registry: LinkRegistry | null = obsidianRegistry()) {
  const open = vi.fn();
  const links = new ReadsideLinks({ registry: () => registry, readsideOn: () => readsideOn, open });
  return { links, open, registry: registry! };
}

describe('Readside’s links', () => {
  it('Readside off: Marknest opens obsidian://readside and obsidian://margin links', () => {
    const { links, open, registry } = setup();
    links.claim();
    expect(links.names).toEqual(['readside', 'margin']);
    const params = { action: 'readside', file: 'Books/A.pdf', loc: '{}' };
    registry.handlers.get('readside')!(params as never);
    expect(open).toHaveBeenCalledWith(params);
  });

  it('Readside on, or its names taken, or no registry Marknest knows: nothing is taken', () => {
    const on = setup(true);
    on.links.claim();
    expect(on.links.names).toEqual([]);
    expect(on.registry.handlers.size).toBe(0);

    const taken = setup();
    const readside = vi.fn();
    taken.registry.register('readside', readside);
    taken.links.claim();
    expect(taken.links.names).toEqual(['margin']);
    expect(taken.registry.handlers.get('readside')).toBe(readside);

    const none = setup(false, null);
    expect(() => none.links.claim()).not.toThrow();
    expect(none.links.names).toEqual([]);
  });

  it('Readside turned on later takes its names back: Marknest lets go instead of making it fail', () => {
    const { links, registry } = setup();
    links.claim();
    const readside = vi.fn();
    const readsideMargin = vi.fn();
    expect(() => registry.register('readside', readside)).not.toThrow();
    expect(() => registry.register('margin', readsideMargin)).not.toThrow();
    expect(registry.handlers.get('readside')).toBe(readside);
    expect(registry.handlers.get('margin')).toBe(readsideMargin);
    expect(links.names).toEqual([]);
    // Nothing held: the registry's own register is back, and still refuses a name taken twice.
    expect(() => registry.register('readside', vi.fn())).toThrow(/already registered/);
  });

  it('stopping takes away only Marknest’s own handlers, and gives the registry its register back', () => {
    const { links, registry } = setup();
    const original = registry.register;
    links.claim();
    expect(registry.register).not.toBe(original);
    links.release();
    expect(registry.handlers.size).toBe(0);
    expect(registry.register).toBe(original);
    // A name another plugin has kept is left alone.
    const again = setup();
    again.links.claim();
    const readside = vi.fn();
    again.registry.register('readside', readside);
    again.links.release();
    expect(again.registry.handlers.get('readside')).toBe(readside);
    expect(again.registry.handlers.has('margin')).toBe(false);
  });

  it('claims once: a second claim takes nothing twice', () => {
    const { links } = setup();
    links.claim();
    expect(() => links.claim()).not.toThrow();
    expect(links.names).toEqual(['readside', 'margin']);
  });
});
