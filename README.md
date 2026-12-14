# [Dapr 中国社区](https://cn.dapr.io)

The website of the Dapr Chinese community, built with [Astro](https://astro.build) and [Pagefind](https://pagefind.app).

The site was migrated from Hugo. Its content, URLs and feeds are unchanged; see `scripts/hugo-urls.txt` for the list of URLs it must keep serving. The standalone pages of the Hugo site (介绍, 会议, 翻译 and their sub-pages, 成员) are now tag archives or existing pages, so their URLs were removed from that list on purpose. Likewise, the Chinese-path URLs of tags and authors were retired: `scripts/retired-urls.txt` maps each one to its ASCII replacement, for redirects on the host.

## Requirements

- Node.js 24
- pnpm, enabled with corepack. The version comes from `packageManager` in `package.json`.

Go and Hugo are not needed.

## Install

```bash
corepack enable
pnpm install
```

## Develop

```bash
pnpm run dev
```

The dev server runs at <http://localhost:4321> and reloads when you save a file. It does not load analytics.

## Build

```bash
pnpm run build     # writes dist/, then the Pagefind search index in dist/pagefind
pnpm run preview   # serves dist/ at http://localhost:4321
```

## Verify

```bash
pnpm run verify    # builds the site, then runs the route and content checks
pnpm run check     # type-checks the project with astro check
pnpm test          # runs the unit tests
```

`verify` fails when:

- a URL in `scripts/hugo-urls.txt` is not produced by the build (route parity);
- an entry has invalid front matter, names an unknown author, links to a page that is not built, or uses a missing image.

External images are listed, not checked. The build also fails on a missing local image.

## Write content

Content lives in `src/content/`.

| Path | What it is | URL |
| --- | --- | --- |
| `post/<folder>/index.md` | Blog post | `/post/<folder>/` |
| `event/<folder>/index.md` | Event | `/event/<folder>/` |
| `publication/<folder>/index.md` | Publication | `/publication/<folder>/` |
| `authors/<id>/index.md` | Author profile | `/author/<id>/` (the folder name) |
| `tag/<slug>/index.md` | Tag description, shown above the tag's entries | `/tag/<slug>/` |
| `pages/home/*.md` | Home-page widgets | none (headless) |
| `site/**/*.md` | Chinese adaptations of official Dapr pages | `/<id>/` (including nested paths) |
| `case/**/*.md` | User-case section (former `dapr-cn-site-case`) | `/case/<path>/` |
| `source/**/*.md` | Source-study section (former `dapr-cn-site-source`) | `/source/<path>/` |

A post looks like this:

```markdown
---
title: "Dapr v1.11 正式发布"
authors:
  - "zhangshanyou"        # the author's folder name in src/content/authors/
date: "2023-06-14"
tags:
  - "Dapr"
summary: "一句话摘要，用作搜索结果和页面描述。"
---

正文使用 Markdown。
```

- **Images:** put them in the entry's folder and refer to them relatively, for example `![alt](images/cover.avif)`. A `featured.*` file in the folder is the card cover, and `avatar.*` in an author folder is the avatar.
- **Dates:** use a quoted date (`"2023-06-14"`). Events may include a time with an offset (`"2023-07-23T09:00:00+08:00"`). An event is listed as upcoming until its start time passes, and this is evaluated at build time.
- **Tags:** each tag gets an archive at `/tag/<slug>/`. Upper-case letters become lower-case and spaces become `-`, as before. Public URLs are ASCII only, so a tag whose name is not ASCII (such as `翻译`) needs a tag description whose folder is its ASCII slug (`tag/translation/`); the build fails without one. `pnpm run verify` fails on any non-ASCII route, `href` or `id`. Heading anchors are ASCII too: a heading with non-ASCII text gets its ASCII words plus a short hash (`scripts/lib/heading-ids.mjs`), so `dapr是什么` becomes `#dapr-<hash>`; ASCII headings keep their id.
- **Tag descriptions:** a folder `tag/<slug>/` with an `index.md` (`title` is the tag name, the folder name is the URL) adds a text above that tag's entries. A tag with a description and no entries still gets its page. Use it instead of a separate page.
- **Authors:** an author the entry names must have a profile, or the build fails.

### Section pages (`case` and `source`)

The user-case and source-study sections are Markdown pages whose URL is their path inside the folder:

| File | URL |
| --- | --- |
| `case/index.md` | `/case/` (the section landing) |
| `case/join/pr.md` | `/case/join/pr/` |
| `case/join/index.md` | `/case/join/` (a folder's `index.md` is its page) |

- **Front matter:** `title` (required), `summary` (optional, used as the description), `weight` (optional number; lower comes first in the section list and in the previous and next links, pages without a weight come last, ties sort by title), and `draft: true` to leave a page out of the build.
- **Landing pages:** `lead` is a paragraph, and `groups` holds cards. Each group has an optional `title` and a `cards` list. A card with `href` is one link; a card without `href` is plain text.
- **Section list and navigation:** every page shows a breadcrumb, the list of pages in its folder with the current one marked, and previous and next links. Nothing needs to be added to the navigation for a new page.
- **Body text:** the Markdown body is what search indexes. Do not put the page title in the body; the layout shows it.
- **Images:** keep them in an `images/` folder beside the Markdown and refer to them relatively. The build fails on a missing one. `.xmind` downloads go in `public/source/<path>/` so the old URL stays the same.

## Official Dapr content

The homepage overview and the twelve pages in `src/content/site/` are Chinese
adaptations of [dapr/website](https://github.com/dapr/website/tree/460d369), pinned
to commit `460d369` (2026-11-06). They are not a Chinese mirror of docs.dapr.io.
Existing Chinese posts and archives remain at their original URLs; `/events/` is
the global events overview, while `/event/` is the Chinese community archive.

New and changed official content is translated by a scheduled HAGI Code run
(see [Scheduled translation of official content](#scheduled-translation-of-official-content)).
The run only places what it checked, verifies the site, and commits locally; it
never pushes.

### Scheduled translation of official content

The sync reads the official pages (`content/<path>/_index.md` in `dapr/website`,
branch `master`) and the official blog (`blog.dapr.io`: sitemap for the full
history, RSS for titles) from their public origin. It compares them with
`official-sync/manifest.json` and classifies each item:

| Class | Meaning | Picked |
| --- | --- | --- |
| `new` | no translation; a page, or a post dated after `sources.blog.baselineDate` | yes, newest first |
| `changed` | translated (or adopted), and the source hash differs | yes, after `new` |
| `backfill` | no translation; a post dated before the baseline | yes, last |
| `fresh`, `adopted` | translation matches the current source | no |
| `skipped` | excluded in `official-sync/config.yaml`, or the source cannot be read | no |
| `blocked` | failed three times; a person releases it | no |

`official-sync/config.yaml` holds the sources, the baseline, `limits.maxItems`
(3 per run), `limits.maxSourceBytes` (120000 bytes of source Markdown per run),
the translation author id and the exclusions. Scripts are in `scripts/official-sync/`,
Node built-ins plus the `yaml` package. Every command below runs from this
repository's root.

```bash
pnpm run official:test                       # the sync's own tests, no network
pnpm run official:status                     # manifest counts and consistency, no network
pnpm run official:scan                       # read-only: counts and the work list (reads the live sources)
pnpm run official:scan --show blog:2026/10/22/dapr-v1.19-is-now-available   # source Markdown of one item
pnpm run official:adopt                      # one-time: record existing translations (writes the manifest only)
pnpm run official:check --id <id> --draft <file>      # check a draft (no write)
pnpm run official:run start               # clean-start check, takes the run lock, records backlog
pnpm run official:place --run <runId> --id <id> --draft <file>   # check, then place and record
pnpm run official:place --run <runId> --id <id> --fail "<reason>" # record a failed attempt
pnpm run official:rollback --run <runId> --reason "<why>"        # undo this run's placements
pnpm run official:run finish --run <runId> [--notes <file>]      # write the run report, release the lock
```

Add `--json` to `official:scan`, `official:status` or `official:adopt` for machine-readable output.

**Content rules** (enforced by `check`; the hard ones fail a draft, the soft ones are
listed in the run report as flags):

- A translated page keeps `title`, `description` and `source` (the official URL) in
  its front matter, and no other keys except `intro` and `draft`.
- A translated post's title starts with `[译]`, its `date` is a quoted
  `YYYY-MM-DD`, its tags include `博客翻译`, and its only author is the translation
  profile `ai-translation` (`src/content/authors/ai-translation/`). Its body begins
  with a note that links the original post.
- Headings (except level 1), fenced code (apart from comments), and link and image
  targets of the source are kept. A draft may add only the link to the original.
- No `script`, `form`, `iframe`, `embed` or `object` markup. An external image is
  kept and listed as unchecked.
- Terms follow the docs glossary (`repos/v1.19_zh`, read only): a term with a
  preferred translation is flagged when the draft does not use it.

**Rules for the run** (`.hagicode/prompts/dapr-cn-site-official-translation.md` in the dapr-cn-mono root):
the run stops unless the site repository is on `main` with nothing uncommitted;
it never pushes, branches, opens a PR, deploys or uses `--no-verify`. `pnpm run verify`
must pass after the last placement, or the run rolls back its own placements.
`official-sync/runs/run.lock` (ignored by git) makes one run at a time; the reports
and journals in `official-sync/runs/` are the review trail.

The manifest is written only by these scripts. Do not edit it by hand: `status`
reports an entry whose checksum does not match, and names it.

Each adapted page requires `title`, `description` and an official `source` URL.
`intro` is optional and `draft: true` excludes a page from routes and the sitemap.
The Markdown body is searchable. The homepage data lives in
`src/data/official-home.ts`; its sections retain the source's active use cases,
APIs (including alpha labels), value propositions, cases, adopter list and
commercial resource links. Commented-out upstream entries are not published.
Video and playlist URLs remain external links rather than automatically loaded
third-party players. No registration forms, tracking IDs or vendor scripts
were imported.

Copied artwork is in `public/media/official/`. The source's Apache-2.0 license is
preserved there as `LICENSE`; Fluent icons are MIT-licensed (see `icons/README.md`).
Third-party marks retain their owners' rights and original appearance.
The upstream diagram attribution is retained in `icons/README.md`. Missing
upstream `bot`, `lock-shield` and `shield-checkmark` icons are represented by
the supplied `chat` and `shield-lock` icons.
The copied `diagrams/apis.svg` restores missing XML namespace declarations in
the embedded PHP metadata and Rust logo so browsers can render the standalone SVG.

Statements such as the productivity figure, case-study quotations and service
prices are attributed translations, not independent community measurements,
endorsements or service commitments. Legal links in the footer belong to the
Dapr project and are explicitly not this site's policies.

## Search, feeds and analytics

- Search is Pagefind. It indexes the body of posts, events, publications, adapted official pages and the `/case/` and `/source/` section pages, and needs a build (`pnpm run build`) to exist.
- RSS is at `/index.xml`, the sitemap at `/sitemap.xml`, and `robots.txt` points to the sitemap.
- Google Analytics (`G-J4DYYVC8KL`) loads on production builds only.

## Known limits

- The `/source/` and `/case/` sections are built from `src/content/source/` and `src/content/case/`. The Hugo search pages `/source/search/` and `/case/search/` are retired (see `scripts/retired-urls.txt`); the header search covers the section pages.
- Seven images are hotlinked from `wework.qpic.cn`. `verify` lists them but does not check them.
- `scripts/convert-front-matter.mjs` was the one-off migration from the Hugo sources. Those sources have been removed, so the script is kept only as a record.

## Layout

```
src/
  config/       site settings and navigation
  content/      posts, events, publications, authors, tag descriptions and home widgets
  content.config.ts   collection schemas
  components/   header, footer, search, cards, home sections
  layouts/      base page and article layout
  lib/          URLs, tags, dates, events
  data/         translated official homepage data
  pages/        routes (adapted official pages use `[...id].astro`)
  styles/       theme tokens and base CSS
public/         logo, images and robots.txt, served as they are
scripts/        verification and migration scripts, hugo-urls.txt
tests/          unit tests
```

## License

MIT License. See [LICENSE.md](LICENSE.md).
