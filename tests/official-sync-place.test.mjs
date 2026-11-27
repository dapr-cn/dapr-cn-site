import { test } from 'node:test';
import assert from 'node:assert/strict';
import { copyFile, mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseConfig } from '../scripts/official-sync/lib/config.mjs';
import { parseGlossary } from '../scripts/official-sync/lib/glossary.mjs';
import { sha256Of } from '../scripts/official-sync/lib/hash.mjs';
import { emptyManifest, readManifest, withEntry, writeManifest } from '../scripts/official-sync/lib/manifest.mjs';
import { acquireLock, RunError, readJournal } from '../scripts/official-sync/lib/run.mjs';
import { placeItem, recordFailure } from '../scripts/official-sync/place.mjs';
import { rollbackRun } from '../scripts/official-sync/rollback.mjs';
import { finish } from '../scripts/official-sync/run.mjs';

const here = path.dirname(fileURLToPath(import.meta.url));
const repoRoot = path.resolve(here, '..');
const RUN = '20261127T000000Z-test';
const COMMIT = 'd'.repeat(40);

const config = parseConfig(`
translationAuthor: ai-translation
git: { defaultBranch: main }
sources:
  pages: { repo: dapr/website, branch: master, pinnedRef: "460d369", contentDir: content }
  blog: { origin: "https://blog.dapr.io", sitemapPath: /sitemap.xml, feedPath: /index.xml, baselineDate: "2023-06-12" }
limits: { maxItems: 3, maxSourceBytes: 120000 }
glossary: { path: g.json }
`);
const context = {
  translationAuthor: 'ai-translation',
  authors: new Set(['ai-translation']),
  glossary: parseGlossary('{"terms":[],"doNotTranslate":[]}'),
};

const OLD_LEARN_SOURCE = '---\ntitle: Learn\n---\n## Start\n\nOld text.\n';
const NEW_LEARN_SOURCE = '---\ntitle: Learn\n---\n## Start\n\nNew text.\n';
const LEARN_SOURCE_URL = 'https://dapr.io/learn/';
const OLD_LEARN_TRANSLATION = '---\ntitle: "学习"\ndescription: "旧"\nsource: "https://dapr.io/learn/"\n---\n\n## 开始\n\n旧正文。\n';
const NEW_LEARN_DRAFT = '---\ntitle: "学习"\ndescription: "新"\nsource: "https://dapr.io/learn/"\n---\n\n## 开始\n\n新正文。\n';

const POST_ID = 'blog:2026/10/22/new-post';
const POST_SOURCE = '## Intro\n\nDapr is a runtime.\n';
const POST_URL = 'https://blog.dapr.io/posts/2026/10/22/new-post/';
const POST_DRAFT = `---
title: "[译] 新文章"
date: "2026-10-22"
authors:
  - "ai-translation"
tags:
  - "博客翻译"
---
> 原文：[new](${POST_URL})

## 介绍

Dapr 是一个运行时。
`;

const OTHER_POST_TEXT = '---\ntitle: "[译] 早先的文章"\ndate: "2023-06-12"\nauthors:\n  - "ai-translation"\ntags:\n  - "博客翻译"\n---\n> 原文\n\n正文。\n';

async function makeSite() {
  const dir = await mkdtemp(path.join(tmpdir(), 'official-place-'));
  const site = path.join(dir, 'site');
  await mkdir(path.join(site, 'official-sync'), { recursive: true });
  await mkdir(path.join(site, 'src/content/site'), { recursive: true });
  await mkdir(path.join(site, 'src/content/post/202306-earlier'), { recursive: true });
  await mkdir(path.join(site, 'src/content/authors/ai-translation'), { recursive: true });
  await copyFile(path.join(repoRoot, 'official-sync/config.yaml'), path.join(site, 'official-sync/config.yaml'));
  await copyFile(path.join(repoRoot, 'src/content/authors/ai-translation/index.md'), path.join(site, 'src/content/authors/ai-translation/index.md'));
  await writeFile(path.join(site, 'src/content/site/learn.md'), OLD_LEARN_TRANSLATION);
  await writeFile(path.join(site, 'src/content/post/202306-earlier/index.md'), OTHER_POST_TEXT);

  const adoptedLearn = {
    kind: 'page',
    sourceUrl: LEARN_SOURCE_URL,
    sourceRef: COMMIT,
    sourceHash: sha256Of(OLD_LEARN_SOURCE),
    targetPath: 'src/content/site/learn.md',
    status: 'adopted',
    attempts: 0,
    translatedAt: null,
  };
  const earlierPost = {
    kind: 'blog',
    sourceUrl: 'https://blog.dapr.io/posts/2023/06/12/earlier/',
    sourceRef: '2023-06-12',
    sourceHash: sha256Of('earlier source'),
    targetPath: 'src/content/post/202306-earlier/index.md',
    status: 'translated',
    attempts: 0,
    translatedAt: '2023-07-01T00:00:00.000Z',
  };
  let manifest = withEntry(emptyManifest(), 'page:learn', adoptedLearn);
  manifest = withEntry(manifest, 'blog:2023/06/12/earlier', earlierPost);
  await writeManifest(path.join(site, 'official-sync/manifest.json'), manifest);
  return { dir, site };
}

const learnSource = { sourceUrl: LEARN_SOURCE_URL, sourceRef: COMMIT, sourceHash: sha256Of(NEW_LEARN_SOURCE), markdown: NEW_LEARN_SOURCE };
const postSource = { sourceUrl: POST_URL, sourceRef: '2026-10-22T03:00:00+00:00', sourceHash: sha256Of(POST_SOURCE), markdown: POST_SOURCE };

test('placing needs the run lock held by this run', async () => {
  const { dir, site } = await makeSite();
  try {
    await assert.rejects(
      placeItem({ siteRoot: site, runId: RUN, id: 'page:learn', draftText: NEW_LEARN_DRAFT, source: learnSource, config, context }),
      (error) => error instanceof RunError && /no run lock/.test(error.message),
    );
    assert.equal(await readFile(path.join(site, 'src/content/site/learn.md'), 'utf8'), OLD_LEARN_TRANSLATION);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

test('a draft that fails the check is not placed', async () => {
  const { dir, site } = await makeSite();
  try {
    await acquireLock(site, RUN);
    // Heading levels are not compared for a page (it is data-driven); embedded markup is a hard rule for every page.
    const bad = `${NEW_LEARN_DRAFT}\n<iframe src="https://video.example.com/x"></iframe>\n`;
    await assert.rejects(
      placeItem({ siteRoot: site, runId: RUN, id: 'page:learn', draftText: bad, source: learnSource, config, context }),
      (error) => error instanceof RunError && error.errors.length > 0,
    );
    assert.equal(await readFile(path.join(site, 'src/content/site/learn.md'), 'utf8'), OLD_LEARN_TRANSLATION);
    assert.equal(await readJournal(site, RUN), null);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

test('a changed page is replaced, its old text kept in the journal, and its manifest entry updated', async () => {
  const { dir, site } = await makeSite();
  try {
    await acquireLock(site, RUN);
    const result = await placeItem({ siteRoot: site, runId: RUN, id: 'page:learn', draftText: NEW_LEARN_DRAFT, source: learnSource, config, context });
    assert.equal(result.action, 'replaced');
    assert.equal(await readFile(path.join(site, 'src/content/site/learn.md'), 'utf8'), NEW_LEARN_DRAFT);
    const manifest = await readManifest(path.join(site, 'official-sync/manifest.json'));
    assert.equal(manifest.entries['page:learn'].status, 'translated');
    assert.equal(manifest.entries['page:learn'].sourceHash, sha256Of(NEW_LEARN_SOURCE));
    const journal = await readJournal(site, RUN);
    assert.equal(journal.placed[0].previousText, OLD_LEARN_TRANSLATION);
    assert.equal(journal.placed[0].manifestBefore.status, 'adopted');
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

test('a new post is created in a new folder; the folder is recorded for rollback', async () => {
  const { dir, site } = await makeSite();
  try {
    await acquireLock(site, RUN);
    const result = await placeItem({ siteRoot: site, runId: RUN, id: POST_ID, draftText: POST_DRAFT, source: postSource, config, context });
    assert.equal(result.targetPath, 'src/content/post/202610-new-post/index.md');
    assert.equal(result.action, 'created');
    assert.equal(await readFile(path.join(site, result.targetPath), 'utf8'), POST_DRAFT);
    const journal = await readJournal(site, RUN);
    assert.equal(journal.placed[0].createdDirectory, path.join(site, 'src/content/post/202610-new-post'));
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

test('rollback removes only this run\'s files, restores a changed page and its entry, and leaves earlier content alone', async () => {
  const { dir, site } = await makeSite();
  try {
    const earlierBefore = await readFile(path.join(site, 'src/content/post/202306-earlier/index.md'), 'utf8');
    const manifestBefore = await readManifest(path.join(site, 'official-sync/manifest.json'));
    await acquireLock(site, RUN);
    await placeItem({ siteRoot: site, runId: RUN, id: 'page:learn', draftText: NEW_LEARN_DRAFT, source: learnSource, config, context });
    await placeItem({ siteRoot: site, runId: RUN, id: POST_ID, draftText: POST_DRAFT, source: postSource, config, context });

    const rolled = await rollbackRun({ siteRoot: site, runId: RUN, reason: 'verify failed: broken link' });
    assert.deepEqual(rolled.removed, ['src/content/post/202610-new-post/index.md']);
    assert.deepEqual(rolled.restored, ['src/content/site/learn.md']);
    assert.equal(existsSync(path.join(site, 'src/content/post/202610-new-post')), false, 'the folder this run created is gone');
    assert.equal(await readFile(path.join(site, 'src/content/site/learn.md'), 'utf8'), OLD_LEARN_TRANSLATION);
    assert.equal(await readFile(path.join(site, 'src/content/post/202306-earlier/index.md'), 'utf8'), earlierBefore);

    const manifest = await readManifest(path.join(site, 'official-sync/manifest.json'));
    assert.equal(manifest.entries['page:learn'].status, 'adopted', 'the page keeps its adopted translation');
    assert.equal(manifest.entries['page:learn'].sourceHash, manifestBefore.entries['page:learn'].sourceHash);
    assert.equal(manifest.entries['page:learn'].attempts, 1, 'the failed verification is counted');
    assert.equal(manifest.entries[POST_ID].status, 'failed');
    assert.equal(manifest.entries[POST_ID].attempts, 1);
    assert.deepEqual(manifest.entries['blog:2023/06/12/earlier'], manifestBefore.entries['blog:2023/06/12/earlier'], 'earlier entry unchanged');

    await assert.rejects(rollbackRun({ siteRoot: site, runId: RUN, reason: 'again' }), (error) => /already rolled back/.test(error.message));
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

test('three failed attempts block an item; an existing translation keeps its status until then', async () => {
  const { dir, site } = await makeSite();
  try {
    await acquireLock(site, RUN);
    const first = await recordFailure({ siteRoot: site, runId: RUN, id: 'page:learn', source: learnSource, reason: 'heading mismatch' });
    assert.deepEqual(first, { id: 'page:learn', attempts: 1, status: 'adopted' });
    await recordFailure({ siteRoot: site, runId: RUN, id: 'page:learn', source: learnSource, reason: 'heading mismatch' });
    const third = await recordFailure({ siteRoot: site, runId: RUN, id: 'page:learn', source: learnSource, reason: 'heading mismatch' });
    assert.deepEqual(third, { id: 'page:learn', attempts: 3, status: 'blocked' });
    const manifest = await readManifest(path.join(site, 'official-sync/manifest.json'));
    assert.equal(manifest.entries['page:learn'].lastError, 'heading mismatch');
    assert.equal(manifest.entries['page:learn'].targetPath, 'src/content/site/learn.md', 'the file is still recorded');
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

test('a second run cannot take the lock while one holds it, and names the holder', async () => {
  const { dir, site } = await makeSite();
  try {
    await acquireLock(site, RUN, new Date('2026-11-27T00:00:00Z'));
    await assert.rejects(acquireLock(site, 'other-run'), (error) => error instanceof RunError && error.holder.runId === RUN);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

test('a placement made after a rollback is undone by the next rollback, and nothing is undone twice', async () => {
  const { dir, site } = await makeSite();
  const learn = path.join(site, 'src/content/site/learn.md');
  try {
    await acquireLock(site, RUN);
    await placeItem({ siteRoot: site, runId: RUN, id: 'page:learn', draftText: NEW_LEARN_DRAFT, source: learnSource, config, context });
    await rollbackRun({ siteRoot: site, runId: RUN, reason: 'first' });
    assert.equal(await readFile(learn, 'utf8'), OLD_LEARN_TRANSLATION);

    await placeItem({ siteRoot: site, runId: RUN, id: 'page:learn', draftText: NEW_LEARN_DRAFT, source: learnSource, config, context });
    assert.equal(await readFile(learn, 'utf8'), NEW_LEARN_DRAFT);
    const second = await rollbackRun({ siteRoot: site, runId: RUN, reason: 'second' });
    assert.deepEqual(second.restored, ['src/content/site/learn.md']);
    assert.equal(await readFile(learn, 'utf8'), OLD_LEARN_TRANSLATION);

    const journal = await readJournal(site, RUN);
    assert.equal(journal.rollbacks.length, 2);
    assert.equal(journal.rollbacks[1].upTo, 2);
    await assert.rejects(
      rollbackRun({ siteRoot: site, runId: RUN, reason: 'third' }),
      (error) => error instanceof RunError && /already rolled back and nothing has been placed since/.test(error.message),
    );
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

test('the run report shows the rollback, the placement made after it, and the failed attempt', async () => {
  const { dir, site } = await makeSite();
  try {
    await acquireLock(site, RUN);
    await placeItem({ siteRoot: site, runId: RUN, id: 'page:learn', draftText: NEW_LEARN_DRAFT, source: learnSource, config, context });
    await rollbackRun({ siteRoot: site, runId: RUN, reason: 'verify failed: test' });
    await placeItem({ siteRoot: site, runId: RUN, id: 'page:learn', draftText: NEW_LEARN_DRAFT, source: learnSource, config, context });

    const offline = async () => {
      throw new Error('offline');
    };
    const result = await finish({ siteRoot: site, runId: RUN, notes: '', getText: offline, now: new Date('2026-11-27T01:00:00Z') });
    assert.equal(result.status, 'rolled back (verify failed: test); placed again: 1');
    const report = await readFile(result.report, 'utf8');
    assert.match(report, /## Placed \(1\)\n- page:learn -> src\/content\/site\/learn\.md \(replaced\)/);
    assert.match(report, /## Rolled back\n- [^\n]+: verify failed: test \(undid 1: src\/content\/site\/learn\.md\)/);
    assert.match(report, /- page:learn: rolled back: verify failed: test \(attempt 1, adopted\)/);
    assert.match(report, /Backlog after is partial: a source was unavailable/);
    assert.equal(existsSync(path.join(site, 'official-sync/runs/run.lock')), false);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});
