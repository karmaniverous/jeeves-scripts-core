/**
 * Claude Code usage through Bedrock (#124): Claude Code logs a model id
 * without a provider, so a profile ARN it logs is resolved through
 * `tokenMetrics.bedrock.profiles` like OpenClaw's, and a system profile ARN
 * is keyed by the profile id it names.
 */

import { describe, expect, it } from 'vitest';

import { useTempConfig } from '../../lib/temp-config.test-helper.js';
import { parseCCLine } from './claude-code-scanner.js';

const MAPPED =
  'arn:aws:bedrock:us-east-1:123456789012:application-inference-profile/mapped1';
const UNMAPPED =
  'arn:aws:bedrock:us-east-1:123456789012:application-inference-profile/other2';
const SYSTEM =
  'arn:aws:bedrock:us-east-1:123456789012:inference-profile/us.anthropic.claude-opus-5-5';

useTempConfig({
  tokenMetrics: {
    bedrock: {
      region: 'us-east-1',
      profiles: { [MAPPED]: 'global.anthropic.claude-opus-5-5' },
    },
  },
});

/** A Claude Code assistant line that logged `model`. */
const line = (model: string): string =>
  JSON.stringify({
    type: 'assistant',
    timestamp: '2026-12-15T10:00:00Z',
    message: { model, usage: { input_tokens: 100, output_tokens: 50 } },
  });

describe('parseCCLine with Bedrock profile ARNs', () => {
  it.each([
    [MAPPED, 'amazon-bedrock/global.anthropic.claude-opus-5-5'],
    [UNMAPPED, `amazon-bedrock/${UNMAPPED}`],
    [SYSTEM, 'amazon-bedrock/us.anthropic.claude-opus-5-5'],
  ])('%s → %s', (model, key) => {
    expect(parseCCLine(line(model))?.modelKey).toBe(key);
  });
});
