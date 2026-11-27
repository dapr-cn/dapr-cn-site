#!/usr/bin/env node
// Local, read-only status: manifest counts, consistency (checksums and content files that exist), and the
// open run lock. No network and no writes.   node scripts/official-sync/status.mjs [--json] [--site <dir>]
import { existsSync } from 'node:fs';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { DEFAULT_SITE_ROOT } from './lib/config.mjs';
import { parseCli, fail } from './lib/cli.mjs';
import { ENTRY_STATUSES, readManifest, verifyManifest } from './lib/manifest.mjs';
import { readText, sitePaths } from './lib/site.mjs';

/** Status of a manifest: counts, problems (named per entry) and whether the run lock is held. */
export async function inspect(siteRoot = DEFAULT_SITE_ROOT) {
  const paths = sitePaths(siteRoot);
  const manifest = await readManifest(paths.manifest);
  const lock = existsSync(paths.lock) ? JSON.parse(await readText(paths.lock)) : null;
  if (!manifest) return { present: false, counts: {}, problems: [], lock };

  const counts = Object.fromEntries(ENTRY_STATUSES.map((status) => [status, 0]));
  const problems = verifyManifest(manifest);
  for (const [id, entry] of Object.entries(manifest.entries)) {
    if (entry.status in counts) counts[entry.status] += 1;
    if (entry.targetPath && (entry.status === 'adopted' || entry.status === 'translated')) {
      if (!existsSync(join(siteRoot, entry.targetPath))) {
        problems.push({ id, problem: `target file is missing: ${entry.targetPath}` });
      }
    }
  }
  return { present: true, counts, total: Object.keys(manifest.entries).length, problems, lock };
}

async function main(argv) {
  const { flags } = parseCli(argv);
  const siteRoot = typeof flags.site === 'string' ? flags.site : DEFAULT_SITE_ROOT;
  const status = await inspect(siteRoot);
  if (flags.json) {
    process.stdout.write(`${JSON.stringify(status, null, 2)}\n`);
  } else if (!status.present) {
    process.stdout.write('manifest: none yet (run official:adopt first)\n');
  } else {
    process.stdout.write(`manifest: ${status.total} entries\n`);
    for (const [name, count] of Object.entries(status.counts)) process.stdout.write(`  ${name.padEnd(11)} ${count}\n`);
    process.stdout.write(status.lock ? `run lock held by ${status.lock.runId} since ${status.lock.startedAt}\n` : 'run lock: free\n');
    for (const problem of status.problems) process.stdout.write(`INCONSISTENT ${problem.id}: ${problem.problem}\n`);
    if (status.problems.length === 0) process.stdout.write('consistent\n');
  }
  if (status.problems.length > 0 || !status.present) process.exitCode = 1;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main(process.argv.slice(2)).catch((error) => fail(error.stack ?? error.message));
}
