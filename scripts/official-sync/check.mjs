#!/usr/bin/env node
// Checks a draft translation before it is placed. Hard rules are errors (the draft is not placed); soft concerns
// are flags (listed in the run report). checkDraft() holds the checks; the CLI loads the source and the context.
//   node scripts/official-sync/check.mjs --id <id> --draft <file> [--source-file <md>] [--json] [--site <dir>]
import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { createSatteriMarkdownProcessor } from '@astrojs/markdown-satteri';
import { bodyHeadingsStartAtH2 } from '../lib/body-headings.mjs';
import { asciiHeadingIds } from '../lib/heading-ids.mjs';
import { DEFAULT_SITE_ROOT, loadConfig } from './lib/config.mjs';
import { parseCli, fail } from './lib/cli.mjs';
import { glossaryFlags, loadGlossary } from './lib/glossary.mjs';
import { readManifest } from './lib/manifest.mjs';
import { collectItems } from './scan.mjs';
import { createGetText } from './lib/sources.mjs';
import { listAuthors, sitePaths, sourceUrlForId, splitFrontMatter, pageTargetPath, postTargetPath } from './lib/site.mjs';

const SITE_KEYS = ['title', 'description', 'intro', 'source', 'draft'];
const POST_KEYS = ['title', 'date', 'lastmod', 'authors', 'tags', 'summary', 'abstract', 'featured', 'draft', 'header'];
const POST_TAG = '博客翻译';
const FORBIDDEN_HTML = /<\s*(script|form|iframe|embed|object)\b/i;
const COMMENT_LINE = /^\s*(#|\/\/|--|\/\*|\*|<!--|;)/;

/** Heading levels of a Markdown body, outside code, without level 1 (the layout renders the title). */
export function headingLevels(body) {
  return stripCode(body)
    .split('\n')
    .map((line) => /^(#{1,6})\s/.exec(line))
    .filter(Boolean)
    .map((match) => match[1].length)
    .filter((level) => level > 1);
}

/** Fenced code blocks: `{ language, lines }`. */
export function codeBlocks(body) {
  const blocks = [];
  let current = null;
  for (const line of body.split('\n')) {
    const fence = /^\s*```\s*([\w+#.-]*)\s*$/.exec(line);
    if (fence && current === null) {
      current = { language: fence[1], lines: [] };
    } else if (fence && current !== null) {
      blocks.push(current);
      current = null;
    } else if (current !== null) {
      current.lines.push(line);
    }
  }
  return blocks;
}

function stripCode(body) {
  return body.replace(/```[\s\S]*?```/g, '');
}

/** The code of a block without its comment lines, trailing spaces removed. */
const codeWithoutComments = (lines) =>
  lines.filter((line) => !COMMENT_LINE.test(line)).map((line) => line.replace(/\s+$/, ''));

/** Link and image targets outside code: `](target)`. */
export function linkTargets(body) {
  return [...stripCode(body).matchAll(/\]\(\s*<?([^)\s>]+)>?(?:\s+"[^"]*")?\s*\)/g)].map((match) => match[1]);
}

/** Every http(s) URL in a text, with trailing punctuation removed. */
export function allUrls(text) {
  return (text.match(/https?:\/\/[^\s"'<>()[\]]+/g) ?? []).map((url) => url.replace(/[.,;:]+$/, ''));
}

const externalImages = (body) => [...stripCode(body).matchAll(/!\[[^\]]*\]\(\s*(https?:\/\/[^)\s]+)/g)].map((match) => match[1]);

let siteProcessor;

/**
 * The headings of a Markdown body as the site renders them: `{ depth, id, text }` in document order. The processor
 * is the site's own (`markdown.processor` in astro.config.mjs with the same two hast plugins), so the ids are the
 * ids the page gets. Syntax highlighting is off: it does not change heading text.
 */
export async function siteHeadings(body) {
  siteProcessor ??= createSatteriMarkdownProcessor({ hastPlugins: [bodyHeadingsStartAtH2, asciiHeadingIds], syntaxHighlight: false });
  const { metadata } = await (await siteProcessor).render(body);
  return metadata.headings.map(({ depth, slug, text }) => ({ depth, id: slug, text }));
}

/**
 * `draft`: the translated file text. `target`: { kind: 'page'|'blog', path }. `source`: { id, sourceUrl, markdown }.
 * `context`: { translationAuthor, authors: Set<string>, glossary }.
 * Returns `{ errors, flags }`.
 */
export async function checkDraft({ draft, target, source, context }) {
  const errors = [];
  const flags = [];
  const addError = (message) => errors.push(message);
  const { data, body, frontText } = splitFrontMatter(draft);
  const sourceBody = splitFrontMatter(source.markdown).body;

  if (!data || typeof data !== 'object') {
    addError('front matter is missing');
    return { errors, flags };
  }

  if (target.kind === 'page') {
    for (const key of ['title', 'description', 'source']) {
      if (typeof data[key] !== 'string' || !data[key].trim()) addError(`page front matter needs a non-empty ${key}`);
    }
    if (data.source !== source.sourceUrl) addError(`front matter source must be ${source.sourceUrl}`);
    for (const key of Object.keys(data)) if (!SITE_KEYS.includes(key)) addError(`unknown front matter key for a page: ${key}`);
  } else {
    if (typeof data.title !== 'string' || !data.title.startsWith('[译]')) addError('post title must start with "[译]"');
    // Quoted in the source text, as the existing posts are: an unquoted date is read as a timestamp by the loader.
    if (!/^date:\s*["']\d{4}-\d{2}-\d{2}["']\s*$/m.test(frontText ?? '')) addError('post date must be a quoted YYYY-MM-DD string');
    if (!Array.isArray(data.authors) || data.authors.length === 0) {
      addError('post needs an authors list');
    } else {
      for (const author of data.authors) {
        if (!context.authors.has(author)) addError(`unknown author "${author}": no profile in src/content/authors/`);
        else if (author !== context.translationAuthor) addError(`post author must be the translation profile "${context.translationAuthor}", not "${author}"`);
      }
    }
    if (!Array.isArray(data.tags) || !data.tags.includes(POST_TAG)) addError(`post tags must include "${POST_TAG}"`);
    for (const key of Object.keys(data)) if (!POST_KEYS.includes(key)) addError(`unknown front matter key for a post: ${key}`);
    const firstLine = body.split('\n').find((line) => line.trim()) ?? '';
    if (!firstLine.startsWith('>') || !firstLine.includes(source.sourceUrl)) {
      addError(`the body must begin with a note that links the original ${source.sourceUrl}`);
    }
  }

  if (!body.trim()) addError('the body is empty');
  if (FORBIDDEN_HTML.test(draft)) addError('the draft contains script, form, iframe, embed or object markup');

  if (target.kind === 'page') {
    // An official page is data-driven: its content is the front matter (cards with `cta.link`), and its body is
    // empty. Heading and code structure cannot be compared, so only the URLs are checked (see the flag below).
    flags.push('page structure not compared: the official page is front matter data; review the sections by hand');
    const officialUrls = new Set(allUrls(source.markdown));
    for (const link of new Set(allUrls(body))) {
      if (!officialUrls.has(link) && link !== source.sourceUrl) addError(`link target not in the official page: ${link}`);
    }
  } else {
    const sourceLevels = headingLevels(sourceBody).join(',');
    const draftLevels = headingLevels(body).join(',');
    if (sourceLevels !== draftLevels) addError(`heading levels differ from the source (source: [${sourceLevels}], draft: [${draftLevels}])`);

    const sourceBlocks = codeBlocks(sourceBody);
    const draftBlocks = codeBlocks(body);
    if (sourceBlocks.length !== draftBlocks.length) {
      addError(`code block count differs (source ${sourceBlocks.length}, draft ${draftBlocks.length})`);
    } else {
      sourceBlocks.forEach((block, index) => {
        const same = JSON.stringify(codeWithoutComments(block.lines)) === JSON.stringify(codeWithoutComments(draftBlocks[index].lines));
        if (!same || block.language !== draftBlocks[index].language) addError(`code block ${index + 1} changed beyond its comments`);
      });
    }

    // External links must match the source one for one. Anchors (`#...`) are checked against headings below.
    const isAnchor = (link) => link.startsWith('#');
    const sourceLinks = new Set(linkTargets(sourceBody).filter((link) => !isAnchor(link)));
    const draftLinks = new Set(linkTargets(body).filter((link) => !isAnchor(link)));
    for (const link of sourceLinks) if (!draftLinks.has(link)) addError(`link target from the source is missing in the draft: ${link}`);
    for (const link of draftLinks) {
      if (!sourceLinks.has(link) && link !== source.sourceUrl) addError(`link target not in the source: ${link}`);
    }

    // Anchors. Each draft anchor must be the id of a heading of the draft. Each source anchor must have a draft anchor
    // to the same heading, found by position (the source and the draft have the same heading sequence, checked above),
    // not by the same text: the translated heading has its own id.
    const sourceAnchors = [...new Set(linkTargets(sourceBody).filter(isAnchor))];
    const draftAnchors = new Set(linkTargets(body).filter(isAnchor));
    const sourceHeadingList = await siteHeadings(sourceBody);
    const draftHeadingList = await siteHeadings(body);
    const draftIds = new Set(draftHeadingList.map((heading) => heading.id));
    for (const anchor of draftAnchors) {
      if (!draftIds.has(anchor.slice(1))) addError(`anchor ${anchor} in the draft is not the id of a heading in the draft`);
    }
    if (sourceAnchors.length > 0 && sourceHeadingList.length !== draftHeadingList.length) {
      addError(`cannot pair the source anchors: the source has ${sourceHeadingList.length} headings, the draft ${draftHeadingList.length}`);
    }
    for (const anchor of sourceAnchors) {
      const index = sourceHeadingList.findIndex((heading) => heading.id === anchor.slice(1));
      if (index === -1) {
        flags.push(`source anchor ${anchor} is not the id of a source heading: not checked`);
      } else if (draftHeadingList[index] && !draftAnchors.has(`#${draftHeadingList[index].id}`)) {
        addError(`the source anchor ${anchor} has no translated anchor to the same heading (expected #${draftHeadingList[index].id} in the draft)`);
      }
    }
  }

  for (const image of externalImages(body)) flags.push(`external image not checked: ${image}`);
  const glossarySource = target.kind === 'page' ? source.markdown : sourceBody;
  flags.push(...glossaryFlags({ sourceText: glossarySource, draftText: body, glossary: context.glossary }));
  return { errors, flags };
}

/** The file a source item is placed at: the manifest's target for a known item, else the target for a new one. */
export function targetFor(id, entry, config) {
  if (entry?.targetPath) return entry.targetPath;
  if (id.startsWith('page:')) return pageTargetPath(id.slice('page:'.length));
  const [year, month, day, slug] = id.slice('blog:'.length).split('/');
  return postTargetPath(`${year}-${month}-${day}`, slug);
}

async function main(argv) {
  const { flags } = parseCli(argv);
  const siteRoot = typeof flags.site === 'string' ? flags.site : DEFAULT_SITE_ROOT;
  if (typeof flags.id !== 'string' || typeof flags.draft !== 'string') {
    fail('usage: check.mjs --id <id> --draft <file> [--source-file <md>] [--json] [--site <dir>]');
    return;
  }
  const config = await loadConfig(siteRoot);
  const manifest = await readManifest(sitePaths(siteRoot).manifest);
  const entry = manifest?.entries?.[flags.id];
  let markdown;
  if (typeof flags['source-file'] === 'string') {
    markdown = await readFile(flags['source-file'], 'utf8');
  } else {
    const { items } = await collectItems({ config, getText: createGetText() });
    const item = items.find((candidate) => candidate.id === flags.id);
    if (!item || item.unreadable) {
      fail(`cannot load the source of ${flags.id}${item ? `: ${item.unreadable}` : ''}`);
      return;
    }
    markdown = item.markdown;
  }
  const kind = flags.id.startsWith('page:') ? 'page' : 'blog';
  const target = { kind, path: targetFor(flags.id, entry, config) };
  const glossary = await loadGlossary(path.join(siteRoot, config.glossary.path));
  const context = { translationAuthor: config.translationAuthor, authors: await listAuthors(siteRoot), glossary };
  const result = await checkDraft({
    draft: await readFile(flags.draft, 'utf8'),
    target,
    source: { id: flags.id, sourceUrl: sourceUrlForId(flags.id, config.sources.blog.origin), markdown },
    context,
  });
  const output = { id: flags.id, target: target.path, ok: result.errors.length === 0, ...result };
  if (flags.json) process.stdout.write(`${JSON.stringify(output, null, 2)}\n`);
  else {
    process.stdout.write(`${output.ok ? 'PASS' : 'FAIL'} ${flags.id} -> ${target.path}\n`);
    for (const error of result.errors) process.stdout.write(`  error: ${error}\n`);
    for (const flag of result.flags) process.stdout.write(`  flag: ${flag}\n`);
  }
  if (!output.ok) process.exitCode = 1;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main(process.argv.slice(2)).catch((error) => fail(error.stack ?? error.message));
}
