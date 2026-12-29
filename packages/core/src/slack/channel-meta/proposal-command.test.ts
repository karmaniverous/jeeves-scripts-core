import { spawnSync } from 'node:child_process';

import { describe, expect, it } from 'vitest';

import { homeDirCommand } from './proposal-command.js';

/** Paths with every character a shell might expand or split on. */
const NASTY = [
  'J:/R&D',
  '/opt/my docs/b',
  '/opt/$HOME/x',
  '/opt/a`b',
  '/opt/a;b|c',
  '/opt/*?!',
  '/opt/(a)<b>',
  '/opt/a"b',
  '/opt/%PATH%',
];

/** Paths holding a quote character one of the shells reads as a quote. */
const QUOTED = ["/opt/o'brien", "/opt/'", '/opt/\u2018curly\u2019'];

/** Whether a shell runs here and prints `ok`. */
const runs = (cmd: string, args: string[]): boolean => {
  const r = spawnSync(cmd, args, { encoding: 'utf8', timeout: 30_000 });
  return r.status === 0 && r.stdout.trim() === 'ok';
};

const hasBash = runs('bash', ['-c', 'echo ok']);

/** The fifth argument bash reads from `command`, as UTF-8 base64. */
const readBack = (command: string): string => {
  // `node` replaced by a function: only the shell's own parsing counts.
  const script = `node() { printf '%s' "$5" | base64 | tr -d '\\n'; }\n${command}\n`;
  return spawnSync('bash', ['-s'], {
    input: script,
    encoding: 'utf8',
    timeout: 30_000,
  }).stdout;
};

const b64 = (s: string): string => Buffer.from(s, 'utf8').toString('base64');

describe('homeDirCommand', () => {
  it.runIf(hasBash)(
    'bash reads every path back unchanged',
    {
      timeout: 60_000,
      meta: {
        harm: 'access',
        catches:
          'A path from a Slack message contains a command, which runs when somebody pastes the proposed line.',
      },
    },
    () => {
      for (const p of [...NASTY, ...QUOTED])
        expect(readBack(homeDirCommand('C1', p, 'posix'))).toBe(b64(p));
    },
  );

  // PowerShell ends a quoted string at a curly quote as well.
  it(
    'doubles every quote that PowerShell knows',
    {
      meta: {
        harm: 'access',
        catches:
          'A curly quote in a path from Slack ends the quoted text in PowerShell, and the rest of the path runs as a command.',
      },
    },
    () => {
      expect(
        homeDirCommand('C1', "a'b\u2018c\u2019d\u201Ae\u201Bf", 'powershell'),
      ).toMatch(/ 'a''b\u2018\u2018c\u2019\u2019d\u201A\u201Ae\u201B\u201Bf'$/);
    },
  );
});
