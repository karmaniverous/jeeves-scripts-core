/**
 * @module claude/lib/names
 *
 * The names `claude-drain` files under (Claude plugin spec §4.13): a
 * record's timestamp as `YYYYMMDDTHHMMSSmmmZ`, an id's first 8 hex
 * characters (else the line's sha256, Decision 94), and path segments
 * sanitised so no value can leave its folder. Pure.
 */

import { createHash } from 'node:crypto';

/**
 * The server's `receivedAt` (ISO UTC with milliseconds, checked by the
 * contract) as a stamp: `2026-12-14T05:30:00.123Z` → `20261214T053000123Z`.
 *
 * @param iso - The timestamp.
 * @returns The stamp.
 */
export const receivedStamp = (iso: string): string => iso.replace(/[-:.]/g, '');

/**
 * `2026-12-14T05:30:00.123Z` as `20261214T053000123Z`; any other ISO time
 * is read as a date first. `undefined` when `value` is no time at all.
 *
 * @param value - A timestamp from a record or the server.
 * @returns The stamp, or `undefined`.
 */
export const fileStamp = (value: unknown): string | undefined => {
  if (typeof value !== 'string') return undefined;
  const time = Date.parse(value);
  if (Number.isNaN(time)) return undefined;
  return receivedStamp(new Date(time).toISOString());
};

/**
 * The first 8 hex characters of an id (`uuid`, `recordId`), or `undefined`
 * when it has fewer.
 *
 * @param id - The id, if any.
 * @returns 8 lowercase hex characters, or `undefined`.
 */
export const hexPrefix = (id: unknown): string | undefined => {
  const hex =
    typeof id === 'string' ? id.toLowerCase().replace(/[^0-9a-f]/g, '') : '';
  return hex.length >= 8 ? hex.slice(0, 8) : undefined;
};

/**
 * The first 8 hex characters of a line's sha256: the name of a record
 * without an id (Decision 94).
 *
 * @param line - The masked line.
 * @returns 8 lowercase hex characters.
 */
export const lineHash = (line: string): string =>
  createHash('sha256').update(line).digest('hex').slice(0, 8);

/**
 * One path segment from any value: characters other than letters, digits,
 * `.`, `_`, `-`, `+` and `@` become `_`, and a segment of dots only (`.`,
 * `..`) or an empty one becomes `_`.
 *
 * @param value - A participant, thread or agent id.
 * @returns A safe segment.
 */
export const segment = (value: string): string => {
  const safe = value.replace(/[^A-Za-z0-9._+@-]/g, '_').slice(0, 200);
  return /^\.*$/.test(safe) ? '_' : safe;
};
