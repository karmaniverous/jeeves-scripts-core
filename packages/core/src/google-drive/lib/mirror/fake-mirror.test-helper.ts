/**
 * @module google-drive/lib/mirror/fake-mirror.test-helper
 *
 * An in-memory Drive with a change log, for the mirror's tests: folders
 * and files with one parent each, a change feed whose tokens are positions
 * in the log (entries carry no `parents`, as gog's don't), and downloads
 * that write each file's content. Plus an in-memory runner state.
 */

import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

import type { DriveClient } from '../drive-client.js';
import { type DriveChange, type DriveFile, FOLDER_MIME } from '../types.js';
import type { MirrorSettings } from './config.js';
import { type MirrorSummary, runMirror } from './mirror.js';
import type { Budget } from './run-limits.js';
import { createMirrorStore, type StateClient } from './state.js';

/** One Drive item. */
export interface Node {
  id: string;
  name: string;
  mimeType: string;
  parent: string | null;
  modifiedTime: string;
  trashed?: boolean;
  content?: string;
}

/** A Drive whose every change is logged. */
export class FakeDrive implements DriveClient {
  readonly account = 'mirror@example.com';
  readonly nodes = new Map<string, Node>();
  readonly log: DriveChange[] = [];
  readonly calls: string[] = [];
  /** Throw from the next `changesStartToken` calls with this message. */
  startTokenError: string | undefined;
  /** Throw from `listChildren` with this message. */
  listError: string | undefined;
  /** Throw from `downloadTo`/`exportTo` for these ids. */
  readonly failing = new Set<string>();
  private clock = 0;

  constructor(rootId = 'ROOT') {
    this.nodes.set(rootId, {
      id: rootId,
      name: 'Root',
      mimeType: FOLDER_MIME,
      parent: null,
      modifiedTime: this.tick(),
    });
  }

  private tick(): string {
    this.clock++;
    return new Date(Date.UTC(2026, 0, 1, 0, 0, this.clock)).toISOString();
  }

  private record(id: string, removed = false): void {
    const n = this.nodes.get(id);
    this.log.push(
      removed || n === undefined
        ? { fileId: id, removed: true, type: 'file' }
        : {
            fileId: id,
            type: 'file',
            removed: false,
            file: {
              id,
              name: n.name,
              mimeType: n.mimeType,
              modifiedTime: n.modifiedTime,
              trashed: n.trashed ?? false,
            },
          },
    );
  }

  /** Add a folder. */
  folder(id: string, name: string, parent: string | null): this {
    this.nodes.set(id, {
      id,
      name,
      mimeType: FOLDER_MIME,
      parent,
      modifiedTime: this.tick(),
    });
    this.record(id);
    return this;
  }

  /** Add a file (plain text unless `mimeType`). */
  file(
    id: string,
    name: string,
    parent: string,
    content = id,
    mimeType = 'text/plain',
  ): this {
    this.nodes.set(id, {
      id,
      name,
      mimeType,
      parent,
      modifiedTime: this.tick(),
      content,
    });
    this.record(id);
    return this;
  }

  /** Change an item: `content` bumps its modified time; name and parent don't. */
  update(id: string, patch: Partial<Omit<Node, 'id'>>): this {
    const n = this.nodes.get(id);
    if (n === undefined) throw new Error(`no ${id}`);
    Object.assign(n, patch);
    if (patch.content !== undefined) n.modifiedTime = this.tick();
    this.record(id);
    return this;
  }

  /** Remove an item for good. */
  remove(id: string): this {
    this.nodes.delete(id);
    this.record(id, true);
    return this;
  }

  private visible(n: Node): DriveFile {
    return {
      id: n.id,
      name: n.name,
      mimeType: n.mimeType,
      parents: n.parent === null ? [] : [n.parent],
      modifiedTime: n.modifiedTime,
      trashed: n.trashed ?? false,
    };
  }

  listChildren(parentIds: string[]): DriveFile[] {
    this.calls.push(`children:${parentIds.join(',')}`);
    if (this.listError !== undefined) throw new Error(this.listError);
    return [...this.nodes.values()]
      .filter((n) => n.parent !== null && parentIds.includes(n.parent))
      .filter((n) => n.trashed !== true)
      .map((n) => this.visible(n));
  }

  getFile(id: string): DriveFile {
    this.calls.push(`get:${id}`);
    const n = this.nodes.get(id);
    if (n === undefined)
      throw new Error(`gog drive raw ${id} failed (exit 5): not found`);
    return { ...this.visible(n), driveId: undefined };
  }

  changesStartToken(): string {
    this.calls.push('start-token');
    if (this.startTokenError !== undefined)
      throw new Error(this.startTokenError);
    return String(this.log.length);
  }

  listChanges(token: string): {
    changes: DriveChange[];
    newStartPageToken: string;
  } {
    this.calls.push(`changes:${token}`);
    const at = Number(token);
    if (!Number.isInteger(at) || at > this.log.length)
      throw new Error(
        `gog drive changes list failed (exit 1): googleapi: Error 400: Invalid page token`,
      );
    return {
      changes: this.log.slice(at),
      newStartPageToken: String(this.log.length),
    };
  }

  private write(id: string, out: string): string {
    this.calls.push(`download:${id}`);
    if (this.failing.has(id))
      throw new Error(`gog drive download ${id} failed (exit 1): boom`);
    fs.writeFileSync(out, this.nodes.get(id)?.content ?? '');
    return out;
  }

  downloadTo(id: string, out: string): string {
    return this.write(id, out);
  }

  exportTo(id: string, _format: string, out: string): string {
    return this.write(id, out);
  }

  listSharedWithMe(): DriveFile[] {
    return [];
  }
  listDriveNames(): Map<string, string> {
    return new Map();
  }
  latestRevisionId(): string | null {
    return null;
  }
  sheetTabs(): string[] {
    return [];
  }
  sheetValues(): unknown[][] {
    return [];
  }
}

/** An in-memory runner state. */
export class FakeState implements StateClient {
  readonly data = new Map<string, string>();
  getState(ns: string, key: string): string | null {
    return this.data.get(`${ns}/${key}`) ?? null;
  }
  setState(ns: string, key: string, value: string): void {
    this.data.set(`${ns}/${key}`, value);
  }
  /** A parsed state value. */
  json(key: string): unknown {
    const raw = this.data.get(`google-drive/${key}`);
    return raw === undefined ? undefined : JSON.parse(raw);
  }
}

/** A fresh temp directory for a mirror root. */
export const tempRoot = (): string =>
  fs.mkdtempSync(path.join(os.tmpdir(), 'mirror-'));

/** Every file under `root`, relative and `/`-separated, sorted. */
export function tree(root: string): string[] {
  const out: string[] = [];
  const walk = (dir: string, rel: string): void => {
    for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
      const r = rel === '' ? e.name : `${rel}/${e.name}`;
      if (e.isDirectory()) walk(path.join(dir, e.name), r);
      else out.push(r);
    }
  };
  walk(root, '');
  return out.sort();
}

/** Options for {@link runOnce}. */
export interface RunOptions {
  live?: boolean;
  full?: boolean;
  allowMassDelete?: boolean;
  settings?: Partial<MirrorSettings>;
  now?: Date;
  budget?: Budget;
  shouldStop?: () => boolean;
}

/** Run the mirror once over a fake Drive and state; returns its summary and log. */
export async function runOnce(
  drive: FakeDrive,
  state: FakeState,
  root: string,
  o: RunOptions = {},
): Promise<{ summary: MirrorSummary; lines: string[] }> {
  const lines: string[] = [];
  const live = o.live ?? true;
  const summary = await runMirror({
    client: drive,
    store: createMirrorStore(state, 'job', live),
    settings: {
      rootFolderId: 'ROOT',
      account: drive.account,
      localRoot: root,
      label: 'job',
      budgetMs: undefined,
      maxDeleteShare: 0.2,
      maxDeleteCount: null,
      incremental: true,
      fullWalkEveryDays: 7,
      maxAttempts: 5,
      ...o.settings,
    },
    root,
    jobId: 'job',
    live,
    full: o.full ?? false,
    allowMassDelete: o.allowMassDelete ?? false,
    budget: o.budget,
    shouldStop: o.shouldStop ?? (() => false),
    now: () => o.now ?? new Date('2026-12-14T00:00:00Z'),
    clock: () => 0,
    log: (line) => lines.push(line),
  });
  return { summary, lines };
}
