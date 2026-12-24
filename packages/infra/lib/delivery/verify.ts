/**
 * Post-release verification as pure comparisons (research R11 checks 1-4;
 * check 5 is the deployed Playwright smoke test). The CLI fetches; these only
 * judge, and name every mismatch.
 */

export interface CheckResult {
  name: string;
  result: 'pass' | 'fail';
  mismatches: string[];
}

function check(name: string, mismatches: string[]): CheckResult {
  return { name, result: mismatches.length === 0 ? 'pass' : 'fail', mismatches };
}

/** Check 1: the runtime is READY and runs the image this release deployed. */
export function checkRuntime(
  runtime: { status: string; imageDigest: string | null },
  releasedDigest: string,
): CheckResult {
  const mismatches: string[] = [];
  if (runtime.status !== 'READY') mismatches.push(`status is ${runtime.status}, not READY`);
  if (runtime.imageDigest !== releasedDigest) mismatches.push('image is not the released digest');
  return check('runtime', mismatches);
}

export const SITE_PATHS = ['/', '/privacy', '/auth/callback'] as const;

/** Check 2: each route serves an entry document that references this build's hashed assets. */
export function checkEntryDocuments(
  pages: readonly { path: string; status: number; html: string }[],
  entryAssets: readonly string[],
): CheckResult {
  if (entryAssets.length === 0) {
    return check('site-entry-assets', ['the release manifest lists no entry assets']);
  }
  const mismatches: string[] = [];
  for (const path of SITE_PATHS) {
    const page = pages.find((p) => p.path === path);
    if (!page) mismatches.push(`${path} was not fetched`);
    else if (page.status !== 200) mismatches.push(`${path} returned ${page.status}`);
    else {
      for (const asset of entryAssets) {
        if (!page.html.includes(asset)) mismatches.push(`${path} does not reference ${asset}`);
      }
    }
  }
  return check('site-entry-assets', mismatches);
}

/**
 * Check 2b: the site serves the build this release published, not just one with the same
 * entry assets. A hashed entry asset only changes when bundled code does, so a release
 * that changes `public/` or `index.html` alone would pass check 2 while stale (PR #125
 * review, finding 17). `release.json` holds a hash of every file the site serves.
 */
export function checkReleaseMarker(
  response: { status: number; body: string },
  expected: string,
): CheckResult {
  if (expected === '') {
    return check('site-release-marker', ['the release record holds no site marker']);
  }
  if (response.status !== 200) {
    return check('site-release-marker', [`release.json returned ${response.status}`]);
  }
  let served: unknown;
  try {
    served = JSON.parse(response.body);
  } catch {
    return check('site-release-marker', ['release.json is not valid JSON']);
  }
  const site =
    typeof served === 'object' && served !== null && 'site' in served ? served.site : undefined;
  if (typeof site !== 'string') {
    return check('site-release-marker', ['release.json has no site marker']);
  }
  return check(
    'site-release-marker',
    site === expected ? [] : ["the site's release marker is not this release's"],
  );
}

/** The headers `ResponseHeadersPolicy` in frontend-stack.ts sets on every response. */
export const REQUIRED_HEADERS = [
  'content-security-policy',
  'x-content-type-options',
  'x-frame-options',
  'referrer-policy',
  'strict-transport-security',
] as const;

const REDIRECTS = new Set([301, 302, 307, 308]);

/** Whether a present header still protects: each rule names what the stack's policy turns on. */
const HEADER_RULES: Record<(typeof REQUIRED_HEADERS)[number], (value: string) => string | null> = {
  'content-security-policy': (v) =>
    /(^|;)\s*default-src\s+\S/i.test(v) ? null : 'has no default-src',
  'x-content-type-options': (v) => (v.trim().toLowerCase() === 'nosniff' ? null : 'is not nosniff'),
  'x-frame-options': (v) =>
    ['deny', 'sameorigin'].includes(v.trim().toLowerCase()) ? null : 'is not DENY or SAMEORIGIN',
  'referrer-policy': (v) =>
    ['no-referrer', 'same-origin', 'strict-origin', 'strict-origin-when-cross-origin'].includes(
      v.trim().toLowerCase(),
    )
      ? null
      : 'is not a strict value',
  'strict-transport-security': (v) =>
    /(^|;)\s*max-age=0*[1-9]\d*\s*(;|$)/i.test(v) ? null : 'has no max-age',
};

/** Check 3: security headers on the site, and plain HTTP redirects to HTTPS. */
export function checkSecurity(observed: {
  headers: Record<string, string>;
  redirect: { status: number; location: string | null };
}): CheckResult {
  const headers = new Map(
    Object.entries(observed.headers).map(([name, value]) => [name.toLowerCase(), value]),
  );
  const mismatches = REQUIRED_HEADERS.flatMap((name) => {
    const value = headers.get(name);
    if (value === undefined) return [`missing header ${name}`];
    const problem = HEADER_RULES[name](value);
    return problem ? [`${name} ${problem}`] : [];
  });
  const { status, location } = observed.redirect;
  if (!REDIRECTS.has(status) || !location?.startsWith('https://')) {
    mismatches.push('http does not redirect to https');
  }
  return check('security', mismatches);
}

/**
 * Check 4: a runtime call with no credentials is refused with an authorization
 * error. A 2xx means an anonymous caller was served; HTML means something other
 * than the runtime's authorizer answered.
 */
export function checkSignedOutRuntime(response: {
  status: number;
  contentType: string;
  body: string;
}): CheckResult {
  const mismatches: string[] = [];
  if (response.status !== 401 && response.status !== 403) {
    mismatches.push(`status is ${response.status}, not an authorization error`);
  }
  const html = /html/i.test(response.contentType) || /^\s*</.test(response.body);
  if (html) mismatches.push('response is HTML, not an authorization error');
  return check('signed-out-runtime', mismatches);
}

/**
 * Where the signed-out probe goes: the site's `/runtimes/*` route, which is the
 * path browsers use (`useAgentStream.ts: buildInvocationPath`), so a broken
 * CloudFront route or origin policy fails verification. Probing AgentCore
 * directly would pass while every visitor got an error. Refuses rather than
 * probing a URL it cannot stand behind; the messages never echo the input.
 */
export function signedOutRuntimeUrl(siteUrl: string, runtimeArn: string): string {
  if (!siteUrl.startsWith('https://')) throw new Error('The site URL must start with https://');
  if (runtimeArn.length === 0) throw new Error('The runtime ARN is empty');
  const site = siteUrl.replace(/\/+$/, '');
  return `${site}/runtimes/${encodeURIComponent(runtimeArn)}/invocations?qualifier=DEFAULT`;
}

/** The record keeps names and results only: mismatch text stays out of it. */
export function summarize(results: readonly CheckResult[]): {
  result: 'pass' | 'fail';
  checks: { name: string; result: 'pass' | 'fail' }[];
} {
  const checks = results.map(({ name, result }) => ({ name, result }));
  const pass = results.length > 0 && results.every((r) => r.result === 'pass');
  return { result: pass ? 'pass' : 'fail', checks };
}
