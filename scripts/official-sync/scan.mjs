#!/usr/bin/env node
// Read-only discovery: reads both official sources, classifies every item against the manifest, and prints the
// counts and the bounded work list. Never creates, changes or deletes a file.
//   node scripts/official-sync/scan.mjs [--json] [--site <dir>]
//   node scripts/official-sync/scan.mjs --show <id> [--site <dir>]   prints the source Markdown of one item
import { pathToFileURL } from 'node:url';
import { DEFAULT_SITE_ROOT, loadConfig } from './lib/config.mjs';
import { classify, countByClass, sortForReport, workList } from './lib/classify.mjs';
import { parseCli, fail } from './lib/cli.mjs';
import { createGetText, readBlog, readPages } from './lib/sources.mjs';
import { sha256Of } from './lib/hash.mjs';
import { readManifest, verifyManifest } from './lib/manifest.mjs';
import { sitePaths } from './lib/site.mjs';

const CONCURRENCY = 6;

async function mapLimit(values, limit, task) {
  const results = new Array(values.length);
  let next = 0;
  const workers = Array.from({ length: Math.min(limit, values.length) }, async () => {
    while (next < values.length) {
      const index = next;
      next += 1;
      results[index] = await task(values[index]);
    }
  });
  await Promise.all(workers);
  return results;
}

/**
 * Lists the official items of both sources and loads each one's source Markdown, its hash and its size.
 * A source that cannot be read is reported in `sourceErrors`; the other source is still read.
 * An item that cannot be loaded or converted is marked `unreadable` and does not stop the run.
 */
export async function collectItems({ config, getText }) {
  const sourceErrors = [];
  const warnings = [];
  let items = [];

  try {
    const pages = await readPages({ pages: config.sources.pages, getText });
    items = items.concat(pages.items);
  } catch (error) {
    sourceErrors.push({ source: 'pages', message: error.message });
  }
  try {
    const blog = await readBlog({ blog: config.sources.blog, getText });
    items = items.concat(blog.items);
    warnings.push(...blog.warnings.map((message) => `blog: ${message}`));
  } catch (error) {
    sourceErrors.push({ source: 'blog', message: error.message });
  }

  const loaded = await mapLimit(items, CONCURRENCY, async (item) => {
    try {
      const markdown = await item.load();
      return { ...withoutLoader(item), markdown, sourceHash: sha256Of(markdown), bytes: Buffer.byteLength(markdown, 'utf8') };
    } catch (error) {
      return { ...withoutLoader(item), markdown: null, sourceHash: null, bytes: 0, unreadable: `cannot read the source: ${error.message}` };
    }
  });
  return { items: loaded, sourceErrors, warnings };
}

function withoutLoader(item) {
  const { load: _load, ...rest } = item;
  return rest;
}

/** The whole scan. Read only. */
export async function runScan({ siteRoot = DEFAULT_SITE_ROOT, config, getText }) {
  const manifest = await readManifest(sitePaths(siteRoot).manifest);
  const { items, sourceErrors, warnings } = await collectItems({ config, getText });
  const classified = classify({ items, manifest, config });
  const work = workList(classified, config.limits);
  return {
    manifestPresent: manifest !== null,
    manifestProblems: manifest ? verifyManifest(manifest) : [],
    sourceErrors,
    warnings,
    counts: countByClass(classified),
    classified: sortForReport(classified),
    work,
  };
}

/** A plain-text report for people. */
export function formatScan(result) {
  const lines = [];
  lines.push('Counts per class:');
  for (const [cls, count] of Object.entries(result.counts)) lines.push(`  ${cls.padEnd(9)} ${count}`);
  for (const { source, message } of result.sourceErrors) lines.push(`SOURCE UNAVAILABLE ${source}: ${message}`);
  for (const warning of result.warnings) lines.push(`warning: ${warning}`);
  if (!result.manifestPresent) lines.push('manifest: none yet (run official:adopt first)');
  for (const problem of result.manifestProblems) lines.push(`manifest: ${problem.id}: ${problem.problem}`);
  lines.push('');
  lines.push(`Work list for this run (${result.work.picked.length} picked, ${result.work.bytes} source bytes):`);
  if (result.work.picked.length === 0) lines.push('  (no backlog)');
  for (const [index, item] of result.work.picked.entries()) {
    lines.push(`  ${index + 1}. [${item.class}] ${item.id}  ${item.date ?? ''}  ${item.title}  (${item.bytes} bytes)`);
  }
  if (result.work.deferred.length > 0) {
    lines.push('');
    lines.push('Not picked this run:');
    for (const item of result.work.deferred) lines.push(`  [${item.class}] ${item.id}: ${item.reason}`);
  }
  const blocked = result.classified.filter((item) => item.class === 'blocked' || item.class === 'skipped');
  if (blocked.length > 0) {
    lines.push('');
    lines.push('Needs a person:');
    for (const item of blocked) lines.push(`  [${item.class}] ${item.id}: ${item.reason}`);
  }
  return `${lines.join('\n')}\n`;
}

async function main(argv) {
  const { flags } = parseCli(argv);
  const siteRoot = typeof flags.site === 'string' ? flags.site : DEFAULT_SITE_ROOT;
  const config = await loadConfig(siteRoot);
  const getText = createGetText();

  if (typeof flags.show === 'string') {
    const { items, sourceErrors } = await collectItems({ config, getText });
    const item = items.find((candidate) => candidate.id === flags.show);
    if (!item) {
      fail(`no official item with id ${flags.show}${sourceErrors.length ? ' (a source is unavailable)' : ''}`);
      return;
    }
    if (item.unreadable) {
      fail(`${item.id}: ${item.unreadable}`);
      return;
    }
    process.stdout.write(item.markdown);
    return;
  }

  const result = await runScan({ siteRoot, config, getText });
  if (flags.json) {
    const plain = {
      ...result,
      classified: result.classified.map(({ markdown: _m, ...rest }) => rest),
      work: {
        ...result.work,
        picked: result.work.picked.map(({ markdown: _m, ...rest }) => rest),
        deferred: result.work.deferred.map(({ markdown: _m, ...rest }) => rest),
      },
    };
    process.stdout.write(`${JSON.stringify(plain, null, 2)}\n`);
  } else {
    process.stdout.write(formatScan(result));
  }
  if (result.sourceErrors.length > 0) process.exitCode = 1;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main(process.argv.slice(2)).catch((error) => fail(error.stack ?? error.message));
}
