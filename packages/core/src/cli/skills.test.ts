import path from 'node:path';

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { fakeOpenclaw } from './fake-openclaw.test-helper.js';
import type { RunCommand } from './openclaw.js';
import { runSkills, statusReport } from './skills.js';
import { skillsDirFor } from './skills-change.js';

const root = path.resolve('/repo');
const dir = skillsDirFor(root);
const SKILLS = ['jeeves-email', 'jeeves-x'];
const envPath = (s: string) => `skills.entries.${s}.env.JEEVES_SCRIPTS_DIR`;

let lines: string[];
const log = (line: string) => lines.push(line);

beforeEach(() => {
  lines = [];
});

afterEach(() => {
  vi.restoreAllMocks();
  process.exitCode = undefined;
});

describe('statusReport', () => {
  it('reports wired, missing, stale and shadowed entries, and which fail the check', () => {
    const staleDir = path.join(
      path.resolve('/old'),
      'node_modules/@karmaniverous/jeeves-scripts-core/skills',
    );
    const out = statusReport(
      {
        root,
        skills: [...SKILLS, 'jeeves-slack'],
        config: {
          load: { extraDirs: [staleDir] },
          entries: {
            'jeeves-email': { env: { JEEVES_SCRIPTS_DIR: root } },
            'jeeves-x': { env: { JEEVES_SCRIPTS_DIR: '/old' } },
          },
        },
      },
      new Map([
        ['jeeves-email', 'openclaw-extra'],
        ['jeeves-slack', 'openclaw-workspace'],
      ]),
    );
    expect(out).toEqual([
      { line: `skills: ${dir}`, ok: true },
      { line: '  extraDirs: missing', ok: false },
      {
        line: `  extraDirs: stale (another core skills folder: ${staleDir})`,
        ok: false,
      },
      { line: '  jeeves-email: wired', ok: true },
      { line: '  jeeves-x: stale (JEEVES_SCRIPTS_DIR="/old")', ok: false },
      {
        line: '  jeeves-slack: missing; shadowed by a openclaw-workspace skill',
        ok: false,
      },
    ]);
  });

  it('notes when skill sources are unavailable', () => {
    expect(
      statusReport({ root, skills: [], config: undefined }, new Error('nope')),
    ).toContainEqual({
      line: '  skill sources: unavailable (nope)',
      ok: false,
    });
  });
});

describe('runSkills', () => {
  it('install shows the change, asks, and applies it in one batch', async () => {
    const fake = fakeOpenclaw();
    const confirm = vi.fn(() => Promise.resolve(true));

    const code = await runSkills('install', {
      root,
      skills: SKILLS,
      run: fake.run,
      confirm,
      log,
    });

    expect(code).toBe(0);
    expect(confirm).toHaveBeenCalledOnce();
    expect(lines[0]).toBe("skills install: this changes OpenClaw's config:");
    expect(lines).toContain(
      `  set   ${envPath('jeeves-x')} = ${JSON.stringify(root)}`,
    );
    expect(lines.at(-1)).toBe('skills install: applied');
    expect(fake.config).toEqual({
      skills: {
        load: { extraDirs: [dir] },
        entries: {
          'jeeves-email': { env: { JEEVES_SCRIPTS_DIR: root } },
          'jeeves-x': { env: { JEEVES_SCRIPTS_DIR: root } },
        },
      },
    });
    expect(
      fake.calls.filter((c) => c[2] === 'set').map((c) => c.slice(0, 4)),
    ).toEqual([['openclaw', 'config', 'set', '--batch-file']]);
  });

  it('applies nothing when the answer is no, and prints the command', async () => {
    const fake = fakeOpenclaw();

    const code = await runSkills('install', {
      root,
      skills: SKILLS,
      run: fake.run,
      confirm: () => Promise.resolve(false),
      log,
    });

    expect(code).toBe(0);
    expect(fake.config).toEqual({});
    expect(lines.at(-1)).toBe(
      'Not applied. To apply: node bin/jeeves-scripts.js skills install --yes',
    );
  });

  it('--yes applies without asking; then uninstall restores the config', async () => {
    const fake = fakeOpenclaw({ skills: { load: { extraDirs: ['/keep'] } } });
    const confirm = vi.fn(() => Promise.resolve(false));
    const opts = {
      root,
      skills: SKILLS,
      run: fake.run,
      confirm,
      log,
      yes: true,
    };

    expect(await runSkills('install', opts)).toBe(0);
    expect(await runSkills('install', opts)).toBe(0);
    expect(lines.at(-1)).toBe('skills install: nothing to change');
    expect(await runSkills('uninstall', opts)).toBe(0);

    expect(confirm).not.toHaveBeenCalled();
    expect(fake.config).toEqual({
      skills: { load: { extraDirs: ['/keep'] } },
    });
  });

  it('status prints the report with skill sources', async () => {
    const fake = fakeOpenclaw({}, [
      { name: 'jeeves-email', source: 'openclaw-workspace' },
    ]);

    expect(
      await runSkills('status', { root, skills: SKILLS, run: fake.run, log }),
    ).toBe(0);

    expect(lines).toContain(
      '  jeeves-email: missing; shadowed by a openclaw-workspace skill',
    );
  });

  describe('status --check (#111)', () => {
    const wiredConfig = () => ({
      skills: {
        load: { extraDirs: [dir] },
        entries: Object.fromEntries(
          SKILLS.map((s) => [s, { env: { JEEVES_SCRIPTS_DIR: root } }]),
        ),
      },
    });
    const extra = SKILLS.map((name) => ({ name, source: 'openclaw-extra' }));
    const check = async (run: RunCommand) => {
      const errors: string[] = [];
      const code = await runSkills('status', {
        root,
        skills: SKILLS,
        run,
        log,
        check: true,
        error: (line) => errors.push(line),
      });
      return { code, errors };
    };

    it('exits 0 when every shipped skill is wired and not shadowed', async () => {
      expect(await check(fakeOpenclaw(wiredConfig(), extra).run)).toEqual({
        code: 0,
        errors: [],
      });
      expect(lines).toContain('  jeeves-x: wired');
    });

    it('prints the same report and exits 0 without --check', async () => {
      const errors: string[] = [];
      expect(
        await runSkills('status', {
          root,
          skills: SKILLS,
          run: fakeOpenclaw().run,
          log,
          error: (line) => errors.push(line),
        }),
      ).toBe(0);
      expect(lines).toContain('  extraDirs: missing');
      expect(errors).toEqual([]);
    });

    const staleDir = path.join(
      path.resolve('/old'),
      'node_modules/@karmaniverous/jeeves-scripts-core/skills',
    );
    it.each<[string, (c: ReturnType<typeof wiredConfig>) => void, string]>([
      [
        'the skills folder is not in extraDirs',
        (c) => {
          c.skills.load.extraDirs = [];
        },
        '  extraDirs: missing',
      ],
      [
        'another core skills folder is',
        (c) => {
          c.skills.load.extraDirs.push(staleDir);
        },
        `  extraDirs: stale (another core skills folder: ${staleDir})`,
      ],
      [
        'a skill is not wired',
        (c) => {
          Reflect.deleteProperty(c.skills.entries, 'jeeves-x');
        },
        '  jeeves-x: missing',
      ],
      [
        'a skill points at another repo',
        (c) => {
          c.skills.entries['jeeves-x'] = {
            env: { JEEVES_SCRIPTS_DIR: '/old' },
          };
        },
        '  jeeves-x: stale (JEEVES_SCRIPTS_DIR="/old")',
      ],
    ])(
      'exits 1 when %s, naming the line on stderr',
      async (_what, edit, line) => {
        const config = wiredConfig();
        edit(config);
        expect(await check(fakeOpenclaw(config, extra).run)).toEqual({
          code: 1,
          errors: [line],
        });
        expect(lines).toContain(line);
      },
    );

    it('exits 1 when a skill is shadowed', async () => {
      const sources = [
        { name: 'jeeves-email', source: 'openclaw-extra' },
        { name: 'jeeves-x', source: 'openclaw-workspace' },
      ];
      expect(await check(fakeOpenclaw(wiredConfig(), sources).run)).toEqual({
        code: 1,
        errors: ['  jeeves-x: wired; shadowed by a openclaw-workspace skill'],
      });
    });

    it('exits 1 when the skill sources cannot be read', async () => {
      const fake = fakeOpenclaw(wiredConfig(), extra);
      const run: RunCommand = (command, args) =>
        args[0] === 'skills'
          ? Promise.resolve({ code: 1, stdout: '', stderr: 'boom' })
          : fake.run(command, args);
      const { code, errors } = await check(run);
      expect(code).toBe(1);
      expect(errors).toHaveLength(1);
      expect(errors[0]).toMatch(/^ {2}skill sources: unavailable \(/);
    });
  });

  it('exits 1 when openclaw config set fails', async () => {
    const fake = fakeOpenclaw();
    const run: RunCommand = (command, args) =>
      args[1] === 'set'
        ? Promise.resolve({ code: 1, stdout: '', stderr: 'invalid config' })
        : fake.run(command, args);

    const code = await runSkills('install', {
      root,
      skills: SKILLS,
      run,
      yes: true,
      log,
      error: (line) => lines.push(`stderr: ${line}`),
    });

    expect(code).toBe(1);
    expect(lines.at(-1)).toMatch(/^stderr: /);
    expect(lines.at(-1)?.slice('stderr: '.length)).toMatch(
      /^skills install: FAILED: openclaw config set failed \(exit 1\): invalid config$/,
    );
  });

  it('exits 1 when openclaw is missing', async () => {
    const run: RunCommand = () =>
      Promise.reject(new Error('spawn openclaw ENOENT'));
    const error = vi
      .spyOn(console, 'error')
      .mockImplementation(() => undefined);
    expect(await runSkills('status', { root, skills: SKILLS, run, log })).toBe(
      1,
    );
    expect(lines).toEqual([]);
    expect(error).toHaveBeenCalledWith(
      'skills status: FAILED: spawn openclaw ENOENT',
    );
  });
});
