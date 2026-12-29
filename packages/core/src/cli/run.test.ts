import path from 'node:path';

import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import { CONFIG_PATH_ENV } from '../config/loader.js';
import { defineRunnable } from '../runnables/define-runnable.js';
import { definePlugin, override, type Plugin } from '../runnables/plugin.js';
import type { RegistryEntry } from '../runnables/registry.js';
import { runJob } from './run.js';

const root = path.resolve('/instance');
const ran: {
  id: string;
  by: string;
  args: readonly string[];
  argv: string[];
}[] = [];

const job = (id: string, domain: string, by = 'core') =>
  defineRunnable({
    id,
    domain,
    run: ({ args }) => {
      ran.push({ id, by, args, argv: process.argv.slice(1) });
    },
  });

const entry = (id: string, domain: string): RegistryEntry => ({
  id,
  domain,
  module: `${domain}/${id}`,
  load: () => Promise.resolve({ default: job(id, domain) }),
});

/** A test registry: two core runnables. */
const registry: RegistryEntry[] = [
  entry('email-poll', 'email'),
  entry('slack-poll', 'slack'),
];

const withPlugin = (plugin?: Plugin) => ({
  registry,
  loadPlugin: () => Promise.resolve(plugin),
});

const saved = process.env[CONFIG_PATH_ENV];

beforeEach(() => {
  ran.length = 0;
  Reflect.deleteProperty(process.env, CONFIG_PATH_ENV);
});

afterEach(() => {
  if (saved === undefined) Reflect.deleteProperty(process.env, CONFIG_PATH_ENV);
  else process.env[CONFIG_PATH_ENV] = saved;
});

describe('runJob', () => {
  it(
    "runs a declared override instead of core's runnable, under core's id",
    {
      meta: {
        harm: 'silent-failure',
        catches:
          "The instance's own version of a job is ignored, and the shipped one runs.",
      },
    },
    async () => {
      const calls: (readonly string[])[] = [];
      await runJob(
        root,
        'email-poll',
        ['a'],
        withPlugin(
          definePlugin({
            overrides: [
              override({
                job: 'email-poll',
                issue: 'karmaniverous/jeeves-scripts-core#2',
                writtenFor: '0.1.0',
                run: ({ args }) => {
                  calls.push(args);
                },
              }),
            ],
          }),
        ),
      );
      expect(calls).toEqual([['a']]);
      expect(ran).toEqual([]);
      expect(process.argv[1]).toBe('email-poll');
    },
  );
});
