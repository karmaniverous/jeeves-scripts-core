/**
 * @module google-drive/lib/mirror/run-limits
 *
 * What keeps one long mirror run safe to cut short: a per-run time budget
 * (fixed when built, so build it at the start of the run) and periodic
 * manifest checkpoints (the previous manifest plus every download so far),
 * so a run its job timeout kills keeps what it downloaded. Used by the
 * mirror's download step (`./downloads.js`). Hoisted unchanged from an
 * instance's drive mirror.
 */

/** Default minimum interval between manifest checkpoints: one minute. */
export const DEFAULT_CHECKPOINT_MS = 60_000;

/** A per-run budget: `exhausted()` is true once the budget is spent. */
export interface Budget {
  exhausted: () => boolean;
}

/**
 * Build the budget checker, or `undefined` when `budgetMs` is unset. The
 * deadline is fixed when this is called, so call it at the start of the run.
 */
export function makeBudget(
  budgetMs: number | undefined,
  clock: () => number,
): Budget | undefined {
  if (budgetMs === undefined) return undefined;
  const deadline = clock() + budgetMs;
  return { exhausted: () => clock() >= deadline };
}

/** Records downloads and saves the manifest so far, at most every `intervalMs`. */
export interface Checkpoint<T> {
  downloaded: (id: string, entry: T) => void;
}

/**
 * Build a checkpointer over the `previous` manifest: each checkpoint passes
 * `save` that manifest with every download so far applied, so entries not
 * yet reached (and files gone from Drive, deleted only at the end of the
 * run) are kept, and a killed run's successor carries on where it stopped.
 * Saves once `intervalMs` has passed since the start or the last save.
 */
export function makeCheckpoint<T>(
  previous: Readonly<Record<string, T>>,
  save: (progress: Record<string, T>) => void,
  clock: () => number,
  intervalMs: number,
): Checkpoint<T> {
  const progress: Record<string, T> = { ...previous };
  let last = clock();
  return {
    downloaded: (id, entry) => {
      progress[id] = entry;
      const t = clock();
      if (t - last < intervalMs) return;
      save(progress);
      last = t;
    },
  };
}
