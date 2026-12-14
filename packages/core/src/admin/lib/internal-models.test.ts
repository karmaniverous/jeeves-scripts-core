import { describe, expect, it } from 'vitest';

import {
  internalModelLine,
  isInternalModel,
  offCardModels,
} from './internal-models.js';

describe('isInternalModel', () => {
  it.each([
    ['openclaw/delivery-mirror', true],
    ['openclaw/automation-result', true],
    ['clawdbot/delivery-mirror', true],
    ['anthropic/claude-sonnet-5', false],
    ['my-openclaw/x', false],
  ])('%s -> %s', (id, internal) => {
    expect(isInternalModel(id)).toBe(internal);
  });
});

describe('offCardModels (#108)', () => {
  it('splits off-card models into internal ids and unknown provider models', () => {
    expect(
      offCardModels(
        [
          'anthropic/claude-sonnet-5',
          'openclaw/automation-result',
          'acme/new-model',
        ],
        { 'anthropic/claude-sonnet-5': {} },
      ),
    ).toEqual({
      internal: ['openclaw/automation-result'],
      unknown: ['acme/new-model'],
    });
  });

  it('names the internal line', () => {
    expect(internalModelLine('openclaw/x')).toBe(
      '[token-metrics] internal model openclaw/x priced at zero',
    );
  });
});
