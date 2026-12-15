/**
 * maskSecrets: each token format, Authorization headers and `.env`-style
 * assignments are masked on the raw line, which stays valid JSON; a base64
 * `data` string and ordinary text are left alone.
 */

import { describe, expect, it } from 'vitest';

import { maskSecrets } from './mask.js';

/** A raw log line whose text content is `text`. */
const line = (text: string): string =>
  JSON.stringify({ type: 'user', message: { content: text } });

const content = (raw: string): string =>
  (JSON.parse(raw) as { message: { content: string } }).message.content;

describe('maskSecrets', () => {
  it.each([
    [
      'private-key',
      '-----BEGIN RSA PRIVATE KEY-----\nMIIabc\n-----END RSA PRIVATE KEY-----',
      '[REDACTED:private-key]',
    ],
    [
      'aws-access-key',
      'id AKIAABCDEFGHIJKLMNOP here',
      'id [REDACTED:aws-access-key] here',
    ],
    ['github', 'ghp_abcdefghijklmnopqrstuvwxyz0123', '[REDACTED:github]'],
    ['github', 'github_pat_11ABCDEFG0123456789_abcdef', '[REDACTED:github]'],
    [
      'slack-webhook',
      'https://hooks.slack.com/services/T000/B000/XXXX',
      '[REDACTED:slack-webhook]',
    ],
    ['slack', 'xoxb-1234567890-abcdefghij', '[REDACTED:slack]'],
    ['google-api-key', `AIza${'a'.repeat(35)}`, '[REDACTED:google-api-key]'],
    [
      'google-refresh-token',
      `1//${'b'.repeat(30)}`,
      '[REDACTED:google-refresh-token]',
    ],
    ['stripe', 'sk_live_abcdefghijkl', '[REDACTED:stripe]'],
    ['anthropic', `sk-ant-${'c'.repeat(30)}`, '[REDACTED:anthropic]'],
    ['openai', `sk-${'d'.repeat(30)}`, '[REDACTED:openai]'],
    ['jwt', 'eyJhbGciOi.eyJzdWIiOi.abcdefghij', '[REDACTED:jwt]'],
    [
      'url-credentials',
      'https://jane:hunter2@example.com/x',
      'https://[REDACTED:url-credentials]@example.com/x',
    ],
    [
      'authorization',
      'Authorization: Bearer abc.def',
      'Authorization: Bearer [REDACTED:authorization]',
    ],
    [
      'env',
      'run\nexport API_TOKEN="s3cret"\nok',
      'run\nexport API_TOKEN=[REDACTED:env]\nok',
    ],
    ['env', 'DB_PASSWORD=hunter2 next', 'DB_PASSWORD=[REDACTED:env] next'],
  ])('masks %s in text', (kind, secret, masked) => {
    const { text, counts } = maskSecrets(line(secret));
    expect(content(text)).toBe(masked);
    expect(counts[kind]).toBe(1);
  });

  it('masks a private key only inside one JSON string', () => {
    const raw = JSON.stringify({
      a: ['grep "-----BEGIN PRIVATE KEY-----" -r .'],
      b: 'see -----END PRIVATE KEY----- here',
    });
    const { text, counts } = maskSecrets(raw);
    expect(JSON.parse(text)).toEqual({
      a: ['grep "[REDACTED:private-key]" -r .'],
      b: 'see -----END PRIVATE KEY----- here',
    });
    expect(counts).toEqual({ 'private-key': 1 });
  });

  it('masks a private key with no END marker to the end of its string', () => {
    const raw = JSON.stringify({
      a: 'head -3 key.pem\n-----BEGIN EC PRIVATE KEY-----\nMHcCAQEE\nAoGBAL',
      b: 'kept',
    });
    expect(JSON.parse(maskSecrets(raw).text)).toEqual({
      a: 'head -3 key.pem\n[REDACTED:private-key]',
      b: 'kept',
    });
  });

  it('masks a private key with no END marker to the end of a non-JSON line', () => {
    expect(maskSecrets('x -----BEGIN PRIVATE KEY-----\nMIIabc').text).toBe(
      'x [REDACTED:private-key]',
    );
  });

  it.each([
    [
      'curl -H "Authorization: abc123def"',
      'curl -H "Authorization: [REDACTED:authorization]"',
    ],
    ['authorization=Token abc', 'authorization=Token [REDACTED:authorization]'],
    [
      'curl -H "authorization: abc123secret" x',
      'curl -H "authorization: [REDACTED:authorization]" x',
    ],
    [
      "curl -H 'authorization: abc123secret' x",
      "curl -H 'authorization: [REDACTED:authorization]' x",
    ],
    [
      'GET /\nauthorization: abc123secret\n',
      'GET /\nauthorization: [REDACTED:authorization]\n',
    ],
    [
      "headers: { Accept: 'application/json', Authorization: 'Bearer abc123opaque' }",
      "headers: { Accept: 'application/json', Authorization: 'Bearer [REDACTED:authorization]' }",
    ],
    [
      "{ host: 'x', authorization: 'abc123opaque' }",
      "{ host: 'x', authorization: '[REDACTED:authorization]' }",
    ],
    [
      "{'User-Agent': 'x', 'Authorization': 'Bearer abc123opaque'}",
      "{'User-Agent': 'x', 'Authorization': 'Bearer [REDACTED:authorization]'}",
    ],
    [
      "'authorization': abc123opaque",
      "'authorization': [REDACTED:authorization]",
    ],
    [
      "headers:\n  'Authorization': abc123opaque\n",
      "headers:\n  'Authorization': [REDACTED:authorization]\n",
    ],
    [
      "headers:\n  'Authorization': abc123opaque \n",
      "headers:\n  'Authorization': [REDACTED:authorization] \n",
    ],
    [
      "headers:\n  'Authorization': abc123opaque\t\n",
      "headers:\n  'Authorization': [REDACTED:authorization]\t\n",
    ],
    [
      "headers:\n  'Authorization': abc123opaque  # prod\n",
      "headers:\n  'Authorization': [REDACTED:authorization]  # prod\n",
    ],
    // Accepted over-masks: code whose value ends its line looks like YAML.
    [
      "case 'authorization': break",
      "case 'authorization': [REDACTED:authorization]",
    ],
    [
      "{\n  'Authorization': token\n}",
      "{\n  'Authorization': [REDACTED:authorization]\n}",
    ],
    [
      "'authorization' = abc123opaque",
      "'authorization' = [REDACTED:authorization]",
    ],
    [
      "'authorization': Bearer abc123opaque",
      "'authorization': Bearer [REDACTED:authorization]",
    ],
    [
      "{'authorization': 'abc123opaque'}",
      "{'authorization': '[REDACTED:authorization]'}",
    ],
    [
      'sent Authorization: abc123secret',
      'sent Authorization: [REDACTED:authorization]',
    ],
    [
      'GET /\r\nAuthorization: abc123secret',
      'GET /\r\nAuthorization: [REDACTED:authorization]',
    ],
  ])(
    'masks an authorization value in a header or after a scheme: %s',
    (secret, masked) => {
      expect(content(maskSecrets(line(secret)).text)).toBe(masked);
    },
  );

  it.each([
    'const authorization = req.headers.authorization;',
    'interface H { authorization: string; }',
    'interface H {\n\tauthorization: string;\n}',
    "case 'authorization': return parse(v);",
    "{'authorization': None}",
    "assert 'authorization' == key.lower()",
    "headers = {'Authorization': f'Bearer {token}'}",
    "{\n  'Authorization': token,\n}",
    "case 'authorization': break;",
    "f('authorization': x)",
    "[\n  'authorization': x]",
    '&Config{\n\tAuthorization: cfg.Token,\n}',
  ])('leaves code that names authorization alone: %s', (code) => {
    expect(maskSecrets(line(code))).toEqual({ text: line(code), counts: {} });
  });

  it.each([
    '{"authorization":null,"x":"y"}',
    '{"input":{"authorization":{"type":"bearer"}}}',
    '{"error":"missing Authorization:","status":401}',
    '{"t":"see Authorization= ","u":"x"}',
    '{"Authorization:":"v"}',
  ])('keeps a line that names authorization as JSON valid: %s', (raw) => {
    expect(maskSecrets(raw)).toEqual({ text: raw, counts: {} });
  });

  it('masks a bare authorization value in a JSON field', () => {
    expect(maskSecrets('{"authorization":"abc123"}').text).toBe(
      '{"authorization":"[REDACTED:authorization]"}',
    );
  });

  it.each([
    ['API_KEY="abc def" next', 'API_KEY=[REDACTED:env] next'],
    ["API_KEY='abc def' next", 'API_KEY=[REDACTED:env] next'],
    ['API_KEY="abc\\"def ghi" next', 'API_KEY=[REDACTED:env] next'],
    ['API_KEY="abc def', 'API_KEY=[REDACTED:env]'],
    ['API_KEY="abc\\\ndef" next', 'API_KEY=[REDACTED:env] next'],
    ['API_KEY="ab\\\tcdXYZ" next', 'API_KEY=[REDACTED:env] next'],
    ['API_KEY="ab\\\u0001cdXYZ" next', 'API_KEY=[REDACTED:env] next'],
    ["API_KEY='p@ss\\word' next", 'API_KEY=[REDACTED:env] next'],
    ["API_KEY='abc\"def' next", 'API_KEY=[REDACTED:env] next'],
    ['API_KEY="abc\\\\" next="x"', 'API_KEY=[REDACTED:env] next="x"'],
    ["API_KEY='abc def", 'API_KEY=[REDACTED:env]'],
  ])('masks a whole quoted .env value: %s', (secret, masked) => {
    expect(content(maskSecrets(line(secret)).text)).toBe(masked);
  });

  it('leaves a name that only looks like a secret name alone', () => {
    expect(maskSecrets(line('KEYBOARD=us MONKEY_BARS=1'))).toEqual({
      text: line('KEYBOARD=us MONKEY_BARS=1'),
      counts: {},
    });
  });

  it("masks a data string that is not an attachment's base64", () => {
    const raw = '{"data":"AKIAABCDEFGHIJKLMNOP"}';
    expect(maskSecrets(raw).text).toBe('{"data":"[REDACTED:aws-access-key]"}');
  });

  it("leaves an attachment's base64 data whole", () => {
    const raw = `{"source":{"type":"base64","media_type":"image/png","data":"AKIAABCDEFGHIJKLMNOP"}}`;
    expect(maskSecrets(raw)).toEqual({ text: raw, counts: {} });
  });

  it('masks an authorization header given as a JSON field', () => {
    const raw = JSON.stringify({
      headers: { authorization: 'Basic dXNlcjpwYXNz' },
    });
    const { text } = maskSecrets(raw);
    expect(JSON.parse(text)).toEqual({
      headers: { authorization: 'Basic [REDACTED:authorization]' },
    });
  });

  it('leaves a base64 data string whole, and ordinary text byte for byte', () => {
    const data = `${'A'.repeat(8)}/AKIAABCDEFGHIJKLMNOP==`;
    const raw = `{"type":"user","content":[{"source":{"type":"base64","data":"${data}"}},{"text":"caf\\u00e9 1.0 MONKEY=banana"}]}`;
    expect(maskSecrets(raw)).toEqual({ text: raw, counts: {} });
  });

  it('masks around a data string', () => {
    const raw = `{"a":"ghp_${'f'.repeat(30)}","type":"base64","data":"QUJD","b":"ghp_${'g'.repeat(30)}"}`;
    const { text, counts } = maskSecrets(raw);
    expect(text).toBe(
      '{"a":"[REDACTED:github]","type":"base64","data":"QUJD","b":"[REDACTED:github]"}',
    );
    expect(counts).toEqual({ github: 2 });
  });
});
