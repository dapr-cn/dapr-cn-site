#!/usr/bin/env node
// Records the existing translations (the adapted pages and the posts that cite an official blog post) as `adopted`
// in the manifest, paired with their official source. Writes only official-sync/manifest.json; no content file is
// read for writing and none is changed. Items that cannot be paired are listed and left unrecorded.
//   node scripts/official-sync/adopt.mjs [--json] [--site <dir>]
import { existsSync } from 'node:fs';
import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { DEFAULT_SITE_ROOT, loadConfig } from './lib/config.mjs';
import { parseCli, fail } from './lib/cli.mjs';
import { sha256Of } from './lib/hash.mjs';
import { emptyManifest, readManifest, withEntry, writeManifest } from './lib/manifest.mjs';
import { blogIdFromUrl, createGetText, pageIdFromUrl, readBlog, readPages } from './lib/sources.mjs';
import { listFiles, sitePaths, splitFrontMatter } from './lib/site.mjs';

const BLOG_LINK = /https?:\/\/blog\.dapr\.io\/posts\/[^\s)\]>"'<]+/;

/**
 * Pairs the existing translations with their sources and writes the manifest.
 * Returns `{ recorded, alreadyRecorded, unpaired, pinnedRef, changed }`.
 */
export async function runAdopt({ siteRoot = DEFAULT_SITE_ROOT, config, getText }) {
  const paths = sitePaths(siteRoot);
  const pinnedRef = config.sources.pages.pinnedRef;
  const pinned = await readPages({ pages: config.sources.pages, getText, ref: pinnedRef });
  const pinnedById = new Map(pinned.items.map((item) => [item.id, item]));
  const blog = await readBlog({ blog: config.sources.blog, getText });
  const blogById = new Map(blog.items.map((item) => [item.id, item]));

  const found = [];
  const unpaired = [];

  // Adapted pages: the `source` front matter names the official page.
  for (const rel of await listFiles(paths.siteContent, (file) => file.endsWith('.md'))) {
    const file = `src/content/site/${rel}`;
    const { data } = splitFrontMatter(await readFile(path.join(paths.siteContent, rel), 'utf8'));
    const id = pageIdFromUrl(data?.source ?? '');
    if (!id) {
      unpaired.push({ path: file, reason: 'front matter `source` is not an official dapr.io page' });
      continue;
    }
    const official = pinnedById.get(id);
    if (!official) {
      unpaired.push({ path: file, reason: `${id} is not in dapr/website at ${pinnedRef}` });
      continue;
    }
    const markdown = await official.load();
    found.push({
      id,
      entry: {
        kind: 'page',
        sourceUrl: official.sourceUrl,
        sourceRef: pinned.commit,
        sourceHash: sha256Of(markdown),
        targetPath: file,
        status: 'adopted',
        attempts: 0,
        translatedAt: null,
      },
    });
  }

  // Posts: the first link to an official blog post in the body names the original.
  for (const folder of await listFiles(paths.postContent, (file) => file.endsWith('/index.md'))) {
    const file = `src/content/post/${folder}`;
    const { body } = splitFrontMatter(await readFile(path.join(paths.postContent, folder), 'utf8'));
    const link = BLOG_LINK.exec(body)?.[0];
    if (!link) {
      unpaired.push({ path: file, reason: 'no link to an official blog post in the body' });
      continue;
    }
    const id = blogIdFromUrl(link, config.sources.blog.origin.replace(/\/$/, ''));
    const official = id ? blogById.get(id) : undefined;
    if (!official) {
      unpaired.push({ path: file, reason: `linked post is not in the official blog sitemap: ${link}` });
      continue;
    }
    const markdown = await official.load();
    found.push({
      id,
      entry: {
        kind: 'blog',
        sourceUrl: official.sourceUrl,
        sourceRef: official.sourceRef,
        sourceHash: sha256Of(markdown),
        targetPath: file,
        status: 'adopted',
        attempts: 0,
        translatedAt: null,
      },
    });
  }

  let manifest = (await readManifest(paths.manifest)) ?? emptyManifest();
  const recorded = [];
  const alreadyRecorded = [];
  for (const { id, entry } of found) {
    if (manifest.entries[id]) {
      alreadyRecorded.push(id);
    } else {
      manifest = withEntry(manifest, id, entry);
      recorded.push(id);
    }
  }
  const changed = recorded.length > 0 || !existsSync(paths.manifest);
  if (changed) await writeManifest(paths.manifest, manifest);
  return { recorded, alreadyRecorded, unpaired, pinnedRef, changed, blogWarnings: blog.warnings };
}

async function main(argv) {
  const { flags } = parseCli(argv);
  const siteRoot = typeof flags.site === 'string' ? flags.site : DEFAULT_SITE_ROOT;
  const config = await loadConfig(siteRoot);
  const result = await runAdopt({ siteRoot, config, getText: createGetText() });
  if (flags.json) {
    process.stdout.write(`${JSON.stringify(result, null, 2)}\n`);
    return;
  }
  process.stdout.write(`adopted ${result.recorded.length} new, ${result.alreadyRecorded.length} already recorded (pinned ${result.pinnedRef})\n`);
  for (const id of result.recorded) process.stdout.write(`  + ${id}\n`);
  for (const item of result.unpaired) process.stdout.write(`  unpaired ${item.path}: ${item.reason}\n`);
  for (const warning of result.blogWarnings) process.stdout.write(`warning: blog: ${warning}\n`);
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main(process.argv.slice(2)).catch((error) => fail(error.stack ?? error.message));
}
