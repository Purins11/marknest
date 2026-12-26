import { MarkdownView, Notice, Plugin, TFile, type WorkspaceLeaf } from 'obsidian';
import { ReadingSession } from './reader/session';
import { mayNeedRepair } from './store/format';
import { NoteStore } from './store/noteStore';

/**
 * Marknest: Readside-style highlights in ordinary Markdown notes, kept in a block at the end of each note.
 * Stage 1: the block (written, read, merged), and highlighting in the reading view: five colours, copy,
 * delete with undo.
 */
export default class MarknestPlugin extends Plugin {
  store!: NoteStore;
  private sessions = new Map<WorkspaceLeaf, ReadingSession>();

  async onload(): Promise<void> {
    const fileAt = (path: string): TFile => {
      const f = this.app.vault.getAbstractFileByPath(path);
      if (!(f instanceof TFile)) throw new Error(`${path} isn't in the vault`);
      return f;
    };
    this.store = new NoteStore({
      read: (path) => this.app.vault.read(fileAt(path)),
      process: async (path, fn) => {
        await this.app.vault.process(fileAt(path), fn);
      },
      notice: (m) => new Notice(m, 8000),
      now: () => new Date(),
    });

    this.app.workspace.onLayoutReady(() => this.syncViews());
    this.registerEvent(this.app.workspace.on('layout-change', () => this.syncViews()));
    this.registerEvent(this.app.workspace.on('file-open', () => this.syncViews()));
    this.registerEvent(this.app.workspace.on('active-leaf-change', () => this.syncViews()));
    // A reading view that renders (a note opened, a mode switched, a section scrolled into view): repaint.
    this.registerMarkdownPostProcessor((_el, ctx) => {
      for (const s of this.sessions.values()) if (s.boundPath === ctx.sourcePath) s.schedule();
      if (![...this.sessions.values()].some((s) => s.boundPath === ctx.sourcePath)) queueMicrotask(() => this.syncViews());
    });

    this.registerEvent(
      this.app.vault.on('modify', (f) => {
        if (!(f instanceof TFile) || f.extension !== 'md') return;
        if (this.isWatched(f.path)) void this.store.reload(f.path);
        // git (a pull, a merge) left conflict markers in a note's block: repaired at once, open or not.
        else void this.app.vault.cachedRead(f).then((t) => (mayNeedRepair(t) ? this.store.repair(f.path) : false));
      }),
    );
    // A merge or rebase stopped while Obsidian was closed (on the phone, say): look through the notes once.
    this.app.workspace.onLayoutReady(async () => {
      const git = ['.git/MERGE_HEAD', '.git/rebase-merge', '.git/rebase-apply'];
      const stopped = await Promise.all(git.map((p) => this.app.vault.adapter.exists(p).catch(() => false)));
      if (stopped.some(Boolean)) void this.repairAll(false);
    });
    this.addCommand({
      id: 'repair-git-conflicts',
      name: 'Repair git conflicts in highlights',
      callback: () => void this.repairAll(true),
    });
    this.registerEvent(
      this.app.vault.on('rename', (f, oldPath) => {
        if (!(f instanceof TFile)) return;
        this.store.rename(oldPath, f.path);
        this.syncViews();
      }),
    );
  }

  onunload(): void {
    for (const s of this.sessions.values()) s.destroy();
    this.sessions.clear();
    void this.store.flushAll();
  }

  /** Repairs every note whose block git left with conflict markers; `report`: says how many. */
  private async repairAll(report: boolean): Promise<void> {
    let repaired = 0;
    const files = this.app.vault.getMarkdownFiles();
    for (let i = 0; i < files.length; i++) {
      const f = files[i];
      try {
        if (mayNeedRepair(await this.app.vault.cachedRead(f)) && (await this.store.repair(f.path))) repaired++;
      } catch {
        // A note that can't be read is left as it is.
      }
      // Let the app breathe between batches (a phone with a large vault).
      if (i % 50 === 49) await new Promise((r) => setTimeout(r, 0));
    }
    if (report || repaired) new Notice(repaired ? `Marknest repaired ${repaired} note${repaired === 1 ? '' : 's'} left with git conflicts in their highlights.` : 'Marknest found no git conflicts in highlights.');
  }

  private isWatched(path: string): boolean {
    for (const s of this.sessions.values()) if (s.boundPath === path) return true;
    return false;
  }

  /** One session per Markdown leaf, bound to the note it shows. */
  private syncViews(): void {
    const live = new Set<WorkspaceLeaf>();
    for (const leaf of this.app.workspace.getLeavesOfType('markdown')) {
      const view = leaf.view;
      if (!(view instanceof MarkdownView)) continue;
      const readingEl = view.previewMode?.containerEl;
      if (!readingEl) continue;
      live.add(leaf);
      let s = this.sessions.get(leaf);
      if (s && (s.rootEl !== readingEl || !s.rootEl.isConnected)) {
        s.destroy();
        s = undefined;
      }
      if (!s) {
        s = new ReadingSession(this.store, { readingEl, uiParent: view.containerEl, sections: () => renderedSections(view) });
        this.sessions.set(leaf, s);
      }
      const path = view.file?.extension === 'md' ? view.file.path : null;
      s.bind(path);
      s.schedule();
    }
    for (const [leaf, s] of this.sessions) {
      if (!live.has(leaf)) {
        s.destroy();
        this.sessions.delete(leaf);
      }
    }
  }
}

/**
 * The note's rendered sections, also those Obsidian keeps out of the page in a long note. Not in Obsidian's
 * published API (MarkdownPreviewView.renderer.sections): when it is missing, the page's sections are used.
 */
function renderedSections(view: MarkdownView): Element[] | null {
  const sections = (view.previewMode as unknown as { renderer?: { sections?: { el?: unknown; rendered?: unknown }[] } }).renderer?.sections;
  if (!Array.isArray(sections) || sections.length === 0) return null;
  const els = sections.map((s) => s.el);
  // Duck-typed: a section of a note in a pop-out window is an Element of that window, not of this one.
  return els.every((el): el is Element => typeof (el as Element | null)?.matches === 'function') ? els : null;
}
