import { test } from 'node:test';
import assert from 'node:assert/strict';
import { copyFile, mkdir, mkdtemp, readFile, readdir, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createHash } from 'node:crypto';
import { parseConfig } from '../scripts/official-sync/lib/config.mjs';
import { sha256Of } from '../scripts/official-sync/lib/hash.mjs';
import { verifyManifest, readManifest } from '../scripts/official-sync/lib/manifest.mjs';
import { runAdopt } from '../scripts/official-sync/adopt.mjs';
import { createGetText } from '../scripts/official-sync/lib/sources.mjs';

const here = path.dirname(fileURLToPath(import.meta.url));
const fixtureDir = path.join(here, 'fixtures/official-sync');
const repoRoot = path.resolve(here, '..');
const COMMIT = 'c'.repeat(40);

const config = parseConfig(`
translationAuthor: ai-translation
git: { defaultBranch: main }
sources:
  pages: { repo: dapr/website, branch: master, pinnedRef: "460d369", contentDir: content }
  blog: { origin: "https://blog.dapr.io", sitemapPath: /sitemap.xml, feedPath: /index.xml, baselineDate: "2022-07-08" }
limits: { maxItems: 3, maxSourceBytes: 120000 }
glossary: { path: g.json }
`);

const OFFICIAL_LEARN = '---\ntitle: Learn\n---\n# Learn\n';
const OFFICIAL_PROGRAM = '# Program\n';
const OFFICIAL_POST = await readFile(path.join(fixtureDir, 'post.html'), 'utf8');

async function fakeNetwork() {
  const routes = {
    'https://api.github.com/repos/dapr/website/commits/460d369': JSON.stringify({ sha: COMMIT }),
    [`https://api.github.com/repos/dapr/website/git/trees/${COMMIT}?recursive=1`]: JSON.stringify({
      truncated: false,
      tree: [
        { path: 'content/learn/_index.md', type: 'blob' },
        { path: 'content/community/program/_index.md', type: 'blob' },
      ],
    }),
    [`https://raw.githubusercontent.com/dapr/website/${COMMIT}/content/learn/_index.md`]: OFFICIAL_LEARN,
    [`https://raw.githubusercontent.com/dapr/website/${COMMIT}/content/community/program/_index.md`]: OFFICIAL_PROGRAM,
    'https://blog.dapr.io/sitemap.xml': await readFile(path.join(fixtureDir, 'sitemap.xml'), 'utf8'),
    'https://blog.dapr.io/index.xml': await readFile(path.join(fixtureDir, 'feed.xml'), 'utf8'),
    'https://blog.dapr.io/posts/2022/07/08/dapr-v1.8-is-now-available/': OFFICIAL_POST,
  };
  return createGetText({
    fetchImpl: async (url) => (url in routes ? new Response(routes[url], { status: 200 }) : new Response('', { status: 404 })),
  });
}

async function makeLayout() {
  const dir = await mkdtemp(path.join(tmpdir(), 'official-adopt-'));
  const site = path.join(dir, 'site');
  await mkdir(path.join(site, 'official-sync'), { recursive: true });
  await mkdir(path.join(site, 'src/content/site/community'), { recursive: true });
  await mkdir(path.join(site, 'src/content/post/202207-dapr-release-18'), { recursive: true });
  await mkdir(path.join(site, 'src/content/post/202301-medium-reprint'), { recursive: true });
  await mkdir(path.join(site, 'src/content/post/202302-no-link'), { recursive: true });
  await writeFile(path.join(site, 'src/content/site/learn.md'), '---\ntitle: "学习"\ndescription: "d"\nsource: "https://dapr.io/learn/"\n---\n\n正文\n');
  await writeFile(path.join(site, 'src/content/site/community/program.md'), '---\ntitle: "项目"\ndescription: "d"\nsource: "https://dapr.io/community/program/"\n---\n\n正文\n');
  await writeFile(path.join(site, 'src/content/site/private.md'), '---\ntitle: "私"\ndescription: "d"\nsource: "https://example.com/private/"\n---\n\n正文\n');
  await writeFile(
    path.join(site, 'src/content/post/202207-dapr-release-18/index.md'),
    '---\ntitle: "[译]Dapr v1.8 正式发布"\n---\n> 原文 [Dapr v1.8 is now available](https://blog.dapr.io/posts/2022/07/08/dapr-v1.8-is-now-available/)\n\n正文\n',
  );
  await writeFile(
    path.join(site, 'src/content/post/202301-medium-reprint/index.md'),
    '---\ntitle: "[译] other"\n---\n> 原文 [x](https://medium.com/some-post)\n\n正文\n',
  );
  await writeFile(path.join(site, 'src/content/post/202302-no-link/index.md'), '---\ntitle: "[译] none"\n---\n正文\n');
  await copyFile(path.join(repoRoot, 'official-sync/config.yaml'), path.join(site, 'official-sync/config.yaml'));
  return { dir, site };
}

async function digestTree(dir) {
  const out = {};
  for (const entry of await readdir(dir, { recursive: true, withFileTypes: true })) {
    if (!entry.isFile()) continue;
    const full = path.join(entry.parentPath ?? entry.path, entry.name);
    out[path.relative(dir, full)] = createHash('sha256').update(await readFile(full)).digest('hex');
  }
  return out;
}

test('adoption records the paired pages and posts and lists the unpairable ones', async () => {
  const { dir, site } = await makeLayout();
  try {
    const contentBefore = await digestTree(path.join(site, 'src/content'));
    const result = await runAdopt({ siteRoot: site, config, getText: await fakeNetwork() });

    assert.deepEqual(result.recorded.sort(), ['blog:2022/07/08/dapr-v1.8-is-now-available', 'page:community/program', 'page:learn'].sort());
    assert.deepEqual(
      result.unpaired.map((item) => item.path).sort(),
      ['src/content/post/202301-medium-reprint/index.md', 'src/content/post/202302-no-link/index.md', 'src/content/site/private.md'],
    );
    assert.match(result.unpaired.find((item) => item.path.endsWith('medium-reprint/index.md')).reason, /not in the official blog sitemap|no link/);

    const manifest = await readManifest(path.join(site, 'official-sync/manifest.json'));
    assert.deepEqual(verifyManifest(manifest), []);
    const learn = manifest.entries['page:learn'];
    assert.equal(learn.status, 'adopted');
    assert.equal(learn.sourceUrl, 'https://dapr.io/learn/');
    assert.equal(learn.sourceRef, COMMIT);
    assert.equal(learn.sourceHash, sha256Of(OFFICIAL_LEARN));
    assert.equal(learn.targetPath, 'src/content/site/learn.md');
    assert.equal(manifest.entries['blog:2022/07/08/dapr-v1.8-is-now-available'].targetPath, 'src/content/post/202207-dapr-release-18/index.md');

    assert.deepEqual(await digestTree(path.join(site, 'src/content')), contentBefore, 'no content file changed');
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

test('running adoption again records nothing new and keeps the manifest', async () => {
  const { dir, site } = await makeLayout();
  try {
    await runAdopt({ siteRoot: site, config, getText: await fakeNetwork() });
    const first = await readFile(path.join(site, 'official-sync/manifest.json'), 'utf8');
    const second = await runAdopt({ siteRoot: site, config, getText: await fakeNetwork() });
    assert.deepEqual(second.recorded, []);
    assert.equal(second.alreadyRecorded.length, 3);
    assert.equal(await readFile(path.join(site, 'official-sync/manifest.json'), 'utf8'), first);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});
