/**
 * ESLint config: the shared level from `@karmaniverous/repo-tools`, plus this
 * repo's file-length limit (R34) and two rules for core's source. No
 * `eslint-disable` is permitted anywhere in the repo (Decision 22).
 *
 * @module
 */
import { createEslintConfig } from '@karmaniverous/repo-tools/eslint';
import type { Linter } from 'eslint';

const config: Linter.Config[] = [
  ...createEslintConfig({
    tsconfigRootDir: import.meta.dirname,
    // R34, in code lines. The instance presets don't set it.
    maxLines: 300,
    // Every test names the harm it prevents and the bug it catches (AGENTS.md).
    justifyTests: true,
    // Core's build-output copy of packages/template, which is linted itself.
    ignores: ['packages/core/template/**'],
  }),
  {
    // Core code never ends the process itself (Decision 58): a failure
    // throws (runScript exits 1 and writes the crash log), a clean skip is
    // a prerequisite or a return, and a partial failure sets exitCode.
    files: ['packages/core/src/**/*.ts'],
    rules: {
      'no-restricted-properties': [
        'error',
        {
          object: 'process',
          property: 'exit',
          message:
            'Throw, skip through a prerequisite, or set process.exitCode (Decision 58).',
        },
      ],
    },
  },
  {
    // #17: core's non-test source stays under 300 raw lines, comments and
    // blank lines included, so a file is split along its seams rather than
    // trimmed of its documentation. Tests and test helpers keep the
    // code-line limit above.
    files: ['packages/core/src/**/*.ts'],
    ignores: ['**/*.test.ts', '**/*.test-helper.ts', '**/test-helpers/**'],
    rules: {
      'max-lines': [
        'error',
        { max: 300, skipBlankLines: false, skipComments: false },
      ],
    },
  },
];

export default config;
