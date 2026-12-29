import { describe, expect, it } from 'vitest';

import { noneReportOnly } from '../../config/report-only.test-helper.js';
import { setThreadState, type ThreadState } from '../email-state.js';
import { type ApplyLabelsClient, applyPendingLabels } from './apply-labels.js';

/** In-memory runner store with insertion-ordered item keys. */
const memoryClient = () => {
  const items = new Map<string, string>();
  const queue: { name: string; payload: Record<string, unknown> }[] = [];
  const client: ApplyLabelsClient = {
    getItem: (ns, key, item) => items.get(`${ns}|${key}|${item}`) ?? null,
    setItem: (ns, key, item, value) =>
      void items.set(`${ns}|${key}|${item}`, value ?? ''),
    listItemKeys: (ns, key) =>
      [...items.keys()]
        .filter((k) => k.startsWith(`${ns}|${key}|`))
        .map((k) => k.slice(`${ns}|${key}|`.length)),
    enqueue: (name, payload) => {
      queue.push({ name, payload: payload as Record<string, unknown> });
      return queue.length;
    },
  };
  return { client, items, queue };
};

const A = 'me@example.com';

const seed = (
  client: ApplyLabelsClient,
  account: string,
  threadId: string,
  state: ThreadState,
) => {
  setThreadState(client, account, threadId, state);
};

describe('applyPendingLabels', () => {
  const base = {
    buckets: ['clients'],
    dryRun: false,
    reportOnly: noneReportOnly,
  };

  it(
    'a dry run plans the same labels but changes nothing',
    { meta: { harm: 'unwanted-run', catches: 'A dry run labels mail.' } },
    () => {
      const { client, queue, items } = memoryClient();
      seed(client, A, 't1', { receiptCandidate: true });
      const before = new Map(items);
      const r = applyPendingLabels({
        ...base,
        client,
        accounts: [A],
        dryRun: true,
      });
      expect(r).toMatchObject({ dryRun: true, labels: 1 });
      expect(queue).toEqual([]);
      expect(items).toEqual(before);
    },
  );
});
