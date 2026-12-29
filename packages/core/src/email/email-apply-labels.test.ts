import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

import { parseRunnableArgs } from '@karmaniverous/jeeves';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { resetConfig } from '../config/loader.js';
import { fakeRunnerClient } from '../lib/fake-runner-client.test-helper.js';
import { applyLabelsFlags, emailApplyLabels } from './email-apply-labels.js';
import { setThreadState } from './email-state.js';

const flagsOf = (args: string[]) => parseRunnableArgs(args, applyLabelsFlags);

const A = 'me@example.com';

let dir: string;
let configPath: string;

const writeConfig = (
  reportOnly: boolean,
  accounts: { email: string; reportOnly?: boolean }[] = [{ email: A }],
) => {
  fs.writeFileSync(
    configPath,
    JSON.stringify({
      instance: { name: 'test', baseDir: '/base' },
      pipeline: {
        accounts: accounts.map((a) => ({
          ...a,
          type: 'gmail',
          emailPolling: true,
        })),
        buckets: { domains: [], priority: ['clients'] },
        refs: {},
        emailConfig: { reportOnly, digest: { slackChannelId: '' } },
      },
    }),
  );
  resetConfig();
};

describe('email-apply-labels', () => {
  beforeEach(() => {
    dir = fs.mkdtempSync(path.join(os.tmpdir(), 'jsc-apply-labels-'));
    configPath = path.join(dir, 'jeeves-scripts.json');
    process.exitCode = undefined;
  });

  afterEach(() => {
    vi.restoreAllMocks();
    fs.rmSync(dir, { recursive: true, force: true });
    resetConfig();
    process.exitCode = undefined;
  });

  it(
    'refuses while reportOnly is on, without opening the store',
    {
      meta: {
        harm: 'unwanted-run',
        catches:
          'Mail is labelled although the instance is set to leave mail alone.',
      },
    },
    () => {
      writeConfig(true);
      const error = vi
        .spyOn(console, 'error')
        .mockImplementation(() => undefined);
      const factory = vi.fn();
      emailApplyLabels(flagsOf(['--config', configPath]), { client: factory });
      expect(process.exitCode).toBe(1);
      expect(factory).not.toHaveBeenCalled();
      expect(error).toHaveBeenCalledWith(
        expect.stringContaining('every target account is report-only'),
      );
    },
  );

  it(
    'enqueues nothing in a dry run',
    { meta: { harm: 'unwanted-run', catches: 'A dry run labels mail.' } },
    () => {
      writeConfig(false);
      const log = vi.spyOn(console, 'log').mockImplementation(() => undefined);
      const { client, queues } = fakeRunnerClient();
      setThreadState(client, A, 't1', {
        receiptCandidate: true,
        date: new Date().toISOString(),
      });
      emailApplyLabels(flagsOf(['--config', configPath, '--dry-run']), {
        client: () => client,
      });
      expect(log).toHaveBeenCalledWith(
        'apply-labels: would enqueue 1 labels (dry run)',
      );
      expect(queues.size).toBe(0);
    },
  );
});
