// Run by `npm version <version>` once npm has changed package.json and package-lock.json: the same version
// goes into manifest.json, and versions.json gets it with the Obsidian version it needs (minAppVersion).
// Obsidian and BRAT need the git tag, the release name and manifest.json to say the same version, with no
// "v" in front. .npmrc turns off npm's own commit and tag: both are made by hand, once the change is seen.
//   npm version 0.1.0-beta.2    a beta
//   npm version patch           0.1.0 → 0.1.1
import { existsSync, readFileSync, writeFileSync } from 'node:fs';

const VERSION = /^\d+\.\d+\.\d+(?:-[0-9A-Za-z-]+(?:\.[0-9A-Za-z-]+)*)?$/;
const APP_VERSION = /^\d+\.\d+\.\d+$/;

const read = (file) => JSON.parse(readFileSync(file, 'utf8'));
const write = (file, value) => writeFileSync(file, `${JSON.stringify(value, null, 2)}\n`);
const stop = (why) => {
  console.error(`version-bump: ${why}`);
  process.exit(1);
};

const { version } = read('package.json');
if (typeof version !== 'string' || !VERSION.test(version)) stop(`"${version}" is not a version like 1.2.3 or 1.2.3-beta.1`);

const manifest = read('manifest.json');
if (typeof manifest.minAppVersion !== 'string' || !APP_VERSION.test(manifest.minAppVersion)) {
  stop(`manifest.json's minAppVersion "${manifest.minAppVersion}" is not a version like 1.2.3`);
}
manifest.version = version;
write('manifest.json', manifest);

const versions = existsSync('versions.json') ? read('versions.json') : {};
versions[version] = manifest.minAppVersion;
write('versions.json', versions);

console.log(`version-bump: ${version} (Obsidian ${manifest.minAppVersion} or later)`);
