import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import path from 'node:path';
import { SourceError } from '../scripts/official-sync/lib/errors.mjs';
import { extractPostBody, htmlToMarkdown, htmlToText } from '../scripts/official-sync/lib/markdown.mjs';
import { blogIdFromUrl, pageIdFromUrl, readBlog, readPages } from '../scripts/official-sync/lib/sources.mjs';

const here = path.dirname(fileURLToPath(import.meta.url));
const fixture = (name) => readFile(path.join(here, 'fixtures/official-sync', name), 'utf8');

const pages = { repo: 'dapr/website', branch: 'master', pinnedRef: '460d369', contentDir: 'content' };
const blog = {
  origin: 'https://blog.dapr.io',
  sitemapPath: '/sitemap.xml',
  feedPath: '/index.xml',
  baselineDate: '2022-07-08',
};
const COMMIT = 'a'.repeat(40);

/** A fake network: unknown URLs fail the way an unreachable host does. */
function fakeGetText(routes) {
  return async (url, { source = 'source' } = {}) => {
    if (!(url in routes)) throw new SourceError(source, `cannot reach ${url} (no route in the fixture)`);
    const value = routes[url];
    if (value instanceof Error) throw value;
    return value;
  };
}

const pageRoutes = {
  [`https://api.github.com/repos/dapr/website/commits/master`]: JSON.stringify({ sha: COMMIT }),
  [`https://api.github.com/repos/dapr/website/git/trees/${COMMIT}?recursive=1`]: JSON.stringify({
    truncated: false,
    tree: [
      { path: 'content/learn/_index.md', type: 'blob' },
      { path: 'content/community/program/_index.md', type: 'blob' },
      { path: 'content/learn/images', type: 'tree' },
      { path: 'README.md', type: 'blob' },
    ],
  }),
  [`https://raw.githubusercontent.com/dapr/website/${COMMIT}/content/learn/_index.md`]: '---\ntitle: Learn\n---\n# Learn\n',
  [`https://raw.githubusercontent.com/dapr/website/${COMMIT}/content/community/program/_index.md`]: '# Program\n',
};

test('pages are listed from the content tree of dapr/website, one item per _index.md', async () => {
  const result = await readPages({ pages, getText: fakeGetText(pageRoutes) });
  assert.equal(result.commit, COMMIT);
  assert.deepEqual(
    result.items.map((item) => [item.id, item.sourceUrl, item.sourceRef]),
    [
      ['page:community/program', 'https://dapr.io/community/program/', COMMIT],
      ['page:learn', 'https://dapr.io/learn/', COMMIT],
    ],
  );
  assert.equal(await result.items[1].load(), '---\ntitle: Learn\n---\n# Learn\n');
});

test('a truncated tree is a source error, not a partial list', async () => {
  const routes = {
    ...pageRoutes,
    [`https://api.github.com/repos/dapr/website/git/trees/${COMMIT}?recursive=1`]: JSON.stringify({ truncated: true, tree: [] }),
  };
  await assert.rejects(readPages({ pages, getText: fakeGetText(routes) }), (error) => error instanceof SourceError && error.source === 'pages');
});

test('blog posts come from the sitemap, with titles from the feed and dates from the URL', async () => {
  const routes = {
    'https://blog.dapr.io/sitemap.xml': await fixture('sitemap.xml'),
    'https://blog.dapr.io/index.xml': await fixture('feed.xml'),
  };
  const result = await readBlog({ blog, getText: fakeGetText(routes) });
  assert.deepEqual(result.warnings, []);
  assert.deepEqual(
    result.items.map((item) => [item.id, item.date, item.title, item.sourceRef]),
    [
      ['blog:2022/07/08/dapr-v1.8-is-now-available', '2022-07-08', 'dapr-v1.8-is-now-available', '2022-07-08T03:00:00+00:00'],
      ['blog:2026/10/22/dapr-v1.19-is-now-available', '2026-10-22', 'Dapr v1.19 is now available', '2026-10-22T03:00:00+00:00'],
    ],
  );
});

test('an unreachable feed only adds a warning; the sitemap still lists the posts', async () => {
  const routes = {
    'https://blog.dapr.io/sitemap.xml': await fixture('sitemap.xml'),
    'https://blog.dapr.io/index.xml': new SourceError('blog', 'HTTP 503'),
  };
  const result = await readBlog({ blog, getText: fakeGetText(routes) });
  assert.equal(result.items.length, 2);
  assert.equal(result.warnings.length, 1);
});

test('one source failing while the other succeeds: the failure names its source', async () => {
  const pageResult = await readPages({ pages, getText: fakeGetText(pageRoutes) });
  assert.equal(pageResult.items.length, 2);
  await assert.rejects(
    readBlog({ blog, getText: fakeGetText({}) }),
    (error) => error instanceof SourceError && error.source === 'blog' && /cannot reach/.test(error.message),
  );
});

test('the post body excludes the title, the byline and the previous/next navigation', async () => {
  const html = await fixture('post.html');
  const body = extractPostBody(html);
  assert.doesNotMatch(body, /<h1/);
  assert.doesNotMatch(body, /td-byline/);
  assert.doesNotMatch(body, /Previous/);
  assert.match(body, /upgrade notes/);
});

test('a page without a post body is a readable error for that item only', () => {
  assert.throws(() => extractPostBody('<html><body>maintenance</body></html>'), (error) => error instanceof SourceError);
});

test('HTML converts to Markdown with headings, code, links, lists, quotes and images kept', async () => {
  const markdown = htmlToMarkdown(extractPostBody(await fixture('post.html')), {
    baseUrl: 'https://blog.dapr.io/posts/2026/10/22/dapr-v1.19-is-now-available/',
  });
  assert.match(markdown, /^We’re excited to announce \*\*Dapr 1\.19\*\*\. See the \[upgrade notes\]\(https:\/\/blog\.dapr\.io\/posts\/2026\/10\/22\/dapr-v1\.19-is-now-available\/#upgrading\)\./m);
  assert.match(markdown, /^## Upgrading to Dapr 1\.19$/m);
  assert.match(markdown, /Use `dapr upgrade` to move forward\./);
  assert.match(markdown, /```bash\n# install the CLI\ndapr upgrade --runtime-version 1\.19\n```/);
  assert.match(markdown, /^- Workflow performance$/m);
  assert.match(markdown, /^- Binary Store\n  - alpha$/m);
  assert.match(markdown, /^> A note from the team\.$/m);
  assert.match(markdown, /!\[Release highlights\]\(https:\/\/blog\.dapr\.io\/posts\/2026\/10\/22\/dapr-v1\.19-is-now-available\/dapr-release-1\.19-v3\.png\)/);
});

test('plain text for the size bound and the hash drops markup and entities', async () => {
  const text = htmlToText(extractPostBody(await fixture('post.html')));
  assert.doesNotMatch(text, /<|&rsquo;/);
  assert.match(text, /We’re excited/);
});

test('official URLs map to page and blog ids; other URLs map to nothing', () => {
  assert.equal(pageIdFromUrl('https://dapr.io/community/program/'), 'page:community/program');
  assert.equal(pageIdFromUrl('https://example.com/learn/'), null);
  assert.equal(blogIdFromUrl('https://blog.dapr.io/posts/2022/07/08/dapr-v1.8-is-now-available/'), 'blog:2022/07/08/dapr-v1.8-is-now-available');
  assert.equal(blogIdFromUrl('https://medium.com/posts/2022/07/08/x/'), null);
});
