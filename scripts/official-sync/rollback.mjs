#!/usr/bin/env node
// Undoes one run from its journal: removes the files it created (and folders it created, if empty), restores the
// files it replaced and the manifest entries it changed, and records each placed item as a failed attempt.
// Earlier runs' content is not touched. Needs the run lock held by the run.
//   node scripts/official-sync/rollback.mjs --run <runId> --reason "<why>" [--site <dir>]
import { existsSync } from 'node:fs';
import { readdir, rmdir, unlink, writeFile, mkdir } from 'node:fs/promises';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { DEFAULT_SITE_ROOT } from './lib/config.mjs';
import { parseCli, fail } from './lib/cli.mjs';
import { MAX_ATTEMPTS, emptyManifest, readManifest, withEntry, writeManifest } from './lib/manifest.mjs';
import { assertLockHeld, pendingPlacements, readJournal, writeJournal, RunError } from './lib/run.mjs';
import { sitePaths } from './lib/site.mjs';

/**
 * Restores the site to what it was before the run's placements.
 * Returns `{ removed, restored, failedRecorded }`.
 */
export async function rollbackRun({ siteRoot = DEFAULT_SITE_ROOT, runId, reason, now = new Date() }) {
  await assertLockHeld(siteRoot, runId);
  const journal = await readJournal(siteRoot, runId);
  if (!journal) return { removed: [], restored: [], failedRecorded: [], note: 'no journal for this run; nothing to roll back' };
  // Only placements made since the last rollback are undone: earlier ones were undone by that rollback.
  const pending = pendingPlacements(journal);
  if (pending.length === 0) throw new RunError(`run ${runId} was already rolled back and nothing has been placed since`);

  const paths = sitePaths(siteRoot);
  let manifest = (await readManifest(paths.manifest)) ?? emptyManifest();
  const removed = [];
  const restored = [];

  // Newest placement first, so a later replacement of the same file is undone before the earlier one.
  for (const record of [...pending].reverse()) {
    const absolute = path.join(siteRoot, record.targetPath);
    if (record.action === 'created') {
      if (existsSync(absolute)) await unlink(absolute);
      removed.push(record.targetPath);
      if (record.createdDirectory && existsSync(record.createdDirectory) && (await readdir(record.createdDirectory)).length === 0) {
        await rmdir(record.createdDirectory);
      }
    } else {
      await mkdir(path.dirname(absolute), { recursive: true });
      await writeFile(absolute, record.previousText, 'utf8');
      restored.push(record.targetPath);
    }
    manifest = record.manifestBefore
      ? withEntry(manifest, record.id, record.manifestBefore)
      : (() => {
          const entries = { ...manifest.entries };
          delete entries[record.id];
          return { ...manifest, entries };
        })();
  }

  // The placed items count as failed attempts (the verification failed), so they are retried later or blocked.
  const failedRecorded = [];
  for (const record of pending) {
    // An item that had an entry before the run keeps it (restored above); a new item has no translation left, so it fails.
    const base = record.manifestBefore ?? { ...record.entry, status: 'failed', targetPath: null, translatedAt: null };
    const attempts = (base.attempts ?? 0) + 1;
    const keepsTranslation = base.status === 'adopted' || base.status === 'translated';
    const status = attempts >= MAX_ATTEMPTS ? 'blocked' : keepsTranslation ? base.status : 'failed';
    manifest = withEntry(manifest, record.id, { ...base, status, attempts, lastError: `rolled back: ${reason}` });
    failedRecorded.push({ id: record.id, attempts, status });
  }
  await writeManifest(paths.manifest, manifest);

  const at = now.toISOString();
  journal.failed = [
    ...(journal.failed ?? []),
    ...failedRecorded.map((failure) => ({ id: failure.id, reason: `rolled back: ${reason}`, attempts: failure.attempts, status: failure.status, at })),
  ];
  journal.rollbacks = [
    ...(journal.rollbacks ?? []),
    { at, reason, upTo: journal.placed.length, undone: pending.map((record) => record.targetPath) },
  ];
  await writeJournal(siteRoot, runId, journal);
  return { removed, restored, failedRecorded };
}

async function main(argv) {
  const { flags } = parseCli(argv);
  const siteRoot = typeof flags.site === 'string' ? flags.site : DEFAULT_SITE_ROOT;
  if (typeof flags.run !== 'string' || typeof flags.reason !== 'string') {
    fail('usage: rollback.mjs --run <runId> --reason "<why>" [--site <dir>]');
    return;
  }
  try {
    const result = await rollbackRun({ siteRoot, runId: flags.run, reason: flags.reason });
    process.stdout.write(`${JSON.stringify(result, null, 2)}\n`);
  } catch (error) {
    if (error instanceof RunError) return fail(error.message);
    throw error;
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main(process.argv.slice(2)).catch((error) => fail(error.stack ?? error.message));
}
