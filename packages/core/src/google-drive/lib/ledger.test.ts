import { expect, it } from 'vitest';

import { fakeRunner } from './fake-runner.test-helper.js';
import { createLedgerStore, emptyRecord } from './ledger.js';

it(
  'saves and clears nothing in a dry run',
  {
    meta: {
      harm: 'silent-failure',
      catches:
        'A dry run records files as copied that it never wrote, so the real sync skips them, or clears the record of those it did.',
    },
  },
  () => {
    const { client, items, state } = fakeRunner();
    const live = createLedgerStore(client, 'jane@example.com', true);
    live.put('kept', emptyRecord());
    live.saveRunState({ run: 1 });
    const before = structuredClone({ items, state });

    const dry = createLedgerStore(client, 'jane@example.com', false);
    dry.put('new', emptyRecord());
    dry.remove('kept');
    dry.saveRunState({ run: 2 });
    dry.reset();

    expect({ items, state }).toEqual(before);
  },
);
