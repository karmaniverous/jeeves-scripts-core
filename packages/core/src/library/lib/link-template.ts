/**
 * @module library/lib/link-template
 *
 * Shared parts of the library mirror's `siteLinks` templates (spec 2.9,
 * #102): split a template around its one placeholder, escape literal text
 * for a regex, and build the Markdown-link regex both `siteLinks` forms
 * match (`](<prefix><capture><suffix>[/][#anchor])`). Pure.
 */

/** Escape `s` for use as a literal in a regular expression. */
export const literal = (s: string): string =>
  s.replace(/[.*+?^${}()|[\]\\/]/g, '\\$&');

/** The parts of `template` before and after `placeholder` (validated to occur once). */
export const around = (
  template: string,
  placeholder: string,
): [string, string] => {
  const at = template.indexOf(placeholder);
  return [template.slice(0, at), template.slice(at + placeholder.length)];
};

/**
 * The global regex for Markdown links `](<pattern>[/][#anchor])`, with
 * `placeholder` in `pattern` matched by `capture` (a regex source without
 * groups): group 1 is what the placeholder matched, group 2 the anchor
 * (`''` when none).
 */
export const markdownLinkPattern = (
  pattern: string,
  placeholder: string,
  capture: string,
  flags: string,
): RegExp => {
  const [before, after] = around(pattern, placeholder);
  return new RegExp(
    `\\]\\(${literal(before)}(${capture})${literal(after)}\\/?((?:#[^)\\s]*)?)\\)`,
    flags,
  );
};
