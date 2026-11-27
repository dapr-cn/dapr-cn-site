// Loads and validates official-sync/config.yaml. Node built-ins plus the `yaml` package only.
import { readFile } from 'node:fs/promises';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parse } from 'yaml';

/** The site root: scripts/official-sync/lib -> scripts/official-sync -> scripts -> site root. */
export const DEFAULT_SITE_ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '../../..');
export const CONFIG_RELATIVE_PATH = 'official-sync/config.yaml';

/** Every key the scripts need. A missing one fails validation with its dotted path. */
export const REQUIRED_KEYS = [
  'translationAuthor',
  'git.defaultBranch',
  'sources.pages.repo',
  'sources.pages.branch',
  'sources.pages.pinnedRef',
  'sources.pages.contentDir',
  'sources.blog.origin',
  'sources.blog.sitemapPath',
  'sources.blog.feedPath',
  'sources.blog.baselineDate',
  'limits.maxItems',
  'limits.maxSourceBytes',
  'glossary.path',
];

export class ConfigError extends Error {
  constructor(problems) {
    super(`official-sync config is invalid:\n- ${problems.join('\n- ')}`);
    this.name = 'ConfigError';
    this.problems = problems;
  }
}

function valueAt(object, dottedPath) {
  return dottedPath.split('.').reduce((node, key) => (node && typeof node === 'object' ? node[key] : undefined), object);
}

const isDate = (value) => typeof value === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(value);

/** Returns a list of problems; an empty list means the config is usable. */
export function validateConfig(config) {
  if (!config || typeof config !== 'object' || Array.isArray(config)) return ['config must be a mapping'];
  const problems = [];
  for (const key of REQUIRED_KEYS) {
    const value = valueAt(config, key);
    if (value === undefined || value === null || value === '') problems.push(`missing required key: ${key}`);
  }
  if (problems.length > 0) return problems;

  if (!isDate(valueAt(config, 'sources.blog.baselineDate'))) problems.push('sources.blog.baselineDate must be YYYY-MM-DD');
  for (const key of ['limits.maxItems', 'limits.maxSourceBytes']) {
    const value = valueAt(config, key);
    if (!Number.isInteger(value) || value < 1) problems.push(`${key} must be a positive integer`);
  }
  if (config.exclusions !== undefined && !Array.isArray(config.exclusions)) problems.push('exclusions must be a list');
  for (const [index, exclusion] of (config.exclusions ?? []).entries()) {
    if (!exclusion || typeof exclusion.id !== 'string' || typeof exclusion.reason !== 'string') {
      problems.push(`exclusions[${index}] needs an id and a reason`);
    }
  }
  return problems;
}

/** Parses YAML text, applies the defaults and throws ConfigError when it is invalid. */
export function parseConfig(text) {
  const data = parse(text) ?? {};
  const problems = validateConfig(data);
  if (problems.length > 0) throw new ConfigError(problems);
  return { ...data, exclusions: data.exclusions ?? [] };
}

/** Reads the config of a site root. */
export async function loadConfig(siteRoot = DEFAULT_SITE_ROOT) {
  const text = await readFile(join(siteRoot, CONFIG_RELATIVE_PATH), 'utf8');
  return parseConfig(text);
}
