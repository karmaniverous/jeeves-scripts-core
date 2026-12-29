import { describe, expect, it, vi } from 'vitest';

import { type ApplyFn, applyResult, wantedOf } from './apply-result.js';
import { channel, workspace } from './fakes.test-helper.js';
import type { ChannelFacts } from './gather.js';
import { emptyState } from './state.js';

const facts = (id: string, over: Partial<ChannelFacts> = {}): ChannelFacts => ({
  channel: channel(id),
  homeDir: `/h/${id}`,
  homeDirExists: true,
  meta: { file: 'm', generatedAt: '2026-10-01T00:00:00Z' },
  recent: [],
  lastHumanTs: '100.000000',
  plans: {
    description: { action: 'generate', reason: 'empty' },
    topic: { action: 'generate', reason: 'stale' },
  },
  next: { sweptTs: '100.000000' },
  ...over,
});

const NOW = new Date('2026-10-22T07:00:00.000Z');
const CAPS = { description: 50, topic: 20 };

describe('applyResult', () => {
  const wsA = workspace('default', []);
  const wsB = workspace('globex', []);
  const batch = [
    ...wantedOf(facts('C1'), wsA),
    ...wantedOf(facts('C2', { meta: { file: 'm' } }), wsB),
  ];

  it(
    'fails when the worker wrote nothing or broke the contract',
    {
      meta: {
        harm: 'silent-failure',
        catches: 'The worker wrote nothing, and the job is recorded as ok.',
      },
    },
    async () => {
      const apply = vi.fn<ApplyFn>();
      await expect(
        applyResult(undefined, batch, CAPS, emptyState(), NOW, apply),
      ).rejects.toThrow('the worker wrote no result');
      await expect(
        applyResult('{}', batch, CAPS, emptyState(), NOW, apply),
      ).rejects.toThrow('does not match the contract');
      expect(apply).not.toHaveBeenCalled();
    },
  );
});
