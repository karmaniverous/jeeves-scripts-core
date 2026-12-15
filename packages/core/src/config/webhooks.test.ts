/**
 * The `webhooks` block: defaults for unmatched-payload retention and
 * noise, configured values kept (an empty noise list included), each
 * drain's settings under the state directory, and validation that fails
 * `config check` (Decision 76).
 */

import path from 'node:path';

import { describe, expect, it } from 'vitest';

import { configCheck } from './check.js';
import { useConfigFile } from './config-file.test-helper.js';
import { configSchema } from './schema.js';
import {
  deriveUnmatched,
  deriveWebhooks,
  unmatchedFor,
  webhooks,
  WEBHOOKS_DEFAULTS,
} from './webhooks.js';

const base = path.resolve('/base');
const config = (extra: object) =>
  configSchema.parse({ instance: { name: 'acme', baseDir: base }, ...extra });

describe('deriveWebhooks', () => {
  it('resolves every default with no block', () => {
    expect(deriveWebhooks(config({}))).toEqual({
      unmatched: {
        retentionDays: 14,
        maxCount: 5000,
        noiseEvents: {
          jira: ['issue_property_set', 'issue_property_deleted'],
          linear: [],
        },
      },
    });
  });

  it('keeps configured values, an empty noise list included', () => {
    const unmatched = {
      retentionDays: 3,
      maxCount: 10,
      noiseEvents: { jira: [], linear: ['AuditEntry'] },
    };
    expect(deriveWebhooks(config({ webhooks: { unmatched } }))).toEqual({
      unmatched,
    });
  });

  it('never hands out the defaults themselves', () => {
    deriveWebhooks(config({})).unmatched.noiseEvents.jira.push('x');
    expect(WEBHOOKS_DEFAULTS.unmatched.noiseEvents.jira).not.toContain('x');
  });
});

describe('deriveUnmatched', () => {
  it("puts each drain's payloads under the state directory", () => {
    expect(deriveUnmatched(config({}), 'jira')).toEqual({
      dir: path.join(base, 'state', 'webhooks', 'jira'),
      retentionDays: 14,
      maxCount: 5000,
      noiseEvents: ['issue_property_set', 'issue_property_deleted'],
    });
    const custom = path.join(base, 'elsewhere');
    expect(
      deriveUnmatched(config({ paths: { stateDir: custom } }), 'linear').dir,
    ).toBe(path.join(custom, 'webhooks', 'linear'));
  });
});

describe('webhooks, unmatchedFor and config check', () => {
  const write = useConfigFile();

  it('reads the loaded config', () => {
    write({ webhooks: { unmatched: { maxCount: 7 } } });
    expect(webhooks().unmatched.maxCount).toBe(7);
    expect(unmatchedFor('linear').maxCount).toBe(7);
  });

  it.each([
    [{ retentionDays: 0 }, 'retentionDays'],
    [{ maxCount: 1.5 }, 'maxCount'],
    [{ noiseEvents: { jira: [' '] } }, 'noiseEvents'],
  ])('fails config check on %j', (unmatched, field) => {
    const result = configCheck(write({ webhooks: { unmatched } }));
    expect(result.ok).toBe(false);
    expect(result.errors.join('\n')).toContain(field);
  });
});
