import { describe, expect, it } from 'vitest';

import { tokenMetricsSchema } from './token-metrics-schema.js';

const ARN =
  'arn:aws:bedrock:us-east-1:123456789012:application-inference-profile/abc123';

describe('tokenMetricsSchema', () => {
  it('accepts a Bedrock block and defaults its maps', () => {
    expect(
      tokenMetricsSchema.parse({ bedrock: { region: 'us-east-1' } }),
    ).toEqual({
      bedrock: { region: 'us-east-1', profiles: {}, priceListModels: {} },
    });
    expect(
      tokenMetricsSchema.parse({
        bedrock: {
          region: 'eu-west-1',
          profiles: { [ARN]: 'global.anthropic.claude-opus-5-5' },
          priceListModels: { 'anthropic.claude-opus-5-5': 'Claude Opus 5.5' },
        },
      }).bedrock?.profiles[ARN],
    ).toBe('global.anthropic.claude-opus-5-5');
  });

  it.each([
    [{ bedrock: { region: 'virginia' } }, /must be an AWS region/],
    [
      {
        bedrock: {
          region: 'us-east-1',
          profiles: { 'global.anthropic.x': 'y' },
        },
      },
      /must be a Bedrock application inference profile ARN/,
    ],
    [
      { bedrock: { region: 'us-east-1', priceListModels: { x: '' } } },
      /too_small|>=1|at least/i,
    ],
  ])('rejects %j', (value, message) => {
    expect(() => tokenMetricsSchema.parse(value)).toThrow(message);
  });
});
