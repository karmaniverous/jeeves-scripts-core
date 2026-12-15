/**
 * @module google-drive/lib/mirror/items
 *
 * What a Drive item becomes in the mirror: Google formats exported (Docs
 * → PDF, Sheets → XLSX, Slides → PPTX, Drawings → PNG) with the export
 * extension added to the name, items with no content (shortcuts, forms,
 * maps, sites) skipped, and every name made a safe local segment. Pure.
 */

import type { ExportFormat } from '../drive-client.js';
import { FOLDER_MIME } from '../types.js';
import { safeSegment } from './paths.js';

/** Google formats and the format each is exported as. */
const EXPORTS: Readonly<Record<string, ExportFormat>> = {
  'application/vnd.google-apps.document': 'pdf',
  'application/vnd.google-apps.spreadsheet': 'xlsx',
  'application/vnd.google-apps.presentation': 'pptx',
  'application/vnd.google-apps.drawing': 'png',
};

/** Google types with no downloadable content. */
const SKIP_MIMES: ReadonlySet<string> = new Set([
  'application/vnd.google-apps.shortcut',
  'application/vnd.google-apps.form',
  'application/vnd.google-apps.map',
  'application/vnd.google-apps.site',
]);

/** Whether an item is a folder. */
export const isFolder = (mime: string): boolean => mime === FOLDER_MIME;

/** Whether an item has no content to mirror. */
export const isSkipped = (mime: string): boolean => SKIP_MIMES.has(mime);

/** The format a Google file is exported as, or `undefined` for a blob. */
export const exportFormat = (mime: string): ExportFormat | undefined =>
  EXPORTS[mime];

/**
 * An item's local path segment: its Drive name, with the export extension
 * added to a Google file that lacks it, made safe ({@link safeSegment});
 * `undefined` when nothing usable is left.
 */
export function itemSegment(name: string, mime: string): string | undefined {
  const format = exportFormat(mime);
  const ext = format === undefined ? '' : `.${format}`;
  const full =
    ext === '' || name.toLowerCase().endsWith(ext) ? name : name + ext;
  return safeSegment(full);
}

/** Join a parent's mirror-relative path and a segment (`''` is the root). */
export const joinPath = (parent: string, segment: string): string =>
  parent === '' ? segment : `${parent}/${segment}`;

/** Whether `p` is `prefix` or lies under it, case-insensitively. */
export function isAtOrUnder(p: string, prefix: string): boolean {
  const a = p.toLowerCase();
  const b = prefix.toLowerCase();
  return a === b || a.startsWith(`${b}/`);
}

/** `p` with its `from` prefix replaced by `to` (unchanged when not under it). */
export const rebase = (p: string, from: string, to: string): string =>
  isAtOrUnder(p, from) ? to + p.slice(from.length) : p;
