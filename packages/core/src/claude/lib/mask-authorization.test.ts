import { describe, expect, it } from 'vitest';

import { maskSecrets } from './mask.js';

/** A raw log line whose text content is `text`. */
const line = (text: string): string =>
  JSON.stringify({ type: 'user', message: { content: text } });

const content = (raw: string): string =>
  (JSON.parse(raw) as { message: { content: string } }).message.content;

describe('maskSecrets: authorization', () => {
  it.each([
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
      "headers:\n  'Authorization': abc123opaque  # prod\n",
      "headers:\n  'Authorization': [REDACTED:authorization]  # prod\n",
    ],
    [
      'Authorization:\tBearer abc123opaque',
      'Authorization:\tBearer [REDACTED:authorization]',
    ],
    [
      'headers:\n\tAuthorization: Bearer abc123opaque',
      'headers:\n\tAuthorization: Bearer [REDACTED:authorization]',
    ],
    [
      'Authorization: SSWS 00abc123opaque',
      'Authorization: [REDACTED:authorization]',
    ],
    [
      "{'Authorization': 'AWS4-HMAC-SHA256 Credential=k/s3, Signature=abc123'}",
      "{'Authorization': '[REDACTED:authorization]'}",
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
      '{"Authorization": "abc123opaque"}',
      '{"Authorization": "[REDACTED:authorization]"}',
    ],
    [
      "{'Authorization': 'Basic abc\\def'}",
      "{'Authorization': 'Basic [REDACTED:authorization]'}",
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
    {
      meta: {
        harm: 'secrets',
        catches: 'A sign-in header is saved in plain text.',
      },
    },
    (secret, masked) => {
      expect(content(maskSecrets(line(secret)).text)).toBe(masked);
    },
  );

  it(
    'masks a bare authorization value in a JSON field',
    {
      meta: {
        harm: 'secrets',
        catches: 'A sign-in value in a JSON field is saved in plain text.',
      },
    },
    () => {
      expect(maskSecrets('{"authorization":"abc123"}').text).toBe(
        '{"authorization":"[REDACTED:authorization]"}',
      );
    },
  );
});
