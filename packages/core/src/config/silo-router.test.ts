import fs from 'node:fs';

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { resetConfig } from './loader.js';
import {
  getBasePathForGitHubOrg,
  getBasePathForJira,
  getBasePathForLinear,
  getBasePathForMeeting,
  getBasePathForSlackWorkspace,
  getCalendarBaseForAccount,
  getEmailBaseForAccount,
} from './silo-router.js';

const MULTI_SILO_CONFIG = {
  instance: { name: 'test', baseDir: 'C:/' },
  paths: { contentDir: 'C:/content/default' },
  siloRouting: {
    silos: {
      initech: { basePath: 'C:/content/initech' },
      acme: {
        basePath: 'C:/content/acme',
        emailDomains: ['acme.example', 'ACME.TEST'],
        githubOrgs: [
          'acme-corp',
          { githubOrg: 'acme-labs', relativePath: 'labs' },
        ],
        slackWorkspaces: ['T111111'],
        linear: true,
      },
      globex: {
        basePath: 'C:/content/globex',
        emailDomains: ['globex.example'],
        githubOrgs: ['globex'],
        slackWorkspaces: ['T222222'],
        jira: true,
      },
    },
  },
};

const NO_SILO_CONFIG = {
  instance: { name: 'test', baseDir: 'C:/' },
  paths: { contentDir: 'C:/content/default' },
};

const options = { root: '/root' };

function loadMultiSiloConfig() {
  vi.spyOn(fs, 'readFileSync').mockReturnValue(
    JSON.stringify(MULTI_SILO_CONFIG),
  );
  resetConfig();
}

function loadNoSiloConfig() {
  vi.spyOn(fs, 'readFileSync').mockReturnValue(JSON.stringify(NO_SILO_CONFIG));
  resetConfig();
}

describe('silo-router', () => {
  beforeEach(() => {
    loadNoSiloConfig();
  });

  afterEach(() => {
    vi.restoreAllMocks();
    resetConfig();
  });

  describe('getBasePathForGitHubOrg', () => {
    it(
      'resolves string and object specs',
      {
        meta: {
          harm: 'access',
          catches: "One client's repos are filed in another client's folder.",
        },
      },
      () => {
        loadMultiSiloConfig();
        expect(getBasePathForGitHubOrg('acme-corp', options)).toBe(
          'C:/content/acme',
        );
        expect(
          getBasePathForGitHubOrg('acme-labs', options).replace(/\\/g, '/'),
        ).toBe('C:/content/acme/labs');
        expect(getBasePathForGitHubOrg('unknown', options)).toBe(
          'C:/content/default',
        );
      },
    );
  });

  describe('getBasePathForSlackWorkspace', () => {
    it(
      'resolves workspace ids',
      {
        meta: {
          harm: 'access',
          catches:
            "One client's Slack messages are filed in another client's folder.",
        },
      },
      () => {
        loadMultiSiloConfig();
        expect(getBasePathForSlackWorkspace('T111111', options)).toBe(
          'C:/content/acme',
        );
        expect(getBasePathForSlackWorkspace('T999999', options)).toBe(
          'C:/content/default',
        );
      },
    );
  });

  describe('getBasePathForMeeting', () => {
    it(
      'routes to the majority silo, defaults when tied or unmatched',
      {
        meta: {
          harm: 'access',
          catches:
            "One client's meetings are filed in another client's folder.",
        },
      },
      () => {
        loadMultiSiloConfig();
        expect(
          getBasePathForMeeting(
            ['a@acme.example', 'b@acme.example', 'c@globex.example'],
            options,
          ),
        ).toBe('C:/content/acme');
        expect(
          getBasePathForMeeting(
            ['a@acme.example', 'b@globex.example'],
            options,
          ),
        ).toBe('C:/content/default');
        expect(getBasePathForMeeting([], options)).toBe('C:/content/default');
      },
    );
  });

  describe('getBasePathForJira / getBasePathForLinear', () => {
    it.each([
      ['Jira', getBasePathForJira, 'C:/content/globex'],
      ['Linear', getBasePathForLinear, 'C:/content/acme'],
    ])(
      'files %s in the silo that has it',
      {
        meta: {
          harm: 'access',
          catches:
            "One client's tickets are filed in another client's folder, or in the shared one.",
        },
      },
      (_name, basePath, expected) => {
        loadMultiSiloConfig();
        expect(basePath(options)).toBe(expected);
      },
    );
  });

  describe('getEmailBaseForAccount / getCalendarBaseForAccount', () => {
    it(
      'routes by domain, defaults for empty/unknown accounts',
      {
        meta: {
          harm: 'access',
          catches: "One client's mail is filed in another client's folder.",
        },
      },
      () => {
        loadMultiSiloConfig();
        expect(
          getEmailBaseForAccount('user@acme.example', options).replace(
            /\\/g,
            '/',
          ),
        ).toBe('C:/content/acme/email');
        expect(
          getCalendarBaseForAccount('user@globex.example', options).replace(
            /\\/g,
            '/',
          ),
        ).toBe('C:/content/globex/calendar');
        expect(getEmailBaseForAccount('', options).replace(/\\/g, '/')).toBe(
          'C:/content/default/email',
        );
      },
    );
  });
});
