import fs from 'node:fs';
import path from 'node:path';

import JSON5 from 'json5';
import { describe, expect, it } from 'vitest';

import { parseSkillFrontmatter } from '../src/admin/skill-review/frontmatter.js';

const skillsDir = path.resolve(import.meta.dirname, '../skills');

describe('shipped skills', () => {
  it.each(fs.readdirSync(skillsDir))(
    '%s can be loaded',
    {
      meta: {
        harm: 'silent-failure',
        catches:
          'A mistake in the block at the top of a skill makes OpenClaw skip the skill.',
      },
    },
    (name) => {
      const text = fs.readFileSync(
        path.join(skillsDir, name, 'SKILL.md'),
        'utf8',
      );
      const { name: loadedName, description } = parseSkillFrontmatter(text);
      expect(loadedName).toBe(name);
      expect(description).toBeTruthy();
      // YAML reads an unquoted ": " as a nested key and fails.
      expect(text).not.toMatch(/^description: [^'"\n]*: /m);
      const metadata = /^metadata:([\s\S]*?)\n(?=\S)/m.exec(text)?.[1] ?? '';
      expect(JSON5.parse(metadata)).toHaveProperty('openclaw.requires.env');
    },
  );
});
