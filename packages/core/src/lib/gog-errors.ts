/**
 * @module gog-errors
 *
 * Classifies a failed `gog` call as transient (worth a retry) or not, from
 * the error's stderr text and exit code only, never its arguments (#98,
 * #77). Pure. Also compacts a failed-command message to one short line.
 */

/** Where `run()` puts the exit code: `<cmd> <args…> failed (exit <n>): <output>`. */
const FAILED = /failed \(exit (-?\d+|null)\): /;

/** What a failed `gog` call says: the classified text and its exit code. */
interface GogFailure {
  /** The command's output (for a `run()` failure) or the whole message. */
  text: string;
  /** The process exit code, when `run()` reported a number. */
  exit?: number;
  /** The exit as `run()` printed it (`null` when a signal killed gog). */
  exitText?: string;
  /** The spawn error's `code` (`ETIMEDOUT`, `ENOENT`). */
  spawnCode?: string;
}

const failureOf = (e: unknown): GogFailure => {
  const message = e instanceof Error ? e.message : String(e);
  const spawnCode =
    e instanceof Error && 'code' in e && typeof e.code === 'string'
      ? e.code
      : undefined;
  const m = FAILED.exec(message);
  if (!m) return { text: message, spawnCode };
  const exit = Number(m[1]);
  return {
    text: message.slice(m.index + m[0].length),
    exit: Number.isInteger(exit) ? exit : undefined,
    exitText: m[1],
    spawnCode,
  };
};

/** One classification step: matches by text, exit code or spawn code. */
interface Step {
  text?: RegExp;
  exits?: readonly number[];
  spawnCodes?: readonly string[];
  transient: boolean;
}

/** Tried in order; the first that matches decides (spec §2.3.1). */
const STEPS: readonly Step[] = [
  // 1. Auth and config: never retried, even when the text also looks transient.
  {
    text: /invalid_grant|unauthorized_client|expired or revoked|gog auth add|oauth client credentials missing|\berror 401\b|\b401 unauthorized\b/i,
    exits: [2, 4, 10],
    spawnCodes: ['ENOENT'],
    transient: false,
  },
  // 2. Rate limits: retried, even inside a 403.
  {
    text: /\berror 429\b|\b429 too many requests\b|too many requests|rate ?limit ?exceeded/i,
    exits: [7],
    transient: true,
  },
  // 3. Other client errors (never 408 or 429).
  {
    text: /\berror 4(?!08|29)\d\d\b|\b4(?!08|29)\d\d (bad request|unauthorized|forbidden|not found|conflict|gone|precondition failed)\b|insufficientpermissions|dailylimitexceeded|quotaexceeded/i,
    exits: [5, 6],
    transient: false,
  },
  // 4. Timeouts.
  {
    text: /context deadline exceeded|timed out|timeout/i,
    spawnCodes: ['ETIMEDOUT'],
    transient: true,
  },
  // 5. Server errors.
  {
    text: /\berror 5\d\d\b|\b5\d\d (internal server error|bad gateway|service unavailable|gateway timeout)\b|backenderror|internalerror|internal_failure|cannot fetch token: 5\d\d/i,
    exits: [8],
    transient: true,
  },
  // 6. Connection errors (Node's names and Go's); Go's `TLS handshake timeout` is already a step-4 timeout.
  {
    text: /econnreset|etimedout|eai_again|enotfound|socket hang up|connection reset by peer|no such host|server misbehaving|unexpected eof/i,
    transient: true,
  },
];

const matches = (step: Step, f: GogFailure): boolean =>
  (step.text?.test(f.text) ?? false) ||
  (f.exit !== undefined && (step.exits?.includes(f.exit) ?? false)) ||
  (f.spawnCode !== undefined &&
    (step.spawnCodes?.includes(f.spawnCode) ?? false));

/**
 * Whether a failed `gog` call is worth retrying: a rate limit, timeout,
 * server error or dropped connection, and never an auth, config or other
 * client error. Reads only the command's output and exit code (spec
 * §2.3.1), so an argument can't make an error look transient.
 */
export function isTransientGogError(e: unknown): boolean {
  const f = failureOf(e);
  return STEPS.find((step) => matches(step, f))?.transient ?? false;
}

/**
 * `<subcommand> (exit <n>): <first line of output>` for a failed call with
 * `args`, the output line cut at `max` characters; a spawn error shows its
 * `code` as the exit.
 */
export function gogFailureLine(
  args: readonly string[],
  e: unknown,
  max = Infinity,
): string {
  const f = failureOf(e);
  const exit = f.exitText ?? f.spawnCode ?? 'error';
  const first = f.text
    .replace(/\n[\s\S]*$/, '')
    .trim()
    .slice(0, max);
  return `${gogSubcommand(args)} (exit ${exit}): ${first}`;
}

/** gog flags that take no value; any other `--flag` without `=` takes the next argument. */
const BOOLEAN_FLAGS: ReadonlySet<string> = new Set([
  '--json',
  '--readonly',
  '--no-input',
  '--overwrite',
  '--all',
  '--plain',
]);

/** The first two arguments that are neither flags nor flag values (`drive ls`, `gmail send`). */
export function gogSubcommand(args: readonly string[]): string {
  const words: string[] = [];
  for (let i = 0; i < args.length && words.length < 2; i++) {
    const a = args[i] ?? '';
    if (!a.startsWith('-')) words.push(a);
    else if (!a.includes('=') && !BOOLEAN_FLAGS.has(a)) i++;
  }
  return words.join(' ');
}

/**
 * Rewrite `[Error: ]<path>/gog <args…> failed (exit N): <output>` to
 * `gog <subcommand> (exit N): <first line of output>`, keeping any text
 * before it; text without a failed gog command is returned unchanged.
 */
export function compactGogError(text: string): string {
  const m =
    /(?:Error: )?\S*\bgog((?: [^ \n]+)*?) failed \(exit (?:-?\d+|null)\): /.exec(
      text,
    );
  if (!m) return text;
  const failed = text.slice(m.index + (m[0].startsWith('Error: ') ? 7 : 0));
  return `${text.slice(0, m.index)}gog ${gogFailureLine((m[1] ?? '').trim().split(' '), failed)}`;
}
