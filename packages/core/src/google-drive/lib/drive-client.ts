/**
 * @module google-drive/lib/drive-client
 *
 * Thin, read-only gog wrappers for the Drive and Sheets calls the sync
 * makes (spec §4, §5). Every invocation goes through `buildGogArgs`,
 * which hard-codes `--readonly`: gog's tokens carry the FULL `drive`
 * and `spreadsheets` scopes and sharers routinely grant the account
 * Editor, so `--readonly` is the only write guard (spec §9, §11).
 *
 * The `GogExec` seam is injectable so the domain is testable without
 * spawning gog.
 */

import { type GogRunner, gogWithRetry } from '../../lib/gog.js';
import {
  ChangeListSchema,
  DownloadResultSchema,
  type DriveChange,
  type DriveFile,
  DriveFileSchema,
  DriveListSchema,
  FileListSchema,
  RevisionListSchema,
  SheetMetadataSchema,
  SheetValuesSchema,
  StartTokenSchema,
} from './types.js';

/** Executes gog with fully-built args, returning stdout. */
export type GogExec = GogRunner;

/** Per-call timeouts; unset means none (google-drive-sync passes none). */
export interface DriveClientOptions {
  /** Kill one listing or metadata call after this many ms. */
  listTimeoutMs?: number;
  /** Kill one download or export after this many ms. */
  downloadTimeoutMs?: number;
  /**
   * Kill one change-feed read after this many ms (default: the listing
   * timeout). One read follows every page (`--all`), so it gets longer.
   */
  feedTimeoutMs?: number;
}

/** Fields requested for every listed file (keeps list calls cheap). */
const FILE_FIELDS =
  'id,name,mimeType,parents,driveId,owners(emailAddress),sharingUser(emailAddress),' +
  'modifiedTime,md5Checksum,size,trashed,capabilities(canReadRevisions)';
const LIST_FIELDS = `nextPageToken,files(${FILE_FIELDS})`;
const PAGE_SIZE = '1000';

/** Pages followed for one listing before it is called incomplete. */
export const MAX_PAGES = 1000;

/** Fields `getFile` asks for unless told otherwise. */
const GET_FIELDS = 'id,name,mimeType,parents,driveId';

/** Formats `exportTo` can ask gog for. */
export type ExportFormat = 'md' | 'txt' | 'pdf' | 'xlsx' | 'pptx' | 'png';

/** Every change since a page token, and the token to read from next time. */
export interface ChangeFeed {
  changes: DriveChange[];
  newStartPageToken: string;
}

/** Parent ids per batched `'<id>' in parents or …` query (spec §4.4). */
export const PARENT_BATCH = 25;

/** Prefix every gog call with the read-only guard and the account. */
export function buildGogArgs(account: string, args: string[]): string[] {
  return ['--readonly', '--no-input', '--account', account, ...args];
}

/** The Drive/Sheets surface the sync uses. */
export interface DriveClient {
  readonly account: string;
  listSharedWithMe(): DriveFile[];
  listChildren(parentIds: string[]): DriveFile[];
  /** One item's metadata (`gog drive raw`), with `fields` (default: id, name, MIME type, parents, drive). */
  getFile(id: string, asAccount?: string, fields?: string): DriveFile;
  listDriveNames(asAccount: string): Map<string, string>;
  latestRevisionId(id: string): string | null;
  /** Export a Google-native file; returns the path gog actually wrote (it swaps the extension). */
  exportTo(id: string, format: ExportFormat, outPath: string): string;
  /** Download a blob; returns the path gog actually wrote. */
  downloadTo(id: string, outPath: string): string;
  sheetTabs(id: string): string[];
  sheetValues(id: string, tab: string): unknown[][];
  /** A start page token for the change feed (of a shared drive with `driveId`). */
  changesStartToken(driveId?: string): string;
  /** Every change since `token` (gog follows the pages), and the next start token. */
  listChanges(token: string, driveId?: string): ChangeFeed;
}

/** Quote a sheet title for an A1 range (`'It''s'`). */
export function quoteSheetTitle(title: string): string {
  return `'${title.replace(/'/g, "''")}'`;
}

/**
 * Build a gog-backed DriveClient for `account`; every call goes through
 * `exec` (default {@link gogWithRetry}), with `options`' per-call timeouts.
 */
export function createDriveClient(
  account: string,
  exec: GogExec = gogWithRetry,
  options: DriveClientOptions = {},
): DriveClient {
  const call = (args: string[], as: string, timeoutMs?: number): string =>
    timeoutMs === undefined
      ? exec(buildGogArgs(as, args))
      : exec(buildGogArgs(as, args), { timeoutMs });
  const run = (args: string[], as = account): string =>
    call(args, as, options.listTimeoutMs);
  const json = (args: string[], as?: string): unknown =>
    JSON.parse(run([...args, '--json'], as));
  /** A download or export, with the download timeout. */
  const download = (args: string[]): string =>
    DownloadResultSchema.parse(
      JSON.parse(call([...args, '--json'], account, options.downloadTimeoutMs)),
    ).path;

  /**
   * Follow `nextPageToken` until exhausted, yielding each parsed page.
   * A token that repeats, or more than {@link MAX_PAGES} pages, throws:
   * the listing is incomplete.
   */
  function* pages<T extends { nextPageToken?: string }>(
    args: string[],
    schema: { parse: (v: unknown) => T },
    as?: string,
  ): Generator<T> {
    const seen = new Set<string>();
    let page: string | undefined;
    do {
      const parsed = schema.parse(
        json(page ? [...args, '--page', page] : args, as),
      );
      yield parsed;
      page = parsed.nextPageToken ?? undefined;
      if (page) {
        if (seen.has(page) || seen.size >= MAX_PAGES)
          throw new Error(
            `gog ${args.slice(0, 2).join(' ')} did not end after ${String(seen.size + 1)} pages; the listing is incomplete`,
          );
        seen.add(page);
      }
    } while (page);
  }
  const drive = (driveId?: string): string[] =>
    driveId === undefined ? [] : ['--drive', driveId];

  const listAll = (query: string): DriveFile[] => {
    const args = [
      'drive',
      'ls',
      '--all',
      '--query',
      query,
      '--fields',
      LIST_FIELDS,
      '--max',
      PAGE_SIZE,
    ];
    return [...pages(args, FileListSchema)].flatMap((p) => p.files);
  };

  return {
    account,
    listSharedWithMe: () => listAll('sharedWithMe and trashed=false'),
    listChildren: (parentIds) => {
      const out: DriveFile[] = [];
      for (let i = 0; i < parentIds.length; i += PARENT_BATCH) {
        const chunk = parentIds.slice(i, i + PARENT_BATCH);
        const clause = chunk.map((id) => `'${id}' in parents`).join(' or ');
        out.push(...listAll(`(${clause}) and trashed=false`));
      }
      return out;
    },
    getFile: (id, asAccount, fields = GET_FIELDS) =>
      DriveFileSchema.parse(
        JSON.parse(run(['drive', 'raw', id, '--fields', fields], asAccount)),
      ),
    listDriveNames: (asAccount) => {
      const names = new Map<string, string>();
      for (const p of pages(
        ['drive', 'drives', '--max', '100'],
        DriveListSchema,
        asAccount,
      )) {
        for (const d of p.drives) names.set(d.id, d.name);
      }
      return names;
    },
    latestRevisionId: (id) => {
      const args = ['drive', 'revisions', 'list', id, '--max', '200'];
      args.push('--fields', 'nextPageToken,revisions(id,modifiedTime)');
      let last: string | null = null;
      for (const p of pages(args, RevisionListSchema))
        last = p.revisions.at(-1)?.id ?? last;
      return last;
    },
    exportTo: (id, format, outPath) =>
      download([
        'drive',
        'download',
        id,
        '--format',
        format,
        '--out',
        outPath,
        '--overwrite',
      ]),
    downloadTo: (id, outPath) =>
      download(['drive', 'download', id, '--out', outPath, '--overwrite']),
    sheetTabs: (id) =>
      SheetMetadataSchema.parse(json(['sheets', 'metadata', id])).sheets.map(
        (s) => s.properties.title,
      ),
    sheetValues: (id, tab) =>
      SheetValuesSchema.parse(json(['sheets', 'get', id, quoteSheetTitle(tab)]))
        .values,
    changesStartToken: (driveId) =>
      StartTokenSchema.parse(
        json(['drive', 'changes', 'start-token', ...drive(driveId)]),
      ).startPageToken,
    listChanges: (token, driveId) => {
      const feed = ChangeListSchema.parse(
        JSON.parse(
          call(
            [
              'drive',
              'changes',
              'list',
              '--token',
              token,
              '--max',
              PAGE_SIZE,
              '--all',
              ...drive(driveId),
              '--json',
            ],
            account,
            options.feedTimeoutMs ?? options.listTimeoutMs,
          ),
        ),
      );
      const next = feed.newStartPageToken ?? feed.nextPageToken;
      if (!next)
        throw new Error(
          'gog drive changes list returned no next start token; the change feed is incomplete',
        );
      return { changes: feed.changes, newStartPageToken: next };
    },
  };
}
