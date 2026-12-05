/**
 * @module library/lib/route-links
 *
 * Route-style site-link rewriting for the library mirror (#102), for
 * documentation sites that link pages by route (`](/gateway/config#auth)`).
 * A mirror's route `siteLinks` binds `{path}` in `pattern` to one or more
 * path segments; the first `resolve` template naming a mirrored file
 * becomes the relative link to it (`](../gateway/config.md#auth)`). A
 * route no template resolves is left unchanged. Pure: the caller passes
 * the mirrored file list.
 */

import path from 'node:path';

import { LIBRARY_LINK_PATH } from '../../config/library-route.js';
import type { LibrarySiteLinks } from '../../config/library-schema.js';

/** The route form of a mirror's `siteLinks` (#102). */
export type LibraryRouteLinks = Extract<LibrarySiteLinks, { resolve: unknown }>;

/** Escape `s` for use as a literal in a regular expression. */
const literal = (s: string): string =>
  s.replace(/[.*+?^${}()|[\]\\/]/g, '\\$&');

/**
 * One route segment: starts with a letter, digit or `_` (so never `.` or
 * `..`, and never a second `/`, so `//host` is not a route), then any of
 * those or `.`, `-`, `~`, `%`.
 */
const SEGMENT = '[A-Za-z0-9_][A-Za-z0-9._~%-]*';

/** The parts of `template` before and after `{path}` (validated to occur once). */
const around = (template: string): [string, string] => {
  const at = template.indexOf(LIBRARY_LINK_PATH);
  return [template.slice(0, at), template.slice(at + LIBRARY_LINK_PATH.length)];
};

/**
 * The global regex for Markdown links `](<pattern>[/][#anchor])`; group 1
 * is the route (`a/b/c`), group 2 the anchor (`''` when none).
 * Case-sensitive, as routes and the files they name are.
 */
export const routePattern = (pattern: string): RegExp => {
  const [before, after] = around(pattern);
  return new RegExp(
    `\\]\\(${literal(before)}(${SEGMENT}(?:\\/${SEGMENT})*)${literal(after)}\\/?((?:#[^)\\s]*)?)\\)`,
    'g',
  );
};

/** The first `resolve` candidate for `route` that is a mirrored file. */
export const resolveRoute = (
  route: string,
  resolve: readonly string[],
  files: ReadonlySet<string>,
): string | undefined =>
  resolve
    .map((t) => t.replace(LIBRARY_LINK_PATH, route))
    .find((candidate) => files.has(candidate));

/**
 * Rewrite the route links in `text`, the content of `fileRel`
 * (mirror-relative, `/`-separated), to relative links to the files they
 * resolve to among `files`, keeping any anchor. A route that resolves to
 * nothing is left unchanged; external URLs, relative links and in-page
 * anchors never match.
 */
export const rewriteRoutes = (
  text: string,
  fileRel: string,
  siteLinks: LibraryRouteLinks,
  files: ReadonlySet<string>,
  pattern: RegExp = routePattern(siteLinks.pattern),
): { text: string; rewritten: number } => {
  const fromDir = path.posix.dirname(fileRel);
  let rewritten = 0;
  const out = text.replace(pattern, (link, route: string, anchor: string) => {
    const target = resolveRoute(route, siteLinks.resolve, files);
    if (target === undefined) return link;
    rewritten++;
    return `](${path.posix.relative(fromDir, target)}${anchor})`;
  });
  return { text: out, rewritten };
};
