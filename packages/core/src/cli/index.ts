/**
 * @module cli
 *
 * The `jeeves-scripts` CLI (design §6). Built on
 * `@commander-js/extra-typings` (Decision 31): option and argument types
 * are inferred from the builder chain, never cast.
 *
 * The instance launcher (Decision 16) calls {@link main} with the instance
 * repo root, so config resolution never depends on the working directory
 * (design §5). The verbs are the framework's own
 * (R46): `run`, `list`, `config check|set|unset`, `doctor`, `init`, `skills`. Domain work is never a verb
 * (Decision 49): it is a runnable, run with `run <id>`.
 */

import { fileURLToPath } from 'node:url';

import { Command } from '@commander-js/extra-typings';

import { wantsHelp } from '../runnables/job-help.js';
import { buildConfigCommand } from './config-command.js';
import { doctorReport } from './doctor.js';
import { describeError, formatInit, initRepo } from './init.js';
import { formatList, jobHelp, listRunnables } from './list.js';
import { NODE_FLOOR, nodeCheck } from './node-version.js';
import { openclawPresent } from './openclaw.js';
import { coreVersion } from './package-info.js';
import { runJob } from './run.js';
import { runSkills } from './skills.js';

/** Options for {@link buildProgram} and {@link main}. */
export interface CliOptions {
  /** Instance repo root: a path, or a `file:` URL as the launcher passes it. */
  root: string | URL;
}

/** Normalise a launcher-supplied root (`string` path or `file:` URL). */
export const resolveRoot = (root: string | URL): string =>
  typeof root === 'string' ? root : fileURLToPath(root);

/** An error as one line: its message (a Zod error's issues joined), no stack. */
export const errorLine = (e: unknown): string =>
  describeError(e)
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter(Boolean)
    .join(' ');

/** Print `<verb>: FAILED: <error>` to stderr and set the exit code to 1. */
const fail = (verb: string, e: unknown): void => {
  console.error(`${verb}: FAILED: ${errorLine(e)}`);
  process.exitCode = 1;
};

const buildRunCommand = (root: string) =>
  new Command('run')
    .description(
      'Run a runnable or job by id: a plugin override, else the core runnable, else the instance runnable, else a job in jobs/*.json that runs another runnable.',
    )
    .argument('<id>', 'runnable or job id (see list)')
    .argument(
      '[args...]',
      'arguments for the runnable, checked against the flags it declares (run <id> --help)',
    )
    .allowUnknownOption()
    .passThroughOptions()
    .action(async (jobId, args) => {
      try {
        if (wantsHelp(args)) {
          console.log(await jobHelp(root, jobId));
          return;
        }
        const code = await runJob(root, jobId, args);
        if (code !== 0) process.exitCode = code;
      } catch (e) {
        fail('run', e);
      }
    });

const buildListCommand = (root: string) =>
  new Command('list')
    .description(
      'List registered runnables (core and instance) and jobs that run another runnable (<jobId> → <runnable>) whose id matches the glob, with source, effective schedule, enabled and description.',
    )
    .argument('[glob]', 'shell-style glob matched against the id', '*')
    .option('--json', 'print JSON, adding domain and the effective manifest')
    .action(async (glob, options) => {
      let entries;
      try {
        entries = await listRunnables(root, glob);
      } catch (e) {
        fail('list', e);
        return;
      }
      if (options.json) console.log(JSON.stringify(entries, null, 2));
      else for (const line of formatList(entries)) console.log(line);
    });

const buildDoctorCommand = (root: string) =>
  new Command('doctor')
    .description(
      `Report the core version, the Node version against core's floor (>=${NODE_FLOOR}), config, plugin load, manifest prerequisites and override drift. Exits 0 unless Node is below the floor.`,
    )
    .action(async () => {
      for (const line of await doctorReport(root)) console.log(line);
      if (!nodeCheck().ok) process.exitCode = 1;
    });

const buildInitCommand = (root: string) =>
  new Command('init')
    .description(
      "Write an instance repo here from the template bundled in core, and its config.json in --config-dir (the repo's jeeves-scripts.json points at it). Never overwrites a file.",
    )
    .requiredOption(
      '--config-dir <dir>',
      'config directory, outside the repo (e.g. J:/config/jeeves-scripts)',
    )
    .option('--name <pkg>', 'package name (default: the folder name)')
    .option(
      '--core <version>',
      'exact core version to pin (default: the running core version)',
    )
    .action(async (options) => {
      try {
        for (const line of formatInit(root, initRepo(root, options)))
          console.log(line);
      } catch (e) {
        fail('init', e);
        return;
      }
      if (await openclawPresent()) {
        if ((await runSkills('install', { root })) !== 0) process.exitCode = 1;
      } else
        console.log(
          'OpenClaw is not on this host. To wire core skills into it later: node bin/jeeves-scripts.js skills install',
        );
    });

const SKILLS_ACTIONS = {
  install:
    'Add core skills to OpenClaw (skills.load.extraDirs, and JEEVES_SCRIPTS_DIR for each skill).',
  uninstall: "Remove exactly this repo's core skills entries from OpenClaw.",
  status: 'Report wired, missing, stale and shadowed core skills entries.',
} as const;

const buildSkillsCommand = (root: string) => {
  const command = new Command('skills')
    .description('Wire core skills into OpenClaw through openclaw config set.')
    // No `help [command]` subcommand anywhere (Decision 57).
    .helpCommand(false);
  for (const [action, description] of Object.entries(SKILLS_ACTIONS) as [
    keyof typeof SKILLS_ACTIONS,
    string,
  ][]) {
    const sub = new Command(action).description(description);
    if (action === 'status')
      sub.option(
        '--check',
        'exit 1 unless the skills folder is wired with no stale one, the skill sources can be read, and every shipped skill is wired and not shadowed',
      );
    else sub.option('-y, --yes', 'apply without showing the change and asking');
    command.addCommand(
      sub.action(async (options: { yes?: boolean; check?: boolean }) => {
        const code = await runSkills(action, { root, ...options });
        if (code !== 0) process.exitCode = code;
      }),
    );
  }
  return command;
};

/** Build the `jeeves-scripts` program for an instance repo root. */
export const buildProgram = (options: CliOptions) => {
  const root = resolveRoot(options.root);
  return (
    new Command('jeeves-scripts')
      .description('Run and list jeeves-scripts runnables for this instance.')
      .version(coreVersion(), '-V, --version', 'print the core version')
      .addHelpText(
        'after',
        '\nInstalled globally, jeeves-scripts finds the scripts repo by a leading --dir <path>, then JEEVES_SCRIPTS_DIR, then the nearest jeeves-scripts.json above the working directory, and runs its bin/jeeves-scripts.js.',
      )
      .enablePositionalOptions()
      // `--help` is the help; no `help` verb (R46, design section 9).
      .helpCommand(false)
      .addCommand(buildConfigCommand(root))
      .addCommand(buildRunCommand(root))
      .addCommand(buildListCommand(root))
      .addCommand(buildDoctorCommand(root))
      .addCommand(buildInitCommand(root))
      .addCommand(buildSkillsCommand(root))
  );
};

/**
 * CLI entry point. Parses `argv` (default `process.argv`) and resolves to
 * the exit code: a verb's failure (an unknown id, a registration, manifest
 * or delta error) is one `<verb>: FAILED: ...` line on stderr and exit code
 * 1, never a rejection or a stack trace. It never calls `process.exit`
 * itself; Commander's own parse errors (an unknown verb or option, a
 * missing argument) print Commander's message and exit 1 through
 * Commander.
 */
export const main = async (
  options: CliOptions & { argv?: readonly string[] },
): Promise<number> => {
  const program = buildProgram(options);
  try {
    await program.parseAsync(options.argv ?? process.argv);
  } catch (e) {
    fail('jeeves-scripts', e);
  }
  return typeof process.exitCode === 'number' ? process.exitCode : 0;
};
