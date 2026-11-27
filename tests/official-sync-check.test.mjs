import { test } from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { checkDraft, codeBlocks, headingLevels, linkTargets } from '../scripts/official-sync/check.mjs';
import { asciiHeadingId } from '../scripts/lib/heading-ids.mjs';
import { parseGlossary } from '../scripts/official-sync/lib/glossary.mjs';
import { listAuthors } from '../scripts/official-sync/lib/site.mjs';
import { checkAuthorReferences, loadEntries } from '../scripts/verify-content.mjs';

const here = path.dirname(fileURLToPath(import.meta.url));
const siteRoot = path.resolve(here, '..');

const POST_URL = 'https://blog.dapr.io/posts/2026/10/22/dapr-v1.19-is-now-available/';
const SOURCE = [
  '## Intro',
  '',
  'Dapr is a runtime. Read [the guide](https://docs.dapr.io/guide/).',
  '',
  '```bash',
  '# install',
  'dapr init',
  '```',
  '',
  '### Detail',
  '',
  '![chart](https://blog.dapr.io/img.png)',
  '',
].join('\n');

const GOOD_POST = [
  '---',
  'title: "[译] Dapr 1.19 正式发布"',
  'date: "2026-10-22"',
  'authors:',
  '  - "ai-translation"',
  'tags:',
  '  - "Dapr"',
  '  - "博客翻译"',
  '---',
  `> 原文：[Dapr v1.19 is now available](${POST_URL})`,
  '',
  '## 介绍',
  '',
  'Dapr 是一个运行时。阅读[指南](https://docs.dapr.io/guide/)。',
  '',
  '```bash',
  '# 安装',
  'dapr init',
  '```',
  '',
  '### 细节',
  '',
  '![图表](https://blog.dapr.io/img.png)',
  '',
].join('\n');

const context = {
  translationAuthor: 'ai-translation',
  authors: new Set(['ai-translation', 'zhangshanyou']),
  glossary: parseGlossary(JSON.stringify({ terms: [{ source: 'runtime', target: '运行时' }], doNotTranslate: [] })),
};
const postTarget = { kind: 'blog', path: 'src/content/post/202610-dapr-v1.19/index.md' };
const source = { id: 'blog:2026/10/22/dapr-v1.19-is-now-available', sourceUrl: POST_URL, markdown: SOURCE };

// The site ids of the two translated headings of GOOD_POST, from the rule in scripts/lib/heading-ids.mjs.
const INTRO_ID = asciiHeadingId('介绍', new Set());
const DETAIL_ID = asciiHeadingId('细节', new Set());

const check = (draft, overrides = {}) => checkDraft({ draft, target: postTarget, source, context, ...overrides });
const edit = (from, to) => {
  assert.ok(GOOD_POST.includes(from), `fixture does not contain: ${from}`);
  return GOOD_POST.replace(from, to);
};

test('a complete, correct post passes; its external image is a flag, not an error', async () => {
  const result = await check(GOOD_POST);
  assert.deepEqual(result.errors, []);
  assert.deepEqual(result.flags, ['external image not checked: https://blog.dapr.io/img.png']);
});

test('the title must start with [译]', async () => {
  assert.deepEqual((await check(edit('title: "[译] Dapr 1.19 正式发布"', 'title: "Dapr 1.19"'))).errors.length, 1);
  assert.deepEqual((await check(GOOD_POST)).errors, []);
});

test('the date must be a quoted YYYY-MM-DD string', async () => {
  assert.match((await check(edit('date: "2026-10-22"', 'date: 2026-10-22'))).errors.join('\n'), /quoted YYYY-MM-DD/);
});

test('an unknown author fails; any author other than the translation profile fails', async () => {
  assert.match((await check(edit('  - "ai-translation"', '  - "nobody"'))).errors.join('\n'), /unknown author "nobody"/);
  assert.match((await check(edit('  - "ai-translation"', '  - "zhangshanyou"'))).errors.join('\n'), /must be the translation profile/);
});

test('the 博客翻译 tag is required', async () => {
  assert.match((await check(edit('  - "博客翻译"', '  - "翻译"'))).errors.join('\n'), /tags must include/);
});

test('the note with the original link must open the body', async () => {
  assert.match((await check(edit(`> 原文：[Dapr v1.19 is now available](${POST_URL})`, '> 原文：无链接'))).errors.join('\n'), /note that links the original/);
});

test('a heading level change fails the check', async () => {
  assert.match((await check(edit('### 细节', '## 细节'))).errors.join('\n'), /heading levels differ/);
});

test('a code change fails; a comment change does not', async () => {
  assert.match((await check(edit('dapr init\n```', 'dapr init --latest\n```'))).errors.join('\n'), /code block 1 changed beyond its comments/);
  assert.deepEqual((await check(edit('# 安装', '# 安装（说明）'))).errors, []);
});

test('a link target from the source must survive; an added link must be the original', async () => {
  assert.match((await check(edit('[指南](https://docs.dapr.io/guide/)', '指南'))).errors.join('\n'), /link target from the source is missing/);
  assert.match((await check(edit('阅读[指南]', '阅读[广告](https://ads.example.com/)[指南]'))).errors.join('\n'), /link target not in the source/);
});

test('a draft anchor must be the site id of a heading in the draft', async () => {
  const withAnchor = (anchor) => ({ draft: `${GOOD_POST}\n见[细节](${anchor})。\n`, target: postTarget, source: { ...source, markdown: `${SOURCE}\nSee [the details](#detail).\n` }, context });
  // The id the site gives the translated heading passes.
  assert.deepEqual((await checkDraft(withAnchor(`#${DETAIL_ID}`))).errors, []);
  // The English slug is not the id of any heading in the draft, so it fails.
  assert.match((await checkDraft(withAnchor('#detail'))).errors.join('\n'), /anchor #detail in the draft is not the id of a heading in the draft/);
});

test('a source anchor needs a draft anchor to the same heading, found by position, not by text', async () => {
  const sourceWithAnchor = { ...source, markdown: `${SOURCE}\nSee [the details](#detail).\n` };
  // The source anchor #detail points to the heading "Detail", the 2nd heading. The draft has no anchor to its id, so it fails.
  const missing = await checkDraft({ draft: GOOD_POST, target: postTarget, source: sourceWithAnchor, context });
  assert.ok(missing.errors.join('\n').includes(`the source anchor #detail has no translated anchor to the same heading (expected #${DETAIL_ID} in the draft)`), missing.errors.join('\n'));
  // An anchor to another heading (the 1st, 介绍) does not count, even though the draft has an anchor.
  const otherHeading = await checkDraft({ draft: `${GOOD_POST}\n见[介绍](#${INTRO_ID})。\n`, target: postTarget, source: sourceWithAnchor, context });
  assert.match(otherHeading.errors.join('\n'), /the source anchor #detail has no translated anchor to the same heading/);
  // An anchor to the same heading passes, although its text is the translated one, not "detail".
  const carried = await checkDraft({ draft: `${GOOD_POST}\n见[细节](#${DETAIL_ID})。\n`, target: postTarget, source: sourceWithAnchor, context });
  assert.deepEqual(carried.errors, []);
});

test('an embed, form, iframe or script in the draft fails', async () => {
  for (const markup of ['<iframe src="https://video.example.com/x"></iframe>', '<form action="/signup"></form>', '<script>track()</script>']) {
    assert.match((await check(edit('dapr init\n```', `dapr init\n\`\`\`\n${markup}`))).errors.join('\n'), /script, form, iframe, embed or object/, markup);
  }
});

test('a missing source note and an unknown front matter key both fail', async () => {
  assert.match((await check(edit('title: "[译] Dapr 1.19 正式发布"', 'title: "[译] Dapr 1.19 正式发布"\nunknownKey: 1'))).errors.join('\n'), /unknown front matter key/);
});

test('a glossary term that the draft does not translate is a flag only', async () => {
  const draft = GOOD_POST.replace('Dapr 是一个运行时', 'Dapr 是一个运行环境');
  const result = await check(draft);
  assert.deepEqual(result.errors, []);
  assert.ok(result.flags.some((flag) => flag.includes('"runtime"') && flag.includes('运行时')));
});

test('a page must carry title, description and the official source', async () => {
  const pageTarget = { kind: 'page', path: 'src/content/site/learn.md' };
  const pageSource = { id: 'page:learn', sourceUrl: 'https://dapr.io/learn/', markdown: '---\ntitle: Learn\n---\n## Start\n\nText.\n' };
  const good = '---\ntitle: "学习"\ndescription: "学习 Dapr"\nsource: "https://dapr.io/learn/"\n---\n\n## 开始\n\n正文。\n';
  assert.deepEqual((await checkDraft({ draft: good, target: pageTarget, source: pageSource, context })).errors, []);
  const noDescription = good.replace('description: "学习 Dapr"\n', '');
  assert.match((await checkDraft({ draft: noDescription, target: pageTarget, source: pageSource, context })).errors.join('\n'), /non-empty description/);
  const wrongSource = good.replace('https://dapr.io/learn/', 'https://dapr.io/other/');
  assert.match((await checkDraft({ draft: wrongSource, target: pageTarget, source: pageSource, context })).errors.join('\n'), /front matter source must be/);
});

test('the parsers see headings, code blocks and links outside code', () => {
  assert.deepEqual(headingLevels('# t\n## a\n### b\n```\n## not a heading\n```\n'), [2, 3]);
  assert.equal(codeBlocks('```bash\nx\n```\n```\ny\n```\n').length, 2);
  assert.deepEqual(linkTargets('[a](https://x.example/1) ```\n[b](https://no.example/)\n``` ![c](https://y.example/2.png)'), [
    'https://x.example/1',
    'https://y.example/2.png',
  ]);
});

test('the translation author profile exists and verify:content accepts a fixture post that names it', async () => {
  const authors = await listAuthors(siteRoot);
  assert.ok(authors.has('ai-translation'), 'src/content/authors/ai-translation/index.md is missing');
  const entries = [{ collection: 'post', file: 'fixture/index.md', text: GOOD_POST }];
  assert.deepEqual(checkAuthorReferences(entries, authors), []);
  const realEntries = loadEntries(path.join(siteRoot, 'src/content'));
  assert.ok(realEntries.some((entry) => entry.collection === 'authors' && entry.id === 'ai-translation'));
});

test('an official page is data-driven: its URLs must come from the source, its headings are not compared', async () => {
  const pageTarget = { kind: 'page', path: 'src/content/site/learn.md' };
  const pageSource = {
    id: 'page:learn',
    sourceUrl: 'https://dapr.io/learn/',
    markdown: '---\ntitle: Learn\nlearn:\n  - cta:\n      link: "https://docs.dapr.io/concepts/"\n---\n',
  };
  const draft = '---\ntitle: "学习"\ndescription: "学习 Dapr"\nsource: "https://dapr.io/learn/"\n---\n\n## 核心概念\n\n[学习](https://docs.dapr.io/concepts/)\n';
  const result = await checkDraft({ draft, target: pageTarget, source: pageSource, context });
  assert.deepEqual(result.errors, []);
  assert.ok(result.flags.some((flag) => flag.startsWith('page structure not compared')));
  const invented = draft.replace('https://docs.dapr.io/concepts/)', 'https://example.com/ad)');
  assert.match((await checkDraft({ draft: invented, target: pageTarget, source: pageSource, context })).errors.join('\n'), /not in the official page/);
});
