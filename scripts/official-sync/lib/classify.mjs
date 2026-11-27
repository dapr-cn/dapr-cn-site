// Classifies official items against the manifest and builds the bounded, ordered work list. Pure functions.
import { MAX_ATTEMPTS } from './manifest.mjs';

/** Work is picked from these classes only, in this order. */
export const WORK_ORDER = { new: 0, changed: 1, backfill: 2 };
export const CLASSES = ['new', 'changed', 'backfill', 'fresh', 'adopted', 'skipped', 'blocked'];

/**
 * `item`: { id, kind, title, sourceUrl, sourceRef, sourceHash, date, bytes, unreadable? }
 * `entry`: the manifest entry for the id, or undefined.
 * Returns the item with `class` and `reason` added.
 */
export function classifyItem(item, entry, config) {
  const base = { ...item };
  const exclusion = (config.exclusions ?? []).find((candidate) => candidate.id === item.id);
  if (exclusion) return { ...base, class: 'skipped', reason: `excluded: ${exclusion.reason}` };
  if (item.unreadable) return { ...base, class: 'skipped', reason: item.unreadable };

  if (!entry) {
    const cls = item.kind === 'page' || item.date > config.sources.blog.baselineDate ? 'new' : 'backfill';
    return { ...base, class: cls, reason: cls === 'new' ? 'no translation recorded' : 'older than the baseline, not translated' };
  }
  if (entry.status === 'blocked' || (entry.status === 'failed' && entry.attempts >= MAX_ATTEMPTS)) {
    return { ...base, class: 'blocked', reason: `failed ${entry.attempts} times: ${entry.lastError ?? 'no reason recorded'}` };
  }
  const same = entry.sourceHash === item.sourceHash;
  if (entry.status === 'adopted') {
    return same
      ? { ...base, class: 'adopted', reason: 'existing translation matches the source' }
      : { ...base, class: 'changed', reason: 'source changed since the existing translation was adopted' };
  }
  if (entry.status === 'translated') {
    return same
      ? { ...base, class: 'fresh', reason: 'translated from the current source' }
      : { ...base, class: 'changed', reason: 'source changed since it was translated' };
  }
  // A failed attempt under the limit: the item is pending again, ordered as a new or backfill item.
  const cls = item.kind === 'page' || item.date > config.sources.blog.baselineDate ? 'new' : 'backfill';
  return { ...base, class: cls, reason: `retry after a failed attempt: ${entry.lastError ?? 'no reason recorded'}` };
}

export function classify({ items, manifest, config }) {
  return items.map((item) => classifyItem(item, manifest?.entries?.[item.id], config));
}

/** Newest first; items without a date (pages) after dated ones; then by id. */
export function compareNewestFirst(a, b) {
  if (a.date && b.date && a.date !== b.date) return a.date < b.date ? 1 : -1;
  if (a.date && !b.date) return -1;
  if (!a.date && b.date) return 1;
  return a.id.localeCompare(b.id);
}

/** Every classified item, ordered: work classes first (new, changed, backfill), then the rest by class. */
export function sortForReport(classified) {
  const rank = (cls) => (cls in WORK_ORDER ? WORK_ORDER[cls] : CLASSES.indexOf(cls));
  return [...classified].sort((a, b) => rank(a.class) - rank(b.class) || compareNewestFirst(a, b));
}

/**
 * Picks at most `maxItems` items and `maxSourceBytes` bytes of source, in work order. An item that does not
 * fit stays pending for a later run; an item larger than the byte limit by itself is never picked.
 */
export function workList(classified, { maxItems, maxSourceBytes }) {
  const candidates = sortForReport(classified.filter((item) => item.class in WORK_ORDER));
  const picked = [];
  const deferred = [];
  let bytes = 0;
  for (const item of candidates) {
    if (picked.length >= maxItems) {
      deferred.push({ ...item, reason: 'over maxItems for this run; stays pending' });
    } else if (item.bytes > maxSourceBytes) {
      deferred.push({ ...item, reason: 'larger than maxSourceBytes on its own; not picked' });
    } else if (bytes + item.bytes > maxSourceBytes) {
      deferred.push({ ...item, reason: 'would exceed maxSourceBytes for this run; stays pending' });
    } else {
      picked.push(item);
      bytes += item.bytes;
    }
  }
  return { picked, deferred, bytes };
}

export function countByClass(classified) {
  const counts = Object.fromEntries(CLASSES.map((cls) => [cls, 0]));
  for (const item of classified) counts[item.class] += 1;
  return counts;
}
