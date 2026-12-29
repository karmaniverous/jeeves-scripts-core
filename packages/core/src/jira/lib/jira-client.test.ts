import fs from 'node:fs';

import { afterEach, describe, expect, it } from 'vitest';

import { fakeFetch } from '../../lib/fake-fetch.test-helper.js';
import { jiraConnection, searchIssues } from './jira-client.js';
import { jiraTempDir, jiraTestDeps } from './jira-deps.test-helper.js';

let dir = '';
afterEach(() => {
  if (dir) fs.rmSync(dir, { recursive: true, force: true });
});

const connect = (fake: ReturnType<typeof fakeFetch>) => {
  dir = jiraTempDir();
  return jiraConnection(jiraTestDeps(dir, fake).settings, fake.fetch);
};

describe('searchIssues', () => {
  const issue = (n: number) => ({
    id: String(n),
    key: `A-${String(n)}`,
    fields: {},
  });

  it(
    'follows nextPageToken on /search/jql until the last page',
    {
      meta: {
        harm: 'silent-failure',
        catches: 'Only the first page of issues is read, and nothing says so.',
      },
    },
    async () => {
      const pages = [
        { issues: [issue(1), issue(2)], nextPageToken: 't1', isLast: false },
        { issues: [issue(3)], isLast: true },
      ];
      const fake = fakeFetch(() => ({ body: pages.shift() }));
      const keys: string[] = [];
      for await (const i of searchIssues(
        connect(fake),
        'project = A',
        '*all',
        2,
      ))
        keys.push(i.key);
      expect(keys).toEqual(['A-1', 'A-2', 'A-3']);
      expect(fake.calls.map((c) => c.url.pathname)).toEqual([
        '/rest/api/3/search/jql',
        '/rest/api/3/search/jql',
      ]);
      expect(
        fake.calls.map((c) => c.url.searchParams.get('nextPageToken')),
      ).toEqual([null, 't1']);
      const [first] = fake.calls;
      expect(first?.url.searchParams.get('jql')).toBe('project = A');
      expect(first?.url.searchParams.get('fields')).toBe('*all');
      expect(first?.url.searchParams.get('maxResults')).toBe('2');
      expect(first?.url.searchParams.has('startAt')).toBe(false);
    },
  );
});
