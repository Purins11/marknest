import { execFileSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';

/**
 * A release is the git tag, the GitHub release of the same name, and main.js, manifest.json and styles.css
 * attached to it. Obsidian and BRAT need the tag and manifest.json to say the same version, with no "v".
 */
const VERSION = /^\d+\.\d+\.\d+(?:-[0-9A-Za-z-]+(?:\.[0-9A-Za-z-]+)*)?$/;
const APP_VERSION = /^\d+\.\d+\.\d+$/;

const json = (file: string) => JSON.parse(readFileSync(file, 'utf8'));
const pkg = json('package.json');
const lock = json('package-lock.json');
const manifest = json('manifest.json');
const versions: Record<string, string> = json('versions.json');

describe('the version', () => {
  it('is one version everywhere, written with no "v"', () => {
    expect(manifest.version).toMatch(VERSION);
    expect(pkg.version).toBe(manifest.version);
    expect(lock.version).toBe(manifest.version);
    expect(lock.packages[''].version).toBe(manifest.version);
  });

  it('is in versions.json, with the Obsidian version it needs', () => {
    expect(manifest.minAppVersion).toMatch(APP_VERSION);
    expect(versions[manifest.version]).toBe(manifest.minAppVersion);
    for (const [v, app] of Object.entries(versions)) {
      expect(v).toMatch(VERSION);
      expect(app).toMatch(APP_VERSION);
    }
  });

  it('is changed by `npm version`, which makes no commit and no tag', () => {
    expect(pkg.scripts.version).toBe('node scripts/version-bump.mjs');
    expect(readFileSync('.npmrc', 'utf8')).toMatch(/^git-tag-version=false$/m);
  });
});

describe('scripts/version-bump.mjs', () => {
  const script = join(process.cwd(), 'scripts', 'version-bump.mjs');
  let dir = '';
  afterEach(() => {
    if (dir) rmSync(dir, { recursive: true, force: true });
    dir = '';
  });

  /** A copy of the release files in a folder of its own, with package.json at `version`. */
  function folder(version: string, older: Record<string, string> = { '0.1.0-beta.1': '1.15.0' }): string {
    dir = mkdtempSync(join(tmpdir(), 'mn-bump-'));
    writeFileSync(join(dir, 'package.json'), JSON.stringify({ ...pkg, version }, null, 2));
    writeFileSync(join(dir, 'manifest.json'), JSON.stringify({ ...manifest, version: '0.1.0-beta.1' }, null, 2));
    writeFileSync(join(dir, 'versions.json'), JSON.stringify(older, null, 2));
    return dir;
  }
  const run = (cwd: string) => execFileSync(process.execPath, [script], { cwd, stdio: 'pipe' });

  it('puts the new version in manifest.json and adds it to versions.json', () => {
    const d = folder('0.1.0-beta.2');
    run(d);
    const m = JSON.parse(readFileSync(join(d, 'manifest.json'), 'utf8'));
    expect(m).toEqual({ ...manifest, version: '0.1.0-beta.2' });
    expect(JSON.parse(readFileSync(join(d, 'versions.json'), 'utf8'))).toEqual({
      '0.1.0-beta.1': '1.15.0',
      '0.1.0-beta.2': manifest.minAppVersion,
    });
    expect(readFileSync(join(d, 'manifest.json'), 'utf8').endsWith('}\n')).toBe(true);
  });

  it('stops, changing nothing, on a version with a "v" or one that is not a version', () => {
    for (const bad of ['v0.1.1', '0.1', 'latest']) {
      const d = folder(bad);
      expect(() => run(d)).toThrow();
      expect(JSON.parse(readFileSync(join(d, 'manifest.json'), 'utf8')).version).toBe('0.1.0-beta.1');
      expect(JSON.parse(readFileSync(join(d, 'versions.json'), 'utf8'))).toEqual({ '0.1.0-beta.1': '1.15.0' });
      rmSync(d, { recursive: true, force: true });
    }
  });
});
