import { describe, expect, it } from 'vitest';

import { dispatchTaskFile } from './task-file-dispatcher.js';
import { useDispatcherSandbox } from './task-file-dispatcher.test-helper.js';

const sandbox = useDispatcherSandbox();
const { writeTask, makeDeps } = sandbox;

describe('dispatchTaskFile', () => {
  it(
    'previews without Slack: --print-task prints the task, --dry-run reports, neither dispatches',
    { meta: { harm: 'unwanted-run', catches: 'A preview starts the worker.' } },
    async () => {
      writeTask('content/digest/TASK.md');
      const deps = makeDeps();
      const base = {
        scriptName: 'acme/digest',
        jobId: 'j',
        taskFile: 'digest/TASK.md',
      };
      await expect(
        dispatchTaskFile({ ...base, args: ['--print-task'] }, deps),
      ).resolves.toBe('previewed');
      expect(deps.log).toHaveBeenCalledWith('Do the thing.');
      await expect(
        dispatchTaskFile({ ...base, args: ['--dry-run'] }, deps),
      ).resolves.toBe('previewed');
      expect(deps.log).toHaveBeenCalledWith(
        '[dry-run] acme/digest: would dispatch job j with a 13-character task',
      );
      expect(deps.runDispatcher).not.toHaveBeenCalled();
    },
  );
});
