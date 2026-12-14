/**
 * @module google-drive/lib/failure-lines
 *
 * Pure. The end-of-run lines that say why a sync failed (#97), printed last
 * before JR_RESULT so the runner's stdout tail keeps them: `ENUM-ERROR`
 * lines (gog commands compacted, grouped by Drive id, capped) and `GUARD`
 * lines (blocked deletions by root, capped). Every line starts
 * `[<account>] `.
 */

import { cut } from '../../lib/cut.js';
import { compactGogError } from '../../lib/gog-errors.js';
import type { SyncSummary } from './summary.js';

/** A Drive id: 25 or more id characters. */
const DRIVE_ID = /\b[A-Za-z0-9_-]{25,}\b/g;
/** An ENUM-ERROR line, account prefix included, is cut at this many characters. */
const ERROR_LINE_MAX = 300;
/** At most this many distinct enumeration errors print. */
const MAX_ERROR_GROUPS = 20;
/** At most this many guard roots print. */
const MAX_GUARD_ROOTS = 10;

/**
 * The enumeration errors as `[<account>] ENUM-ERROR <context>: <reason>`
 * lines: gog commands compacted, errors that differ only in Drive ids
 * grouped (`(+n more like it)`), each line cut at 300 characters, at most
 * 20 groups and then one line counting the rest.
 */
export function errorLines(
  summary: Pick<SyncSummary, 'account' | 'enumerationErrors'>,
): string[] {
  const { account } = summary;
  const groups = new Map<string, { first: string; count: number }>();
  for (const e of summary.enumerationErrors) {
    const text = compactGogError(e);
    const key = text.replace(DRIVE_ID, '<id>');
    const g = groups.get(key);
    if (g) g.count++;
    else groups.set(key, { first: text, count: 1 });
  }
  const all = [...groups.values()];
  const lines = all.slice(0, MAX_ERROR_GROUPS).map(({ first, count }) => {
    const more = count > 1 ? ` (+${String(count - 1)} more like it)` : '';
    return `${cut(`[${account}] ENUM-ERROR ${first}`, ERROR_LINE_MAX - more.length)}${more}`;
  });
  if (all.length > MAX_ERROR_GROUPS)
    lines.push(
      `[${account}] ENUM-ERROR … ${String(all.length - MAX_ERROR_GROUPS)} more distinct errors (run state run:${account}, enumerationErrors)`,
    );
  return lines;
}

/**
 * When the guard tripped, one GUARD line per identity or shared-drive root
 * of the blocked deletions
 * (`[<account>] GUARD <reason> blocked=<n>: <root>/ files=<f> dirs=<d>`),
 * largest first, at most 10, then one line counting the rest.
 */
export function guardLines(
  summary: Pick<SyncSummary, 'account' | 'guard' | 'blockedDeletes'>,
): string[] {
  const { guard } = summary;
  if (!guard.tripped) return [];
  const roots = new Map<string, { files: number; dirs: number }>();
  for (const path of summary.blockedDeletes) {
    const root = path.split('/')[0] ?? path;
    const r = roots.get(root) ?? { files: 0, dirs: 0 };
    if (path.endsWith('/')) r.dirs++;
    else r.files++;
    roots.set(root, r);
  }
  const head = `[${summary.account}] GUARD ${guard.reason ?? 'tripped'} blocked=${String(guard.blocked)}`;
  const sorted = [...roots].sort(
    ([a, x], [b, y]) =>
      y.files + y.dirs - (x.files + x.dirs) || a.localeCompare(b),
  );
  const lines = sorted
    .slice(0, MAX_GUARD_ROOTS)
    .map(
      ([root, r]) =>
        `${head}: ${root}/ files=${String(r.files)} dirs=${String(r.dirs)}`,
    );
  if (sorted.length > MAX_GUARD_ROOTS)
    lines.push(
      `${head}: … ${String(sorted.length - MAX_GUARD_ROOTS)} more roots`,
    );
  if (sorted.length === 0) lines.push(head);
  return lines;
}
