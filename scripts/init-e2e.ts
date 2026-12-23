/**
 * End-to-end test of `jeeves-scripts init` (R33, design §11): packs core,
 * scaffolds an instance from the tarball in a folder outside the repo,
 * installs the tarball there, and runs doctor, the config commands, the
 * sample runnable and the instance's own gates. Run it with
 * `npm run test:init`, after `npm run build`; it installs from npm.
 *
 * @module
 */
import assert from 'node:assert/strict';
import { execFileSync, type StdioOptions } from 'node:child_process';
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  realpathSync,
  rmSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { delimiter, join } from 'node:path';

const npmCli = process.env.npm_execpath;
assert(npmCli, 'run this with `npm run test:init`');

// A plain shell's environment. npm's own variables describe this repo and
// would steer the npm runs below, and the node_modules/.bin folders npm puts
// on PATH would lend the instance tools it doesn't install.
const env = Object.fromEntries(
  Object.entries(process.env)
    .filter(([name]) => !/^npm_/i.test(name))
    .map(([name, value]) => [
      name,
      /^path$/i.test(name)
        ? value
            ?.split(delimiter)
            .filter((dir) => !/[\\/]node_modules[\\/]\.bin[\\/]?$/.test(dir))
            .join(delimiter)
        : value,
    ]),
);

const repo = join(import.meta.dirname, '..');
const work = mkdtempSync(join(realpathSync(tmpdir()), 'init-e2e-'));
const packed = join(work, 'pkg');
const instance = join(work, 'ci-instance');
const configDir = join(work, 'ci-config');

const step = (name: string) => {
  console.log(`\n=== ${name}`);
};

/** Run Node with `args` in `cwd`; throws when it fails. Returns stdout when it is piped. */
const node = (cwd: string, args: string[], stdio: StdioOptions = 'inherit') =>
  execFileSync(process.execPath, args, { cwd, env, stdio, encoding: 'utf8' });

const npm = (cwd: string, ...args: string[]) => node(cwd, [npmCli, ...args]);

const cli = ['bin/jeeves-scripts.js'];

try {
  step('Pack core');
  mkdirSync(packed);
  npm(
    repo,
    'pack',
    '--workspace=@karmaniverous/jeeves-scripts-core',
    `--pack-destination=${packed}`,
  );
  const [name, ...others] = readdirSync(packed);
  assert(name && others.length === 0, 'expected exactly one tarball');
  const tarball = join(packed, name);

  step('Init an instance from the tarball');
  mkdirSync(instance);
  npm(
    instance,
    'exec',
    '--yes',
    `--package=${tarball}`,
    '--',
    'jeeves-scripts',
    'init',
    '--name',
    'ci-instance',
    '--config-dir',
    '../ci-config',
  );
  npm(instance, 'install', tarball);

  step('Doctor');
  node(instance, [...cli, 'doctor']);

  // #57: the config lives outside the repo; config set edits it in place.
  step('Config pointer and config set');
  const configFile = join(configDir, 'config.json');
  assert(existsSync(configFile), 'init wrote no config.json');
  const check = node(instance, [...cli, 'config', 'check'], 'pipe');
  assert.match(check, /from pointer/);
  const rename = ['config', 'set', 'instance.name', 'ci-renamed'];
  node(instance, [...cli, ...rename]);
  node(instance, [...cli, ...rename, '--live']);
  assert.match(readFileSync(configFile, 'utf8'), /ci-renamed/);
  assert(
    readdirSync(configDir).some((file) => /^config\.json\..*\.bak$/.test(file)),
    'config set --live left no backup',
  );

  step('Run the sample runnable');
  node(instance, [...cli, 'run', 'example-say-hello']);

  step('Instance gates');
  for (const script of ['check', 'lint', 'typecheck', 'test'])
    npm(instance, 'run', script);

  // npm test runs with coverage and writes coverage/ (with .js report
  // files); the tsconfig preset must keep it out of the instance's
  // typecheck (Decision 58).
  step('Typecheck after the coverage run');
  assert(existsSync(join(instance, 'coverage/lcov-report/index.html')));
  npm(instance, 'run', 'typecheck');

  console.log('\ninit-e2e: ok');
} finally {
  rmSync(work, { recursive: true, force: true, maxRetries: 5 });
}
