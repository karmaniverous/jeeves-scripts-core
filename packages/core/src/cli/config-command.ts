/**
 * @module cli/config-command
 *
 * The `config` verb: `check`, and `set` / `unset` taking several paths at
 * once, written as one validated edit (#57, #93). The work is in
 * `cli/config-check` and `cli/config-edit`; this wires the arguments.
 */

import { Command } from '@commander-js/extra-typings';

import { describeConfigSource } from '../config/check.js';
import { pairConfigArgs, parseConfigValue } from '../config/edit.js';
import { instanceConfigCheck } from './config-check.js';
import { configEditMany, type ConfigEditManyRequest } from './config-edit.js';

/** Build the `config` command for an instance root. */
export const buildConfigCommand = (root: string) => {
  const config = new Command('config')
    .description('Validate and edit the instance config.')
    // No `help [command]` subcommand anywhere (Decision 57).
    .helpCommand(false);

  config
    .command('check')
    .description(
      "Validate the instance config against the core schema, its silo references and the gateway Slack accounts slack.channelMeta names, its local block against the plugin's configSchema, and the plugin's runnables, the instance manifests and the jobs deltas as list registers them.",
    )
    .option(
      '--config <file>',
      'config file: a full config or a pointer (default: JEEVES_SCRIPTS_CONFIG, else {root}/jeeves-scripts.json)',
    )
    .action(async (options) => {
      const result = await instanceConfigCheck(root, options.config);
      const from = describeConfigSource(result.source);
      const where =
        result.configPath === undefined
          ? ''
          : ` (${result.configPath}${from ? `, from ${from}` : ''})`;
      for (const warning of result.warnings)
        console.error(`warning: ${warning}`);
      if (result.ok) {
        console.log(`config check: OK${where}`);
        return;
      }
      console.error(`config check: FAILED${where}`);
      for (const error of result.errors) console.error(error);
      process.exitCode = 1;
    });

  /** Run the edits as one write and print the outcome. */
  const runEdits = async (
    edits: ConfigEditManyRequest['edits'],
    options: { live?: boolean; config?: string },
  ) => {
    const result = await configEditMany(root, {
      edits,
      live: options.live === true,
      configPath: options.config,
    });
    for (const line of result.lines) console.log(line);
    for (const error of result.errors) console.error(error);
    if (!result.ok) process.exitCode = 1;
  };
  const configOption =
    'config file: a pointer or a full config outside the repo (default: JEEVES_SCRIPTS_CONFIG, else {root}/jeeves-scripts.json)';

  config
    .command('set')
    .description(
      'Set values in the instance config (dry run unless --live): each <path> is dotted (slack.channels.C0123.homeDir; keys with dots as ["a.b"]) and followed by its <value>, JSON, else a string. Several pairs are applied together and the result is validated once, like config check; --live backs the file up first (newest 20 kept) and writes atomically.',
    )
    .usage('<path> <value> [<path> <value>...] [options]')
    .argument('<path-value...>', 'pairs of config path and value')
    .option('--live', 'write the change (default: dry run)')
    .option('--config <file>', configOption)
    .action(async (args, options) => {
      const pairs = pairConfigArgs(args);
      if (pairs === undefined) {
        console.error(
          `config set: expects pairs of <path> <value>; got ${String(args.length)} arguments (odd number)`,
        );
        process.exitCode = 1;
        return;
      }
      const edits = pairs.map(({ path, value }) => ({
        path,
        edit: { set: parseConfigValue(value) },
      }));
      await runEdits(edits, options);
    });

  config
    .command('unset')
    .description(
      'Remove keys from the instance config (dry run unless --live), validated once and written like config set.',
    )
    .argument('<path...>', 'config paths')
    .option('--live', 'write the change (default: dry run)')
    .option('--config <file>', configOption)
    .action(async (paths, options) => {
      await runEdits(
        paths.map((path) => ({ path, edit: { unset: true as const } })),
        options,
      );
    });

  return config;
};
