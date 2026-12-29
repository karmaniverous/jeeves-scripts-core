import { afterEach, describe, expect, it, vi } from 'vitest';
import { z } from 'zod';

import {
  type LinearConfig,
  linearQuery,
  paginateIssues,
} from './linear-client.js';

const config: LinearConfig = {
  apiKey: 'lin_key',
  apiUrl: 'https://linear.test/graphql',
};

/** Stub fetch with a sequence of JSON (or raw text) responses. */
const stubFetch = (...responses: { status?: number; body: unknown }[]) => {
  const fetchMock = vi.fn<typeof fetch>();
  for (const { status = 200, body } of responses)
    fetchMock.mockResolvedValueOnce(
      new Response(typeof body === 'string' ? body : JSON.stringify(body), {
        status,
      }),
    );
  vi.stubGlobal('fetch', fetchMock);
  return fetchMock;
};

/** The parsed JSON body of one fetch call. */
const bodyOf = (fetchMock: ReturnType<typeof stubFetch>, i: number) =>
  JSON.parse(z.string().parse(fetchMock.mock.calls[i]?.[1]?.body)) as {
    query: string;
    variables: Record<string, unknown>;
  };

const collect = async <T>(gen: AsyncGenerator<T>): Promise<T[]> => {
  const out: T[] = [];
  for await (const x of gen) out.push(x);
  return out;
};

afterEach(() => {
  vi.unstubAllGlobals();
});

describe('linearQuery', () => {
  it(
    'throws on GraphQL errors, joining the messages',
    {
      meta: {
        harm: 'silent-failure',
        catches: 'Linear refuses a query, and the answer counts as empty.',
      },
    },
    async () => {
      stubFetch({ body: { errors: [{ message: 'a' }, { message: 'b' }] } });
      await expect(linearQuery(config, 'q')).rejects.toThrow(
        'Linear GraphQL errors: a; b',
      );
    },
  );
});

describe('paginateIssues', () => {
  it(
    'follows endCursor until hasNextPage is false, passing filters',
    {
      meta: {
        harm: 'silent-failure',
        catches: 'Only the first page of issues is read, and nothing says so.',
      },
    },
    async () => {
      const fetchMock = stubFetch(
        {
          body: {
            data: {
              issues: {
                nodes: [{ id: 'i1' }, { id: 'i2' }],
                pageInfo: { hasNextPage: true, endCursor: 'c1' },
              },
            },
          },
        },
        {
          body: {
            data: {
              issues: {
                nodes: [{ id: 'i3' }],
                pageInfo: { hasNextPage: false, endCursor: 'c2' },
              },
            },
          },
        },
      );
      const issues = await collect(
        paginateIssues(config, 'CRE', '2026-01-01T00:00:00Z'),
      );
      expect(issues.map((i) => i.id)).toEqual(['i1', 'i2', 'i3']);
      expect(bodyOf(fetchMock, 0).variables).toEqual({
        cursor: null,
        teamKey: 'CRE',
        updatedAfter: '2026-01-01T00:00:00Z',
      });
      expect(bodyOf(fetchMock, 1).variables.cursor).toBe('c1');
      expect(bodyOf(fetchMock, 0).query).toContain(
        'filter: { team: { key: { eq: $teamKey } }, updatedAt: { gte: $updatedAfter } }',
      );
    },
  );
});
