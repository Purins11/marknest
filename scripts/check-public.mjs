// Run before every commit and push to this public repository: `npm run check-public`.
// Looks at every file git would take (tracked, and new files not ignored) and stops on anything that must
// not be public: keys and tokens, private keys, email addresses, home-folder paths, vault files and
// plugin data. Patterns that would name a person (their user name, vault names, email) are not written
// here, in a public file: put them in `.check-public.local` (one regular expression per line, ignored by
// git) and they are checked too.
import { execFileSync } from 'node:child_process';
import { existsSync, readFileSync } from 'node:fs';

const files = execFileSync('git', ['ls-files', '--cached', '--others', '--exclude-standard', '-z'], { encoding: 'utf8' })
  .split('\0')
  .filter(Boolean)
  .filter((f) => existsSync(f));

/** Files that must never be in the repository, whatever is in them. */
const FORBIDDEN_PATHS = [
  [/(^|\/)\.obsidian\//, 'an Obsidian vault folder'],
  [/(^|\/)data\.json$/, 'plugin data (settings, maybe keys)'],
  [/(^|\/)\.env(\.|$)/, 'an environment file'],
  [/(^|\/)test-vault\//, 'a test vault'],
  [/\.vault\//, 'a vault'],
  [/(^|\/)(workspace|workspace-mobile)\.json$/, 'an Obsidian workspace file'],
  [/(^|\/)\.check-public\.local$/, 'the private list of this check'],
];

/** Text that must not be in any file. */
const FORBIDDEN_TEXT = [
  [/AIza[0-9A-Za-z_-]{30,}/, 'a Google API key'],
  [/\bsk-[A-Za-z0-9_-]{20,}/, 'an API secret key'],
  [/\bgh[pousr]_[A-Za-z0-9]{30,}/, 'a GitHub token'],
  [/\bxox[abpr]-[A-Za-z0-9-]{10,}/, 'a Slack token'],
  [/-----BEGIN [A-Z ]*PRIVATE KEY-----/, 'a private key'],
  [/\b[A-Z]:(?:\\{1,2}|\/)Users(?:\\{1,2}|\/)(?!Public\b)[^\\/\s"'`]+/i, 'a Windows home-folder path'],
  [/(?<![\w.])\/(?:Users|home)\/(?!runner\/|user\/|me\/)[a-z0-9._-]+\//, 'a home-folder path'],
  [/\/storage\/emulated\/0\//, 'a phone storage path'],
];

/** Email addresses: only the ones that belong to nobody. */
const EMAIL = /[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}/g;
const EMAIL_OK = /(@example\.(com|org|net|invalid)|\.invalid|@anthropic\.com|users\.noreply\.github\.com)$/i;

const local = existsSync('.check-public.local')
  ? readFileSync('.check-public.local', 'utf8')
      .split(/\r?\n/)
      .map((l) => l.trim())
      .filter((l) => l && !l.startsWith('#'))
      .map((l) => [new RegExp(l, 'iu'), 'a pattern from .check-public.local'])
  : [];

const problems = [];
for (const f of files) {
  for (const [re, what] of FORBIDDEN_PATHS) if (re.test(f)) problems.push(`${f}: ${what}`);
  const buf = readFileSync(f);
  if (buf.includes(0)) continue; // binary
  const text = buf.toString('utf8');
  text.split(/\r?\n/).forEach((line, i) => {
    for (const [re, what] of [...FORBIDDEN_TEXT, ...local]) if (re.test(line)) problems.push(`${f}:${i + 1}: ${what}`);
    for (const m of line.matchAll(EMAIL)) if (!EMAIL_OK.test(m[0])) problems.push(`${f}:${i + 1}: an email address`);
  });
}

// Where the matches are, never what they are: this output may be pasted somewhere.
if (problems.length) {
  console.error(`check-public: ${problems.length} problem(s), nothing may be committed or pushed:`);
  for (const p of problems) console.error(`  ${p}`);
  process.exit(1);
}
console.log(`check-public: ${files.length} files, nothing private found${local.length ? ` (with ${local.length} local patterns)` : ''}.`);
