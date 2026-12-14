/**
 * @module claude/lib/mask
 *
 * `maskSecrets(raw)`: masks values that look like secrets in one raw JSONL
 * log line before it is parsed (spec §2.9.2, Decisions 67 and 93): known
 * token formats, `Authorization` headers and `.env`-style assignments. A
 * match becomes `[REDACTED:<kind>]`, which needs no JSON escaping, so the
 * line stays valid JSON and otherwise byte for byte. An attachment's base64
 * `data` string (next to `"type":"base64"`) is never touched. Pure.
 */

/** Text that replaces a masked value. */
const redacted = (kind: string): string => `[REDACTED:${kind}]`;

/**
 * A run of characters that can't leave a JSON string: no quote, no
 * backslash, no whitespace.
 */
const V = String.raw`[^\s"\\]`;

/** One masking rule: what it matches and what it keeps of the match. */
interface Rule {
  kind: string;
  re: RegExp;
  /**
   * The masked text for a match (default: the whole match is replaced), or
   * `undefined` to keep the match as it is.
   */
  replace?: (match: string, ...groups: string[]) => string | undefined;
}

/** An upper-case variable name with a secret word as one of its `_` parts. */
const SECRET_NAME = String.raw`(?:[A-Z0-9]+_)*(?:KEY|TOKEN|SECRET|PASSWORD|PASSWD|PWD|CREDENTIALS?|PRIVATE)(?:_[A-Z0-9]+)*`;

/** The rules, most specific first. */
const RULES: readonly Rule[] = [
  {
    // To the END marker, else to the end of the JSON string (or line): it
    // never leaves one string, and a truncated block is masked too.
    kind: 'private-key',
    re: /-----BEGIN [A-Z ]*PRIVATE KEY-----(?:[^"\\]|\\.)*?(?:-----END [A-Z ]*PRIVATE KEY-----|(?=\\?")|$)/g,
  },
  {
    kind: 'url-credentials',
    re: new RegExp(
      String.raw`\b([a-z][a-z0-9+.-]*://)[^\s"\\:/@]+:[^\s"\\/@]+@`,
      'gi',
    ),
    replace: (_m, scheme) => `${scheme}${redacted('url-credentials')}@`,
  },
  {
    kind: 'authorization',
    re: new RegExp(
      String.raw`(\bauthorization\b(?:\\?")?\s*[:=]\s*(?:\\?")?\s*)((?:bearer|basic|token)\s+)?${V}+`,
      'gi',
    ),
    // A bare value only in a header (`Authorization:`) or a quoted field, so
    // code such as `const authorization = ...` is left alone.
    replace: (_m, head = '', scheme = '') =>
      scheme || head.includes('"') || /^Authorization\s*:/.test(head)
        ? `${head}${scheme}${redacted('authorization')}`
        : undefined,
  },
  {
    kind: 'aws-access-key',
    re: /\bAKIA[0-9A-Z]{16}\b/g,
  },
  {
    kind: 'github',
    re: /\b(?:gh[pousr]_[A-Za-z0-9]{20,}|github_pat_\w{20,})/g,
  },
  {
    kind: 'slack-webhook',
    re: /https:\/\/hooks\.slack\.com\/services\/[A-Za-z0-9/_-]+/g,
  },
  { kind: 'slack', re: /\bxox[abpors]-[A-Za-z0-9-]{10,}/g },
  { kind: 'google-api-key', re: /\bAIza[0-9A-Za-z_-]{35}/g },
  { kind: 'google-refresh-token', re: /(?<![\w/])1\/\/[0-9A-Za-z_-]{20,}/g },
  { kind: 'stripe', re: /\b[rs]k_live_[0-9A-Za-z]{10,}/g },
  { kind: 'anthropic', re: /\bsk-ant-[A-Za-z0-9_-]{20,}/g },
  { kind: 'openai', re: /\bsk-(?!ant-)[A-Za-z0-9_-]{20,}/g },
  {
    kind: 'jwt',
    re: /\beyJ[A-Za-z0-9_-]{5,}\.[A-Za-z0-9_-]{5,}\.[A-Za-z0-9_-]{5,}/g,
  },
  {
    kind: 'env',
    re: new RegExp(
      String.raw`((?:^|\s|\\n|\\t|;|")(?:export\s+)?${SECRET_NAME}=)(?:\\"(?:[^"\\]|\\[^"])*\\"|${V}+)`,
      'g',
    ),
    replace: (_m, head) => `${head}${redacted('env')}`,
  },
];

/**
 * An attachment's base64 payload (a `data` string after `"type":"base64"` and
 * any other plain string fields of the same source), left whole.
 */
const BASE64_DATA =
  /"type"\s*:\s*"base64"(?:\s*,\s*"\w+"\s*:\s*"[^"\\]*")*\s*,\s*"data"\s*:\s*"[A-Za-z0-9+/=]*"/g;

/** What {@link maskSecrets} returns. */
export interface Masked {
  /** The line with secrets masked. */
  text: string;
  /** How many values were masked, by kind (never the values). */
  counts: Record<string, number>;
}

/** Mask one span (outside any base64 `data`). */
const maskSpan = (span: string, counts: Record<string, number>): string =>
  RULES.reduce(
    (text, { kind, re, replace }) =>
      text.replace(re, (...args: unknown[]) => {
        const [match, ...rest] = args as string[];
        const masked = replace ? replace(match!, ...rest) : redacted(kind);
        if (masked === undefined) return match!;
        counts[kind] = (counts[kind] ?? 0) + 1;
        return masked;
      }),
    span,
  );

/**
 * Mask the secrets in one raw log line, outside its base64 `data` strings.
 *
 * @param raw - The line as the hook sent it.
 * @returns The masked line and the counts by kind.
 */
export const maskSecrets = (raw: string): Masked => {
  const counts: Record<string, number> = {};
  let text = '';
  let from = 0;
  for (const m of raw.matchAll(BASE64_DATA)) {
    text += maskSpan(raw.slice(from, m.index), counts) + m[0];
    from = m.index + m[0].length;
  }
  text += maskSpan(raw.slice(from), counts);
  return { text, counts };
};
