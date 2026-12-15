/**
 * @module google-drive/lib/mirror/paths
 *
 * Path safety for the Drive folder mirror: turns untrusted Google Drive
 * names into safe local path segments, checks Drive ids before they reach
 * `gog`, and resolves a relative path only when it stays inside the mirror
 * root. Pure; no I/O. Hoisted unchanged from an instance's drive mirror.
 */

import path from 'node:path';

/** Separators and the characters Windows reserves in file names. */
const RESERVED_CHARS = new Set(['/', '\\', '<', '>', ':', '"', '|', '?', '*']);

/** True for a character never allowed in a segment: reserved, NUL or another control character. */
const isUnsafeChar = (ch: string): boolean => {
  const code = ch.charCodeAt(0);
  return code < 0x20 || code === 0x7f || RESERVED_CHARS.has(ch);
};

/** Windows device names, reserved with or without an extension (`CON`, `con.txt`, `COM1`, `LPT9.pdf`). */
const RESERVED_NAME = /^(con|prn|aux|nul|com[0-9¹²³]|lpt[0-9¹²³])(\..*)?$/i;

/**
 * Make one Drive name safe as a single local path segment.
 *
 * Separators (`/`, `\`), Windows-reserved characters (`<>:"|?*`), NUL and
 * control characters become `_`; trailing dots and spaces (which Windows
 * drops) are removed; a Windows device name (`CON`, `nul.txt`, `COM1`) gets
 * a leading `_`.
 *
 * @returns The safe segment, or `undefined` when nothing usable is left
 *   (an empty name, `.`, `..`, or only dots and spaces).
 */
export function safeSegment(name: string): string | undefined {
  const replaced = Array.from(name, (ch) => (isUnsafeChar(ch) ? '_' : ch))
    .join('')
    .replace(/[. ]+$/, '');
  if (replaced === '' || replaced === '.' || replaced === '..')
    return undefined;
  return RESERVED_NAME.test(replaced) ? `_${replaced}` : replaced;
}

/** A Google Drive file or folder id: letters, digits, `_` and `-`, never a leading `-` (no option injection). */
const DRIVE_ID = /^[A-Za-z0-9_][A-Za-z0-9_-]*$/;

/** True when `id` is a well-formed Drive id, safe to pass to `gog` as an argument. */
export const isDriveId = (id: string): boolean => DRIVE_ID.test(id);

/**
 * Resolve `relPath` under `root`, but only when the result is strictly
 * inside `root` (not `root` itself, not outside it, not on another drive).
 *
 * @returns The absolute path, or `undefined` when it would escape `root`.
 */
export function resolveInside(
  root: string,
  relPath: string,
): string | undefined {
  if (relPath.includes('\u0000')) return undefined;
  const base = path.resolve(root);
  const target = path.resolve(base, relPath);
  const rel = path.relative(base, target);
  if (
    rel === '' ||
    rel === '..' ||
    rel.startsWith(`..${path.sep}`) ||
    path.isAbsolute(rel)
  )
    return undefined;
  return target;
}
