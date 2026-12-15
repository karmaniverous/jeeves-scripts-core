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

/** Horizontal space inside a JSON string: raw, or a `\t` escape. */
const WS = String.raw`(?:\s|\\t)`;

/** A key-value separator: `:`, `=` or `=>`. */
const SEP = String.raw`(?::|=>?)`;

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
const SINGLE_QUOTED_KEY = new RegExp(String.raw`'\s*${SEP}${WS}*$`);

/**
 * What can follow a value that runs to the end of its line or string, in a
 * JSON line: trailing space (raw, or a `\t`, `\f` or `\u000b` escape), then
 * the end of the text, a `\n` or `\r` escape, a closing quote or a `#`
 * comment.
 */
const LINE_END = /^(?:[^\S\r\n]|\\[tf]|\\u000[bB])*(?:$|\\[nr]|\\?"|#)/;

/**
 * Whether an unquoted value after a `'`-closed key is code rather than a
 * YAML-style `'authorization': token` line. It is code, and kept, only if
 * something other than {@link LINE_END} follows it on the line, or it ends in
 * `,`, `;`, `)`, `}` or `]`. The value takes in a scheme-like word before a
 * credential of 8 or more characters (`ApiKey abc123opaque`). Anything else
 * is masked, so `case 'authorization': break`,
 * `case 'authorization': return token_value` and a dict's last entry without
 * a comma are masked too: accepted over-masks, pinned in tests.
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

/** A scheme the authorization rule knows. */
const SCHEME = String.raw`(?:bearer|basic|token)${WS}+`;

/**
 * The authorization rule's pattern: the key and separator (group 1); then an
 * opening quote (group 2), any known scheme (group 3) and the value up to the
 * next quote, an escaped backslash or the end of the string; else a known
 * scheme (group 4), or another scheme word before a credential of 8 or more
 * characters, then a bare value. No lookbehind spans a run, so a crafted
 * line costs linear time.
 */
const AUTHORIZATION = new RegExp(
  String.raw`((?:(?<=\\[nrt])|\b)authorization\b(?:\\?["'])?\s*${SEP}${WS}*)` +
    String.raw`(?:(\\?["']\s*)(${SCHEME})?(?:[^"'\\]|\\[^"\\])+` +
    String.raw`|(${SCHEME})?(?:[A-Za-z][\w-]*${WS}+(?=[^\s"'\\]{8}))?[^\s"'\\]+)`,
  'gi',
);

/**
 * Whether an authorization value is masked: always after a known scheme;
 * a bare value only in a quoted field or a header (`Authorization:`, or any
 * case after a quote or a line break), so code such as
 * `const authorization = ...` is left alone. A key right after a `\t`
 * escape is Go-style indentation, so its bare unquoted value is kept.
 */
const masksAuthorization = (
  value: string,
  head: string,
  scheme: string,
  before: string,
  after: string,
): boolean => {
  if (jsonQuotesDiffer(head)) return false;
  if (scheme) return true;
  if (SINGLE_QUOTED_KEY.test(head) && isCodeValue(value, after)) return false;
  if (/["']/.test(head)) return true;
  return (
    !before.endsWith('\\t') &&
    (head.startsWith('Authorization') ||
      (/^authorization\s*:/i.test(head) && HEADER_LEAD.test(before)))
  );
};

/**
 * The authorization rule's replacement: the key, any opening quote and known
 * scheme, then the mask (which takes in any other scheme word), or
 * `undefined` to keep the match.
 */
const maskAuthorization: NonNullable<Rule['replace']> = (
  match,
  [key = '', open = '', quotedScheme = '', scheme = ''],
  before,
  after,
) => {
  const head = `${key}${open}`;
  return masksAuthorization(
    match.slice(head.length),
    head,
    scheme,
    before,
    after,
  )
    ? `${head}${quotedScheme}${scheme}${redacted('authorization')}`
    : undefined;
};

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
    re: AUTHORIZATION,
    replace: maskAuthorization,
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
