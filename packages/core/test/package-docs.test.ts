/**
 * Package documentation guard (Decision 10): every doc and guide ships in
 * the package (`files`), resolves through the `exports` map from outside
 * the package (as a skill's `require.resolve` would), and is indexed in
 * the package README; every README index entry exists.
 */

import fs from 'node:fs';
import { createRequire } from 'node:module';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import { describe, expect, it } from 'vitest';
import { z } from 'zod';

const pkgRoot = path.resolve(
  path.dirname(fileURLToPath(import.meta.url)),
  '..',
);
const pkg = z
  .object({ name: z.string(), files: z.array(z.string()) })
  .parse(
    JSON.parse(fs.readFileSync(path.join(pkgRoot, 'package.json'), 'utf8')),
  );
const readme = fs.readFileSync(path.join(pkgRoot, 'README.md'), 'utf8');
const require = createRequire(import.meta.url);

const shipped = (dir: string): string[] =>
  fs
    .readdirSync(path.join(pkgRoot, dir))
    .filter((name) => name.endsWith('.md'))
    .map((name) => `${dir}/${name}`);

const docs = shipped('guides');

/** Markdown without fenced code blocks. */
const prose = (file: string): string =>
  fs.readFileSync(file, 'utf8').replace(/^(~~~~|```)[\s\S]*?^\1/gm, '');

/** GitHub-style heading anchors of a Markdown file. */
const headingAnchors = (file: string): Set<string> => {
  const seen = new Map<string, number>();
  const anchors = new Set<string>();
  for (const [, heading = ''] of prose(file).matchAll(/^#{1,6}\s+(.+)$/gm)) {
    const base = heading
      .trim()
      .toLowerCase()
      .replace(/[^\p{L}\p{N}\s_-]/gu, '')
      .replace(/\s/g, '-');
    const n = seen.get(base) ?? 0;
    seen.set(base, n + 1);
    anchors.add(n ? `${base}-${String(n)}` : base);
  }
  return anchors;
};

/** Relative Markdown links of a file, resolved. */
const relativeLinks = (file: string) =>
  [...prose(file).matchAll(/\]\(([^)\s]+)\)/g)]
    .map(([, link = '']) => link)
    .filter((link) => !/^(https?|mailto):/.test(link))
    .map((link) => {
      const [rel = '', anchor] = link.split('#');
      return {
        link,
        target: rel ? path.resolve(path.dirname(file), rel) : file,
        anchor,
      };
    });

describe('package documentation', () => {
  it('ships guides/, schema/, config/ and the changelog in the package', () => {
    expect(pkg.files).toEqual(
      expect.arrayContaining(['guides', 'schema', 'config', 'CHANGELOG.md']),
    );
  });

  it('keeps authored docs out of docs/, which is TypeDoc output', () => {
    expect(fs.existsSync(path.join(pkgRoot, 'docs'))).toBe(false);
    expect(pkg.files).not.toContain('docs');
  });

  it('every guide resolves through the exports map', () => {
    const resolved = (doc: string): string => {
      try {
        return require.resolve(`${pkg.name}/${doc}`);
      } catch (error) {
        return String(error);
      }
    };
    expect(docs.map(resolved)).toEqual(
      docs.map((doc) => path.join(pkgRoot, doc)),
    );
  });

  it('package.json resolves, so skills can find the package root', () => {
    expect(require.resolve(`${pkg.name}/package.json`)).toBe(
      path.join(pkgRoot, 'package.json'),
    );
  });

  it('every guide is linked from the package README', () => {
    expect(docs.filter((doc) => !readme.includes(`](${doc})`))).toEqual([]);
  });

  it('every doc the README links exists', () => {
    const linked = [...readme.matchAll(/\]\((guides\/[^)#]+)\)/g)]
      .map((m) => m[1] ?? '')
      .filter((target) => target.endsWith('.md'));
    expect(linked.length).toBeGreaterThan(0);
    const missing = linked.filter(
      (target) => !fs.existsSync(path.join(pkgRoot, target)),
    );
    expect(missing).toEqual([]);
  });

  it('guides/index.md lists every guide and the changelog as children, in its own order', () => {
    const index = fs.readFileSync(
      path.join(pkgRoot, 'guides/index.md'),
      'utf8',
    );
    const frontmatter = /^---\r?\n([\s\S]*?)\r?\n---/.exec(index)?.[1] ?? '';
    const children = [...frontmatter.matchAll(/^\s+-\s+(\S+)$/gm)].map(
      (m) => m[1] ?? '',
    );
    const guides = docs
      .filter((doc) => doc !== 'guides/index.md')
      .map((doc) => `./${path.basename(doc)}`);
    expect([...children].sort()).toEqual([...guides, '../CHANGELOG.md'].sort());
    expect(new Set(children).size).toBe(children.length);
    for (const child of children)
      expect(fs.existsSync(path.resolve(pkgRoot, 'guides', child))).toBe(true);
  });

  it('every guide has a title in its frontmatter, for the rendered Guides section', () => {
    const untitled = docs
      .filter((doc) => doc !== 'guides/index.md')
      .filter(
        (doc) =>
          !/^---\r?\ntitle: \S.*\r?\n---\r?\n/.test(
            fs.readFileSync(path.join(pkgRoot, doc), 'utf8'),
          ),
      );
    expect(untitled).toEqual([]);
  });

  it('the README and every guide have no broken relative links or anchors', () => {
    const broken = ['README.md', ...docs].flatMap((doc) =>
      relativeLinks(path.join(pkgRoot, doc))
        .filter(({ target, anchor }) => {
          if (!fs.existsSync(target)) return true;
          return (
            anchor !== undefined &&
            target.endsWith('.md') &&
            !headingAnchors(target).has(anchor)
          );
        })
        .map(({ link }) => `${doc}: ${link}`),
    );
    expect(broken).toEqual([]);
  });
});
