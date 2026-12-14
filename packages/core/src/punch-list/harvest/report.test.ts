import { describe, expect, it } from 'vitest';

import { reportItem } from '../punch-list.test-helper.js';
import { isValidSource, parseReport } from './report.js';

describe('parseReport', () => {
  it('reads JSON inside prose or a fence', () => {
    const r = parseReport(
      'Here:\n```json\n{"items":[],"summary":"quiet day"}\n```',
    );
    expect(r).toEqual({ items: [], summary: 'quiet day' });
  });

  it('rejects no JSON, bad JSON and an item citing no source', () => {
    expect(() => parseReport('nothing')).toThrow(/no JSON/);
    expect(() => parseReport('{oops}')).toThrow(/not valid JSON/);
    expect(() =>
      parseReport(
        JSON.stringify({
          items: [{ ...reportItem(), sources: [] }],
          summary: '',
        }),
      ),
    ).toThrow('Too small: expected array to have >=1 items');
  });

  it('requires a requester on requested items', () => {
    const reply = (over: object): string =>
      JSON.stringify({
        items: [{ ...reportItem(), kind: 'requested', ...over }],
        summary: '',
      });
    expect(() => parseReport(reply({}))).toThrow(/requester/);
    expect(parseReport(reply({ requester: 'Ana' })).items[0]?.requester).toBe(
      'Ana',
    );
  });

  it('turns the failure sentinel into an error carrying the reason', () => {
    expect(() =>
      parseReport(
        'HARVEST_FAILED: watcher_search embedding_unavailable {"x":1}',
      ),
    ).toThrow(
      'harvest worker failed: watcher_search embedding_unavailable {"x":1}',
    );
  });

  it('drops an unusable source and an item left with none, logging both, and keeps the rest (#96)', () => {
    const lines: string[] = [];
    const r = parseReport(
      JSON.stringify({
        items: [
          reportItem({
            title: 'Keep me',
            sources: ['relative/path', 'watcher:/base/My Docs/a b.md'],
          }),
          reportItem({ title: 'Drop me', sources: ['session:agent:main:x'] }),
        ],
        summary: 's',
      }),
      (l) => lines.push(l),
    );
    expect(r.items.map((i) => [i.title, i.sources])).toEqual([
      ['Keep me', ['watcher:/base/My Docs/a b.md']],
    ]);
    expect(lines).toEqual([
      'skipped source "relative/path": not an absolute path or a telemetry reference',
      'skipped source "session:agent:main:x": not an absolute path or a telemetry reference',
      'skipped item "Drop me": no valid source remained',
    ]);
  });

  it('drops bad sources silently when no log is given', () => {
    const r = parseReport(
      JSON.stringify({
        items: [reportItem({ sources: ['nope'] })],
        summary: '',
      }),
    );
    expect(r.items).toEqual([]);
  });

  it('treats an empty requester on an inferred item as none', () => {
    const reply = JSON.stringify({
      items: [{ ...reportItem(), requester: '' }],
      summary: '',
    });
    expect(parseReport(reply).items[0]?.requester).toBeUndefined();
  });
});

describe('isValidSource', () => {
  it.each([
    ['watcher:/base/My Docs/notes.md', true],
    ['meta:D:/Jeeves Data/x/meta.json', true],
    ['watcher:\\\\server\\share\\a b.md', true],
    ['meta:/base/a', true],
    ['runner:email-poll#42', true],
    ['runner:email poll#42', false],
    ['watcher:relative/path', false],
    ['meta:relative dir/x', false],
    ['watcher:', false],
    ['session:agent:main:x', false],
    ['/base/content/a b.md', true],
    ['D:/data/a.md', true],
    ['relative/path', false],
  ])('%s -> %s', (source, ok) => {
    expect(isValidSource(source)).toBe(ok);
  });
});
