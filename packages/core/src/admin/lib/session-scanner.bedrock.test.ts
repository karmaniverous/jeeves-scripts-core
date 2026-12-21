/**
 * Bedrock usage through the session scanner (#124): a profile ARN listed in
 * `tokenMetrics.bedrock.profiles` is bucketed under the model it copies; an
 * unlisted ARN keeps its id, so the collector's unknown-model gate stops it.
 */

import fs from 'node:fs';
import path from 'node:path';

import { describe, expect, it } from 'vitest';

import { useTempConfig } from '../../lib/temp-config.test-helper.js';
import { ocLine, useScannerFixture } from './session-scanner.fixtures.js';

const MAPPED =
  'arn:aws:bedrock:us-east-1:123456789012:application-inference-profile/mapped1';
const UNMAPPED =
  'arn:aws:bedrock:us-east-1:123456789012:application-inference-profile/other2';

useTempConfig({
  tokenMetrics: {
    bedrock: {
      region: 'us-east-1',
      profiles: { [MAPPED]: 'global.anthropic.claude-opus-5-5' },
    },
  },
});
const fixture = useScannerFixture();

describe('scanAllSessions with Bedrock usage', () => {
  it('keys a mapped profile ARN by model and leaves an unmapped one as called', async () => {
    const ts = '2026-06-15T10:30:00Z';
    fs.writeFileSync(
      path.join(fixture().sessionsDir, 'bedrock.jsonl'),
      [
        ocLine({ tsIso: ts, provider: 'amazon-bedrock', model: MAPPED }),
        ocLine({ tsIso: ts, provider: 'amazon-bedrock', model: UNMAPPED }),
      ].join('\n'),
    );
    const scan = await fixture().loadScanner();
    const result = scan(0, new Date(ts).getTime() + 3600_000, {}, {});

    const resolved = 'amazon-bedrock/global.anthropic.claude-opus-5-5';
    expect([...result.seenModels].sort()).toEqual(
      [resolved, `amazon-bedrock/${UNMAPPED}`].sort(),
    );
    const channel = Object.values(
      result.buckets.get('2026-06-15T10')?.channels ?? {},
    )[0]!;
    expect(channel.models[resolved]?.input.count).toBe(100);
    expect(Object.keys(channel.models)).not.toContain(
      `amazon-bedrock/${MAPPED}`,
    );
  });
});
