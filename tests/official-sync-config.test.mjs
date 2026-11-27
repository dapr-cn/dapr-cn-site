import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { DEFAULT_SITE_ROOT, ConfigError, loadConfig, parseConfig, validateConfig } from '../scripts/official-sync/lib/config.mjs';

const siteRoot = DEFAULT_SITE_ROOT;

test('the committed config loads and names its translation author and sources', async () => {
  const config = await loadConfig(siteRoot);
  assert.equal(config.translationAuthor, 'ai-translation');
  assert.equal(config.sources.pages.repo, 'dapr/website');
  assert.equal(config.sources.pages.pinnedRef, '460d369');
  assert.equal(config.sources.blog.origin, 'https://blog.dapr.io');
  assert.ok(config.limits.maxItems >= 1);
  assert.deepEqual(config.exclusions, []);
});

test('a config without a required key is rejected and the key is named', async () => {
  const text = await readFile(join(siteRoot, 'official-sync/config.yaml'), 'utf8');
  const withoutAuthor = text.replace(/^translationAuthor:.*$/m, '');
  assert.throws(
    () => parseConfig(withoutAuthor),
    (error) => error instanceof ConfigError && error.problems.includes('missing required key: translationAuthor'),
  );
});

test('a nested required key is reported by its dotted path', () => {
  const problems = validateConfig({
    translationAuthor: 'x',
    git: { defaultBranch: 'main' },
    sources: { pages: { repo: 'a/b', branch: 'master', pinnedRef: 'abc', contentDir: 'content' } },
    limits: { maxItems: 3, maxSourceBytes: 1000 },
    glossary: { path: 'g.json' },
  });
  assert.ok(problems.includes('missing required key: sources.blog.origin'));
});

test('limits must be positive integers and the baseline a date', () => {
  const base = parseConfig(
    [
      'translationAuthor: a',
      'git: { defaultBranch: main }',
      'sources:',
      '  pages: { repo: a/b, branch: m, pinnedRef: abc, contentDir: content }',
      '  blog: { origin: "https://x", sitemapPath: /s.xml, feedPath: /i.xml, baselineDate: "2022-07-08" }',
      'limits: { maxItems: 3, maxSourceBytes: 100 }',
      'glossary: { path: g.json }',
    ].join('\n'),
  );
  assert.deepEqual(base.exclusions, []);
  assert.deepEqual(validateConfig({ ...base, limits: { maxItems: 0, maxSourceBytes: 100 } }), [
    'limits.maxItems must be a positive integer',
  ]);
  assert.deepEqual(validateConfig({ ...base, sources: { ...base.sources, blog: { ...base.sources.blog, baselineDate: 'soon' } } }), [
    'sources.blog.baselineDate must be YYYY-MM-DD',
  ]);
});
