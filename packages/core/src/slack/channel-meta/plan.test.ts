import { describe, expect, it } from 'vitest';

import { type FieldInput, planField } from './plan.js';

const META = {
  file: '/h/.meta/meta.json',
  generatedAt: '2026-10-10T00:00:00.000Z',
};

const input = (over: Partial<FieldInput> = {}): FieldInput => ({
  field: 'description',
  enabled: true,
  homeDir: '/h',
  homeDirExists: true,
  meta: META,
  canWrite: true,
  current: '',
  lastHumanTs: '100.000000',
  ...over,
});

describe('planField', () => {
  it(
    'leaves a field that is switched off',
    {
      meta: {
        harm: 'unwanted-run',
        catches:
          "A channel's topic or description is rewritten although that is switched off.",
      },
    },
    () => {
      expect(planField(input({ enabled: false })).action).toBe('skip');
    },
  );

  it(
    "leaves a person's edit until the summary changes",
    {
      meta: {
        harm: 'data-loss',
        catches:
          'A topic or description that a person edited is overwritten at the next run.',
      },
    },
    () => {
      const previous = {
        generatedAt: META.generatedAt,
        lastMessageTs: '100.000000',
        checkedAt: '2026-10-10T01:00:00.000Z',
      };
      // A new post makes a topic stale, but never a description.
      const over = { current: 'Edited', previous, lastHumanTs: '200.000000' };
      expect(planField(input(over)).action).toBe('skip');
    },
  );

  it(
    'generates nothing for a field it may not write',
    {
      meta: {
        harm: 'money',
        catches:
          'A paid worker writes text at every run for a channel that the job may not change.',
      },
    },
    () => {
      expect(planField(input({ canWrite: false })).action).toBe('skip');
    },
  );
});
