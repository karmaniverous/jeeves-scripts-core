/**
 * `config set` with several pairs (#93): keys that are only valid together,
 * such as two new jobs' configs, are applied to one document and checked
 * and written once.
 */

import fs from 'node:fs';
import path from 'node:path';

import { beforeEach, describe, expect, it } from 'vitest';
import { z } from 'zod';

import { defineRunnable } from '../runnables/define-runnable.js';
import { definePlugin } from '../runnables/plugin.js';
import { configEditMany } from './config-edit.js';
import {
  entryFields,
  options,
  root,
  useJobInstancesSandbox,
  writeManifests,
} from './job-instances.test-helper.js';

useJobInstancesSandbox();

/** A briefing runnable run only as its jobs, each with its own config. */
const briefing = defineRunnable({
  id: 'acme-brief',
  domain: 'acme',
  description: 'The brief.',
  configSchema: z.object({
    channel: z.string(),
    recipients: z.array(z.string()),
  }),
  run: () => undefined,
});

let configFile = '';
const job = (name: string) => ({
  ...entryFields,
  runnable: 'acme-brief',
  name,
  description: `${name}.`,
  schedule: '@daily',
});
const recipients = (to: string) => ({
  path: `jobs.acme-brief-${to}.config`,
  edit: { set: { channel: 'C000EXAMPLE1', recipients: [`${to}@example.com`] } },
});
const read = () => JSON.parse(fs.readFileSync(configFile, 'utf8')) as unknown;
const many = (
  edits: Parameters<typeof configEditMany>[1]['edits'],
  live = true,
) =>
  configEditMany(
    root(),
    { edits, live, configPath: configFile },
    {
      ...options,
      loadPlugin: () => Promise.resolve(definePlugin({ jobs: [briefing] })),
      now: () => new Date('2026-12-14T12:00:00Z'),
    },
  );

beforeEach(() => {
  // Two jobs of one runnable, rolled out before either has its config.
  writeManifests({
    acme: { 'acme-brief-a': job('A'), 'acme-brief-b': job('B') },
  });
  configFile = path.join(root(), 'cfg', 'config.json');
  fs.mkdirSync(path.dirname(configFile));
  fs.writeFileSync(
    configFile,
    JSON.stringify({
      instance: { name: 't', baseDir: root() },
      paths: { contentDir: path.join(root(), 'content') },
    }),
  );
});

describe('configEditMany', () => {
  it('fails one job at a time: the other is still unconfigured', async () => {
    const before = read();
    const result = await many([recipients('a')]);
    expect(result.ok).toBe(false);
    expect(result.errors.join('\n')).toContain('acme-brief-b');
    expect(result.errors.join('\n')).not.toContain('acme-brief-a"');
    expect(read()).toEqual(before);
  });

  it('writes both jobs in one validated write, with one backup', async () => {
    const result = await many([recipients('a'), recipients('b')]);
    expect(result.errors).toEqual([]);
    expect(result.ok).toBe(true);
    expect(result.lines).toEqual([
      `${configFile}:`,
      `+ jobs.acme-brief-a.config: {"channel":"C000EXAMPLE1","recipients":["a@example.com"]}`,
      `+ jobs.acme-brief-b.config: {"channel":"C000EXAMPLE1","recipients":["b@example.com"]}`,
      `written; backup ${configFile}.20261214T120000Z.bak`,
    ]);
    expect(read()).toMatchObject({
      jobs: {
        'acme-brief-a': { config: { recipients: ['a@example.com'] } },
        'acme-brief-b': { config: { recipients: ['b@example.com'] } },
      },
    });
    const dir = path.dirname(configFile);
    expect(fs.readdirSync(dir).sort()).toEqual([
      'config.json',
      'config.json.20261214T120000Z.bak',
    ]);
  });

  it('dry run: checks the combined document and writes nothing', async () => {
    const before = read();
    const result = await many([recipients('a'), recipients('b')], false);
    expect(result.ok).toBe(true);
    expect(result.lines.at(-1)).toBe(
      'dry run: nothing written; rerun with --live to write it',
    );
    expect(read()).toEqual(before);
  });

  it("shows a later pair's before as an earlier pair left it", async () => {
    const result = await many(
      [
        { path: 'local.x', edit: { set: 1 } },
        { path: 'local.x', edit: { set: 2 } },
        recipients('a'),
        recipients('b'),
      ],
      false,
    );
    expect(result.lines.slice(1, 4)).toEqual([
      '+ local.x: 1',
      '- local.x: 1',
      '+ local.x: 2',
    ]);
  });

  it('writes nothing when the pairs leave the document as it was', async () => {
    const result = await many([
      { path: 'instance.name', edit: { set: 'u' } },
      { path: 'instance.name', edit: { set: 't' } },
    ]);
    expect(result).toEqual({
      ok: true,
      lines: [
        `${configFile}:`,
        '- instance.name: "t"',
        '+ instance.name: "u"',
        '- instance.name: "u"',
        '+ instance.name: "t"',
        'unchanged: nothing written',
      ],
      errors: [],
    });
  });

  it('counts a key removed and set back as no change, whatever its order', async () => {
    const result = await many([
      { path: 'instance.name', edit: { unset: true } },
      { path: 'instance.name', edit: { set: 't' } },
    ]);
    expect(result.lines.at(-1)).toBe('unchanged: nothing written');
  });

  it('names the pair that cannot apply and touches nothing', async () => {
    const result = await many([
      recipients('a'),
      { path: 'nope.x', edit: { unset: true } },
    ]);
    expect(result).toMatchObject({
      ok: false,
      errors: ["nope is not set, so nope.x can't be removed."],
    });
  });

  it('refuses an empty list', async () => {
    expect(await many([])).toEqual({
      ok: false,
      lines: [],
      errors: ['no edit given'],
    });
  });
});
