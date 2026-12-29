// Adapted from Readside (https://github.com/bilskyi/obsidian-readside), as changed in a personal fork
// at commit 51f9634: obsidian/test/obsidian-mock.ts (MemoryAdapter).
// Copyright (c) 2026 bilskyi. MIT License; see LICENSE.
// Changed for Marknest: only the adapter, in a file of its own; a text write sets the file's time too, as on disk.

export type Op = 'exists' | 'read' | 'readBinary' | 'write' | 'writeBinary' | 'remove' | 'rename' | 'mkdir' | 'list' | 'copy' | 'rmdir';
interface Failure {
  op: Op;
  match: (path: string) => boolean;
  times: number;
  error: unknown;
}

const dirOf = (path: string) => (path.includes('/') ? path.slice(0, path.lastIndexOf('/')) : '');
const toBuffer = (s: string): ArrayBuffer => {
  const out = new Uint8Array(s.length);
  for (let i = 0; i < s.length; i++) out[i] = s.charCodeAt(i) & 0xff;
  return out.buffer;
};

/** In-memory DataAdapter keyed by vault path. Writes need the parent folder, like the real one. */
export class MemoryAdapter {
  files = new Map<string, string | ArrayBuffer>();
  folders = new Set<string>();
  /** `"<op> <path>"` for every call, in order. */
  calls: string[] = [];
  private failures: Failure[] = [];

  getName(): string {
    return 'memory';
  }
  /** The next `times` calls of `op` on a matching path reject with `error`. */
  failOn(op: Op, match: string | RegExp | ((p: string) => boolean) = () => true, times = 1, error: unknown = new Error(`${op} failed`)): void {
    const m = typeof match === 'string' ? (p: string) => p === match : match instanceof RegExp ? (p: string) => match.test(p) : match;
    this.failures.push({ op, match: m, times, error });
  }
  private hit(op: Op, path: string): void {
    this.calls.push(`${op} ${path}`);
    const f = this.failures.find((x) => x.op === op && x.times > 0 && x.match(path));
    if (f) {
      f.times--;
      throw f.error;
    }
  }
  private needParent(path: string): void {
    const dir = dirOf(path);
    if (dir && !this.folders.has(dir)) throw new Error(`ENOENT: no folder ${dir}`);
  }
  async exists(path: string): Promise<boolean> {
    this.hit('exists', path);
    return this.files.has(path) || this.folders.has(path);
  }
  async stat(path: string) {
    const v = this.files.get(path);
    if (v !== undefined) return { type: 'file', ctime: 0, mtime: this.mtimes.get(path) ?? 0, size: typeof v === 'string' ? v.length : v.byteLength };
    return this.folders.has(path) ? { type: 'folder', ctime: 0, mtime: 0, size: 0 } : null;
  }
  async list(path: string): Promise<{ files: string[]; folders: string[] }> {
    this.hit('list', path);
    const direct = (p: string) => p.startsWith(`${path}/`) && !p.slice(path.length + 1).includes('/');
    return { files: [...this.files.keys()].filter(direct).sort(), folders: [...this.folders].filter(direct).sort() };
  }
  async read(path: string): Promise<string> {
    this.hit('read', path);
    const v = this.files.get(path);
    if (v === undefined) throw new Error(`ENOENT: ${path}`);
    return typeof v === 'string' ? v : new TextDecoder().decode(v);
  }
  async readBinary(path: string): Promise<ArrayBuffer> {
    this.hit('readBinary', path);
    const v = this.files.get(path);
    if (v === undefined) throw new Error(`ENOENT: ${path}`);
    return typeof v === 'string' ? toBuffer(v) : v.slice(0);
  }
  async write(path: string, data: string): Promise<void> {
    this.hit('write', path);
    this.needParent(path);
    this.files.set(path, data);
    this.mtimes.set(path, Date.now());
  }
  async writeBinary(path: string, data: ArrayBuffer): Promise<void> {
    this.hit('writeBinary', path);
    this.needParent(path);
    this.files.set(path, data.slice(0));
    this.mtimes.set(path, Date.now());
    this.versions.set(path, (this.versions.get(path) ?? 0) + 1);
  }
  async remove(path: string): Promise<void> {
    this.hit('remove', path);
    if (!this.files.delete(path)) throw new Error(`ENOENT: ${path}`);
  }
  async rename(path: string, newPath: string): Promise<void> {
    this.hit('rename', path);
    if (this.files.has(newPath) || this.folders.has(newPath)) throw new Error('Destination file already exists!');
    if (this.folders.has(path)) {
      // A folder moves with everything in it, like fs.rename.
      this.needParent(newPath);
      const moved = (p: string) => (p === path ? newPath : p.startsWith(`${path}/`) ? newPath + p.slice(path.length) : null);
      for (const f of [...this.folders]) {
        const to = moved(f);
        if (to !== null) {
          this.folders.delete(f);
          this.folders.add(to);
        }
      }
      for (const [f, v] of [...this.files]) {
        const to = moved(f);
        if (to !== null) {
          this.files.delete(f);
          this.files.set(to, v);
        }
      }
      return;
    }
    const v = this.files.get(path);
    if (v === undefined) throw new Error(`ENOENT: ${path}`);
    this.needParent(newPath);
    this.files.delete(path);
    this.files.set(newPath, v);
    if (this.mtimes.has(path)) this.mtimes.set(newPath, this.mtimes.get(path)!);
    this.mtimes.delete(path);
  }
  async copy(path: string, newPath: string): Promise<void> {
    this.hit('copy', path);
    const v = this.files.get(path);
    if (v === undefined) throw new Error(`ENOENT: ${path}`);
    if (this.files.has(newPath)) throw new Error('Destination file already exists!');
    this.files.set(newPath, v);
  }
  /** Like Obsidian's: an app:// URL for the file, with its modification counter as the query. */
  getResourcePath(path: string): string {
    return `app://local/${encodeURI(path)}?${this.versions.get(path) ?? 0}`;
  }
  private versions = new Map<string, number>();
  /** Modification times of binary files written through the adapter (others: 0, i.e. old). */
  mtimes = new Map<string, number>();
  /** Like Obsidian's: removes an empty folder, or with `recursive` everything in it. */
  async rmdir(path: string, recursive: boolean): Promise<void> {
    this.hit('rmdir', path);
    if (!this.folders.has(path)) throw new Error(`ENOENT: ${path}`);
    const inside = (p: string) => p.startsWith(`${path}/`);
    if (!recursive && ([...this.files.keys()].some(inside) || [...this.folders].some(inside))) throw new Error(`ENOTEMPTY: ${path}`);
    for (const f of [...this.files.keys()]) if (inside(f)) this.files.delete(f);
    for (const f of [...this.folders]) if (inside(f)) this.folders.delete(f);
    this.folders.delete(path);
  }
  async mkdir(path: string): Promise<void> {
    this.hit('mkdir', path);
    let p = '';
    for (const part of path.split('/')) {
      p = p ? `${p}/${part}` : part;
      this.folders.add(p);
    }
  }
}

