import path from 'node:path';

import { describe, expect, it } from 'vitest';

import type { BlockInput } from './fakes.test-helper.js';
import {
  channel,
  human,
  memoryArchiveFs,
  messageJson,
  settingsFrom,
  ts,
  workspace,
} from './fakes.test-helper.js';
import { emptyState, type JobState } from './state.js';
import { surveyChannels, type SurveyDeps } from './survey.js';

const NOW_S = 1_800_000_000;
const ASSIGNED_S = NOW_S - 3600;

const deps: SurveyDeps = {
  archiveRoots: () => ['/arch'],
  io: memoryArchiveFs({
    [`/arch/one (C1)/${ts(NOW_S - 60)}.json`]: messageJson(
      human(NOW_S - 60, 'working on it'),
    ),
    [`/arch/two (C2)/${ts(ASSIGNED_S)}.json`]: messageJson(
      human(ASSIGNED_S, 'seed meta for `j/home/c2`, the home directory'),
    ),
    '/home/c1/.meta/meta.json': '{"_content":"About"}',
    '/home/c2/x': '',
  }),
  homeDirOf: (id) => (id === 'C1' ? '/home/c1' : undefined),
  history: () => Promise.resolve({ messages: [], truncated: false }),
};

const workspaces = [
  workspace('default', [
    channel('C1', { name: 'one' }),
    channel('C2', { name: 'two' }),
  ]),
];

const survey = (block: Partial<BlockInput>, state: JobState) =>
  surveyChannels(
    workspaces,
    settingsFrom({ pathRoots: { j: '/' }, ...block }, path.posix),
    state,
    new Date(NOW_S * 1000),
    deps,
  );

describe('surveyChannels', () => {
  it(
    'leaves excluded channels out',
    {
      meta: {
        harm: 'access',
        catches: 'A channel that the config excludes is read by the worker.',
      },
    },
    async () => {
      const s = await survey({ excludeChannels: ['C1'] }, emptyState());
      expect(s.facts.map((f) => f.channel.id)).toEqual(['C2']);
      expect(s.wanted).toEqual([]);
      expect(s.next.channels).not.toHaveProperty('C1');
    },
  );
});
