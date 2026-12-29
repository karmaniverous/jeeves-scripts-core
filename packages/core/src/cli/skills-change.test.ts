import path from 'node:path';

import { describe, expect, it } from 'vitest';

import {
  installChange,
  skillsDirFor,
  uninstallChange,
} from './skills-change.js';

const root = path.resolve('/repo');
const dir = skillsDirFor(root);
const SKILLS = ['jeeves-email', 'jeeves-x'];
const envPath = (s: string) => `skills.entries.${s}.env.JEEVES_SCRIPTS_DIR`;

describe('install / uninstall changes', () => {
  it(
    'install adds the folder and every env var, keeping other entries',
    {
      meta: {
        harm: 'data-loss',
        catches:
          'Installing the skills removes other settings from the OpenClaw config.',
      },
    },
    () => {
      const change = installChange({
        root,
        skills: SKILLS,
        config: { load: { extraDirs: ['/other'] } },
      });
      expect(change).toEqual({
        sets: [
          { path: 'skills.load.extraDirs', value: ['/other', dir] },
          { path: envPath('jeeves-email'), value: root },
          { path: envPath('jeeves-x'), value: root },
        ],
        unsets: [],
      });
    },
  );

  it(
    "uninstall removes exactly this repo's entries",
    {
      meta: {
        harm: 'data-loss',
        catches:
          'Removing the skills removes other settings from the OpenClaw config.',
      },
    },
    () => {
      const config = {
        load: { extraDirs: ['/other', dir] },
        entries: {
          'jeeves-email': { env: { JEEVES_SCRIPTS_DIR: root, KEEP: 'x' } },
          'jeeves-x': { env: { JEEVES_SCRIPTS_DIR: '/another-repo' } },
          'jeeves-gog': { env: { JEEVES_SCRIPTS_DIR: root }, enabled: true },
        },
      };
      expect(
        uninstallChange({
          root,
          skills: [...SKILLS, 'jeeves-gog'],
          config,
        }),
      ).toEqual({
        sets: [{ path: 'skills.load.extraDirs', value: ['/other'] }],
        unsets: [envPath('jeeves-email'), 'skills.entries.jeeves-gog.env'],
      });
      expect(
        uninstallChange({
          root,
          skills: [],
          config: { load: { extraDirs: [dir] } },
        }),
      ).toEqual({ sets: [], unsets: ['skills.load'] });
      expect(
        uninstallChange({
          root,
          skills: SKILLS,
          config: {
            entries: {
              'jeeves-email': { env: { JEEVES_SCRIPTS_DIR: root } },
              other: { env: { TOKEN_FILE: 'x' } },
            },
          },
        }),
      ).toEqual({ sets: [], unsets: ['skills.entries.jeeves-email'] });
    },
  );
});
