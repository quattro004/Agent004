import {
  REQUIRED_HEADERS,
  SITE_PATHS,
  checkEntryDocuments,
  checkRuntime,
  checkSecurity,
  checkSignedOutRuntime,
  summarize,
  type CheckResult,
} from '../../lib/delivery/verify.js';

const digest = `sha256:${'a'.repeat(64)}`;

describe('verify check 1: runtime status and image (R11)', () => {
  test('a READY runtime running the released digest passes', () => {
    expect(checkRuntime({ status: 'READY', imageDigest: digest }, digest)).toEqual({
      name: 'runtime',
      result: 'pass',
      mismatches: [],
    });
  });

  test('names each mismatch', () => {
    const result = checkRuntime(
      { status: 'UPDATING', imageDigest: `sha256:${'b'.repeat(64)}` },
      digest,
    );

    expect(result.result).toBe('fail');
    expect(result.mismatches).toEqual([
      'status is UPDATING, not READY',
      'image is not the released digest',
    ]);
  });

  test('an unknown image digest does not pass', () => {
    expect(checkRuntime({ status: 'READY', imageDigest: null }, digest).result).toBe('fail');
  });
});

describe('verify check 2: the site serves this release', () => {
  const entryAssets = ['index-abc123.js', 'index-def456.css'];
  const page = (path: string, html: string) => ({ path, status: 200, html });
  const good = SITE_PATHS.map((path) =>
    page(
      path,
      '<script src="/assets/index-abc123.js"></script><link href="/assets/index-def456.css">',
    ),
  );

  test('serves every route with the manifest entry assets', () => {
    expect(SITE_PATHS).toEqual(['/', '/privacy', '/auth/callback']);
    expect(checkEntryDocuments(good, entryAssets)).toEqual({
      name: 'site-entry-assets',
      result: 'pass',
      mismatches: [],
    });
  });

  test('names the route and the asset that is missing', () => {
    const stale = [
      good[0],
      page('/privacy', '<script src="/assets/index-old000.js"></script>'),
      good[2],
    ];
    const result = checkEntryDocuments(stale, entryAssets);

    expect(result.result).toBe('fail');
    expect(result.mismatches).toEqual([
      '/privacy does not reference index-abc123.js',
      '/privacy does not reference index-def456.css',
    ]);
  });

  test('a route that was not fetched or not 200 fails', () => {
    const result = checkEntryDocuments(
      [good[0], { path: '/privacy', status: 404, html: good[1].html }],
      entryAssets,
    );

    expect(result.mismatches).toEqual(['/privacy returned 404', '/auth/callback was not fetched']);
  });

  test('an empty manifest cannot prove anything', () => {
    expect(checkEntryDocuments(good, []).result).toBe('fail');
  });
});

describe('verify check 3: security headers and the HTTPS redirect', () => {
  const headers = {
    'content-security-policy': "default-src 'self'",
    'x-content-type-options': 'nosniff',
    'x-frame-options': 'DENY',
    'referrer-policy': 'strict-origin-when-cross-origin',
    'strict-transport-security': 'max-age=63072000',
  };
  const redirect = { status: 301, location: 'https://example.invalid/' };

  test('requires the five headers the stack sets', () => {
    expect([...REQUIRED_HEADERS].sort()).toEqual(Object.keys(headers).sort());
    expect(checkSecurity({ headers, redirect })).toEqual({
      name: 'security',
      result: 'pass',
      mismatches: [],
    });
  });

  test('header names are case-insensitive', () => {
    const upper = Object.fromEntries(Object.entries(headers).map(([k, v]) => [k.toUpperCase(), v]));

    expect(checkSecurity({ headers: upper, redirect }).result).toBe('pass');
  });

  test('names each missing header', () => {
    const { 'x-frame-options': _frame, 'strict-transport-security': _hsts, ...rest } = headers;

    expect(checkSecurity({ headers: rest, redirect }).mismatches).toEqual([
      'missing header x-frame-options',
      'missing header strict-transport-security',
    ]);
  });

  test.each([
    ['no redirect', { status: 200, location: null }],
    ['a redirect to http', { status: 301, location: 'http://example.invalid/' }],
    ['a redirect with no location', { status: 301, location: null }],
  ])('fails on %s', (_name, bad) => {
    expect(checkSecurity({ headers, redirect: bad }).mismatches).toEqual([
      'http does not redirect to https',
    ]);
  });
});

describe('verify check 4: a signed-out runtime request is refused', () => {
  test.each([401, 403])('status %i with a JSON body passes', (status) => {
    expect(
      checkSignedOutRuntime({
        status,
        contentType: 'application/json',
        body: '{"message":"denied"}',
      }),
    ).toEqual({ name: 'signed-out-runtime', result: 'pass', mismatches: [] });
  });

  test('a 2xx fails: an unauthenticated caller was served', () => {
    const result = checkSignedOutRuntime({
      status: 200,
      contentType: 'application/json',
      body: '{}',
    });

    expect(result.result).toBe('fail');
    expect(result.mismatches).toEqual(['status is 200, not an authorization error']);
  });

  test.each([401, 403])('an HTML body fails even with status %i', (status) => {
    const result = checkSignedOutRuntime({
      status,
      contentType: 'text/html',
      body: '<html></html>',
    });

    expect(result.result).toBe('fail');
    expect(result.mismatches).toEqual(['response is HTML, not an authorization error']);
  });

  test('an HTML body is caught even when the content type lies', () => {
    expect(
      checkSignedOutRuntime({
        status: 403,
        contentType: 'application/json',
        body: '  <!doctype html>',
      }).result,
    ).toBe('fail');
  });

  test.each([404, 500, 302])('status %i is not an authorization error', (status) => {
    expect(
      checkSignedOutRuntime({ status, contentType: 'application/json', body: '{}' }).result,
    ).toBe('fail');
  });
});

describe('summarize', () => {
  const pass: CheckResult = { name: 'a', result: 'pass', mismatches: [] };
  const fail: CheckResult = { name: 'b', result: 'fail', mismatches: ['x'] };

  test('passes only when every check passes', () => {
    expect(summarize([pass, pass])).toEqual({
      result: 'pass',
      checks: [
        { name: 'a', result: 'pass' },
        { name: 'a', result: 'pass' },
      ],
    });
  });

  test('one failure fails the release, and no mismatch text reaches the record', () => {
    expect(summarize([pass, fail])).toEqual({
      result: 'fail',
      checks: [
        { name: 'a', result: 'pass' },
        { name: 'b', result: 'fail' },
      ],
    });
  });

  test('no checks is not a pass', () => {
    expect(summarize([]).result).toBe('fail');
  });
});
