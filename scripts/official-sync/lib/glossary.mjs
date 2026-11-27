// Reads the docs glossary (read only) and reports terms a draft does not follow. Flags only: never a failure.
import { readFile } from 'node:fs/promises';

/**
 * `terms` maps an English term to its preferred Chinese translation.
 * `keepEnglish` lists terms the maintainers decided to leave in English.
 */
export function parseGlossary(text) {
  const data = JSON.parse(text);
  const terms = (data.terms ?? [])
    .filter((entry) => entry && typeof entry.source === 'string' && typeof entry.target === 'string' && entry.target.trim())
    .map((entry) => ({ source: entry.source.trim(), target: entry.target.trim() }));
  const keepEnglish = (data.doNotTranslate ?? [])
    .filter((entry) => entry && typeof entry.term === 'string' && entry.term.trim())
    .map((entry) => entry.term.trim());
  return { terms, keepEnglish };
}

export async function loadGlossary(path) {
  return parseGlossary(await readFile(path, 'utf8'));
}

const escapeRegExp = (text) => text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

/** Case-insensitive whole-word match for English terms. */
const mentions = (text, term) => new RegExp(`(^|[^A-Za-z0-9])${escapeRegExp(term)}($|[^A-Za-z0-9])`, 'i').test(text);

/**
 * Flags for a draft against its source:
 * - a term the source uses that has a preferred translation, but the draft does not contain that translation;
 * - a term to keep in English that the source uses and the draft does not contain.
 */
export function glossaryFlags({ sourceText, draftText, glossary }) {
  const flags = [];
  for (const { source, target } of glossary.terms) {
    if (mentions(sourceText, source) && !draftText.includes(target)) {
      flags.push(`glossary: "${source}" is used in the source; the preferred translation "${target}" is not in the draft`);
    }
  }
  for (const term of glossary.keepEnglish) {
    if (mentions(sourceText, term) && !mentions(draftText, term)) {
      flags.push(`glossary: "${term}" is kept in English but is missing from the draft`);
    }
  }
  return flags;
}
