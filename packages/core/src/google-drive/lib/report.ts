/**
 * @module google-drive/lib/report
 *
 * Pure reporting over a plan: the summary fields a plan determines, the
 * per-item lines printed by every run (the dry-run output), and the end-of-
 * run ENUM-ERROR and GUARD lines that say why a run failed (#97). Kept
 * apart from run-sync.ts so the orchestration reads as a flow and the
 * report is testable on its own.
 */

import { compactGogError } from '../../lib/gog-errors.js';
import type { Plan } from './plan.js';
import type { Prepared } from './prepare.js';
import type { SyncSummary } from './summary.js';

/** Runner-state cap on the blocked-deletion list. */
export const MAX_BLOCKED_LISTED = 500;

/** The parts of a prepared snapshot the report reads. */
export type ReportInput = Pick<Prepared, 'items' | 'excluded'>;

/** Summary fields determined by the plan alone. */
export function planSummary(
  prepared: ReportInput,
  p: Plan,
): Pick<
  SyncSummary,
  | 'files'
  | 'excluded'
  | 'moves'
  | 'heldMoves'
  | 'fileDeletes'
  | 'metaDeletes'
  | 'guard'
  | 'blockedDeletes'
  | 'queueUpdates'
  | 'queueNew'
  | 'parked'
  | 'skippedItems'
  | 'oldestPending'
> {
  const records = [...p.records.values()];
  const pending = records
    .map((r) => r.pendingSince)
    .filter((s): s is string => s !== null)
    .sort();
  return {
    files: prepared.items.length,
    excluded: prepared.excluded,
    moves: p.moves.length,
    heldMoves: p.heldMoves.length,
    fileDeletes: p.fileDeletes.length,
    metaDeletes: p.metaDeletes.length,
    guard: p.guard,
    blockedDeletes: p.blockedDeletes.slice(0, MAX_BLOCKED_LISTED),
    queueUpdates: p.queue.filter((q) => q.isUpdate).length,
    queueNew: p.queue.filter((q) => !q.isUpdate).length,
    parked: p.parked.length,
    skippedItems: records.filter((r) => r.skipped).length,
    oldestPending: pending[0] ?? null,
  };
}

/** One line per planned action, in apply order. */
export function planLines(prepared: ReportInput, p: Plan): string[] {
  const pathOf = new Map(prepared.items.map((i) => [i.id, i.desiredPath]));
  const lines: string[] = [];
  for (const m of p.moves) lines.push(`MOVE ${m.from} -> ${m.to}`);
  for (const m of p.heldMoves)
    lines.push(`HOLD ${m.from} (would move to ${m.to}; enumeration errors)`);
  for (const f of p.fileDeletes) lines.push(`DELETE ${f}`);
  for (const d of p.metaDeletes) lines.push(`DELETE-DIR (with .meta) ${d}`);
  for (const q of p.queue) {
    lines.push(`${q.isUpdate ? 'UPDATE' : 'NEW'} ${pathOf.get(q.id) ?? q.id}`);
  }
  for (const [id, r] of p.records) {
    if (r.skipped) lines.push(`SKIP(${r.skipped.reason}) ${id}`);
  }
  for (const s of p.seedCandidates) lines.push(`META-CANDIDATE ${s}`);
  return lines;
}

/** A Drive id: 25 or more id characters. */
const DRIVE_ID = /\b[A-Za-z0-9_-]{25,}\b/g;
/** An ENUM-ERROR line is cut at this many characters. */
const ERROR_LINE_MAX = 300;
/** At most this many distinct enumeration errors print. */
const MAX_ERROR_GROUPS = 20;
/** At most this many guard roots print. */
const MAX_GUARD_ROOTS = 10;

/** Cut `text` at `max` characters, ending with `…` when cut. */
export const cut = (text: string, max: number): string =>
  text.length > max ? `${text.slice(0, max - 1)}…` : text;

/**
 * The enumeration errors as `ENUM-ERROR <context>: <reason>` lines: gog
 * commands compacted, errors that differ only in Drive ids grouped
 * (`(+n more like it)`), each line cut at 300 characters, at most 20
 * groups and then one line counting the rest.
 */
export function errorLines(errors: readonly string[]): string[] {
  const groups = new Map<string, { first: string; count: number }>();
  for (const e of errors) {
    const text = compactGogError(e);
    const key = text.replace(DRIVE_ID, '<id>');
    const g = groups.get(key);
    if (g) g.count++;
    else groups.set(key, { first: text, count: 1 });
  }
  const all = [...groups.values()];
  const lines = all.slice(0, MAX_ERROR_GROUPS).map(({ first, count }) => {
    const more = count > 1 ? ` (+${String(count - 1)} more like it)` : '';
    return `${cut(`ENUM-ERROR ${first}`, ERROR_LINE_MAX - more.length)}${more}`;
  });
  if (all.length > MAX_ERROR_GROUPS)
    lines.push(
      `ENUM-ERROR … ${String(all.length - MAX_ERROR_GROUPS)} more distinct errors (run state run:<account>, enumerationErrors)`,
    );
  return lines;
}

/**
 * When the guard tripped, one GUARD line per identity or shared-drive root
 * of the blocked deletions (`GUARD <reason> blocked=<n>: <root>/ files=<f> dirs=<d>`),
 * largest first, at most 10, then one line counting the rest.
 */
export function guardLines(
  summary: Pick<SyncSummary, 'guard' | 'blockedDeletes'>,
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
  const head = `GUARD ${guard.reason ?? 'tripped'} blocked=${String(guard.blocked)}`;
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
