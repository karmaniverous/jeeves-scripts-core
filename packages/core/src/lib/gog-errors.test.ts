import { describe, expect, it } from 'vitest';

import {
  compactGogError,
  gogFailureLine,
  isTransientGogError,
} from './gog-errors.js';

/** A `run()` failure: `<cmd> <args…> failed (exit <n>): <output>`. */
const failed = (output: string, exit = 1, args = 'drive ls --max 500') =>
  new Error(
    `/usr/local/bin/gog ${args} failed (exit ${String(exit)}): ${output}`,
  );

/** A spawn error with a `code`. */
const spawnError = (code: string) =>
  Object.assign(new Error(`spawnSync gog ${code}`), { code });

describe('isTransientGogError', () => {
  it.each<[string, unknown, boolean]>([
    // 1. Auth and config: never retried.
    [
      'invalid_grant inside a 400',
      failed(
        'oauth2: cannot fetch token: 400 Bad Request\nResponse: {"error":"invalid_grant"}',
      ),
      false,
    ],
    ['unauthorized_client', failed('oauth2: "unauthorized_client"'), false],
    ['expired or revoked', failed('Token has been expired or revoked.'), false],
    [
      'a timeout that says run gog auth add',
      failed("context deadline exceeded; run 'gog auth add'"),
      false,
    ],
    [
      'missing client credentials',
      failed('OAuth client credentials missing'),
      false,
    ],
    ['Error 401', failed('googleapi: Error 401: Invalid Credentials'), false],
    ['401 Unauthorized', failed('401 Unauthorized'), false],
    ['exit 2 (usage)', failed('bad flag', 2), false],
    ['exit 4 (auth required)', failed('auth needed', 4), false],
    ['exit 10 (config)', failed('Error 500: whatever', 10), false],
    ['a missing binary (ENOENT)', spawnError('ENOENT'), false],
    // 2. Rate limits: retried, even inside a 403.
    [
      'a 403 user rate limit',
      failed(
        'googleapi: Error 403: User Rate Limit Exceeded, userRateLimitExceeded',
      ),
      true,
    ],
    [
      'rateLimitExceeded',
      failed('googleapi: Error 403: rateLimitExceeded'),
      true,
    ],
    ['Error 429', failed('googleapi: Error 429: Too many requests'), true],
    ['429 Too Many Requests', failed('429 Too Many Requests'), true],
    ['exit 7 (rate limited)', failed('slow down', 7), true],
    ['bare too many requests', failed('too many requests'), true],
    // 3. Other client errors: never retried.
    [
      'insufficientPermissions',
      failed(
        'googleapi: Error 403: The user does not have sufficient permissions, insufficientPermissions',
      ),
      false,
    ],
    [
      'dailyLimitExceeded',
      failed('googleapi: Error 403: dailyLimitExceeded'),
      false,
    ],
    ['quotaExceeded', failed('quotaExceeded'), false],
    ['Error 404', failed('googleapi: Error 404: File not found: 1AbC'), false],
    [
      '400 Bad Request (before a timeout)',
      failed('400 Bad Request: request timed out'),
      false,
    ],
    [
      '403 Forbidden (before a timeout)',
      failed('403 Forbidden: request timed out'),
      false,
    ],
    [
      '404 Not Found (before a timeout)',
      failed('404 Not Found: request timed out'),
      false,
    ],
    [
      '409 Conflict (before a timeout)',
      failed('409 Conflict: request timed out'),
      false,
    ],
    [
      '410 Gone (before a timeout)',
      failed('410 Gone: request timed out'),
      false,
    ],
    [
      '412 Precondition Failed (before a timeout)',
      failed('412 Precondition Failed: request timed out'),
      false,
    ],
    ['exit 5 (not found)', failed('nothing', 5), false],
    ['exit 6 (permission denied)', failed('denied', 6), false],
    // 4. Timeouts.
    [
      'context deadline exceeded',
      failed('Get "https://www.googleapis.com/…": context deadline exceeded'),
      true,
    ],
    ['timed out', failed('request timed out'), true],
    ['a bare timeout', failed('timeout'), true],
    [
      'TLS handshake timeout (a step-4 timeout)',
      failed('net/http: TLS handshake timeout'),
      true,
    ],
    ['a spawn timeout (ETIMEDOUT)', spawnError('ETIMEDOUT'), true],
    [
      '408 is not a client error',
      failed('googleapi: Error 408: timeout'),
      true,
    ],
    // 5. Server errors.
    [
      'the token endpoint 500 (#98)',
      failed('oauth2: cannot fetch token: 500 Internal Server Error'),
      true,
    ],
    ['Error 503', failed('googleapi: Error 503: Service Unavailable'), true],
    ['502 Bad Gateway', failed('502 Bad Gateway'), true],
    ['backendError', failed('googleapi: backendError'), true],
    ['internal_failure', failed('internal_failure'), true],
    ['internalError', failed('googleapi: Error: internalError'), true],
    ['exit 8 (retryable)', failed('try again', 8), true],
    // 6. Connection errors.
    [
      'Go connection reset',
      failed('read tcp 10.0.0.1:443: read: connection reset by peer'),
      true,
    ],
    [
      'Go no such host',
      failed('dial tcp: lookup oauth2.googleapis.com: no such host'),
      true,
    ],
    ['Node ECONNRESET', failed('ECONNRESET'), true],
    ['unexpected EOF', failed('unexpected EOF'), true],
    ['socket hang up', failed('socket hang up'), true],
    ['server misbehaving', failed('lookup x: server misbehaving'), true],
    ['EAI_AGAIN', failed('getaddrinfo EAI_AGAIN oauth2.googleapis.com'), true],
    ['ENOTFOUND', failed('getaddrinfo ENOTFOUND oauth2.googleapis.com'), true],
    ['ETIMEDOUT in the output', failed('connect ETIMEDOUT 1.2.3.4:443'), true],
    // 7. Anything else, and arguments never count.
    ['an unknown error', failed('something odd'), false],
    [
      '500 and timeout in the arguments, 404 in the output',
      failed(
        'googleapi: Error 404: not found',
        1,
        'drive ls --max 500 --query timeout',
      ),
      false,
    ],
    [
      'a non-Error value',
      'oauth2: cannot fetch token: 500 Internal Server Error',
      true,
    ],
    ['a non-Error non-transient value', 42, false],
  ])('%s → %s', (_name, err, transient) => {
    expect(isTransientGogError(err)).toBe(transient);
  });
});

describe('gogFailureLine', () => {
  it('names the subcommand, exit and first output line, cut at max', () => {
    expect(
      gogFailureLine(['--json', 'drive', 'ls', '1AbC'], failed('a\nb', 3), 1),
    ).toBe('drive ls (exit 3): a');
    expect(gogFailureLine(['docs', 'export'], spawnError('ETIMEDOUT'))).toBe(
      'docs export (exit ETIMEDOUT): spawnSync gog ETIMEDOUT',
    );
    expect(gogFailureLine(['x'], 'plain')).toBe('x (exit error): plain');
  });

  it('skips flag values before the subcommand (buildGogArgs shape)', () => {
    expect(
      gogFailureLine(
        [
          '--readonly',
          '--no-input',
          '--account',
          'a@x.com',
          'drive',
          'raw',
          'ID',
        ],
        failed('boom', 1),
      ),
    ).toBe('drive raw (exit 1): boom');
    expect(
      gogFailureLine(['--account=a@x.com', 'gmail', 'send'], failed('x')),
    ).toBe('gmail send (exit 1): x');
  });
});

describe('compactGogError', () => {
  it('rewrites a failed gog command, keeping the context before it', () => {
    expect(
      compactGogError(
        'list drive names as casey@example.com: Error: /opt/bin/gog drive drives --json --account=casey@example.com failed (exit 10): OAuth client credentials missing\nmore',
      ),
    ).toBe(
      'list drive names as casey@example.com: gog drive drives (exit 10): OAuth client credentials missing',
    );
  });

  it('compacts a failure without the Error prefix, and one killed by a signal (exit null)', () => {
    expect(
      compactGogError(
        'list member drives: /opt/gog drive drives failed (exit null): ',
      ),
    ).toBe('list member drives: gog drive drives (exit null): ');
    expect(
      isTransientGogError(new Error('gog docs export failed (exit null): ')),
    ).toBe(false);
  });

  it('names the subcommand after flag values', () => {
    expect(
      compactGogError(
        'export 1AbC: Error: /opt/gog --readonly --no-input --account a@x.com drive export 1AbC failed (exit 8): busy',
      ),
    ).toBe('export 1AbC: gog drive export (exit 8): busy');
  });

  it('leaves other text alone', () => {
    expect(compactGogError('resolve share 1AbC: not shared')).toBe(
      'resolve share 1AbC: not shared',
    );
  });
});
