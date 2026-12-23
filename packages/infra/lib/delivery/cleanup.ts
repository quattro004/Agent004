/**
 * Which ECR image digests may be deleted after a verified release (research
 * R10). The repository listing is the only thing that can make an image
 * deletable, and only when every tag on it starts with the release prefix: an
 * untagged image, or one tagged by a manual deploy or another CDK app sharing
 * the bootstrap repository, is never named. Release records are evidence of
 * what to keep, never of what to delete, because the prepare role writes the
 * candidate records and could name any digest in one (PR #125 review, second
 * batch, finding 6). Listing the repository also reclaims an image staged by a
 * run that failed before it wrote a record (finding 10).
 */

import { IN_FLIGHT_STATES, type KnownGood, type ReleaseRecord } from './record.js';

/** The only shape that may reach `aws ecr batch-delete-image` (S2). */
const DIGEST = /^sha256:[0-9a-f]{64}$/;

/** The only tag prefix the release pipeline publishes under (`delivery-stack.ts`). */
const RELEASE_TAG_PREFIX = 'md-release-';

export interface RepositoryImage {
  imageDigest: string;
  /** Null or empty when the image is untagged. */
  imageTags: readonly string[] | null;
}

export interface CleanupInput {
  /** Every image in the bootstrap repository, as `aws ecr describe-images` lists them. */
  images: readonly RepositoryImage[];
  records: readonly (Pick<ReleaseRecord, 'releaseId' | 'artifacts'> &
    Partial<Pick<ReleaseRecord, 'state'>>)[];
  knownGood: KnownGood | null;
  latestCandidate: { releaseId: string } | null;
  /** The image digest the deployed MaxHeight-Agent template references. */
  deployedDigest: string | null;
  /**
   * The image digest the Agent runtime is running when cleanup starts. A manual Agent deploy
   * moves production without a release record, so the record's digest can be stale (PR #125
   * review, third batch, finding 3).
   */
  liveDigest: string | null;
}

function anchored(digest: unknown): string {
  if (typeof digest !== 'string' || !DIGEST.test(digest)) {
    throw new Error('cleanup found a digest that is not a sha256 image digest');
  }
  return digest;
}

/** Whether an image's tags are a non-empty list in which every tag is a release tag. */
export function isReleaseTagged(tags: unknown): boolean {
  return (
    Array.isArray(tags) &&
    tags.length > 0 &&
    tags.every((tag) => typeof tag === 'string' && tag.startsWith(RELEASE_TAG_PREFIX))
  );
}

export function computeDeleteSet(input: CleanupInput): string[] {
  // Without these two, "what is safe to keep" is a guess, so fail visibly rather than delete.
  if (!input.knownGood) throw new Error('cleanup needs the known-good pointer');
  if (!input.deployedDigest) throw new Error('cleanup needs the deployed image digest');
  if (!input.liveDigest) throw new Error('cleanup needs the live image digest');

  const keptReleases = new Set([
    input.knownGood.current,
    ...input.knownGood.history,
    ...(input.latestCandidate ? [input.latestCandidate.releaseId] : []),
  ]);
  const keptDigests = new Set<string>([anchored(input.deployedDigest), anchored(input.liveDigest)]);
  for (const record of input.records) {
    const digest = anchored(record.artifacts.agentImage.digest);
    if (
      keptReleases.has(record.releaseId) ||
      (record.state && IN_FLIGHT_STATES.includes(record.state))
    ) {
      keptDigests.add(digest);
    }
  }

  const doomed = input.images
    .filter((image) => isReleaseTagged(image.imageTags))
    .map((image) => anchored(image.imageDigest))
    .filter((digest) => !keptDigests.has(digest));
  return [...new Set(doomed)].sort();
}
