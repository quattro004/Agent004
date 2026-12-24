import {
  REQUIRED_HEADERS,
  SITE_PATHS,
  checkEntryDocuments,
  checkReleaseMarker,
  checkRuntime,
  checkSecurity,
  checkSignedOutRuntime,
  signedOutRuntimeUrl,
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

describe('verify check 2b: the site serves the approved build (PR #125 review, finding 17)', () => {
  const expected = 'e'.repeat(64);
  const served = (site: string) => ({ status: 200, body: JSON.stringify({ site }) });

  test('the marker the record holds passes', () => {
    expect(checkReleaseMarker(served(expected), expected)).toEqual({
      name: 'site-release-marker',
      result: 'pass',
      mismatches: [],
    });
  });

  test('a stale site fails even when its entry assets match', () => {
    const entryAssets = ['index-abc123.js'];
    const pages = SITE_PATHS.map((path) => ({
      path,
      status: 200,
      html: '<script src="/assets/index-abc123.js"></script>',
    }));

    expect(checkEntryDocuments(pages, entryAssets).result).toBe('pass');
    expect(checkReleaseMarker(served('f'.repeat(64)), expected)).toEqual({
      name: 'site-release-marker',
      result: 'fail',
      mismatches: ["the site's release marker is not this release's"],
    });
  });

  test.each([
    ['a missing marker', { status: 404, body: '<html>' }, 'release.json returned 404'],
    ['a body that is not JSON', { status: 200, body: '<html>' }, 'release.json is not valid JSON'],
    ['a marker with no site', { status: 200, body: '{}' }, 'release.json has no site marker'],
  ])('%s fails', (_name, response, mismatch) => {
    expect(checkReleaseMarker(response, expected).mismatches).toEqual([mismatch]);
  });

  test('a record with no marker cannot prove anything', () => {
    expect(checkReleaseMarker(served(expected), '').result).toBe('fail');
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

  // PR #125 review, fourth batch, finding 3: a header that is present but switched off must
  // not let a regression become known-good.
  test.each([
    [
      'an empty policy',
      'content-security-policy',
      '',
      'content-security-policy has no default-src',
    ],
    [
      'a policy with no default-src',
      'content-security-policy',
      "img-src 'self'",
      'content-security-policy has no default-src',
    ],
    [
      'a sniffing opt-out of nosniff',
      'x-content-type-options',
      'sniff',
      'x-content-type-options is not nosniff',
    ],
    [
      'an ALLOWALL frame option',
      'x-frame-options',
      'ALLOWALL',
      'x-frame-options is not DENY or SAMEORIGIN',
    ],
    [
      'a leaking referrer policy',
      'referrer-policy',
      'unsafe-url',
      'referrer-policy is not a strict value',
    ],
    [
      'a wildcard source in any directive',
      'content-security-policy',
      "default-src 'self'; img-src *",
      'content-security-policy allows a wildcard source',
    ],
    [
      'a script wildcard that overrides default-src',
      'content-security-policy',
      "default-src 'self'; script-src * 'unsafe-inline'",
      'content-security-policy allows a wildcard source',
    ],
    [
      'unsafe inline scripts',
      'content-security-policy',
      "default-src 'self'; script-src 'self' 'unsafe-inline'",
      'content-security-policy allows unsafe script sources',
    ],
    [
      'unsafe eval in scripts',
      'content-security-policy',
      "default-src 'self'; script-src 'self' 'unsafe-eval'",
      'content-security-policy allows unsafe script sources',
    ],
    [
      'a script host beyond self',
      'content-security-policy',
      "default-src 'self'; script-src 'self' https://cdn.example.invalid",
      "content-security-policy does not limit scripts to 'self'",
    ],
    [
      'a zero HSTS age',
      'strict-transport-security',
      'max-age=0',
      'strict-transport-security has no max-age',
    ],
    [
      'a missing HSTS age',
      'strict-transport-security',
      'includeSubDomains',
      'strict-transport-security has no max-age',
    ],
  ])('fails on %s', (_name, header, value, mismatch) => {
    expect(
      checkSecurity({ headers: { ...headers, [header]: value }, redirect }).mismatches,
    ).toEqual([mismatch]);
  });

  test.each([
    ['x-frame-options', 'sameorigin'],
    ['referrer-policy', 'no-referrer'],
    ['referrer-policy', 'same-origin'],
    ['referrer-policy', 'strict-origin'],
    ['x-content-type-options', 'NOSNIFF'],
    ['strict-transport-security', 'max-age=31536000; includeSubDomains'],
  ])('still passes %s: %s', (header, value) => {
    expect(checkSecurity({ headers: { ...headers, [header]: value }, redirect }).result).toBe(
      'pass',
    );
  });

  test('passes the policy the frontend stack sets', () => {
    const stackPolicy = [
      "default-src 'self'",
      "script-src 'self'",
      "style-src 'self' 'unsafe-inline'",
      "connect-src 'self' https://auth.example.invalid",
      "media-src 'self' blob:",
      "img-src 'self' data:",
      "form-action 'self'",
      "base-uri 'self'",
      "frame-ancestors 'none'",
    ].join('; ');

    expect(
      checkSecurity({ headers: { ...headers, 'content-security-policy': stackPolicy }, redirect })
        .result,
    ).toBe('pass');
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

describe('the signed-out probe goes through the site (PR #125 review, finding 13)', () => {
  const arn = 'arn:aws:bedrock-agentcore:us-west-2:123456789012:runtime/max_height-AbC123';

  test('it takes the /runtimes route the browser takes, with the ARN as one encoded segment', () => {
    expect(signedOutRuntimeUrl('https://max.example.com', arn)).toBe(
      'https://max.example.com/runtimes/arn%3Aaws%3Abedrock-agentcore%3Aus-west-2%3A123456789012%3Aruntime%2Fmax_height-AbC123/invocations?qualifier=DEFAULT',
    );
  });

  test('a trailing slash on the site URL does not double the separator', () => {
    expect(signedOutRuntimeUrl('https://max.example.com/', arn)).toBe(
      signedOutRuntimeUrl('https://max.example.com', arn),
    );
  });

  test.each(['', 'http://max.example.com', 'max.example.com'])(
    'a site URL of %j is refused rather than probed',
    (site) => {
      expect(() => signedOutRuntimeUrl(site, arn)).toThrow('https');
    },
  );

  test('an empty runtime ARN is refused rather than probed', () => {
    expect(() => signedOutRuntimeUrl('https://max.example.com', '')).toThrow('runtime ARN');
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
