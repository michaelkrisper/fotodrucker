/**
 * Prepares the assembled site for publishing, run by CI:
 *
 *   node tools/stamp-sw.mjs _site
 *
 * "fotodrucker-shell-dev" in sw.js becomes "fotodrucker-shell-<hash of the SHELL
 * files>". The cache thus gets a new name exactly when one of its files (or the
 * list) changes, and installed apps update.
 */
import { createHash } from 'node:crypto';
import { readFileSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { runInNewContext } from 'node:vm';

/** Returns the source of `dir`/sw.js with the stamped cache name, that name and the cached files. */
export function stamp(dir) {
  const source = readFileSync(join(dir, 'sw.js'), 'utf8');
  const { CACHE, SHELL } = runInNewContext(`${source}\n;({ CACHE, SHELL })`, {
    self: { addEventListener() {} },
  });
  const hash = createHash('sha256');
  for (const url of SHELL) {
    const content = readFileSync(join(dir, url === './' ? 'index.html' : url));
    hash.update(`${url}\0${content.length}\0`).update(content);
  }
  const name = CACHE.replace(/-[^-]*$/, `-${hash.digest('hex').slice(0, 10)}`);
  if (source.split(CACHE).length !== 2) throw new Error(`"${CACHE}" must occur exactly once in sw.js`);
  return { source: source.replace(CACHE, name), name, files: [...SHELL] };
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const dir = process.argv[2];
  if (!dir) throw new Error('usage: node tools/stamp-sw.mjs <site dir>');
  const { source, name } = stamp(dir);
  writeFileSync(join(dir, 'sw.js'), source);
  console.log(`sw.js: ${name}`);
}
