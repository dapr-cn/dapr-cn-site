import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { normalizeText, sha256Of } from '../scripts/official-sync/lib/hash.mjs';
import { emptyManifest, readManifest, verifyManifest, withEntry, writeManifest } from '../scripts/official-sync/lib/manifest.mjs';

const HASH = `sha256:${'a'.repeat(64)}`;

test('the hash is the same across line-ending and trailing-space changes', () => {
  const unix = '# Title\n\nBody line.\n';
  const windows = '﻿# Title\r\n\r\nBody line.   \r\n\r\n';
  assert.equal(sha256Of(unix), sha256Of(windows));
  assert.equal(normalizeText(windows), unix);
});

test('a content change changes the hash', () => {
  assert.notEqual(sha256Of('# Title\n\nBody.\n'), sha256Of('# Title\n\nBody changed.\n'));
});

test('a manifest written by the script verifies, and a hand-edited entry is reported', async () => {
  const dir = await mkdtemp(path.join(tmpdir(), 'official-manifest-'));
  try {
    const file = path.join(dir, 'manifest.json');
    let manifest = emptyManifest();
    manifest = withEntry(manifest, 'page:learn', {
      kind: 'page',
      sourceUrl: 'https://dapr.io/learn/',
      sourceRef: '460d369',
      sourceHash: HASH,
      targetPath: 'src/content/site/learn.md',
      status: 'adopted',
      attempts: 0,
      translatedAt: null,
    });
    const written = await writeManifest(file, manifest);
    assert.deepEqual(verifyManifest(written), []);

    const reread = await readManifest(file);
    assert.deepEqual(verifyManifest(reread), []);

    const edited = JSON.parse(await readFile(file, 'utf8'));
    edited.entries['page:learn'].status = 'translated';
    await writeFile(file, JSON.stringify(edited), 'utf8');
    const problems = verifyManifest(await readManifest(file));
    assert.equal(problems.length, 1);
    assert.equal(problems[0].id, 'page:learn');
    assert.match(problems[0].problem, /checksum/);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

test('readManifest returns null when the file does not exist', async () => {
  assert.equal(await readManifest(path.join(tmpdir(), 'no-such-official-manifest.json')), null);
});
