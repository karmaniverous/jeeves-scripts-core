/**
 * The route block and watcher rule `guides/claude.md` ships: the routes
 * match the contract's event types and route names, and the rule's
 * templates (Handlebars, with the watcher's `eq` and `json` helpers) tell
 * each speaker apart and render the contract's filed envelopes.
 */

import fs from 'node:fs';
import { isDeepStrictEqual } from 'node:util';

import {
  DRAIN_ROUTES,
  RECORD_TYPE,
  TRANSCRIPT_TYPE,
} from '@karmaniverous/jeeves-server-claude/contracts';
import { filedEnvelope } from '@karmaniverous/jeeves-server-claude/contracts/fixtures';
import Handlebars from 'handlebars';
import { describe, expect, it } from 'vitest';

const guide = fs.readFileSync(
  new URL('../../guides/claude.md', import.meta.url),
  'utf8',
);

/** The first fenced block of `lang` after `heading`. */
const block = (heading: string, lang: string): string => {
  const from = guide.indexOf(`\n## ${heading}\n`);
  const open = guide.indexOf(`\n\`\`\`${lang}\n`, from) + lang.length + 5;
  return guide.slice(open, guide.indexOf('\n```', open));
};

interface Rule {
  name: string;
  match: unknown;
  schema: { properties: Record<string, { set: string }> }[];
  template: string;
}
const rule = JSON.parse(block('Watcher rule', 'json')) as Rule;
const props = rule.schema[0]!.properties;

const hbs = Handlebars.create();
hbs.registerHelper('eq', (a: unknown, b: unknown) => isDeepStrictEqual(a, b));
hbs.registerHelper(
  'json',
  (v: unknown) => new hbs.SafeString(JSON.stringify(v, null, 2)),
);
/** A `set` value, compiled as the watcher does (`noEscape`). */
const render = (template: string, context: object): string =>
  hbs.compile(template, { noEscape: true })(context);

/** The fields a rule sets for an envelope. */
const fields = (json: object): Record<string, string> =>
  Object.fromEntries(
    Object.entries(props).map(([k, p]) => [k, render(p.set, { json })]),
  );

const envelope = (message: object) => ({
  ...filedEnvelope.valid.byKey,
  message,
});
const user = (content: unknown, extra: object = {}) =>
  envelope({ type: 'user', message: { role: 'user', content }, ...extra });

describe('guides/claude.md', () => {
  it('routes the contract types to the contract route names, for insiders', () => {
    const routes = JSON.parse(`{${block('Event routes', 'jsonc')}}`) as Record<
      string,
      {
        schema: { properties: { type: { const: string } } };
        insiders: boolean;
        timeoutMs: number;
      }
    >;
    expect(Object.keys(routes)).toEqual([
      DRAIN_ROUTES.transcript,
      DRAIN_ROUTES.record,
    ]);
    expect(routes[DRAIN_ROUTES.transcript]?.schema.properties.type.const).toBe(
      TRANSCRIPT_TYPE,
    );
    expect(routes[DRAIN_ROUTES.record]?.schema.properties.type.const).toBe(
      RECORD_TYPE,
    );
    expect(
      Object.values(routes).every((r) => r.insiders && r.timeoutMs === 60000),
    ).toBe(true);
  });

  it('prefixes every facet with claude_', () => {
    expect(rule.name).toBe('claude-transcript');
    expect(Object.keys(props)).toEqual([
      'claude_speaker',
      'claude_participant',
      'claude_project',
      'claude_thread',
    ]);
  });

  it.each([
    ['human', filedEnvelope.valid.byKey],
    ['claude', envelope({ type: 'assistant', message: { content: [] } })],
    ['claude', filedEnvelope.valid.record],
    ['tool', user([{ type: 'tool_result', content: 'ok' }])],
    ['agent', user('hi', { origin: { kind: 'peer' } })],
    ['system', user('done', { origin: { kind: 'task-notification' } })],
    ['system', envelope({ type: 'system', content: 'compacted' })],
    ['system', user('reminder', { isMeta: true })],
    ['system', user('[Request interrupted by user]')],
    [
      'system',
      user([
        { type: 'text', text: '[Request interrupted by user for tool use]' },
      ]),
    ],
    ['unknown', user('x', { origin: { kind: 'new-kind' } })],
    ['unknown', envelope({ unparsed: 'not json' })],
  ])('speaker %s', (speaker, json) => {
    expect(fields(json).claude_speaker).toBe(speaker);
  });

  it('sets participant, project and thread from the envelope', () => {
    expect(fields(filedEnvelope.valid.byEmail)).toMatchObject({
      claude_participant: filedEnvelope.valid.byEmail.metadata.participant,
      claude_project: '/home/user/jeeves-server',
      claude_thread: filedEnvelope.valid.byEmail.metadata.thread,
    });
    expect(fields(filedEnvelope.valid.record).claude_project).toBe(
      'jeeves-server',
    );
  });

  /** The rule's template, compiled as the watcher does (HTML-escaping). */
  const show = (json: { metadata: object; message: object }) =>
    hbs.compile(rule.template)({ ...json, json, ...fields(json) });

  it('renders free text as written, not HTML-escaped', () => {
    const code = `if (a < b && c => 'x') "y"`;
    const reply = show(
      envelope({
        type: 'assistant',
        message: {
          content: [
            { type: 'thinking', thinking: code },
            { type: 'text', text: code },
            { type: 'tool_use', name: '<n>', input: { q: code } },
          ],
        },
      }),
    );
    expect(reply).toContain(
      `_Reasoning:_ ${code}\n${code}\n_Tool call:_ \`<n>\``,
    );
    expect(reply).toContain(`"q": ${JSON.stringify(code)}`);
    for (const json of [
      {
        ...user(code, { timestamp: code }),
        metadata: { ...filedEnvelope.valid.byKey.metadata, participant: code },
      },
      user([{ type: 'tool_result', content: code }]),
      user([{ type: 'tool_result', content: [{ type: 'text', text: code }] }]),
      envelope({ unparsed: code }),
      envelope({ type: 'system', content: code }),
      {
        ...filedEnvelope.valid.record,
        metadata: { ...filedEnvelope.valid.record.metadata, participant: code },
        message: {
          ...filedEnvelope.valid.record.message,
          title: code,
          project: code,
          decided: [code],
          rejected: [code],
          checked: [code],
          body: code,
        },
      },
    ])
      expect(show(json)).not.toMatch(/&(?:lt|gt|amp|quot|#x27|#x3D|#x60);/);
  });

  it('renders a human message, a reply with a tool call, and a tool result', () => {
    expect(show(filedEnvelope.valid.byKey)).toContain(
      '**human** · ann@example.com · 2026-12-14T05:29:59.001Z\n\nWhere is the 3.20.0 spec?',
    );
    const reply = show(
      envelope({
        type: 'assistant',
        timestamp: 't',
        message: {
          content: [
            { type: 'thinking', thinking: 'look it up' },
            { type: 'text', text: 'Here.' },
            {
              type: 'tool_use',
              name: 'server_search',
              input: { query: 'spec' },
            },
            { type: 'image' },
          ],
        },
      }),
    );
    expect(reply).toContain(
      '_Reasoning:_ look it up\nHere.\n_Tool call:_ `server_search` {\n  "query": "spec"\n}\n_[image]_',
    );
    expect(
      show(
        user([
          { type: 'tool_result', content: [{ type: 'text', text: 'found' }] },
        ]),
      ),
    ).toContain('_Tool result:_ found');
    expect(show(user([{ type: 'tool_result', content: 'plain' }]))).toContain(
      '_Tool result:_ plain',
    );
    expect(show(envelope({ unparsed: 'not json {' }))).toContain('**unknown**');
  });

  it('renders a system record from its own content', () => {
    expect(
      show(
        envelope({
          type: 'system',
          subtype: 'compact_boundary',
          content: 'Conversation compacted',
          timestamp: 't',
        }),
      ),
    ).toContain('**system** · ann@example.com · t\n\nConversation compacted\n');
  });

  it("renders a record as Claude's summary", () => {
    const text = show(filedEnvelope.valid.record);
    expect(text).toContain(
      "**Claude's summary**: jeeves-server 3.20.0 review settled",
    );
    expect(text).toContain(
      '**Decided:**\n- Insider-route retries wait in a retry file',
    );
    expect(text).toContain('## Why');
  });
});
