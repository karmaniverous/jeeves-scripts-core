/**
 * @module punch-list/harvest/report
 *
 * The harvest worker's report: its final reply is one JSON
 * object, validated here before anything is written. Sources are absolute
 * file paths from watcher hits, or telemetry references
 * (`runner:<job>#<run>`, `watcher:<absolute path>`, `meta:<absolute path>`).
 * A source that is neither is dropped with a log line, and an item left
 * with no source is dropped too, so one bad source never fails the run.
 */

import { z } from 'zod';

import { isAbsolutePath } from '../../config/absolute-path.js';

const RUNNER_REF_RE = /^runner:\S+$/;
const PATH_REF_RE = /^(?:watcher|meta):(.+)$/;

/**
 * A telemetry reference: `runner:` with no spaces, or `watcher:`/`meta:`
 * followed by an absolute path (which may hold spaces).
 */
export const isTelemetryRef = (s: string): boolean => {
  if (RUNNER_REF_RE.test(s)) return true;
  const target = PATH_REF_RE.exec(s)?.[1];
  return target !== undefined && isAbsolutePath(target);
};

/** A source a report item can cite. */
export const isValidSource = (s: string): boolean =>
  isTelemetryRef(s) || isAbsolutePath(s);

export const reportItemSchema = z
  .object({
    title: z.string().trim().min(3).max(120),
    why: z.string().trim().min(3).max(600),
    kind: z.enum(['requested', 'inferred']),
    /** Who asked, for `requested` items. */
    /** Who asked; an empty string (as workers write for inferred items) counts as none. */
    requester: z.preprocess(
      (v) => (typeof v === 'string' && v.trim() === '' ? undefined : v),
      z.string().trim().min(1).optional(),
    ),
    sources: z.array(z.string().trim().min(1)).min(1),
  })
  .refine((i) => i.kind !== 'requested' || i.requester !== undefined, {
    error: 'a requested item names its requester',
    path: ['requester'],
  });
export type ReportItem = z.infer<typeof reportItemSchema>;

export const harvestReportSchema = z.object({
  items: z.array(reportItemSchema),
  summary: z.string().trim(),
});
export type HarvestReport = z.infer<typeof harvestReportSchema>;

/** The reply a worker gives when a tool it needs failed. */
export const FAILURE_SENTINEL = 'HARVEST_FAILED:';

/**
 * Keep only the sources {@link isValidSource} accepts, logging each one
 * dropped, and drop (and log) an item left with none.
 */
export const sanitizeReport = (
  report: HarvestReport,
  log: (line: string) => void,
): HarvestReport => {
  const items: ReportItem[] = [];
  for (const item of report.items) {
    const sources = item.sources.filter((s) => {
      if (isValidSource(s)) return true;
      log(
        `skipped source "${s}": not an absolute path or a telemetry reference`,
      );
      return false;
    });
    if (sources.length > 0) items.push({ ...item, sources });
    else log(`skipped item "${item.title}": no valid source remained`);
  }
  return { ...report, items };
};

/**
 * Parse the worker's final reply: the JSON object, optionally inside a
 * code fence or surrounded by prose. Unusable sources and items left with
 * none are dropped and logged through `log` ({@link sanitizeReport}).
 *
 * @throws When the worker reported a failure, or there is no JSON object,
 * or it does not match the schema.
 */
export const parseReport = (
  reply: string,
  log: (line: string) => void = () => undefined,
): HarvestReport => {
  const failed = reply.indexOf(FAILURE_SENTINEL);
  if (failed >= 0) {
    throw new Error(
      `harvest worker failed: ${reply.slice(failed + FAILURE_SENTINEL.length).trim()}`,
    );
  }
  const start = reply.indexOf('{');
  const end = reply.lastIndexOf('}');
  if (start < 0 || end <= start)
    throw new Error('harvest worker reply holds no JSON object');
  let json: unknown;
  try {
    json = JSON.parse(reply.slice(start, end + 1));
  } catch (err) {
    throw new Error(
      `harvest worker reply is not valid JSON: ${err instanceof Error ? err.message : String(err)}`,
      { cause: err },
    );
  }
  return sanitizeReport(harvestReportSchema.parse(json), log);
};
