// Run state: the run lock (one run at a time), the run journal (what this run placed, for rollback), and the run id.
// Files live under official-sync/runs/. Only place, rollback and run write them.
import { randomBytes } from 'node:crypto';
import { existsSync } from 'node:fs';
import { mkdir, open, readFile, rename, unlink, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { sitePaths } from './site.mjs';

export class RunError extends Error {
  constructor(message, details = {}) {
    super(message);
    this.name = 'RunError';
    Object.assign(this, details);
  }
}

export function newRunId(now = new Date()) {
  const stamp = now.toISOString().replace(/[-:]/g, '').replace(/\.\d+Z$/, 'Z');
  return `${stamp}-${randomBytes(3).toString('hex')}`;
}

export const journalPath = (siteRoot, runId) => path.join(sitePaths(siteRoot).runs, `${runId}.journal.json`);
export const reportPath = (siteRoot, runId) => path.join(sitePaths(siteRoot).runs, `${runId}.md`);

async function readJsonIfExists(file) {
  if (!existsSync(file)) return null;
  return JSON.parse(await readFile(file, 'utf8'));
}

/** Writes through a temporary file so a crash never leaves half a journal. */
export async function writeJson(file, value) {
  await mkdir(path.dirname(file), { recursive: true });
  const temporary = `${file}.tmp`;
  await writeFile(temporary, `${JSON.stringify(value, null, 2)}\n`, 'utf8');
  await rename(temporary, file);
}

export async function readLock(siteRoot) {
  return readJsonIfExists(sitePaths(siteRoot).lock);
}

/** Takes the run lock. Fails with the holder's run id and start time when another run holds it. */
export async function acquireLock(siteRoot, runId, now = new Date()) {
  const lock = sitePaths(siteRoot).lock;
  await mkdir(path.dirname(lock), { recursive: true });
  let handle;
  try {
    handle = await open(lock, 'wx');
  } catch (error) {
    if (error.code !== 'EEXIST') throw error;
    const holder = await readLock(siteRoot);
    throw new RunError(`run lock held by ${holder?.runId ?? 'unknown run'} since ${holder?.startedAt ?? 'unknown time'}`, { holder });
  }
  const record = { runId, startedAt: now.toISOString() };
  await handle.writeFile(`${JSON.stringify(record, null, 2)}\n`, 'utf8');
  await handle.close();
  return record;
}

/** Throws unless the lock is held by this run. */
export async function assertLockHeld(siteRoot, runId) {
  const holder = await readLock(siteRoot);
  if (!holder) throw new RunError('no run lock is held; start a run with official:run start');
  if (holder.runId !== runId) throw new RunError(`the run lock belongs to ${holder.runId}, not ${runId}`, { holder });
  return holder;
}

export async function releaseLock(siteRoot, runId) {
  await assertLockHeld(siteRoot, runId);
  await unlink(sitePaths(siteRoot).lock);
}

export async function readJournal(siteRoot, runId) {
  return readJsonIfExists(journalPath(siteRoot, runId));
}

export async function writeJournal(siteRoot, runId, journal) {
  await writeJson(journalPath(siteRoot, runId), journal);
}

/** The journal of a run, created on first use. */
export async function openJournal(siteRoot, runId, startedAt) {
  return (await readJournal(siteRoot, runId)) ?? { runId, startedAt, backlogBefore: null, placed: [], failed: [], rollbacks: [] };
}

/**
 * Placements not yet undone. Each rollback records `upTo`, the number of placements it covered, so a placement made
 * after a rollback is pending again and can be rolled back in turn.
 */
export function pendingPlacements(journal) {
  const placed = journal.placed ?? [];
  const last = journal.rollbacks?.at(-1);
  return last ? placed.slice(last.upTo) : placed;
}

