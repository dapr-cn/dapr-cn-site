// Readers for the two official sources, from their public origin (no checkout, no writes).
//  - pages: dapr/website content/<path>/_index.md, listed with the git tree API and read from raw.githubusercontent.com
//  - blog:  blog.dapr.io sitemap (full history, required) and RSS feed (titles, optional)
// Every item carries `load()`, which returns the source as Markdown (the text a translator reads).
import { SourceError } from './errors.mjs';
import { extractPostBody, htmlToMarkdown } from './markdown.mjs';

export const PAGE_ORIGIN = 'https://dapr.io';
const API = 'https://api.github.com';
const RAW = 'https://raw.githubusercontent.com';
const TIMEOUT_MS = 20000;

/**
 * Returns `getText(url, { source })`: GET as text, `GITHUB_TOKEN` sent to the GitHub API only when present.
 * Any network or HTTP failure becomes a SourceError for that source.
 */
export function createGetText({ token = process.env.GITHUB_TOKEN, fetchImpl = globalThis.fetch } = {}) {
  return async function getText(url, { source = 'source' } = {}) {
    const headers = { 'user-agent': 'dapr-cn-site-official-sync', accept: '*/*' };
    if (token && url.startsWith(API)) headers.authorization = `Bearer ${token}`;
    let response;
    try {
      response = await fetchImpl(url, { headers, signal: AbortSignal.timeout(TIMEOUT_MS) });
    } catch (error) {
      throw new SourceError(source, `cannot reach ${url} (${error.message})`);
    }
    if (!response.ok) throw new SourceError(source, `${url} answered HTTP ${response.status}`);
    return response.text();
  };
}

const decodeXml = (text) =>
  text
    .replace(/^<!\[CDATA\[([\s\S]*)\]\]>$/, '$1')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&#39;|&apos;/g, "'")
    .replace(/&amp;/g, '&')
    .trim();

/**
 * Lists the page items of dapr/website at `pages.branch` or at `ref` (a commit or a short sha).
 * Returns `{ commit, items }`; `commit` is the full commit the items were read from.
 */
export async function readPages({ pages, getText, ref = pages.branch }) {
  const source = 'pages';
  const commitJson = JSON.parse(await getText(`${API}/repos/${pages.repo}/commits/${ref}`, { source }));
  const commit = commitJson.sha;
  if (typeof commit !== 'string') throw new SourceError(source, `no commit for ${ref}`);

  const tree = JSON.parse(await getText(`${API}/repos/${pages.repo}/git/trees/${commit}?recursive=1`, { source }));
  if (tree.truncated) throw new SourceError(source, 'the repository tree is truncated; the page list is incomplete');

  const prefix = `${pages.contentDir.replace(/\/$/, '')}/`;
  const items = [];
  for (const entry of tree.tree ?? []) {
    if (entry.type !== 'blob' || !entry.path.startsWith(prefix) || !entry.path.endsWith('.md')) continue;
    const rel = entry.path
      .slice(prefix.length)
      .replace(/\/_index\.md$/, '')
      .replace(/\.md$/, '');
    if (!rel) continue;
    const rawUrl = `${RAW}/${pages.repo}/${commit}/${entry.path}`;
    items.push({
      id: `page:${rel}`,
      kind: 'page',
      rel,
      sourceUrl: `${PAGE_ORIGIN}/${rel}/`,
      sourceRef: commit,
      date: null,
      title: rel,
      path: entry.path,
      load: async () => getText(rawUrl, { source }),
    });
  }
  items.sort((a, b) => a.id.localeCompare(b.id));
  return { commit, items };
}

const POST_PATH = /^\/posts\/(\d{4})\/(\d{2})\/(\d{2})\/([^/]+)\/?$/;

/** Parses `<url><loc>…</loc><lastmod>…</lastmod></url>` entries of a sitemap. */
export function parseSitemap(xml) {
  return [...xml.matchAll(/<url>\s*<loc>\s*([^<\s]+)\s*<\/loc>(?:\s*<lastmod>\s*([^<\s]+)\s*<\/lastmod>)?/g)].map((match) => ({
    loc: decodeXml(match[1]),
    lastmod: match[2] ?? null,
  }));
}

/** Parses `<item>` entries of an RSS feed into `{ link, title, pubDate }`. */
export function parseFeed(xml) {
  return [...xml.matchAll(/<item>([\s\S]*?)<\/item>/g)].map((match) => {
    const field = (name) => {
      const found = new RegExp(`<${name}>([\\s\\S]*?)</${name}>`).exec(match[1]);
      return found ? decodeXml(found[1]) : null;
    };
    return { link: field('link'), title: field('title'), pubDate: field('pubDate') };
  });
}

/**
 * Lists the blog post items from the sitemap. The feed is optional: when it cannot be read, the items keep
 * their slug as title and a warning is returned.
 */
export async function readBlog({ blog, getText }) {
  const source = 'blog';
  const origin = blog.origin.replace(/\/$/, '');
  const sitemap = parseSitemap(await getText(`${origin}${blog.sitemapPath}`, { source }));

  const warnings = [];
  let feedByLink = new Map();
  try {
    const feed = parseFeed(await getText(`${origin}${blog.feedPath}`, { source }));
    feedByLink = new Map(feed.filter((entry) => entry.link).map((entry) => [normalizeUrl(entry.link), entry]));
  } catch (error) {
    warnings.push(`feed unavailable, titles taken from the URL: ${error.message}`);
  }

  const items = [];
  for (const { loc, lastmod } of sitemap) {
    const url = new URL(loc);
    if (url.origin !== origin) continue;
    const match = POST_PATH.exec(url.pathname);
    if (!match) continue;
    const [, year, month, day, slug] = match;
    const sourceUrl = `${origin}/posts/${year}/${month}/${day}/${slug}/`;
    const feedEntry = feedByLink.get(normalizeUrl(sourceUrl));
    items.push({
      id: `blog:${year}/${month}/${day}/${slug}`,
      kind: 'blog',
      slug,
      sourceUrl,
      sourceRef: lastmod,
      date: `${year}-${month}-${day}`,
      title: feedEntry?.title || slug,
      load: async () => {
        const html = await getText(sourceUrl, { source });
        return htmlToMarkdown(extractPostBody(html), { baseUrl: sourceUrl });
      },
    });
  }
  items.sort((a, b) => a.id.localeCompare(b.id));
  return { items, warnings };
}

/** Lower-case host, no trailing slash: the form used to match feed links with sitemap URLs. */
export function normalizeUrl(url) {
  const parsed = new URL(url);
  return `${parsed.origin.toLowerCase()}${parsed.pathname.replace(/\/$/, '')}/`;
}

/** Maps an official page URL (https://dapr.io/<path>/) to its page id, or null for anything else. */
export function pageIdFromUrl(url) {
  try {
    const parsed = new URL(url);
    if (parsed.origin !== PAGE_ORIGIN) return null;
    const rel = parsed.pathname.replace(/^\/+|\/+$/g, '');
    return rel ? `page:${rel}` : null;
  } catch {
    return null;
  }
}

/** Maps a blog post URL to its item id, or null when it is not a post URL. */
export function blogIdFromUrl(url, origin = 'https://blog.dapr.io') {
  try {
    const parsed = new URL(url);
    if (parsed.origin !== origin) return null;
    const match = POST_PATH.exec(parsed.pathname);
    return match ? `blog:${match[1]}/${match[2]}/${match[3]}/${match[4]}` : null;
  } catch {
    return null;
  }
}
