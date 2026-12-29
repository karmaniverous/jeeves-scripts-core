import fs from 'node:fs';
import path from 'node:path';

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import type { AccountConfig, ImapPassword } from '../../config/index.js';
import { imapSecretPath } from '../../config/index.js';
import { fakeRunnerClient } from '../../lib/fake-runner-client.test-helper.js';
import { useTempConfig } from '../../lib/temp-config.test-helper.js';
import type { ImapConnection, ImapConnector } from './connection.js';
import { pollImapAccount } from './poll.js';

const SECRET = 'correct horse';
useTempConfig();

function account(password: ImapPassword, folders?: string[]): AccountConfig {
  return {
    email: 'carol@example.com',
    type: 'imap',
    emailPolling: true,
    imap: {
      host: 'imap.example.com',
      port: 993,
      tls: true,
      user: 'carol@example.com',
      password,
    },
    ...(folders ? { folders } : {}),
  };
}

const rfc822 = (id: string, subject: string) =>
  Buffer.from(
    [
      `Message-ID: <${id}@example.com>`,
      'From: Dan <dan@example.com>',
      'To: carol@example.com',
      `Subject: ${subject}`,
      'Date: Mon, 2 Mar 2026 10:00:00 +0000',
      '',
      `Body of ${subject}`,
    ].join('\r\n'),
  );

interface FakeMessage {
  uid: number;
  source?: Buffer;
  flags?: Set<string>;
}

/** A connection over one mailbox state per folder. */
function fakeConnection(
  boxes: Record<
    string,
    { uidValidity: number; exists: number; messages: FakeMessage[] }
  >,
) {
  const ranges: string[] = [];
  let current = '';
  const conn: ImapConnection = {
    connect: () => Promise.resolve(),
    logout: () => Promise.resolve(),
    list: () => Promise.resolve(Object.keys(boxes).map((p) => ({ path: p }))),
    getMailboxLock: (folder: string) => {
      if (!(folder in boxes))
        return Promise.reject(new Error(`no folder ${folder}`));
      current = folder;
      return Promise.resolve({ path: folder, release: () => undefined });
    },
    get mailbox() {
      const box = boxes[current];
      return box
        ? { exists: box.exists, uidValidity: BigInt(box.uidValidity) }
        : false;
    },
    fetchAll: (range: string) => {
      ranges.push(`${current} ${range}`);
      const [from] = range.split(':');
      const box = boxes[current];
      return Promise.resolve(
        (box?.messages ?? [])
          .filter((m) => m.uid >= Number(from))
          .map((m) => ({
            seq: m.uid,
            flags: new Set<string>(),
            internalDate: new Date('2026-03-02T10:00:00Z'),
            ...m,
          })),
      );
    },
  };
  const connector: ImapConnector = () => conn;
  return { connector, ranges };
}

let runner: ReturnType<typeof fakeRunnerClient>;

beforeEach(() => {
  // Load the temp config before any test stubs fs, and give carol a secret.
  const secret = imapSecretPath('carol');
  fs.mkdirSync(path.dirname(secret), { recursive: true });
  fs.writeFileSync(secret, `${SECRET}\n`);
  runner = fakeRunnerClient();
  vi.spyOn(console, 'log').mockImplementation(() => undefined);
  vi.spyOn(console, 'error').mockImplementation(() => undefined);
});
afterEach(() => {
  vi.restoreAllMocks();
});

describe('pollImapAccount', () => {
  it(
    'fetches what came after the last message it read',
    {
      meta: {
        harm: 'silent-failure',
        catches:
          'The read position is saved wrong, and mail that comes in later is never fetched.',
      },
    },
    async () => {
      const box = {
        uidValidity: 7,
        exists: 1,
        messages: [{ uid: 1, source: rfc822('a', 'Hello') }],
      };
      const f = fakeConnection({ INBOX: box });
      const poll = () =>
        pollImapAccount(
          account({ secretRef: 'carol' }, ['INBOX']),
          runner.client,
          f.connector,
        );
      expect(await poll()).toMatchObject({ written: 1 });
      box.messages.push({ uid: 2, source: rfc822('b', 'Again') });
      expect(await poll()).toMatchObject({ fetched: 1, written: 1 });
    },
  );

  it(
    'fetches only the tail on a first run and resets the watermark when uidValidity changes',
    {
      meta: {
        harm: 'silent-failure',
        catches:
          'The mail server renumbers a folder, and no new mail is fetched from it again.',
      },
    },
    async () => {
      const messages = Array.from({ length: 101 }, (_, i) => ({
        uid: i + 1,
        source: rfc822(`m${String(i)}`, `S${String(i)}`),
      }));
      const boxes = { INBOX: { uidValidity: 1, exists: 101, messages } };
      const f = fakeConnection(boxes);
      await pollImapAccount(
        account({ secretRef: 'carol' }, ['INBOX']),
        runner.client,
        f.connector,
      );
      expect(f.ranges[0]).toBe('INBOX 2:*');
      boxes.INBOX.uidValidity = 2;
      boxes.INBOX.messages = [{ uid: 1, source: rfc822('new', 'New') }];
      boxes.INBOX.exists = 1;
      const stats = await pollImapAccount(
        account({ secretRef: 'carol' }, ['INBOX']),
        runner.client,
        f.connector,
      );
      expect(f.ranges[1]).toBe('INBOX 1:*');
      expect(stats.written).toBe(1);
    },
  );
});
