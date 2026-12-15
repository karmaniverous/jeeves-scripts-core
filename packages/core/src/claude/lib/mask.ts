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
   *
   * @param match - The match.
   * @param groups - Its capture groups (`''` when a group didn't take part).
   * @param before - The text before the match.
   * @param after - The text after the match.
   */
  replace?: (
    match: string,
    groups: string[],
    before: string,
    after: string,
  ) => string | undefined;
}

/** An unescaped `"`: a JSON string's delimiter, not part of its text. */
const BARE_QUOTE = /(?<!\\)"/;

/**
 * Whether an Authorization head crosses a JSON string boundary: a bare `"`
 * on one side of the separator only. A key closed by one with no string
 * opened after it (`"authorization":null`), or a string that ends right
 * after the separator (`"missing Authorization:",`), is kept, so the line
 * stays JSON.
 */
const jsonQuotesDiffer = (head: string): boolean => {
  const at = head.search(/[:=]/);
  return BARE_QUOTE.test(head.slice(0, at)) !== BARE_QUOTE.test(head.slice(at));
};

/**
 * A key closed by `'` with no quote after the separator: maybe code such as
 * `case 'authorization': return`, since a dict repr quotes its string values.
 * {@link isCodeValue} decides; the value is masked unless it is code.
 */
const SINGLE_QUOTED_KEY = /'\s*[:=]\s*$/;

/**
 * What can follow a value that runs to the end of its line or string:
 * trailing spaces or tabs (raw or a `\t` escape), then the end of the text, a
 * line break (raw or a `\n` or `\r` escape), a closing quote or a `#`
 * comment.
 */
const LINE_END = /^(?:[ \t]|\\t)*(?:$|\r?\n|\\[nr]|\\?"|#)/;

/**
 * Whether an unquoted value after a `'`-closed key is code rather than a
 * YAML-style `'authorization': token` line. It is code, and kept, only if
 * something other than {@link LINE_END} follows it on the line, or it ends in
 * `,`, `;`, `)`, `}` or `]`. Anything else is masked, so
 * `case 'authorization': break` and a dict's last entry without a comma are
 * masked too: accepted over-masks, pinned in tests.
 */
const isCodeValue = (value: string, after: string): boolean =>
  !LINE_END.test(after) || /[,;)}\]]$/.test(value);

/** The `_` parts that make an upper-case variable name a secret's. */
const SECRET_WORDS = new Set([
  'KEY',
  'TOKEN',
  'SECRET',
  'PASSWORD',
  'PASSWD',
  'PWD',
  'CREDENTIAL',
  'CREDENTIALS',
  'PRIVATE',
]);

/**
 * Whether an upper-case name has a secret word as one of its `_` parts. A
 * split, not a regex, so a long crafted name costs linear time.
 */
const isSecretName = (name: string): boolean =>
  name.split('_').some((part) => SECRET_WORDS.has(part));

/**
 * What can come right before a bare `authorization:` header: a quote, the
 * start of the text or a `\n` or `\r` escape. Not a space or a tab, so
 * `interface H { authorization: string }` is left alone.
 */
const HEADER_LEAD = /(?:^|["']|\\[nr])$/;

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
    replace: (_m, [scheme = '']) => `${scheme}${redacted('url-credentials')}@`,
  },
  {
    kind: 'authorization',
    re: new RegExp(
      String.raw`((?:(?<=\\[nr])|\b)authorization\b(?:\\?["'])?\s*[:=]\s*(?:\\?["']\s*)?)((?:bearer|basic|token)\s+)?[^\s"'\\]+`,
      'gi',
    ),
    // A bare value only in a quoted field or a header (`Authorization:`, or
    // any case after a quote or a line break), so code such as
    // `const authorization = ...` is left alone.
    replace: (match, [head = '', scheme = ''], before, after) =>
      jsonQuotesDiffer(head) ||
      (!scheme &&
        SINGLE_QUOTED_KEY.test(head) &&
        isCodeValue(match.slice(head.length), after))
        ? undefined
        : scheme ||
            /["']/.test(head) ||
            head.startsWith('Authorization') ||
            (/^authorization\s*:/i.test(head) && HEADER_LEAD.test(before))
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
      // The value: double-quoted or single-quoted, each to its closing quote
      // or the end of the JSON string, else a bare run. Inside a double-quoted
      // value the JSON escapes are read as the shell would: `\\` and `\"`
      // stay in the value. Each alternative of a loop starts differently, so
      // a crafted line can't make it backtrack.
      String.raw`((?:^|\s|\\n|\\t|;|")(?:export\s+)?([A-Z0-9_]+)=)(?:\\"(?:[^"\\]|\\[^"\\]|\\\\(?:\\.|(?!\\)))*(?:\\"|(?=["\\])|$)|'(?:[^'"\\]|\\.)*(?:'|(?=["\\])|$)|${V}+)`,
      'g',
    ),
    replace: (_m, [head = '', name = '']) =>
      isSecretName(name) ? `${head}${redacted('env')}` : undefined,
  },
];

/**
 * An attachment's base64 payload (a `data` string after `"type":"base64"` and
 * up to 8 other plain string fields of the same source, bounded so a crafted
 * line can't make it backtrack), left whole.
 */
const BASE64_DATA =
  /"type"\s*:\s*"base64"(?:\s*,\s*"\w+"\s*:\s*"[^"\\]*"){0,8}\s*,\s*"data"\s*:\s*"[A-Za-z0-9+/=]*"/g;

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
      text.replace(re, (match: string, ...rest: unknown[]) => {
        const offset = rest.at(-2) as number;
        const groups = rest
          .slice(0, -2)
          .map((g) => (g as string | undefined) ?? '');
        const masked = replace
          ? replace(
              match,
              groups,
              text.slice(0, offset),
              text.slice(offset + match.length),
            )
          : redacted(kind);
        if (masked === undefined) return match;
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
