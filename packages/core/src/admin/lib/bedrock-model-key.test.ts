import { describe, expect, it } from 'vitest';

import {
  isBedrockKey,
  isBedrockModelId,
  isProfileArn,
  parseBedrockKey,
  usageModelKey,
} from './bedrock-model-key.js';

const ARN =
  'arn:aws:bedrock:us-east-1:123456789012:application-inference-profile/abc123def';

const SYSTEM_ARN =
  'arn:aws:bedrock:us-east-1:123456789012:inference-profile/us.anthropic.claude-opus-5-5';

describe('usageModelKey', () => {
  it('joins provider and model for any other provider', () => {
    expect(usageModelKey('anthropic', 'claude-opus-5-5')).toBe(
      'anthropic/claude-opus-5-5',
    );
  });

  it('replaces a known profile ARN with the id it copies', () => {
    expect(
      usageModelKey('amazon-bedrock', ARN, {
        [ARN]: 'global.anthropic.claude-opus-5-5',
      }),
    ).toBe('amazon-bedrock/global.anthropic.claude-opus-5-5');
  });

  it('keeps an unknown profile ARN, so the unknown-model gate stops on it', () => {
    expect(usageModelKey('amazon-bedrock', ARN)).toBe(`amazon-bedrock/${ARN}`);
  });

  it('keeps system profile ids and model ids as called', () => {
    expect(usageModelKey('amazon-bedrock', 'us.openai.gpt-6-2-sol', {})).toBe(
      'amazon-bedrock/us.openai.gpt-6-2-sol',
    );
  });

  it.each([
    [SYSTEM_ARN, 'amazon-bedrock/us.anthropic.claude-opus-5-5'],
    [
      'arn:aws-us-gov:bedrock:us-gov-west-1:123456789012:inference-profile/us-gov.anthropic.claude-opus-5-5',
      'amazon-bedrock/us-gov.anthropic.claude-opus-5-5',
    ],
  ])(
    'replaces system profile ARN %s with the profile id it names',
    (arn, key) => {
      expect(usageModelKey('amazon-bedrock', arn)).toBe(key);
    },
  );

  it('only resolves ARNs under the Bedrock provider', () => {
    expect(usageModelKey('other', ARN, { [ARN]: 'x' })).toBe(`other/${ARN}`);
    expect(usageModelKey('other', SYSTEM_ARN)).toBe(`other/${SYSTEM_ARN}`);
  });
});

describe('parseBedrockKey', () => {
  it.each([
    [
      'amazon-bedrock/global.anthropic.claude-opus-5-5',
      'anthropic.claude-opus-5-5',
      'global',
    ],
    ['amazon-bedrock/us.openai.gpt-6-2-sol', 'openai.gpt-6-2-sol', 'standard'],
    ['amazon-bedrock/us-gov.anthropic.x', 'anthropic.x', 'standard'],
    ['amazon-bedrock/apac.anthropic.x', 'anthropic.x', 'standard'],
    ['amazon-bedrock/cohere.embed-v4:0', 'cohere.embed-v4:0', 'standard'],
  ])('%s → %s (%s)', (key, baseModel, scope) => {
    expect(parseBedrockKey(key)).toMatchObject({ baseModel, scope });
  });

  it.each(['anthropic/claude', 'amazon-bedrock/', `amazon-bedrock/${ARN}`])(
    'has nothing to price for %s',
    (key) => {
      expect(parseBedrockKey(key)).toBeNull();
    },
  );
});

describe('predicates', () => {
  it('recognizes Bedrock keys and profile ARNs', () => {
    expect(isBedrockKey('amazon-bedrock/x')).toBe(true);
    expect(isBedrockKey('bedrock/x')).toBe(false);
    expect(isProfileArn(ARN)).toBe(true);
    expect(isProfileArn('global.anthropic.x')).toBe(false);
  });
});

describe('isBedrockModelId', () => {
  it.each([
    [ARN, true],
    [SYSTEM_ARN, true],
    ['jp.anthropic.claude-opus-5-5', true],
    ['global.anthropic.claude-opus-5-5', true],
    ['us.anthropic.claude-sonnet-5-5', true],
    ['anthropic.claude-haiku-5-5', true],
    ['claude-opus-5-5', false],
    ['gpt-5.4', false],
    ['us.x', false],
  ])('%s → %s', (id, expected) => {
    expect(isBedrockModelId(id)).toBe(expected);
  });
});
