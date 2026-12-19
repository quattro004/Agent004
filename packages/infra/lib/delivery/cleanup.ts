/**
 * Which ECR image digests may be deleted after a verified release (research
 * R10). The caller passes only our own release records, never the
 * repository's contents, so an image this pipeline never recorded (a manual
 * deploy, another CDK app sharing the bootstrap repository) cannot be named.
 */

import type { KnownGood, ReleaseRecord } from './record.js';

/** The only shape that may reach `aws ecr batch-delete-image` (S2). */
const DIGEST = /^sha256:[0-9a-f]{64}$/;
/** A release in one of these states may still be about to use its image. */
const IN_FLIGHT = new Set<string>(['approved', 'releasing', 'verifying']);

export interface CleanupInput {
  records: readonly (Pick<ReleaseRecord, 'releaseId' | 'artifacts'> &
    Partial<Pick<ReleaseRecord, 'state'>>)[];
  knownGood: KnownGood | null;
  latestCandidate: { releaseId: string } | null;
  /** The image digest the deployed MaxHeight-Agent template references. */
  deployedDigest: string | null;
}

function anchored(digest: unknown): string {
  if (typeof digest !== 'string' || !DIGEST.test(digest)) {
    throw new Error('cleanup found a digest that is not a sha256 image digest');
  }
  return digest;
}

export function computeDeleteSet(input: CleanupInput): string[] {
  // Without these two, "what is safe to keep" is a guess, so fail visibly rather than delete.
  if (!input.knownGood) throw new Error('cleanup needs the known-good pointer');
  if (!input.deployedDigest) throw new Error('cleanup needs the deployed image digest');

  const keptReleases = new Set([
    input.knownGood.current,
    ...input.knownGood.history,
    ...(input.latestCandidate ? [input.latestCandidate.releaseId] : []),
  ]);
  const keptDigests = new Set<string>([anchored(input.deployedDigest)]);
  for (const record of input.records) {
    const digest = anchored(record.artifacts.agentImage.digest);
    if (keptReleases.has(record.releaseId) || (record.state && IN_FLIGHT.has(record.state))) {
      keptDigests.add(digest);
    }
  }

  const doomed = input.records
    .map((record) => record.artifacts.agentImage.digest)
    .filter((digest) => !keptDigests.has(digest));
  return [...new Set(doomed)].sort();
}
