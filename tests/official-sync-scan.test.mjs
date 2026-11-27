import { test } from 'node:test';
import assert from 'node:assert/strict';
import { copyFile, mkdir, mkdtemp, readFile, readdir, rm, stat, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { classify, classifyItem, workList, sortForReport } from '../scripts/official-sync/lib/classify.mjs';
import { parseConfig } from '../scripts/official-sync/lib/config.mjs';
import { SourceError } from '../scripts/official-sync/lib/errors.mjs';
import { sha256Of } from '../scripts/official-sync/lib/hash.mjs';
import { emptyManifest, withEntry, writeManifest } from '../scripts/official-sync/lib/manifest.mjs';
import { runScan } from '../scripts/official-sync/scan.mjs';
import { createGetText } from '../scripts/official-sync/lib/sources.mjs';

const here = path.dirname(fileURLToPath(import.meta.url));
const fixtureDir = path.join(here, 'fixtures/official-sync');
const repoRoot = path.resolve(here, '..');
const COMMIT = 'b'.repeat(40);

const config = parseConfig(`
translationAuthor: ai-translation
git: { defaultBranch: main }
sources:
  pages: { repo: dapr/website, branch: master, pinnedRef: "460d369", contentDir: content }
  blog: { origin: "https://blog.dapr.io", sitemapPath: /sitemap.xml, feedPath: /index.xml, baselineDate: "2022-07-08" }
limits: { maxItems: 3, maxSourceBytes: 60000 }
glossary: { path: g.json }
`);

const hash = (text) => sha256Of(text);
const SAME = hash('# Learn\n');
const OLD = hash('# Old program\n');

function item(overrides) {
  return {
    id: 'page:x',
    kind: 'page',
    title: 'x',
    sourceUrl: 'https://dapr.io/x/',
    sourceRef: COMMIT,
    sourceHash: SAME,
    date: null,
    bytes: 100,
    ...overrides,
  };
}

const entry = (overrides) => ({
  kind: 'page',
  sourceUrl: 'https://dapr.io/x/',
  sourceRef: '460d369',
  sourceHash: SAME,
  targetPath: 'src/content/site/x.md',
  status: 'adopted',
  attempts: 0,
  translatedAt: null,
  ...overrides,
});

test('each class is assigned from the manifest state and the source hash', () => {
  const cases = [
    [item({ id: 'page:new' }), undefined, 'new'],
    [item({ id: 'blog:2026/x', kind: 'blog', date: '2026-01-01' }), undefined, 'new'],
    [item({ id: 'blog:2019/x', kind: 'blog', date: '2019-01-01' }), undefined, 'backfill'],
    [item({ id: 'page:adopted' }), entry({}), 'adopted'],
    [item({ id: 'page:changed', sourceHash: OLD }), entry({}), 'changed'],
    [item({ id: 'page:fresh' }), entry({ status: 'translated', translatedAt: '2026-11-27T00:00:00Z' }), 'fresh'],
    [item({ id: 'page:blocked' }), entry({ status: 'failed', attempts: 3, lastError: 'draft broke' }), 'blocked'],
    [item({ id: 'page:retry' }), entry({ status: 'failed', attempts: 1, lastError: 'heading mismatch' }), 'new'],
    [item({ id: 'page:skipped', unreadable: 'cannot read the source: HTTP 500' }), undefined, 'skipped'],
  ];
  for (const [candidate, found, expected] of cases) {
    const result = classifyItem(candidate, found, config);
    assert.equal(result.class, expected, `${candidate.id} should be ${expected}`);
    assert.ok(result.reason, `${candidate.id} needs a reason`);
  }
});

test('an exclusion from the config is skipped with its reason', () => {
  const excluded = { ...config, exclusions: [{ id: 'page:x', reason: 'legal page' }] };
  const [result] = classify({ items: [item({ id: 'page:x' })], manifest: emptyManifest(), config: excluded });
  assert.equal(result.class, 'skipped');
  assert.equal(result.reason, 'excluded: legal page');
});

test('the work list is ordered new, changed, backfill, newest first within a class', () => {
  const classified = [
    item({ id: 'blog:2018/a', kind: 'blog', date: '2018-05-01', class: 'backfill' }),
    item({ id: 'page:changed', class: 'changed' }),
    item({ id: 'blog:2024/old', kind: 'blog', date: '2024-01-01', class: 'new' }),
    item({ id: 'blog:2026/new', kind: 'blog', date: '2026-06-01', class: 'new' }),
    item({ id: 'blog:2019/b', kind: 'blog', date: '2019-05-01', class: 'backfill' }),
  ];
  const order = workList(classified, { maxItems: 10, maxSourceBytes: 1e9 }).picked.map((candidate) => candidate.id);
  assert.deepEqual(order, ['blog:2026/new', 'blog:2024/old', 'page:changed', 'blog:2019/b', 'blog:2018/a']);
  assert.deepEqual(
    sortForReport(classified).map((candidate) => candidate.class).slice(0, 2),
    ['new', 'new'],
  );
});

test('the work list stops at maxItems and at maxSourceBytes, and leaves the rest pending', () => {
  const pending = [
    item({ id: 'blog:2026/a', kind: 'blog', date: '2026-03-01', class: 'new', bytes: 40 }),
    item({ id: 'blog:2026/b', kind: 'blog', date: '2026-02-01', class: 'new', bytes: 70 }),
    item({ id: 'blog:2026/c', kind: 'blog', date: '2026-01-01', class: 'new', bytes: 20 }),
    item({ id: 'blog:2026/huge', kind: 'blog', date: '2026-04-01', class: 'new', bytes: 500 }),
  ];
  const result = workList(pending, { maxItems: 2, maxSourceBytes: 100 });
  assert.deepEqual(result.picked.map((candidate) => candidate.id), ['blog:2026/a', 'blog:2026/c']);
  const reasons = Object.fromEntries(result.deferred.map((candidate) => [candidate.id, candidate.reason]));
  assert.match(reasons['blog:2026/huge'], /larger than maxSourceBytes/);
  assert.match(reasons['blog:2026/b'], /maxItems|maxSourceBytes/);
  assert.equal(result.bytes, 60);
});

// ---- integration: runScan over a fake network and a temporary site tree ----

const pageRoutes = {
  'https://api.github.com/repos/dapr/website/commits/master': JSON.stringify({ sha: COMMIT }),
  [`https://api.github.com/repos/dapr/website/git/trees/${COMMIT}?recursive=1`]: JSON.stringify({
    truncated: false,
    tree: [
      { path: 'content/learn/_index.md', type: 'blob' },
      { path: 'content/faq/_index.md', type: 'blob' },
    ],
  }),
  [`https://raw.githubusercontent.com/dapr/website/${COMMIT}/content/learn/_index.md`]: '# Learn\n',
  [`https://raw.githubusercontent.com/dapr/website/${COMMIT}/content/faq/_index.md`]: '# FAQ\n',
};

async function makeSite(manifestEntries = {}) {
  const dir = await mkdtemp(path.join(tmpdir(), 'official-scan-'));
  await mkdir(path.join(dir, 'official-sync'), { recursive: true });
  await mkdir(path.join(dir, 'src/content/site'), { recursive: true });
  await copyFile(path.join(repoRoot, 'official-sync/config.yaml'), path.join(dir, 'official-sync/config.yaml'));
  await writeFile(path.join(dir, 'src/content/site/learn.md'), '---\ntitle: "Learn"\ndescription: "d"\nsource: "https://dapr.io/learn/"\n---\n\n# Learn\n');
  let manifest = emptyManifest();
  for (const [id, fields] of Object.entries(manifestEntries)) manifest = withEntry(manifest, id, fields);
  if (Object.keys(manifestEntries).length > 0) await writeManifest(path.join(dir, 'official-sync/manifest.json'), manifest);
  return dir;
}

async function snapshot(dir) {
  const files = await readdir(dir, { recursive: true, withFileTypes: true });
  const out = {};
  for (const file of files) {
    if (!file.isFile()) continue;
    const full = path.join(file.parentPath ?? file.path, file.name);
    const info = await stat(full);
    out[path.relative(dir, full)] = `${info.size}:${info.mtimeMs}:${(await readFile(full)).toString('base64').slice(0, 64)}`;
  }
  return out;
}

const blogRoutes = async () => ({
  'https://blog.dapr.io/sitemap.xml': await readFile(path.join(fixtureDir, 'sitemap.xml'), 'utf8'),
  'https://blog.dapr.io/index.xml': await readFile(path.join(fixtureDir, 'feed.xml'), 'utf8'),
  'https://blog.dapr.io/posts/2022/07/08/dapr-v1.8-is-now-available/': await readFile(path.join(fixtureDir, 'post.html'), 'utf8'),
  'https://blog.dapr.io/posts/2026/10/22/dapr-v1.19-is-now-available/': await readFile(path.join(fixtureDir, 'post.html'), 'utf8'),
});

test('a scan reads both sources, classifies, lists the work, and leaves the tree unchanged', async () => {
  const site = await makeSite({
    'page:learn': {
      kind: 'page',
      sourceUrl: 'https://dapr.io/learn/',
      sourceRef: '460d369',
      sourceHash: hash('# Learn\n'),
      targetPath: 'src/content/site/learn.md',
      status: 'adopted',
      attempts: 0,
      translatedAt: null,
    },
  });
  try {
    const before = await snapshot(site);
    const routes = { ...pageRoutes, ...(await blogRoutes()) };
    const getText = createGetText({ fetchImpl: async (url) => {
      if (!(url in routes)) return new Response('not found', { status: 404 });
      return new Response(routes[url], { status: 200 });
    } });
    const result = await runScan({ siteRoot: site, config, getText });
    assert.deepEqual(result.sourceErrors, []);
    assert.equal(result.counts.adopted, 1, 'learn is adopted');
    assert.equal(result.counts.new, 2, 'faq and the 2026 post are new');
    assert.equal(result.counts.backfill, 1, 'the 2022 post is older than the baseline');
    assert.equal(result.work.picked[0].id, 'blog:2026/10/22/dapr-v1.19-is-now-available');
    assert.deepEqual(await snapshot(site), before, 'the scan changed no file');
  } finally {
    await rm(site, { recursive: true, force: true });
  }
});

test('an unreachable source is reported and the other source is still classified', async () => {
  const site = await makeSite();
  try {
    const routes = pageRoutes;
    const getText = createGetText({ fetchImpl: async (url) => (url in routes ? new Response(routes[url], { status: 200 }) : new Response('', { status: 503 })) });
    const result = await runScan({ siteRoot: site, config, getText });
    assert.equal(result.sourceErrors.length, 1);
    assert.equal(result.sourceErrors[0].source, 'blog');
    assert.equal(result.counts.new, 2, 'the two pages are still classified');
    assert.equal(result.manifestPresent, false);
  } finally {
    await rm(site, { recursive: true, force: true });
  }
});

test('a post that cannot be converted is skipped with a reason and does not stop the run', async () => {
  const site = await makeSite();
  try {
    const routes = {
      ...pageRoutes,
      ...(await blogRoutes()),
      'https://blog.dapr.io/posts/2022/07/08/dapr-v1.8-is-now-available/': '<html>maintenance</html>',
    };
    const getText = createGetText({ fetchImpl: async (url) => (url in routes ? new Response(routes[url], { status: 200 }) : new Response('', { status: 404 })) });
    const result = await runScan({ siteRoot: site, config, getText });
    const skipped = result.classified.find((candidate) => candidate.id === 'blog:2022/07/08/dapr-v1.8-is-now-available');
    assert.equal(skipped.class, 'skipped');
    assert.match(skipped.reason, /cannot read the source/);
    assert.equal(result.sourceErrors.length, 0);
  } finally {
    await rm(site, { recursive: true, force: true });
  }
});
