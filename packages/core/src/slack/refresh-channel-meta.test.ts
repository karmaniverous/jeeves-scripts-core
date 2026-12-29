import fs from 'node:fs';
import path from 'node:path';

import { describe, expect, it, vi } from 'vitest';

import {
  jobDir,
  mocks,
  PUBLIC,
  reportsDir,
  seedHome,
  today,
  useJobFixture,
} from './refresh-channel-meta.test-helper.js';

const helper = () => import('./refresh-channel-meta.test-helper.js');
vi.mock('../config/loader.js', async () => (await helper()).configMock());
vi.mock('../config/paths.js', async () => (await helper()).pathsMock());
vi.mock('../config/silo-router.js', async () => (await helper()).siloMock());
vi.mock('../lib/openclaw-config.js', async () =>
  (await helper()).openclawMock(),
);
vi.mock('../lib/component-config.js', async () =>
  (await helper()).componentConfigMock(),
);
vi.mock('../lib/slack-client.js', async (importOriginal) =>
  (await helper()).slackClientMock(importOriginal),
);
vi.mock('../lib/worker-slack/run.js', async () =>
  (await helper()).workerMock(),
);

const { default: job } = await import('./refresh-channel-meta.js');

useJobFixture();

const stateFile = () => path.join(jobDir(), 'state.json');

describe('slack-refresh-channel-meta runnable', () => {
  it(
    'writes the dated report, DMs the owner the summary, and fails the exit code when the worker\u2019s result is missing',
    {
      meta: {
        harm: 'silent-failure',
        catches: 'The worker wrote nothing, but the job ends with exit code 0.',
      },
    },
    async () => {
      seedHome();
      await job.run({ args: ['--live'] });
      const [task, options, slack, flags] =
        mocks.dispatchWithSlack.mock.calls[0] ?? [];
      expect(task).toContain('- `C1`');
      expect(options).toEqual({
        jobId: 'slack-refresh-channel-meta',
        thinking: 'low',
      });
      expect(slack).toEqual({});
      expect(flags).toEqual({ dryRun: false, printTask: false });
      expect(mocks.post).not.toHaveBeenCalled();
      const report = fs.readFileSync(
        path.join(reportsDir(), `${today()}.md`),
        'utf8',
      );
      expect(report).toContain('No values set: the worker wrote no result');
      expect(mocks.openDm).toHaveBeenCalledWith('U0OWNER');
      expect(mocks.postMessage).toHaveBeenCalledWith(
        'D0DM',
        expect.stringContaining('Worker result unusable: no values set'),
      );
      expect(mocks.postMessage).toHaveBeenCalledWith(
        'D0DM',
        expect.stringContaining(
          `Report: <${PUBLIC}|Slack channel meta report \u2014 ${today()}>`,
        ),
      );
      expect(process.exitCode).toBe(1);
      expect(fs.existsSync(stateFile())).toBe(true);
    },
  );
});
