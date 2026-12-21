import { describe, expect, it } from 'vitest';

import { useTempConfig } from '../../lib/temp-config.test-helper.js';
import { canonicalModelKey, modelKeyFor } from './usage-model-key.js';

const ARN =
  'arn:aws:bedrock:us-east-1:123456789012:application-inference-profile/abc123';
const OTHER =
  'arn:aws:bedrock:us-east-1:123456789012:application-inference-profile/zzz999';

useTempConfig({
  tokenMetrics: {
    bedrock: {
      region: 'us-east-1',
      profiles: { [ARN]: 'global.anthropic.claude-opus-5-5' },
    },
  },
});

describe('modelKeyFor', () => {
  it('resolves a configured profile ARN to the model it copies', () => {
    expect(modelKeyFor('amazon-bedrock', ARN)).toBe(
      'amazon-bedrock/global.anthropic.claude-opus-5-5',
    );
  });

  it('keeps an unconfigured ARN and every other id as called', () => {
    expect(modelKeyFor('amazon-bedrock', OTHER)).toBe(
      `amazon-bedrock/${OTHER}`,
    );
    expect(modelKeyFor('anthropic', 'claude-opus-5-5')).toBe(
      'anthropic/claude-opus-5-5',
    );
  });
});

describe('canonicalModelKey', () => {
  it('resolves a stored key whose ARN is now mapped, and keeps every other key', () => {
    expect(canonicalModelKey(`amazon-bedrock/${ARN}`)).toBe(
      'amazon-bedrock/global.anthropic.claude-opus-5-5',
    );
    expect(canonicalModelKey(`amazon-bedrock/${OTHER}`)).toBe(
      `amazon-bedrock/${OTHER}`,
    );
    expect(canonicalModelKey('anthropic/claude-opus-5-5')).toBe(
      'anthropic/claude-opus-5-5',
    );
  });
});
