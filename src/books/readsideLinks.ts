// Readside's links in notes (`obsidian://readside?file=…&loc=…`, and `obsidian://margin?…` from before its rename) name
// books and places as Marknest's own links do, and the import keeps the books' ids. So once Readside is off, Marknest
// opens them: they keep working after the switch, with no note rewritten.
// Marknest's own. It takes the links only while Readside is not on, and only a name no plugin has taken. Obsidian's
// link registry (app.workspace.protocolHandler, not in the API) refuses a second handler for a name, so while
// Marknest has Readside's, a Readside turned on later would fail to start: Marknest lets go of the name the moment
// anyone else registers it. Stopping, Marknest takes away only its own handlers (Obsidian removes a handler only
// when it is the one given).
import type { ObsidianProtocolData } from 'obsidian';

/** The link names Readside registers: its own, and Margin's from before the rename. */
export const READSIDE_ACTIONS: readonly string[] = ['readside', 'margin'];

type Handler = (params: ObsidianProtocolData) => unknown;

/** Obsidian's link registry, as Obsidian 1.16 has it: `register` throws for a name already taken. */
export interface LinkRegistry {
  handlers: Map<string, Handler>;
  register(action: string, handler: Handler): void;
  unregister(action: string, handler?: Handler): void;
}

export interface ReadsideLinksDeps {
  /** The registry, or null when this Obsidian has none of the shape Marknest knows (then nothing is taken). */
  registry(): LinkRegistry | null;
  /** True while Readside is on, or when it can't be told. */
  readsideOn(): boolean;
  /** Opens a link's place in Marknest's reader. */
  open(params: ObsidianProtocolData): void;
}

export class ReadsideLinks {
  private readonly held = new Set<string>();
  private registry: LinkRegistry | null = null;
  private original: LinkRegistry['register'] | null = null;
  private wrapper: LinkRegistry['register'] | null = null;
  private readonly handler: Handler = (params) => this.deps.open(params);

  constructor(private readonly deps: ReadsideLinksDeps) {}

  /** The names Marknest has now (tests). */
  get names(): string[] {
    return [...this.held];
  }

  /** Takes Readside's link names, when Readside is off and nobody has them (once every plugin has loaded). */
  claim(): void {
    if (this.held.size > 0 || this.deps.readsideOn()) return;
    const registry = this.deps.registry();
    if (!registry) return;
    for (const action of READSIDE_ACTIONS) {
      if (registry.handlers.has(action)) continue;
      try {
        registry.register(action, this.handler);
        this.held.add(action);
      } catch (e) {
        console.warn(`marknest: could not take the ${action} links`, e);
      }
    }
    if (this.held.size === 0) return;
    this.registry = registry;
    // Someone else (Readside, turned on) registering a name Marknest has: Marknest lets go of it first.
    const original = registry.register;
    const wrapper: LinkRegistry['register'] = (action, handler) => {
      if (handler !== this.handler && this.held.has(action)) this.letGo(action);
      return original.call(registry, action, handler);
    };
    this.original = original;
    this.wrapper = wrapper;
    registry.register = wrapper;
  }

  /** Gives every name back (Marknest stops). */
  release(): void {
    for (const action of [...this.held]) this.letGo(action);
  }

  private letGo(action: string): void {
    const registry = this.registry;
    this.held.delete(action);
    registry?.unregister(action, this.handler);
    if (this.held.size > 0 || !registry) return;
    // Nothing held: the registry's own register again, unless another plugin has wrapped it since.
    if (registry.register === this.wrapper && this.original) registry.register = this.original;
    this.registry = null;
    this.original = null;
    this.wrapper = null;
  }
}
