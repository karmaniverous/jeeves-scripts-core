import { describe, expect, it } from 'vitest';

import { maskSecrets } from './mask.js';

describe('maskSecrets on crafted lines', () => {
  it.each([
    [
      'many base64 types and no data',
      `{"t":"x",${'"type":"base64",'.repeat(40_000)}"z":"1"}`,
    ],
    [
      'a long secret-like name with no =',
      `{"t":" ${'KEY_'.repeat(250_000)}x"}`,
    ],
    [
      'authorization= with spaces around an opening quote',
      `{"t":"authorization=${' '.repeat(500_000)}\\"${' '.repeat(500_000)}"}`,
    ],
    [
      'authorization= with spaces before an escape',
      `{"t":"authorization=${' '.repeat(1_000_000)}\\\\"}`,
    ],
    [
      'authorization= with tab escapes before an escape',
      `{"t":"authorization=${'\\t'.repeat(500_000)}\\\\"}`,
    ],
    [
      'a quoted authorization value of escaped backslashes',
      `{"t":"authorization: '${'\\\\'.repeat(250_000)}"}`,
    ],
    [
      'quoted .env values left open by a trailing backslash',
      ` A_KEY=\\"x\\\\${' A_KEY=\\"x\\\\'.repeat(100_000)}`,
    ],
  ])(
    'masks a crafted 1 MB line in linear time: %s',
    {
      meta: {
        harm: 'outage',
        catches:
          'One long line keeps the job busy for hours, and no conversation is saved meanwhile.',
      },
    },
    (_name, raw) => {
      const start = performance.now();
      maskSecrets(raw);
      expect(performance.now() - start).toBeLessThan(2000);
    },
  );
});

describe('maskSecrets on generated lines', () => {
  /** A small seeded generator, so a failure always replays. */
  const random = (seed: number) => () => {
    // Park-Miller: 16_807 x 2^31 stays below 2^53, so every step is exact.
    seed = (seed * 16_807) % 2_147_483_647;
    return seed / 2_147_483_647;
  };
  const pieces = [
    'authorization',
    'Authorization',
    ':',
    '=',
    ' ',
    '"',
    "'",
    '\\',
    '\n',
    '\t',
    'Bearer ',
    'abc123',
    'API_KEY=',
    'export DB_PASSWORD=',
    '-----BEGIN PRIVATE KEY-----',
    '-----END PRIVATE KEY-----',
    ',',
    '{',
    'https://jane:pw@example.com',
    `ghp_${'a'.repeat(30)}`,
    '-H ',
  ];

  it(
    'keeps every line that was JSON valid JSON',
    {
      meta: {
        harm: 'data-loss',
        catches: 'Masking breaks a line so that it can no longer be read.',
      },
    },
    () => {
      const next = random(42);
      const pick = <T>(list: readonly T[]): T =>
        list[Math.floor(next() * list.length)]!;
      const text = () =>
        Array.from({ length: 1 + Math.floor(next() * 8) }, () =>
          pick(pieces),
        ).join('');
      const value = (): unknown =>
        pick([
          text,
          () => null,
          () => 1,
          () => ({ authorization: text() }),
          () => [text()],
        ])();
      const broken: string[] = [];
      const seen = new Set<string>();
      for (let i = 0; i < 20_000; i++) {
        const raw = JSON.stringify({
          [text()]: value(),
          authorization: value(),
          t: text(),
        });
        seen.add(raw);
        const { text: masked } = maskSecrets(raw);
        try {
          JSON.parse(masked);
        } catch {
          broken.push(masked);
        }
      }
      expect(broken).toEqual([]);
      // The generator must not cycle: nearly every line is new.
      expect(seen.size).toBeGreaterThan(19_000);
    },
  );
});
