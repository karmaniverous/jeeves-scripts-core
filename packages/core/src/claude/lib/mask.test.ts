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
  ])(
    'masks %s in text',
    {
      meta: {
        harm: 'secrets',
        catches: 'One kind of key or token is saved in plain text.',
      },
    },
    (kind, secret, masked) => {
      const { text, counts } = maskSecrets(line(secret));
      expect(content(text)).toBe(masked);
      expect(counts[kind]).toBe(1);
    },
  );

  it(
    'masks a private key only inside one JSON string',
    {
      meta: {
        harm: 'data-loss',
        catches: 'Masking a private key swallows the rest of the line.',
      },
    },
    () => {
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
    },
  );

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
  ])(
    'masks a whole quoted .env value: %s',
    {
      meta: {
        harm: 'secrets',
        catches: 'The part of a password after a space is saved in plain text.',
      },
    },
    (secret, masked) => {
      expect(content(maskSecrets(line(secret)).text)).toBe(masked);
    },
  );
});
