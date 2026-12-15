/**
 * @module google-drive/lib/mirror/summary
 *
 * The end of a mirror run: the GUARD lines (shared with
 * `google-drive-sync`), the one `JR_RESULT` line the runner stores, and
 * the exit code (2: the guard tripped; 1: downloads failed and are not
 * parked; else 0). Pure.
 */

import { cut } from '../../../lib/cut.js';
import { guardLines } from '../failure-lines.js';
import type { MirrorSummary } from './mirror.js';

/** `firstErr` is cut at this many characters. */
const FIRST_ERR_MAX = 160;

/** The run's `GUARD` lines, `[<jobId>] `-prefixed, when the guard tripped. */
export const mirrorGuardLines = (s: MirrorSummary): string[] =>
  guardLines({
    account: s.jobId,
    guard: {
      tripped: s.blockedDeletes.length > 0,
      reason: 'mass-deletion',
      blocked: s.blockedDeletes.length,
    },
    blockedDeletes: s.blockedDeletes,
  });

/** The `JR_RESULT` meta string. */
export function mirrorMeta(s: MirrorSummary): string {
  const n = (v: number) => String(v);
  const parts = [
    s.jobId,
    s.live ? 'live' : 'dry',
    `mode=${s.mode}`,
    `new=${n(s.new)}`,
    `updated=${n(s.updated)}`,
    `moved=${n(s.moved)}`,
    `deleted=${n(s.deleted)}`,
    `deferred=${n(s.deferred)}`,
    `failed=${n(s.failed)}`,
    `parked=${n(s.parked)}`,
    `pending=${n(s.pending)}`,
    `refused=${n(s.refused)}`,
  ];
  if (s.blockedDeletes.length > 0)
    parts.push(`GUARD=mass-deletion:${n(s.blockedDeletes.length)}`);
  if (s.firstErr !== null)
    parts.push(
      `firstErr="${cut(s.firstErr, FIRST_ERR_MAX).replace(/"/g, "'")}"`,
    );
  return parts.join(' ');
}

/** The process exit code for a finished run. */
export const mirrorExitCode = (s: MirrorSummary): number =>
  s.blockedDeletes.length > 0 ? 2 : s.failed > 0 ? 1 : 0;
