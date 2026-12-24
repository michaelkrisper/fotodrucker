import assert from 'node:assert/strict';
import { cpSync, mkdtempSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { test } from 'node:test';
import { stamp } from '../tools/stamp-sw.mjs';

const root = resolve(import.meta.dirname, '..');

test('every file of the app is available offline', () => {
  const { files } = stamp(root);
  for (const dir of ['js', 'icons'])
    for (const file of readdirSync(join(root, dir))) assert.ok(files.includes(`${dir}/${file}`), file);
  for (const file of ['./', 'index.html', 'style.css', 'manifest.webmanifest'])
    assert.ok(files.includes(file));
});

test('the cache name changes with the files and only with them', () => {
  const dir = mkdtempSync(join(tmpdir(), 'stamp-sw-'));
  try {
    for (const file of ['index.html', 'style.css', 'manifest.webmanifest', 'sw.js', 'js', 'icons'])
      cpSync(join(root, file), join(dir, file), { recursive: true });
    const { name, source } = stamp(dir);
    assert.match(name, /^fotodrucker-shell-[0-9a-f]{10}$/);
    assert.ok(!source.includes('-dev'));
    assert.equal(stamp(dir).name, name);
    writeFileSync(join(dir, 'js/version.js'), "export const VERSION = '1.2.3';\n");
    assert.notEqual(stamp(dir).name, name);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
