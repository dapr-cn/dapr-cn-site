#!/usr/bin/env node
// The run's bookends. `start` checks the clean start (default branch, no uncommitted change), takes the run lock and
// records the backlog before the run. `finish` writes the run report and releases the lock. The commit itself is
// made by the HAGI Code session that runs the prompt, not here.
//   node scripts/official-sync/run.mjs start [--site <dir>]
//   node scripts/official-sync/run.mjs finish --run <runId> [--notes <file>] [--site <dir>]
import { existsSync } from 'node:fs';
import { readFile, writeFile, mkdir } from 'node:fs/promises';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { DEFAULT_SITE_ROOT, loadConfig } from './lib/config.mjs';
import { parseCli, fail } from './lib/cli.mjs';
import { countByClass, classify } from './lib/classify.mjs';
import { readManifest } from './lib/manifest.mjs';
import {
  acquireLock,
  assertLockHeld,
  newRunId,
  openJournal,
  pendingPlacements,
  readJournal,
  releaseLock,
  reportPath,
  RunError,
  writeJournal,
} from './lib/run.mjs';
import { gitState, sitePaths } from './lib/site.mjs';
import { createGetText } from './lib/sources.mjs';
import { collectItems } from './scan.mjs';

/** Refuses to start unless the site repository is on its default branch with nothing uncommitted. */
export async function checkCleanStart(siteRoot, defaultBranch) {
  const { branch, changed } = await gitState(siteRoot);
  const problems = [];
  if (branch !== defaultBranch) problems.push(`the site repository is on ${branch}, not ${defaultBranch}`);
  if (changed.length > 0) problems.push(`uncommitted changes: ${changed.slice(0, 20).join(', ')}`);
  return problems;
}

/** Backlog counts and the work list the run would pick, from the live sources. */
export async function backlogCounts({ siteRoot, config, getText }) {
  const { items, sourceErrors } = await collectItems({ config, getText });
  const manifest = await readManifest(sitePaths(siteRoot).manifest);
  const classified = classify({ items, manifest, config });
  // An item whose body cannot be read is classified as `skipped`; its reason is kept so the report can say so.
  const unreadable = items.filter((item) => item.unreadable).map((item) => ({ id: item.id, reason: item.unreadable }));
  return { counts: countByClass(classified), sourceErrors, unreadable };
}

export async function start({ siteRoot = DEFAULT_SITE_ROOT, getText, now = new Date() }) {
  const config = await loadConfig(siteRoot);
  const problems = await checkCleanStart(siteRoot, config.git.defaultBranch);
  if (problems.length > 0) throw new RunError(`clean start refused: ${problems.join('; ')}`, { problems });

  const runId = newRunId(now);
  const lock = await acquireLock(siteRoot, runId, now);
  try {
    const { counts, sourceErrors } = await backlogCounts({ siteRoot, config, getText });
    if (sourceErrors.length > 0) {
      throw new RunError(`a source is unavailable: ${sourceErrors.map((error) => error.message).join('; ')}`, { sourceErrors });
    }
    const journal = await openJournal(siteRoot, runId, lock.startedAt);
    journal.backlogBefore = counts;
    await writeJournal(siteRoot, runId, journal);
    return { runId, startedAt: lock.startedAt, backlogBefore: counts };
  } catch (error) {
    await releaseLock(siteRoot, runId);
    throw error;
  }
}

/** Writes the run report and releases the lock. */
export async function finish({ siteRoot = DEFAULT_SITE_ROOT, runId, notes = '', getText, now = new Date() }) {
  await assertLockHeld(siteRoot, runId);
  const config = await loadConfig(siteRoot);
  const journal = (await readJournal(siteRoot, runId)) ?? { runId, backlogBefore: null, placed: [], failed: [], rollbacks: [] };
  const rollbacks = journal.rollbacks ?? [];
  let after = null;
  let afterError = null;
  const afterNotes = [];
  try {
    const backlog = await backlogCounts({ siteRoot, config, getText });
    after = backlog.counts;
    if (backlog.sourceErrors.length > 0) {
      afterNotes.push(`- Backlog after is partial: a source was unavailable (${backlog.sourceErrors.map((error) => error.message).join('; ')})`);
    }
    if (backlog.unreadable.length > 0) {
      const [first] = backlog.unreadable;
      afterNotes.push(`- Backlog after counts ${backlog.unreadable.length} unreadable item(s) as skipped, for example ${first.id}: ${first.reason}`);
    }
  } catch (error) {
    afterError = error.message;
  }

  // Placements made after the last rollback are the ones this run currently holds.
  const placed = pendingPlacements(journal);
  const lastRollback = rollbacks.at(-1);
  const status = lastRollback
    ? placed.length > 0
      ? `rolled back (${lastRollback.reason}); placed again: ${placed.length}`
      : `rolled back (${lastRollback.reason})`
    : placed.length > 0
      ? 'completed'
      : journal.failed.length > 0
        ? 'nothing placed; attempts recorded'
        : 'no backlog';
  const lines = [
    `# Official translation run ${runId}`,
    '',
    `- Started: ${journal.startedAt ?? 'unknown'}`,
    `- Finished: ${now.toISOString()}`,
    `- Status: ${status}`,
    `- Backlog before: ${formatCounts(journal.backlogBefore)}`,
    `- Backlog after: ${after ? formatCounts(after) : `not read (${afterError ?? 'unknown'})`}`,
    ...afterNotes,
    '',
    `## Placed (${placed.length})`,
    ...(placed.length === 0 ? ['- none'] : placed.map((record) => `- ${record.id} -> ${record.targetPath} (${record.action})`)),
    '',
    '## Rolled back',
    ...(rollbacks.length === 0
      ? ['- none']
      : rollbacks.map((rollback) => `- ${rollback.at}: ${rollback.reason} (undid ${(rollback.undone ?? []).length}: ${(rollback.undone ?? []).join(', ') || 'none'})`)),
    '',
    '## Failed',
    ...(journal.failed.length === 0 ? ['- none'] : journal.failed.map((record) => `- ${record.id}: ${record.reason} (attempt ${record.attempts}, ${record.status})`)),
    '',
    '## Flags',
    ...(placed.flatMap((record) => record.flags.map((flag) => `- ${record.id}: ${flag}`)).length === 0
      ? ['- none']
      : placed.flatMap((record) => record.flags.map((flag) => `- ${record.id}: ${flag}`))),
    '',
    '## Pages needing a menu decision',
    ...(placed.filter((record) => record.id.startsWith('page:') && record.action === 'created').length === 0
      ? ['- none']
      : placed.filter((record) => record.id.startsWith('page:') && record.action === 'created').map((record) => `- ${record.targetPath}`)),
    '',
  ];
  if (notes.trim()) lines.push('## Notes', '', notes.trim(), '');

  const file = reportPath(siteRoot, runId);
  await mkdir(path.dirname(file), { recursive: true });
  await writeFile(file, `${lines.join('\n')}\n`, 'utf8');
  await releaseLock(siteRoot, runId);
  return { report: file, status };
}

function formatCounts(counts) {
  if (!counts) return 'unknown';
  return Object.entries(counts)
    .filter(([, count]) => count > 0)
    .map(([name, count]) => `${name} ${count}`)
    .join(', ') || 'none';
}

async function main(argv) {
  const { positionals, flags } = parseCli(argv);
  const siteRoot = typeof flags.site === 'string' ? flags.site : DEFAULT_SITE_ROOT;
  const getText = createGetText();
  const command = positionals[0];
  if (command === 'start') {
    const result = await start({ siteRoot, getText });
    process.stdout.write(`${JSON.stringify(result, null, 2)}\n`);
    return;
  }
  if (command === 'finish' && typeof flags.run === 'string') {
    const notes = typeof flags.notes === 'string' && existsSync(flags.notes) ? await readFile(flags.notes, 'utf8') : '';
    const result = await finish({ siteRoot, runId: flags.run, notes, getText });
    process.stdout.write(`${JSON.stringify(result, null, 2)}\n`);
    return;
  }
  fail('usage: run.mjs start | run.mjs finish --run <runId> [--notes <file>]');
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main(process.argv.slice(2)).catch((error) => {
    if (error instanceof RunError) return fail(error.message);
    return fail(error.stack ?? error.message);
  });
}
