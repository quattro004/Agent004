/**
 * The release marker proves the live site serves the build that was approved, down to
 * files a hashed entry asset cannot see (PR #125 review, finding 17). It is a hash of the
 * site's content, so a release that changes nothing still produces the same marker and
 * stays a no-op.
 */
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { mkdirSync, mkdtempSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { BUILD_MARKER_FILE } from '../../src/config/buildConfig';
import {
  RELEASE_MARKER_FILE,
  hashSiteDirectory,
  writeReleaseMarker,
} from '../../scripts/releaseMarker';

describe('release marker', () => {
  let dist: string;

  beforeEach(() => {
    dist = mkdtempSync(join(tmpdir(), 'max-height-marker-'));
    mkdirSync(join(dist, 'assets'));
    writeFileSync(join(dist, 'index.html'), '<script src="/assets/index-abc123.js">');
    writeFileSync(join(dist, 'assets', 'index-abc123.js'), 'console.log(1)');
    writeFileSync(join(dist, 'robots.txt'), 'User-agent: *');
  });

  afterEach(() => {
    rmSync(dist, { recursive: true, force: true });
  });

  it('is the same for the same content', () => {
    expect(hashSiteDirectory(dist)).toMatch(/^[0-9a-f]{64}$/);
    expect(hashSiteDirectory(dist)).toBe(hashSiteDirectory(dist));
  });

  it('changes when only a public file changes, which no entry hash would show', () => {
    const before = hashSiteDirectory(dist);

    writeFileSync(join(dist, 'robots.txt'), 'User-agent: *\nDisallow: /');

    expect(hashSiteDirectory(dist)).not.toBe(before);
  });

  it('changes when only index.html changes under the same entry hash', () => {
    const before = hashSiteDirectory(dist);

    writeFileSync(
      join(dist, 'index.html'),
      '<title>new</title><script src="/assets/index-abc123.js">',
    );

    expect(hashSiteDirectory(dist)).not.toBe(before);
  });

  it('changes when a file moves, not only when its bytes do', () => {
    const before = hashSiteDirectory(dist);

    renameSync(join(dist, 'robots.txt'), join(dist, 'humans.txt'));

    expect(hashSiteDirectory(dist)).not.toBe(before);
  });

  it('ignores the two marker files, which are not part of what the site serves', () => {
    const before = hashSiteDirectory(dist);

    writeFileSync(join(dist, BUILD_MARKER_FILE), '{"deploy":true}');
    writeFileSync(join(dist, RELEASE_MARKER_FILE), '{"site":"stale"}');

    expect(hashSiteDirectory(dist)).toBe(before);
  });

  it('writes release.json holding the hash, and writing it again changes nothing', () => {
    const marker = writeReleaseMarker(dist);

    expect(JSON.parse(readFileSync(join(dist, RELEASE_MARKER_FILE), 'utf8'))).toEqual({
      site: marker,
    });
    expect(marker).toBe(hashSiteDirectory(dist));
    expect(writeReleaseMarker(dist)).toBe(marker);
  });
});
