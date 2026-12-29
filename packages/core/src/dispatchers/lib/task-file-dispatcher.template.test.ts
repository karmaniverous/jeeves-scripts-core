import path from 'node:path';

import { describe, expect, it } from 'vitest';

import { BRIEFING_TEMPLATES } from './briefing.js';
import { dispatchTaskFile } from './task-file-dispatcher.js';
import { useDispatcherSandbox } from './task-file-dispatcher.test-helper.js';

const sandbox = useDispatcherSandbox();
const { writeTask, makeDeps } = sandbox;

describe('dispatchTaskFile with a core template (Decision 75)', () => {
  const base = {
    scriptName: 'acme/brief',
    jobId: 'j',
    taskFile: 'brief/TASK.md',
    template: BRIEFING_TEMPLATES.marketIntel,
    templateVars: () => ({
      org: 'Acme',
      principal: 'Ana',
      timeZone: 'UTC',
      deliveryChannel: '#intel',
      marketIntelDir: '/c/intel',
    }),
  };
  const instanceFile = (): string =>
    path.join(sandbox.dir(), 'content', 'brief', 'TASK.md');

  it(
    'uses the instance file when it exists, filling its placeholders',
    {
      meta: {
        harm: 'broken-upgrade',
        catches:
          'After an update the shipped task replaces the one that the instance has written for itself.',
      },
    },
    async () => {
      writeTask('content/brief/TASK.md', 'Brief {{principal}} at {{org}}.');
      const deps = makeDeps();
      await dispatchTaskFile(base, deps);
      expect(deps.log).toHaveBeenCalledWith(
        `acme/brief: task from the instance file ${instanceFile()}`,
      );
      expect(deps.runDispatcher.mock.calls[0]?.[0]).toBe('Brief Ana at Acme.');
    },
  );
});
