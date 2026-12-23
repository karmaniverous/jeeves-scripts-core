/**
 * Tests for the task-file dispatcher: silo-relative task paths with config
 * overrides, the `[skip]` guard, date-context injection, and routing to
 * `dispatchWithSlack` vs the runner's `runDispatcher`.
 */

import path from 'node:path';

import { describe, expect, it, vi } from 'vitest';

import { UnknownSiloError } from '../../config/silo-router.js';
import {
  dispatchTaskFile,
  resolveTaskFile,
  taskFileDispatcher,
} from './task-file-dispatcher.js';
import { useDispatcherSandbox } from './task-file-dispatcher.test-helper.js';

const sandbox = useDispatcherSandbox();
const { writeConfig, writeTask, makeDeps } = sandbox;

describe('resolveTaskFile', () => {
  it('resolves against the default silo when none is given', () => {
    expect(resolveTaskFile({ jobId: 'j', taskFile: 'digest/TASK.md' })).toBe(
      path.join(sandbox.dir(), 'content', 'digest', 'TASK.md'),
    );
  });

  it('resolves against a named silo', () => {
    expect(
      resolveTaskFile({ jobId: 'j', silo: 'acme', taskFile: 'ops/TASK.md' }),
    ).toBe(path.join(sandbox.dir(), 'acme', 'ops', 'TASK.md'));
  });

  it('lets jobs.<id>.silo and .taskFile in config override the caller', () => {
    writeConfig({ j: { silo: 'acme', taskFile: 'moved/TASK.md' } });
    expect(resolveTaskFile({ jobId: 'j', taskFile: 'digest/TASK.md' })).toBe(
      path.join(sandbox.dir(), 'acme', 'moved', 'TASK.md'),
    );
  });

  it('fails on an unknown silo', () => {
    expect(() =>
      resolveTaskFile({ jobId: 'j', silo: 'nope', taskFile: 'TASK.md' }),
    ).toThrow(UnknownSiloError);
  });
});

describe('dispatchTaskFile', () => {
  it('skips, logging the path, when the task file is missing', async () => {
    const deps = makeDeps();
    const result = await dispatchTaskFile(
      { scriptName: 's', jobId: 'j', taskFile: 'digest/TASK.md' },
      deps,
    );
    expect(result).toBe('skipped');
    expect(deps.log).toHaveBeenCalledWith(
      `[skip] s: no task file at ${path.join(sandbox.dir(), 'content', 'digest', 'TASK.md')}`,
    );
    expect(deps.runDispatcher).not.toHaveBeenCalled();
    expect(deps.dispatchWithSlack).not.toHaveBeenCalled();
  });

  it('uses runDispatcher with the dispatch options when no Slack config is given', async () => {
    writeTask('content/digest/TASK.md');
    const deps = makeDeps();
    const result = await dispatchTaskFile(
      {
        scriptName: 's',
        jobId: 'j',
        thinking: 'low',
        taskFile: 'digest/TASK.md',
      },
      deps,
    );
    expect(result).toBe('dispatched');
    expect(deps.runDispatcher).toHaveBeenCalledWith('Do the thing.', {
      jobId: 'j',
      thinking: 'low',
    });
    expect(deps.dispatchWithSlack).not.toHaveBeenCalled();
  });

  it('routes through dispatchWithSlack, resolving a lazy Slack config', async () => {
    writeTask('acme/ops/TASK.md');
    const deps = makeDeps();
    const slack = { accountId: 'a', posts: [{ target: 'C1', purpose: 'p' }] };
    await dispatchTaskFile(
      {
        scriptName: 's',
        jobId: 'j',
        silo: 'acme',
        taskFile: 'ops/TASK.md',
        slack: () => slack,
        args: ['--dry-run'],
      },
      deps,
    );
    expect(deps.dispatchWithSlack).toHaveBeenCalledWith(
      'Do the thing.',
      { jobId: 'j' },
      slack,
      { dryRun: true, printTask: false },
    );
    expect(deps.runDispatcher).not.toHaveBeenCalled();
  });

  it('reports a Slack --dry-run as previewed (#15)', async () => {
    writeTask('content/digest/TASK.md');
    const deps = makeDeps();
    await expect(
      dispatchTaskFile(
        {
          scriptName: 's',
          jobId: 'j',
          taskFile: 'digest/TASK.md',
          slack: { posts: [] },
          args: ['--dry-run'],
        },
        deps,
      ),
    ).resolves.toBe('previewed');
    expect(deps.runDispatcher).not.toHaveBeenCalled();
  });

  it('previews without Slack: --print-task prints the task, --dry-run reports, neither dispatches', async () => {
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
  });

  it('reports a Slack --print-task as previewed', async () => {
    writeTask('content/digest/TASK.md');
    const deps = makeDeps();
    await expect(
      dispatchTaskFile(
        {
          scriptName: 's',
          jobId: 'j',
          taskFile: 'digest/TASK.md',
          slack: { accountId: 'a' },
          args: ['--print-task'],
        },
        deps,
      ),
    ).resolves.toBe('previewed');
  });

  it('prefixes the date in the given zone', async () => {
    writeTask('content/TASK.md');
    const deps = makeDeps();
    await dispatchTaskFile(
      {
        scriptName: 's',
        jobId: 'j',
        taskFile: 'TASK.md',
        dateTimeZone: 'America/Chicago',
      },
      deps,
    );
    const [task] = deps.runDispatcher.mock.calls[0] ?? [''];
    expect(task).toMatch(
      /^> \*\*Today is Monday, 2026-05-11 \(America\/Chicago\)\.\*\*/,
    );
    expect(task.endsWith('\n\nDo the thing.')).toBe(true);
  });

  it('adds no date line without a zone', async () => {
    writeTask('content/TASK.md');
    const deps = makeDeps();
    await dispatchTaskFile(
      { scriptName: 's', jobId: 'j', taskFile: 'TASK.md' },
      deps,
    );
    expect(deps.runDispatcher.mock.calls[0]?.[0]).toBe('Do the thing.');
  });

  it('evaluates a zone function only once the task file exists, and propagates its error', async () => {
    const zone = vi.fn<() => string>(() => {
      throw new Error('No time zone configured');
    });
    const deps = makeDeps();
    await dispatchTaskFile(
      { scriptName: 's', jobId: 'j', taskFile: 'TASK.md', dateTimeZone: zone },
      deps,
    );
    expect(zone).not.toHaveBeenCalled();

    writeTask('content/TASK.md');
    await expect(
      dispatchTaskFile(
        {
          scriptName: 's',
          jobId: 'j',
          taskFile: 'TASK.md',
          dateTimeZone: zone,
        },
        deps,
      ),
    ).rejects.toThrow('No time zone configured');
    expect(deps.runDispatcher).not.toHaveBeenCalled();
  });

  it('propagates a failing Slack dispatch', async () => {
    writeTask('content/TASK.md');
    const deps = makeDeps();
    deps.dispatchWithSlack.mockRejectedValueOnce(new Error('bad posts'));
    await expect(
      dispatchTaskFile(
        { scriptName: 's', jobId: 'j', taskFile: 'TASK.md', slack: {} },
        deps,
      ),
    ).rejects.toThrow('bad posts');
  });
});

describe('taskFileDispatcher', () => {
  it('returns a run function and runs nothing until it is called', async () => {
    const log = vi.spyOn(console, 'log').mockImplementation(() => undefined);
    const run = taskFileDispatcher({
      scriptName: 'acme/digest',
      jobId: 'acme-digest',
      taskFile: 'digest/TASK.md',
    });
    expect(log).not.toHaveBeenCalled();
    await expect(run()).resolves.toBeUndefined();
    expect(log).toHaveBeenCalledWith(
      expect.stringMatching(/^\[skip\] acme\/digest: no task file at /),
    );
  });

  it('dispatches as ctx.jobId when no jobId is given, reading that job task-file override (Decision 79)', async () => {
    writeTask('content/digest/TASK.md', 'Default.');
    writeTask('content/clinical/TASK.md', 'Clinical.');
    writeConfig({ 'acme-brief-clinical': { taskFile: 'clinical/TASK.md' } });
    const deps = makeDeps();
    const run = taskFileDispatcher(
      { scriptName: 'acme/brief', taskFile: 'digest/TASK.md' },
      deps,
    );
    await run({ args: [], jobId: 'acme-brief-clinical' });
    await run({ args: [], jobId: 'acme-brief-industry' });
    expect(deps.runDispatcher.mock.calls).toEqual([
      ['Clinical.', { jobId: 'acme-brief-clinical' }],
      ['Default.', { jobId: 'acme-brief-industry' }],
    ]);
  });

  it('lets a jobId option win over ctx.jobId', async () => {
    writeTask('content/digest/TASK.md');
    const deps = makeDeps();
    await taskFileDispatcher(
      { scriptName: 's', jobId: 'acme-fixed', taskFile: 'digest/TASK.md' },
      deps,
    )({ args: [], jobId: 'acme-other' });
    expect(deps.runDispatcher).toHaveBeenCalledWith('Do the thing.', {
      jobId: 'acme-fixed',
    });
  });

  it('fails the run when neither the options nor the context give a job id', async () => {
    const deps = makeDeps();
    await expect(
      taskFileDispatcher({ scriptName: 's', taskFile: 'TASK.md' }, deps)(),
    ).rejects.toThrow('s: no job id (set jobId, or run it as a job)');
    expect(deps.runDispatcher).not.toHaveBeenCalled();
  });
});
