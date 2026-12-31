import { ItemView, MarkdownRenderer, type App, type WorkspaceLeaf } from 'obsidian';
import { useEffect, useMemo, useReducer, useSyncExternalStore } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { VIEW } from '../names';
import type { ReadingSession } from '../reader/session';
import type { NoteStore } from '../store/noteStore';
import { asHighlight, asThought, type Highlight, type Thought } from '../store/types';
import { deleteHighlight, deleteThought, discardIfEmpty } from './drafts';
import type { NotebookHub } from './hub';
import { notebookGroups } from './model';
import { NotebookPanel, type NotebookActions } from './NotebookPanel';

export const NOTEBOOK_VIEW = VIEW.notebook;

/** What the notebook needs from the plugin. */
export interface NotebookDeps {
  app: App;
  store: NoteStore;
  hub: NotebookHub;
  phone: boolean;
  /** Settings → Show dates. */
  showDates: () => boolean;
  /** The reading view showing this note, if one is open. */
  session(path: string): ReadingSession | null;
  /** Goes to a highlight or thought in the note's reading view (on a phone, back to the text first). */
  navigate(path: string, id: string): void;
  /** A general thought when no reading view shows the note. */
  addGeneral(path: string): void;
  /** A phone: closes the notebook, back to the text. */
  back(): void;
  /** Esc in an editor: the keyboard back to the note. */
  toText(path: string): void;
}

/** The notebook beside the note (the right sidebar; on a phone, its drawer, the header's button away). */
export class NotebookView extends ItemView {
  private root: Root | null = null;

  constructor(
    leaf: WorkspaceLeaf,
    private deps: NotebookDeps,
  ) {
    super(leaf);
  }

  getViewType(): string {
    return NOTEBOOK_VIEW;
  }

  getDisplayText(): string {
    return 'Marknest';
  }

  getIcon(): string {
    return 'notebook-pen';
  }

  async onOpen(): Promise<void> {
    this.contentEl.empty();
    this.contentEl.addClass('mn-notebook-view', 'mn-ui');
    this.root = createRoot(this.contentEl);
    this.root.render(<Connected deps={this.deps} view={this} />);
  }

  async onClose(): Promise<void> {
    this.root?.unmount();
    this.root = null;
  }
}

function Connected({ deps, view }: { deps: NotebookDeps; view: NotebookView }) {
  const { store, hub } = deps;
  const state = useSyncExternalStore(hub.subscribe, hub.get);
  const path = state.path;
  const [, refresh] = useReducer((x: number) => x + 1, 0);

  useEffect(() => {
    if (!path) return;
    const off = store.subscribe(path, refresh);
    void store.load(path).then(refresh, refresh);
    return off;
  }, [store, path]);

  const session = path ? deps.session(path) : null;
  useEffect(() => (session ? session.subscribePlaces(refresh) : undefined), [session]);

  // Leaving a note: its empty new thoughts go quietly (no undo for a note no longer shown).
  useEffect(
    () => () => {
      if (!path) return;
      for (const [id, d] of hub.drafts) {
        if (d.path !== path) continue;
        hub.drafts.delete(id);
        discardIfEmpty(store, path, d);
      }
    },
    [hub, store, path],
  );

  const records = path ? store.records(path) : [];
  const highlights = records.map(asHighlight).filter((h): h is Highlight => h !== null);
  const thoughts = records.map(asThought).filter((t): t is Thought => t !== null);
  const places = session?.places() ?? null;
  const groups = notebookGroups({ highlights, thoughts, place: places?.place ?? null, sections: places?.sections ?? [] });
  const title = path ? (path.split('/').pop() ?? path).replace(/\.md$/i, '') : null;

  const actions = useMemo((): NotebookActions | null => {
    if (!path) return null;
    const latest = (id: string) => store.records(path).map(asThought).find((x): x is Thought => x?.id === id) ?? null;
    return {
      navigate: (id) => deps.navigate(path, id),
      setBody: (t, body) => {
        const cur = latest(t.id);
        if (cur && cur.body !== body) store.put(path, { ...cur, body, updatedAt: new Date().toISOString() });
      },
      done: (t) => {
        const d = hub.drafts.get(t.id);
        if (!d) return null;
        hub.drafts.delete(t.id);
        return discardIfEmpty(store, path, d);
      },
      deleteThought: (t) => deleteThought(store, path, latest(t.id) ?? t),
      deleteHighlight: (h) => deleteHighlight(store, path, h),
      addHere: session ? () => session.addThoughtHere() : undefined,
      addGeneral: () => (session ? session.addGeneralThought() : deps.addGeneral(path)),
      back: deps.phone ? deps.back : undefined,
      escape: () => deps.toText(path),
      renderMarkdown: (el, md) => {
        void MarkdownRenderer.render(deps.app, md, el, path, view);
      },
    };
  }, [deps, hub, store, path, session, view]);

  return (
    <NotebookPanel
      title={title}
      groups={groups}
      placesKnown={places !== null}
      focusId={state.focusId}
      focusSeq={state.focusSeq}
      fresh={hub.fresh}
      drafts={new Set(hub.drafts.keys())}
      phone={deps.phone}
      dates={deps.showDates()}
      actions={actions ?? NO_ACTIONS}
    />
  );
}

const NO_ACTIONS: NotebookActions = {
  navigate: () => {},
  setBody: () => {},
  done: () => null,
  deleteThought: () => () => {},
  deleteHighlight: () => () => {},
  addGeneral: () => {},
  renderMarkdown: () => {},
};
