// official-sync/manifest.json: one entry per official item. Only the sync scripts write it (writeManifest).
import { createHash } from 'node:crypto';
import { readFile, rename, writeFile } from 'node:fs/promises';
import { HASH_PATTERN } from './hash.mjs';

export const MANIFEST_VERSION = 1;
export const ENTRY_STATUSES = ['adopted', 'translated', 'failed', 'blocked'];
export const ENTRY_KINDS = ['page', 'blog'];
/** An item that fails this many times is `blocked`: only a person releases it. */
export const MAX_ATTEMPTS = 3;

export function emptyManifest() {
  return { schemaVersion: MANIFEST_VERSION, entries: {} };
}

function sortKeysDeep(value) {
  if (Array.isArray(value)) return value.map(sortKeysDeep);
  if (value && typeof value === 'object') {
    return Object.fromEntries(Object.keys(value).sort().map((key) => [key, sortKeysDeep(value[key])]));
  }
  return value;
}

/** The checksum covers every field of an entry except the checksum itself. */
export function entryChecksum(id, entry) {
  const { checksum: _ignored, ...fields } = entry;
  const canonical = JSON.stringify(sortKeysDeep({ id, ...fields }));
  return `sha256:${createHash('sha256').update(canonical, 'utf8').digest('hex')}`;
}

/** Returns `null` when the file does not exist. */
export async function readManifest(path) {
  let text;
  try {
    text = await readFile(path, 'utf8');
  } catch (error) {
    if (error.code === 'ENOENT') return null;
    throw error;
  }
  return JSON.parse(text);
}

/** Sets every checksum from the entry it covers, sorts the keys, and writes the file atomically. */
export async function writeManifest(path, manifest) {
  const entries = {};
  for (const id of Object.keys(manifest.entries).sort()) {
    const { checksum: _old, ...fields } = manifest.entries[id];
    entries[id] = { ...fields, checksum: entryChecksum(id, fields) };
  }
  const text = `${JSON.stringify({ schemaVersion: MANIFEST_VERSION, entries }, null, 2)}\n`;
  const temporary = `${path}.tmp`;
  await writeFile(temporary, text, 'utf8');
  await rename(temporary, path);
  return { schemaVersion: MANIFEST_VERSION, entries };
}

/**
 * Lists what is wrong with a manifest. A hand-edited entry fails its checksum.
 * Returns `[{ id, problem }]`; an empty list means consistent.
 */
export function verifyManifest(manifest) {
  const problems = [];
  if (!manifest || manifest.schemaVersion !== MANIFEST_VERSION) {
    return [{ id: '(manifest)', problem: `schemaVersion must be ${MANIFEST_VERSION}` }];
  }
  for (const [id, entry] of Object.entries(manifest.entries ?? {})) {
    if (!entry || typeof entry !== 'object') {
      problems.push({ id, problem: 'entry is not an object' });
      continue;
    }
    if (!ENTRY_KINDS.includes(entry.kind)) problems.push({ id, problem: `kind must be one of ${ENTRY_KINDS.join(', ')}` });
    if (!ENTRY_STATUSES.includes(entry.status)) {
      problems.push({ id, problem: `status must be one of ${ENTRY_STATUSES.join(', ')}` });
    }
    if (typeof entry.sourceUrl !== 'string' || !entry.sourceUrl.startsWith('https://')) {
      problems.push({ id, problem: 'sourceUrl must be an https URL' });
    }
    if (typeof entry.sourceHash !== 'string' || !HASH_PATTERN.test(entry.sourceHash)) {
      problems.push({ id, problem: 'sourceHash must be sha256:<64 hex>' });
    }
    if (!Number.isInteger(entry.attempts) || entry.attempts < 0) problems.push({ id, problem: 'attempts must be a count' });
    if (entry.checksum !== entryChecksum(id, entry)) {
      problems.push({ id, problem: 'checksum does not match the entry (hand-edited or not written by the script)' });
    }
  }
  return problems;
}

/** Returns a copy of the manifest with one entry replaced (or added). */
export function withEntry(manifest, id, entry) {
  return { ...manifest, entries: { ...manifest.entries, [id]: entry } };
}
