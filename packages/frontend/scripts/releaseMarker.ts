import { createHash } from 'node:crypto';
import { readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { BUILD_MARKER_FILE } from '../src/config/buildConfig.ts';

/** Served from the site root; `verify` fetches it to learn which build is live. */
export const RELEASE_MARKER_FILE = 'release.json';

/** Neither file is part of what the site serves: the publisher excludes one, and this writes the other. */
const NOT_SITE_CONTENT = new Set([BUILD_MARKER_FILE, RELEASE_MARKER_FILE]);

function listFiles(root: string, relative = ''): string[] {
  return readdirSync(join(root, relative), { withFileTypes: true }).flatMap((entry) => {
    const path = relative === '' ? entry.name : `${relative}/${entry.name}`;
    return entry.isDirectory() ? listFiles(root, path) : [path];
  });
}

/**
 * A hash of every file the site serves, by path and content. An entry asset's hash only moves
 * when the bundled code does, so a release that changes `public/` or `index.html` alone looks
 * identical to the one before it; this does not.
 */
export function hashSiteDirectory(dist: string): string {
  const site = createHash('sha256');
  for (const path of listFiles(dist)
    .filter((file) => !NOT_SITE_CONTENT.has(file))
    .sort()) {
    const content = createHash('sha256')
      .update(readFileSync(join(dist, path)))
      .digest('hex');
    site.update(`${path}\0${content}\n`);
  }
  return site.digest('hex');
}

/** Writes `release.json` into the finished build and returns the hash it holds. */
export function writeReleaseMarker(dist: string): string {
  const site = hashSiteDirectory(dist);
  writeFileSync(join(dist, RELEASE_MARKER_FILE), JSON.stringify({ site }));
  return site;
}
