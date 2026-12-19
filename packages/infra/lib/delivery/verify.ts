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

/** The headers `ResponseHeadersPolicy` in frontend-stack.ts sets on every response. */
export const REQUIRED_HEADERS = [
  'content-security-policy',
  'x-content-type-options',
  'x-frame-options',
  'referrer-policy',
  'strict-transport-security',
] as const;

const REDIRECTS = new Set([301, 302, 307, 308]);

/** Check 3: security headers on the site, and plain HTTP redirects to HTTPS. */
export function checkSecurity(observed: {
  headers: Record<string, string>;
  redirect: { status: number; location: string | null };
}): CheckResult {
  const present = new Set(Object.keys(observed.headers).map((name) => name.toLowerCase()));
  const mismatches = REQUIRED_HEADERS.filter((name) => !present.has(name)).map(
    (name) => `missing header ${name}`,
  );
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

/** The record keeps names and results only: mismatch text stays out of it. */
export function summarize(results: readonly CheckResult[]): {
  result: 'pass' | 'fail';
  checks: { name: string; result: 'pass' | 'fail' }[];
} {
  const checks = results.map(({ name, result }) => ({ name, result }));
  const pass = results.length > 0 && results.every((r) => r.result === 'pass');
  return { result: pass ? 'pass' : 'fail', checks };
}
