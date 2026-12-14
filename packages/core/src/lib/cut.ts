/**
 * @module cut
 *
 * Cut text to a maximum length for a one-line log or summary field, ending
 * with `…` when it was cut. Pure.
 */

/** Cut `text` at `max` characters, ending with `…` when cut. */
export const cut = (text: string, max: number): string =>
  text.length > max ? `${text.slice(0, max - 1)}…` : text;
