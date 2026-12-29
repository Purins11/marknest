import type { Draft } from '../reader/session';

export interface HubState {
  /** The note the notebook shows: the last Markdown note in focus. */
  path: string | null;
  /** An entry to bring into view (a new thought: its editor gets focus); `focusSeq` counts the requests. */
  focusId: string | null;
  focusSeq: number;
  /** Bumped when anything else the notebook shows changed (a reading view opened or closed). */
  version: number;
}

/** The notebook's state, shared by the plugin (reading views, commands) and the notebook view. */
export class NotebookHub {
  private state: HubState = { path: null, focusId: null, focusSeq: 0, version: 0 };
  private listeners = new Set<() => void>();
  /** New thoughts that remove themselves if left empty, by thought id. */
  readonly drafts = new Map<string, Draft & { path: string }>();
  /** Thoughts made moments ago: they pulse once in the notebook. */
  readonly fresh = new Set<string>();

  readonly subscribe = (fn: () => void): (() => void) => {
    this.listeners.add(fn);
    return () => this.listeners.delete(fn);
  };

  readonly get = (): HubState => this.state;

  private set(next: Partial<HubState>): void {
    this.state = { ...this.state, ...next };
    for (const fn of [...this.listeners]) fn();
  }

  showNote(path: string | null): void {
    if (path === this.state.path) return;
    this.set({ path, focusId: null });
  }

  focus(id: string | null): void {
    this.set({ focusId: id, focusSeq: this.state.focusSeq + 1 });
  }

  touch(): void {
    this.set({ version: this.state.version + 1 });
  }

  /** A thought just made: shown, focused, pulsing once; a draft until it is first left. */
  opened(path: string, draft: Draft): void {
    this.drafts.set(draft.thoughtId, { ...draft, path });
    this.fresh.add(draft.thoughtId);
    window.setTimeout(() => {
      this.fresh.delete(draft.thoughtId);
      this.touch();
    }, 1600);
    this.state = { ...this.state, path };
    this.focus(draft.thoughtId);
  }

  renamed(oldPath: string, path: string): void {
    for (const d of this.drafts.values()) if (d.path === oldPath) d.path = path;
    if (this.state.path === oldPath) this.set({ path });
  }
}
