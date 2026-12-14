/**
 * @module gog
 *
 * Google Workspace CLI wrapper: runs the gog binary, retrying transient
 * errors (isTransientGogError, #98) with one shared policy: four attempts,
 * waits of 5, 10 and 20 s, a stderr line before each wait, and a per-process
 * retry budget (after 3 calls exhaust their retries, later calls get one
 * attempt). Every core gog caller goes through {@link gogWithRetry}.
 *
 * On first use, defaults `GOG_HOME` to `GOG_CONFIG_DIR` so gog (and every
 * child process it spawns) reads the same home the scripts read: the
 * directory jeeves-tools provisions. An explicit `GOG_HOME` (set by the
 * gateway unit and the runner drop-in on managed instances) is left
 * untouched. Config is read when gog is first run, never at import.
 *
 * Config dependencies: `integrations.gog.bin` and `paths.gogHome` (`GOG_HOME`
 * wins) in the instance config, through constants().
 */

import {
  exponentialBackoff,
  retrySync,
  run,
  type RunOptions,
  sleepMs,
} from '@karmaniverous/jeeves';

import { constants } from './constants.js';
import { gogFailureLine, isTransientGogError } from './gog-errors.js';

/** The gog binary, after defaulting `GOG_HOME` (see the module notes). */
export function gogBin(): string {
  const c = constants();
  process.env.GOG_HOME ??= c.GOG_CONFIG_DIR;
  return c.GOG_BIN;
}

/** Options for one gog call. */
export interface GogRunOptions {
  /** Retries after the first attempt (default 3: four attempts). */
  retries?: number;
  /** First wait in ms, doubling after each failed attempt (default 5000: 5 s, 10 s, 20 s). */
  backoffMs?: number;
  /** Kill one attempt after this many ms (spawnSync `timeout`); default none. */
  timeoutMs?: number;
}

/** A gog runner: arguments and retry options in, stdout out. */
export type GogRunner = (args: string[], opts?: GogRunOptions) => string;

/** Default retries after the first attempt. */
const RETRIES = 3;
/** Default first wait (ms). */
const BACKOFF_MS = 5000;
/** Calls that may exhaust their retries before later calls get one attempt. */
const RETRY_BUDGET = 3;
/** The retry line's reason is cut at this many characters. */
const REASON_MAX = 200;

/** What a gog runner calls; injectable for tests. */
export interface GogRunnerDeps {
  /** Run the binary (`run` from `@karmaniverous/jeeves`). */
  run: (cmd: string, args: string[], opts?: RunOptions) => string;
  /** Wait synchronously. */
  sleep: (ms: number) => void;
  /** Write one line to stderr. */
  log: (line: string) => void;
  /** The binary to run. */
  bin: () => string;
}

/**
 * A gog runner with its own retry budget: after {@link RETRY_BUDGET} calls
 * have used up every attempt on transient errors, later calls get one
 * attempt only. Auth, config and other client errors are never retried.
 */
export function createGogRunner(deps: GogRunnerDeps): GogRunner {
  let exhausted = 0;
  return (args, opts = {}) => {
    const retries = exhausted >= RETRY_BUDGET ? 0 : (opts.retries ?? RETRIES);
    const attempts = retries + 1;
    const runOpts: RunOptions =
      opts.timeoutMs === undefined ? {} : { timeout: opts.timeoutMs };
    try {
      return retrySync(() => deps.run(deps.bin(), args, runOpts), {
        attempts,
        delayMs: exponentialBackoff(opts.backoffMs ?? BACKOFF_MS),
        isRetryable: isTransientGogError,
        sleep: deps.sleep,
        onRetry: (err, attempt, ms) => {
          deps.log(
            `[gog] retry ${String(attempt)}/${String(retries)} in ${String(ms / 1000)}s: ${gogFailureLine(args, err, REASON_MAX)}`,
          );
        },
      });
    } catch (err) {
      if (
        attempts > 1 &&
        isTransientGogError(err) &&
        ++exhausted === RETRY_BUDGET
      )
        deps.log(
          `[gog] ${String(RETRY_BUDGET)} calls failed after retries; later gog calls in this run are not retried`,
        );
      throw err;
    }
  };
}

/** The live gog runner (one retry budget per process). */
export const gogWithRetry: GogRunner = createGogRunner({
  run,
  sleep: sleepMs,
  log: (line) => {
    console.error(line);
  },
  bin: gogBin,
});
