#!/usr/bin/env node
// Places one checked draft into the site content and records it in the manifest and the run journal. Or records
// a failed attempt. Needs the run lock held by the given run.
//   node scripts/official-sync/place.mjs --run <runId> --id <id> --draft <file> [--source-file <md>] [--site <dir>]
//   node scripts/official-sync/place.mjs --run <runId> --id <id> --fail "<reason>" [--site <dir>]
import { existsSync } from 'node:fs';
import { mkdir, readFile, rm, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { DEFAULT_SITE_ROOT, loadConfig } from './lib/config.mjs';
import { parseCli, fail } from './lib/cli.mjs';
import { glossaryFlags, loadGlossary } from './lib/glossary.mjs';
import { MAX_ATTEMPTS, readManifest, writeManifest, emptyManifest, withEntry } from './lib/manifest.mjs';
import { assertLockHeld, openJournal, RunError, writeJournal } from './lib/run.mjs';
import { listAuthors, sitePaths } from './lib/site.mjs';
import { checkDraft, targetFor } from './check.mjs';
import { collectItems } from './scan.mjs';
import { createGetText } from './lib/sources.mjs';

/** The entry the manifest keeps after a placement. */
export function translatedEntry({ id, source, targetPath, now }) {
  return {
    kind: id.startsWith('page:') ? 'page' : 'blog',
    sourceUrl: source.sourceUrl,
    sourceRef: source.sourceRef ?? null,
    sourceHash: source.sourceHash,
    targetPath,
    status: 'translated',
    attempts: 0,
    translatedAt: now.toISOString(),
  };
}

/**
 * Checks a draft and, when it passes, writes it, updates the manifest entry and appends to the journal.
 * `source`: { sourceUrl, sourceRef, sourceHash, markdown }. Throws RunError with `errors` when the check fails.
 */
export async function placeItem({ siteRoot, runId, id, draftText, source, config, context, now = new Date() }) {
  await assertLockHeld(siteRoot, runId);
  const paths = sitePaths(siteRoot);
  const manifest = (await readManifest(paths.manifest)) ?? emptyManifest();
  const previous = manifest.entries[id];
  const targetPath = targetFor(id, previous, config);
  const result = await checkDraft({
    draft: draftText,
    target: { kind: id.startsWith('page:') ? 'page' : 'blog', path: targetPath },
    source,
    context,
  });
  if (result.errors.length > 0) {
    throw new RunError(`the draft for ${id} fails the check: ${result.errors.join('; ')}`, { errors: result.errors, flags: result.flags });
  }

  const absolute = path.join(siteRoot, targetPath);
  const existed = existsSync(absolute);
  if (existed && !previous?.targetPath) {
    throw new RunError(`${targetPath} already exists and is not recorded for ${id}; refusing to overwrite`, { errors: [] });
  }

  const directory = path.dirname(absolute);
  const directoryExisted = existsSync(directory);
  const journal = await openJournal(siteRoot, runId, now.toISOString());
  const record = {
    id,
    targetPath,
    action: existed ? 'replaced' : 'created',
    // A folder this placement creates is removed again by rollback, if it is still empty.
    createdDirectory: directoryExisted ? null : directory,
    previousText: existed ? await readFile(absolute, 'utf8') : null,
    manifestBefore: previous ?? null,
    entry: null,
    flags: [...result.flags],
    placedAt: now.toISOString(),
  };
  const entry = translatedEntry({ id, source, targetPath, now });
  record.entry = entry;
  // The journal is written before the content, so a rollback can undo a placement that was cut short.
  journal.placed.push(record);
  await writeJournal(siteRoot, runId, journal);

  await mkdir(directory, { recursive: true });
  await writeFile(absolute, draftText, 'utf8');
  await writeManifest(paths.manifest, withEntry(manifest, id, entry));
  return { id, targetPath, action: record.action, flags: record.flags };
}

/**
 * Records a failed attempt. Three failures block the item; an existing translation keeps its status and file.
 */
export async function recordFailure({ siteRoot, runId, id, source, reason, now = new Date() }) {
  await assertLockHeld(siteRoot, runId);
  const paths = sitePaths(siteRoot);
  const manifest = (await readManifest(paths.manifest)) ?? emptyManifest();
  const previous = manifest.entries[id];
  const attempts = (previous?.attempts ?? 0) + 1;
  const base = previous ?? {
    kind: id.startsWith('page:') ? 'page' : 'blog',
    sourceUrl: source.sourceUrl,
    sourceRef: source.sourceRef ?? null,
    sourceHash: source.sourceHash,
    targetPath: null,
    status: 'failed',
    attempts: 0,
    translatedAt: null,
  };
  const keepsTranslation = base.status === 'adopted' || base.status === 'translated';
  const status = attempts >= MAX_ATTEMPTS ? 'blocked' : keepsTranslation ? base.status : 'failed';
  const entry = { ...base, status, attempts, lastError: reason };
  await writeManifest(paths.manifest, withEntry(manifest, id, entry));

  const journal = await openJournal(siteRoot, runId, now.toISOString());
  journal.failed.push({ id, reason, attempts, status, at: now.toISOString() });
  await writeJournal(siteRoot, runId, journal);
  return { id, attempts, status };
}

async function main(argv) {
  const { flags } = parseCli(argv);
  const siteRoot = typeof flags.site === 'string' ? flags.site : DEFAULT_SITE_ROOT;
  if (typeof flags.run !== 'string' || typeof flags.id !== 'string') {
    fail('usage: place.mjs --run <runId> --id <id> (--draft <file> | --fail "<reason>") [--source-file <md>] [--site <dir>]');
    return;
  }
  const config = await loadConfig(siteRoot);
  const { items, sourceErrors } = await collectItems({ config, getText: createGetText() });
  const item = items.find((candidate) => candidate.id === flags.id);
  if (!item || item.unreadable) {
    const reason = item ? item.unreadable : `${flags.id} is not in the official sources${sourceErrors.length ? ' (a source is unavailable)' : ''}`;
    fail(reason);
    return;
  }
  const source = { sourceUrl: item.sourceUrl, sourceRef: item.sourceRef, sourceHash: item.sourceHash, markdown: item.markdown };

  if (typeof flags.fail === 'string') {
    const result = await recordFailure({ siteRoot, runId: flags.run, id: flags.id, source, reason: flags.fail });
    process.stdout.write(`${JSON.stringify(result)}\n`);
    return;
  }

  const draftText = await readFile(String(flags.draft), 'utf8');
  const glossary = await loadGlossary(path.join(siteRoot, config.glossary.path));
  const context = { translationAuthor: config.translationAuthor, authors: await listAuthors(siteRoot), glossary };
  try {
    const result = await placeItem({ siteRoot, runId: flags.run, id: flags.id, draftText, source, config, context });
    process.stdout.write(`${JSON.stringify(result, null, 2)}\n`);
  } catch (error) {
    if (error instanceof RunError) {
      fail(`${error.message}\nrecord the attempt with: place.mjs --run ${flags.run} --id ${flags.id} --fail "<reason>"`);
      return;
    }
    throw error;
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main(process.argv.slice(2)).catch((error) => fail(error.stack ?? error.message));
}
