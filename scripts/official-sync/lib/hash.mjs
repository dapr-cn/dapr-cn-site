// Normalized sha256 of a source text. Line endings, a byte-order mark and trailing spaces do not change the hash.
import { createHash } from 'node:crypto';

export function normalizeText(text) {
  const lines = String(text)
    .replace(/^﻿/, '')
    .replace(/\r\n?/g, '\n')
    .split('\n')
    .map((line) => line.replace(/[ \t]+$/, ''));
  return `${lines.join('\n').replace(/\n+$/, '')}\n`;
}

/** Returns `sha256:<hex>` of the normalized text. */
export function sha256Of(text) {
  return `sha256:${createHash('sha256').update(normalizeText(text), 'utf8').digest('hex')}`;
}

export const HASH_PATTERN = /^sha256:[0-9a-f]{64}$/;
