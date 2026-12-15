/**
 * maskSecrets, Authorization values: masked after a scheme, in a header or a
 * quoted field, and as YAML; code that only names `authorization` is kept,
 * and the line stays valid JSON.
 */

import { describe, expect, it } from 'vitest';

import { maskSecrets } from './mask.js';

/** A raw log line whose text content is `text`. */
const line = (text: string): string =>
  JSON.stringify({ type: 'user', message: { content: text } });

const content = (raw: string): string =>
  (JSON.parse(raw) as { message: { content: string } }).message.content;

describe('maskSecrets: authorization', () => {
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
    [
      "headers:\n  'Authorization': abc123opaque\u00a0\n",
      "headers:\n  'Authorization': [REDACTED:authorization]\u00a0\n",
    ],
    [
      "headers:\n  'Authorization': abc123opaque\f\n",
      "headers:\n  'Authorization': [REDACTED:authorization]\f\n",
    ],
    [
      "headers:\n  'Authorization': abc123opaque\v\n",
      "headers:\n  'Authorization': [REDACTED:authorization]\v\n",
    ],
    [
      'Authorization:\tBearer abc123opaque',
      'Authorization:\tBearer [REDACTED:authorization]',
    ],
    [
      "'Authorization':\tabc123opaque",
      "'Authorization':\t[REDACTED:authorization]",
    ],
    [
      'headers:\n\tAuthorization: Bearer abc123opaque',
      'headers:\n\tAuthorization: Bearer [REDACTED:authorization]',
    ],
    [
      "{\n\tAuthorization: 'abc123opaque',\n}",
      "{\n\tAuthorization: '[REDACTED:authorization]',\n}",
    ],
    [
      'Authorization: SSWS 00abc123opaque',
      'Authorization: [REDACTED:authorization]',
    ],
    [
      "'Authorization': ApiKey abc123opaque",
      "'Authorization': [REDACTED:authorization]",
    ],
    [
      "{'Authorization': 'AWS4-HMAC-SHA256 Credential=k/s3, Signature=abc123'}",
      "{'Authorization': '[REDACTED:authorization]'}",
    ],
    [
      "{'Authorization': ' AWS4 Credential=k/s3, Signature=abc123'}",
      "{'Authorization': ' [REDACTED:authorization]'}",
    ],
    [
      "{ 'Authorization' => 'Bearer abc123opaque' }",
      "{ 'Authorization' => 'Bearer [REDACTED:authorization]' }",
    ],
    [
      "'authorization' => abc123opaque",
      "'authorization' => [REDACTED:authorization]",
    ],
    [
      'GET /x Authorization: deadbeefcafe0123 User-Agent: curl/8.0',
      'GET /x Authorization: [REDACTED:authorization] curl/8.0',
    ],
    [
      "headers:\n  'Authorization': abc123opaque #production\n",
      "headers:\n  'Authorization': [REDACTED:authorization]\n",
    ],
    [
      'Authorization: SSWS\t00abc123opaque',
      'Authorization: [REDACTED:authorization]',
    ],
    [
      'Authorization: Bearer\tabc123',
      'Authorization: Bearer\t[REDACTED:authorization]',
    ],
    [
      "{'Authorization': 'Bearer abc\tdef\nghi'}",
      "{'Authorization': 'Bearer [REDACTED:authorization]'}",
    ],
    [
      "headers:\r\n  'Authorization': abc123opaque\r\n",
      "headers:\r\n  'Authorization': [REDACTED:authorization]\r\n",
    ],
    [
      '{"Authorization": "Bearer abc123opaque"}',
      '{"Authorization": "Bearer [REDACTED:authorization]"}',
    ],
    [
      '{"Authorization": "abc123opaque"}',
      '{"Authorization": "[REDACTED:authorization]"}',
    ],
    [
      "{'Authorization': 'Basic abc\\def'}",
      "{'Authorization': 'Basic [REDACTED:authorization]'}",
    ],
    ['Authorization: SSWS 00abc123', 'Authorization: [REDACTED:authorization]'],
    [
      'Authorization: X-Custom-Scheme abc123opaque',
      'Authorization: [REDACTED:authorization]',
    ],
    // Accepted over-masks: code whose value ends its line looks like YAML.
    [
      "case 'authorization': return token_value",
      "case 'authorization': [REDACTED:authorization]",
    ],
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
    "{ 'authorization' => x, }",
    "case 'authorization': return someFunction(x)",
    "case 'authorization': return x",
    "case 'authorization': return abcdefg",
    "case 'authorization':\treturn parse(v);",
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

  it('masks an authorization header given as a JSON field', () => {
    const raw = JSON.stringify({
      headers: { authorization: 'Basic dXNlcjpwYXNz' },
    });
    const { text } = maskSecrets(raw);
    expect(JSON.parse(text)).toEqual({
      headers: { authorization: 'Basic [REDACTED:authorization]' },
    });
  });
});
