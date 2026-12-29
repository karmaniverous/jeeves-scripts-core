/**
 * @module email/imap/connection
 *
 * The IMAP connection the poller uses (the slice of `imapflow`'s client it
 * calls) and the live connector. Tests pass their own connector.
 */

import {
  type FetchMessageObject,
  type FetchOptions,
  type FetchQueryObject,
  ImapFlow,
  type ListResponse,
  type MailboxLockObject,
  type MailboxObject,
} from 'imapflow';

import type { AccountConfig } from '../../config/index.js';

/**
 * The calls the poller and the account types make on a connection. Narrower
 * than `ImapFlow`, so tests can supply a typed fake.
 */
export interface ImapConnection {
  connect: () => Promise<void>;
  logout: () => Promise<void>;
  list: () => Promise<Pick<ListResponse, 'path'>[]>;
  getMailboxLock: (
    path: string,
    options: { readOnly: true },
  ) => Promise<Pick<MailboxLockObject, 'release'>>;
  /** The locked mailbox. */
  readonly mailbox: ImapMailbox | false;
  fetchAll: (
    range: string,
    query: FetchQueryObject,
    options?: FetchOptions,
  ) => Promise<FetchMessageObject[]>;
}

/** What the poller reads of a mailbox. */
export type ImapMailbox = Pick<MailboxObject, 'uidValidity' | 'exists'>;

/** Opens (does not yet connect) a connection for an account. */
export type ImapConnector = (
  imap: NonNullable<AccountConfig['imap']>,
  pass: string,
) => ImapConnection;

/** The live connector: an `imapflow` client, logging off. */
export const imapFlowConnector: ImapConnector = (imap, pass) =>
  new ImapFlow({
    host: imap.host,
    port: imap.port,
    secure: imap.tls,
    auth: { user: imap.user, pass },
    logger: false,
  });
