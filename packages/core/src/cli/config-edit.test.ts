import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { z } from 'zod';

import { CONFIG_PATH_ENV, resetConfig } from '../config/loader.js';
import { definePlugin, resetLocalConfig } from '../runnables/plugin.js';
import { configEdit, type ConfigEditRequest } from './config-edit.js';
import { loadPlugin, PLUGIN_FILE } from './load-plugin.js';

let root: string;
let cfgDir: string;
let configFile: string;
const saved = process.env[CONFIG_PATH_ENV];

/** The real loader, with a plugin whose configSchema needs `local.channel`. */
const pluginWithSchema = (r: string) =>
  loadPlugin(r, {
    importTs: () =>
      Promise.resolve({
        default: definePlugin({
          configSchema: z.strictObject({ channel: z.string() }),
        }),
      }),
  });

const deps = {
  loadPlugin: pluginWithSchema,
  now: () => new Date('2026-10-30T12:00:00Z'),
};
const edit = (request: ConfigEditRequest) => configEdit(root, request, deps);
const read = () => JSON.parse(fs.readFileSync(configFile, 'utf8')) as unknown;
const temps = () => fs.readdirSync(cfgDir).filter((n) => n.endsWith('.tmp'));

beforeEach(() => {
  root = fs.mkdtempSync(path.join(os.tmpdir(), 'jsc-config-edit-'));
  cfgDir = fs.mkdtempSync(path.join(os.tmpdir(), 'jsc-config-dir-'));
  configFile = path.join(cfgDir, 'config.json');
  fs.writeFileSync(path.join(root, PLUGIN_FILE), '');
  fs.writeFileSync(
    configFile,
    JSON.stringify({
      instance: { name: 't', baseDir: root },
      local: { channel: 'C0' },
    }),
  );
  fs.writeFileSync(
    path.join(root, 'jeeves-scripts.json'),
    JSON.stringify({ config: cfgDir }),
  );
  Reflect.deleteProperty(process.env, CONFIG_PATH_ENV);
  resetConfig();
});

afterEach(() => {
  resetLocalConfig();
  resetConfig();
  if (saved === undefined) Reflect.deleteProperty(process.env, CONFIG_PATH_ENV);
  else process.env[CONFIG_PATH_ENV] = saved;
  fs.rmSync(root, { recursive: true, force: true });
  fs.rmSync(cfgDir, { recursive: true, force: true });
});

describe('configEdit (#57)', () => {
  it(
    'dry run: prints the change and writes nothing',
    {
      meta: {
        harm: 'unwanted-run',
        catches: 'Showing a change to the config also makes it.',
      },
    },
    async () => {
      const before = fs.readFileSync(configFile, 'utf8');
      const result = await edit({ path: 'local.channel', edit: { set: 'C9' } });
      expect(result).toMatchObject({ ok: true, errors: [] });
      expect(result.lines).toEqual([
        `${configFile}:`,
        '- local.channel: "C0"',
        '+ local.channel: "C9"',
        'dry run: nothing written; rerun with --live to write it',
      ]);
      expect(fs.readFileSync(configFile, 'utf8')).toBe(before);
      expect(temps()).toEqual([]);
      expect(fs.readdirSync(cfgDir)).toEqual(['config.json']);
    },
  );

  it(
    '--live: backs up, writes the change and keeps the newest 20 backups',
    {
      meta: {
        harm: 'data-loss',
        catches: 'The config is overwritten without a backup.',
      },
    },
    async () => {
      const before = fs.readFileSync(configFile, 'utf8');
      for (let i = 1; i <= 21; i++)
        fs.writeFileSync(
          path.join(
            cfgDir,
            `config.json.202609${String(i).padStart(2, '0')}T000000Z.bak`,
          ),
          'old',
        );
      const result = await edit({
        path: 'local.channel',
        edit: { set: 'C9' },
        live: true,
      });
      const backup = path.join(cfgDir, 'config.json.20261030T120000Z.bak');
      expect(result).toMatchObject({ ok: true });
      expect(result.lines.at(-1)).toBe(`written; backup ${backup}`);
      expect(read()).toMatchObject({ local: { channel: 'C9' } });
      expect(fs.readFileSync(backup, 'utf8')).toBe(before);
      const backups = fs
        .readdirSync(cfgDir)
        .filter((n) => n.endsWith('.bak'))
        .sort();
      expect(backups).toHaveLength(20);
      expect(backups[0]).toBe('config.json.20260903T000000Z.bak');
      expect(temps()).toEqual([]);
    },
  );

  it.each([
    ['the core schema', 'instance.baseDir', 3, /instance\.baseDir/],
    ["the plugin's configSchema", 'local.channel', 5, /channel/],
    ['the secret guard', 'jobs.x.apiKey', 'abc', /literal secret/],
  ])(
    'rejects a result %s rejects, writing nothing',
    {
      meta: {
        harm: 'outage',
        catches:
          'A mistyped setting is saved, and every job then fails to load the config.',
      },
    },
    async (_name, at, value, error) => {
      const before = fs.readFileSync(configFile, 'utf8');
      const result = await edit({ path: at, edit: { set: value }, live: true });
      expect(result.ok).toBe(false);
      expect(result.lines.at(-1)).toBe('not written: the result is invalid');
      expect(result.errors.join('\n')).toMatch(error);
      expect(fs.readFileSync(configFile, 'utf8')).toBe(before);
      expect(fs.readdirSync(cfgDir)).toEqual(['config.json']);
    },
  );
});

describe('configEdit review fixes (#62)', () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it(
    'refuses when the file changed while the edit ran',
    {
      meta: {
        harm: 'data-loss',
        catches:
          'A change made by someone else at the same moment is overwritten.',
      },
    },
    async () => {
      const result = await configEdit(
        root,
        { path: 'local.channel', edit: { set: 'C9' }, live: true },
        {
          ...deps,
          loadPlugin: async (r) => {
            fs.writeFileSync(
              configFile,
              JSON.stringify({
                instance: { name: 't', baseDir: root },
                local: { channel: 'X' },
              }),
            );
            return pluginWithSchema(r);
          },
        },
      );
      expect(result.ok).toBe(false);
      expect(result.errors[0]).toMatch(/changed while this edit ran/);
      expect(read()).toMatchObject({ local: { channel: 'X' } });
    },
  );
});
