import fs from 'node:fs';
import path from 'node:path';

import { afterEach, describe, expect, it, vi } from 'vitest';

import { peoplePropose } from './people-propose.js';
import type { PeopleProposal } from './propose.js';

const proposal: PeopleProposal = {
  summary: {
    accounts: { default: 1 },
    usersRead: 1,
    proposedPeople: 0,
    multiAccountPeople: 0,
    uncertain: 0,
  },
  people: {},
  uncertain: [],
};

const deps = () => ({
  propose: vi.fn(() => Promise.resolve(proposal)),
  write: vi.fn(),
  configFile: (): string | undefined => undefined,
});

describe('people-propose', () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it.each([
    'jeeves-scripts.json',
    'JEEVES-SCRIPTS.JSON',
    'sub/Jeeves-Scripts.Json',
  ])(
    'refuses --out %s before reading Slack or writing',
    {
      meta: {
        harm: 'data-loss',
        catches: "The proposal overwrites the instance's config file.",
      },
    },
    async (out) => {
      const write = vi
        .spyOn(fs, 'writeFileSync')
        .mockImplementation(() => undefined);
      const d = deps();
      await expect(peoplePropose({ out }, d)).rejects.toThrow(
        'people-propose never writes the instance config',
      );
      expect(d.propose).not.toHaveBeenCalled();
      expect(write).not.toHaveBeenCalled();
    },
  );

  it(
    'refuses --out naming the instance config file itself (#62 review)',
    {
      meta: {
        harm: 'data-loss',
        catches:
          "The proposal overwrites the instance's config, which has another name.",
      },
    },
    async () => {
      const write = vi
        .spyOn(fs, 'writeFileSync')
        .mockImplementation(() => undefined);
      const d = {
        ...deps(),
        configFile: () => path.resolve('cfg', 'config.json'),
      };
      await expect(
        peoplePropose({ out: path.join('cfg', 'CONFIG.json') }, d),
      ).rejects.toThrow('people-propose never writes the instance config');
      expect(d.propose).not.toHaveBeenCalled();
      expect(write).not.toHaveBeenCalled();
    },
  );
});
