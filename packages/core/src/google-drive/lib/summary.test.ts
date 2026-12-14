/** The `firstErr` field of the JR_RESULT meta line (#97). */

import { describe, expect, it } from 'vitest';

import { compactMeta, emptySummary } from './summary.js';

const withErrors = (enumerationErrors: string[]) => ({
  ...emptySummary('a@x.com', true),
  enumerationErrors,
});

describe('compactMeta firstErr', () => {
  it('is absent without enumeration errors', () => {
    expect(compactMeta([emptySummary('a@x.com', true)])).not.toContain(
      'firstErr',
    );
  });

  it('gives the first compacted error, quotes made single, and the line still parses', () => {
    const meta = compactMeta([
      withErrors([
        'list drive names as a@x.com: Error: /opt/gog drive drives --json failed (exit 10): OAuth "client" credentials missing',
        'second: ignored',
      ]),
    ]);
    expect(meta).toContain(
      `enumErr=2 firstErr="list drive names as a@x.com: gog drive drives (exit 10): OAuth 'client' credentials missing"`,
    );
    const line = `JR_RESULT:${JSON.stringify({ meta })}`;
    expect(
      (JSON.parse(line.slice('JR_RESULT:'.length)) as { meta: string }).meta,
    ).toBe(meta);
  });

  it('is cut at 160 characters', () => {
    const meta = compactMeta([withErrors([`x: ${'e'.repeat(300)}`])]);
    const field = /firstErr="([^"]*)"/.exec(meta)?.[1] ?? '';
    expect(field).toHaveLength(160);
    expect(field.endsWith('…')).toBe(true);
  });
});
