# AGENTS.md

Guide for agents working in this repository. The overview for people is in [README.md](README.md).

## What this repository is

The website of the Dapr Chinese community (cn.dapr.io), built with Astro and Pagefind. It was migrated from Hugo; its URLs and feeds must keep working.

- Default branch `main`. Workflow form `local-hub-source`: commit on `main` and push to `origin`, which is the hub. Never push to the `github` remote.
- `.gitea/workflows/sync-main.yml` relays `main` from the hub to GitHub, fast-forward only. Do not add a push mirror or a second sync workflow next to it.
- Node 24 (`.devcontainer/Dockerfile`, CI). pnpm comes from `packageManager` in `package.json`; run `corepack enable` first.

## Commands

| Command | What it does |
| --- | --- |
| `pnpm install` | Install from the lockfile |
| `pnpm run dev` | Dev server on port 4321; no analytics |
| `pnpm run build` | Build `dist/`, then the Pagefind index (`postbuild`) |
| `pnpm run verify` | Build, then `verify:parity` (route parity) and `verify:content` |
| `pnpm run check` | `astro check` |
| `pnpm test` | Unit tests in `tests/` (`*.test.mjs`, `*.test.ts`) |
| `pnpm run official:test` | Official-sync tests, no network |
| `pnpm run official:status` | Manifest counts and consistency, no network |
| `pnpm run official:scan` | Read-only, but reads the live official sources (network) |

Commands that write to the repository (`official:adopt`, `official:place`, `official:rollback`, `official:run`) belong to a scheduled official-sync run. Do not run them ad hoc.

## Layout

| Path | Content |
| --- | --- |
| `src/content/` | Posts, events, publications, authors, tag descriptions, home widgets, `site/`, `case/`, `source/` (collections defined in `src/content.config.ts`) |
| `src/pages/`, `src/layouts/`, `src/components/` | Routes, layouts, components |
| `src/config/`, `src/data/`, `src/lib/`, `src/styles/` | Site settings and navigation, translated homepage data, helpers, theme |
| `public/` | Static files served as they are, including `media/official/` |
| `scripts/` | Verification and migration scripts; `hugo-urls.txt`, `retired-urls.txt`; `official-sync/` |
| `official-sync/` | `config.yaml` (hand-maintained), `manifest.json` (script-written), `runs/` (reports and journals) |
| `tests/` | Unit tests and fixtures |
| `DESIGN.md`, `PRODUCT.md`, `.impeccable/` | Design and product notes; read them before a UI change |

`dist/` and `.astro/` are build output and are ignored by git.

## Rules and traps

- `scripts/hugo-urls.txt` lists URLs the site must keep serving. `verify:parity` fails when one is not produced. Do not remove lines from it; `scripts/retired-urls.txt` maps retired Chinese URLs to their ASCII replacements.
- Public routes, `href` and `id` must be ASCII. `verify:content` fails otherwise. Tags need an ASCII slug folder (`src/content/tag/<slug>/`).
- Every post names an author with a profile in `src/content/authors/`; otherwise the build fails.
- `official-sync/manifest.json` is written only by the official-sync scripts. Do not edit it by hand; `status` reports a checksum mismatch and names the entry.
- Official content is translated by a scheduled run. Its rules: the site must be on `main` with nothing uncommitted; it never pushes, branches, opens a PR, deploys or uses `--no-verify`; `pnpm run verify` must pass after the last placement or the run rolls back its own placements. Translated posts start with `[译]` and use the `ai-translation` author profile. Adapted pages keep `title`, `description` and `source`.
- `public/media/official/` carries the upstream Apache-2.0 `LICENSE` and icon attributions in `icons/README.md`. Keep them.
- `.github/workflows/release.yml` runs on pushes and pull requests to `main`: build, `verify`, then deploy through Azure Static Web Apps. A push to `main` therefore triggers a deploy. `hugo-build.yml` runs a build check on pull requests to `main`.
- Only commit when the user asks. Do not force-push.
