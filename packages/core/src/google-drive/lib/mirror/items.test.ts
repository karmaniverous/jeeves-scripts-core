import { describe, expect, it } from 'vitest';

import { FOLDER_MIME } from '../types.js';
import {
  exportFormat,
  isAtOrUnder,
  isFolder,
  isSkipped,
  itemSegment,
  joinPath,
} from './items.js';

const DOC = 'application/vnd.google-apps.document';

describe('items', () => {
  it.each<[string, string, string | undefined]>([
    ['Plan', DOC, 'Plan.pdf'],
    ['Plan.PDF', DOC, 'Plan.PDF'],
    ['Budget', 'application/vnd.google-apps.spreadsheet', 'Budget.xlsx'],
    ['Deck', 'application/vnd.google-apps.presentation', 'Deck.pptx'],
    ['Sketch', 'application/vnd.google-apps.drawing', 'Sketch.png'],
    ['a.bin', 'application/octet-stream', 'a.bin'],
    ['a/b', 'text/plain', 'a_b'],
    ['..', FOLDER_MIME, undefined],
  ])('itemSegment(%j, %s) → %j', (name, mime, out) => {
    expect(itemSegment(name, mime)).toBe(out);
  });

  it('knows folders, skipped types and export formats', () => {
    expect(isFolder(FOLDER_MIME)).toBe(true);
    expect(isFolder(DOC)).toBe(false);
    expect(isSkipped('application/vnd.google-apps.shortcut')).toBe(true);
    expect(isSkipped(DOC)).toBe(false);
    expect(exportFormat(DOC)).toBe('pdf');
    expect(exportFormat('text/plain')).toBeUndefined();
  });

  it('joins paths and compares prefixes case-insensitively', () => {
    expect(joinPath('', 'a')).toBe('a');
    expect(joinPath('a', 'b')).toBe('a/b');
    expect(isAtOrUnder('A/b/c', 'a/B')).toBe(true);
    expect(isAtOrUnder('a/b', 'a/b')).toBe(true);
    expect(isAtOrUnder('a/bc', 'a/b')).toBe(false);
  });
});
