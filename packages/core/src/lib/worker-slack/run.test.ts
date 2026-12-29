import { beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
  dispatchSession: vi.fn(),
  readWorkerFinalText: vi.fn(),
  gatewaySlackIo: vi.fn(),
  runWorkerSlackJob: vi.fn<typeof WorkerSlackJobModule.runWorkerSlackJob>(),
  gatewayInvoke: vi.fn(),
  gatewayRpc: vi.fn(),
}));

vi.mock('@karmaniverous/jeeves-runner', () => ({
  dispatchSession: mocks.dispatchSession,
}));
vi.mock('../worker-output.js', () => ({
  readWorkerFinalText: mocks.readWorkerFinalText,
}));
vi.mock('../gateway-client.js', () => ({
  gatewayInvoke: mocks.gatewayInvoke,
}));
vi.mock('../gateway-rpc.js', () => ({ gatewayRpc: mocks.gatewayRpc }));
vi.mock('./slack-io.js', () => ({ gatewaySlackIo: mocks.gatewaySlackIo }));
vi.mock('./worker-slack-job.js', () => ({
  runWorkerSlackJob: mocks.runWorkerSlackJob,
}));

import { dispatchWithSlack } from './run.js';
import type * as WorkerSlackJobModule from './worker-slack-job.js';

const OPTIONS = { jobId: 'acme-ops-agenda' };
const FAKE_IO = { read: vi.fn(), send: vi.fn(), pin: vi.fn(), edit: vi.fn() };

beforeEach(() => {
  vi.clearAllMocks();
  mocks.gatewaySlackIo.mockReturnValue(FAKE_IO);
  mocks.runWorkerSlackJob.mockResolvedValue({
    task: 't',
    posts: [],
    posted: 0,
  });
});

describe('dispatchWithSlack', () => {
  it(
    '--dry-run never starts a worker session (#15)',
    {
      meta: {
        harm: 'unwanted-run',
        catches: 'A dry run starts a paid worker.',
      },
    },
    async () => {
      const { runWorkerSlackJob } = await vi.importActual<
        typeof WorkerSlackJobModule
      >('./worker-slack-job.js');
      mocks.runWorkerSlackJob.mockImplementationOnce(runWorkerSlackJob);
      const log = vi.spyOn(console, 'log').mockImplementation(() => undefined);
      try {
        const result = await dispatchWithSlack(
          'Base task',
          OPTIONS,
          { posts: [{ target: 'C000EXAMPLE1', purpose: 'p' }] },
          ['--dry-run'],
        );
        expect(result).toMatchObject({ posts: [], posted: 0 });
      } finally {
        log.mockRestore();
      }
      expect(mocks.dispatchSession).not.toHaveBeenCalled();
      expect(FAKE_IO.send).not.toHaveBeenCalled();
    },
  );
});
