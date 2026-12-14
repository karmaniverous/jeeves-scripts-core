/**
 * envelopeText: keeps the message text as given, and refuses an envelope
 * the contract would refuse.
 */

import { filedEnvelope } from '@karmaniverous/jeeves-server-claude/contracts/fixtures';
import { describe, expect, it } from 'vitest';

import { envelopeText } from './envelope.js';

const { metadata } = filedEnvelope.valid.byKey;

describe('envelopeText', () => {
  it('wraps the message text unchanged', () => {
    expect(envelopeText(metadata, '{"a":"caf\\u00e9"}')).toBe(
      `{"v":1,"metadata":${JSON.stringify(metadata)},"message":{"a":"caf\\u00e9"}}`,
    );
  });

  it('throws on metadata the contract refuses', () => {
    expect(() =>
      envelopeText({ ...metadata, participant: '' }, '{}'),
    ).toThrow();
  });
});
