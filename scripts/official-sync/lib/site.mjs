// Paths, front matter and git state of the site repository. Read helpers only, plus git through execFile.
import { execFile } from 'node:child_process';
import { readdir, readFile } from 'node:fs/promises';
import { join, relative, sep } from 'node:path';
import { promisify } from 'node:util';
import { parse } from 'yaml';

const execFileAsync = promisify(execFile);

export function sitePaths(siteRoot) {
  return {
    siteRoot,
    manifest: join(siteRoot, 'official-sync', 'manifest.json'),
    runs: join(siteRoot, 'official-sync', 'runs'),
    lock: join(siteRoot, 'official-sync', 'runs', 'run.lock'),
    siteContent: join(siteRoot, 'src', 'content', 'site'),
    postContent: join(siteRoot, 'src', 'content', 'post'),
    authors: join(siteRoot, 'src', 'content', 'authors'),
  };
}

/** Splits `---` YAML front matter from the body. `data` is null when there is none. */
export function splitFrontMatter(text) {
  const match = /^---\r?\n([\s\S]*?)\r?\n---\r?\n?/.exec(text.replace(/^﻿/, ''));
  if (!match) return { data: null, frontText: null, body: text };
  return {
    data: parse(match[1]) ?? {},
    frontText: match[1],
    body: text.slice(match[0].length),
  };
}

/** Every file under `dir` whose path matches `predicate` (paths relative to `dir`, `/` separators). */
export async function listFiles(dir, predicate = () => true) {
  let entries;
  try {
    entries = await readdir(dir, { withFileTypes: true, recursive: true });
  } catch (error) {
    if (error.code === 'ENOENT') return [];
    throw error;
  }
  return entries
    .filter((entry) => entry.isFile())
    .map((entry) => relative(dir, join(entry.parentPath ?? entry.path, entry.name)).split(sep).join('/'))
    .filter(predicate)
    .sort();
}

/** The site's own Markdown files for an official page id, e.g. `page:community/program` -> `src/content/site/community/program.md`. */
export function pageTargetPath(rel) {
  return `src/content/site/${rel}.md`;
}

/** Post folder for a new blog translation: `YYYYMM-<slug>` (ASCII, like the existing posts). */
export function postTargetPath(date, slug) {
  const [year, month] = date.split('-');
  return `src/content/post/${year}${month}-${slug}/index.md`;
}

/** Folder names of the author profiles that have an index.md. */
export async function listAuthors(siteRoot) {
  const dir = sitePaths(siteRoot).authors;
  const files = await listFiles(dir, (file) => file.endsWith('/index.md'));
  return new Set(files.map((file) => file.split('/')[0]));
}

/** The official URL of an item id: `page:<rel>` -> https://dapr.io/<rel>/, `blog:<y>/<m>/<d>/<slug>` -> the post URL. */
export function sourceUrlForId(id, blogOrigin = 'https://blog.dapr.io') {
  if (id.startsWith('page:')) return `https://dapr.io/${id.slice('page:'.length)}/`;
  if (id.startsWith('blog:')) return `${blogOrigin.replace(/\/$/, '')}/posts/${id.slice('blog:'.length)}/`;
  throw new Error(`not an official item id: ${id}`);
}

export async function git(siteRoot, args) {
  const { stdout } = await execFileAsync('git', ['-C', siteRoot, ...args], { maxBuffer: 16 * 1024 * 1024 });
  return stdout;
}

/** Branch name and the list of changed paths (untracked included). */
export async function gitState(siteRoot) {
  const branch = (await git(siteRoot, ['rev-parse', '--abbrev-ref', 'HEAD'])).trim();
  const changed = (await git(siteRoot, ['status', '--porcelain=v1', '--untracked-files=all']))
    .split('\n')
    .filter(Boolean)
    .map((line) => line.slice(3));
  return { branch, changed };
}

export async function readText(path) {
  return readFile(path, 'utf8');
}
