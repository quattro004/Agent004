/**
 * Is a prepared candidate still the thing to release? (FR-004, FR-005,
 * research R3.) Correctness never depends on GitHub's queue behavior: the
 * release job calls this with fresh reads and refuses on any doubt.
 */

import type { ReleaseRecord } from './record.js';

export interface FreshnessInput {
  kind: ReleaseRecord['kind'];
  releaseId: string;
  commit: string;
  /** What production looked like at preparation. */
  baseline: ReleaseRecord['baseline'];
  latestCandidate: { releaseId: string; commit: string } | null;
  /** The `main` head now, or null when it could not be read. */
  mainHead: string | null;
  /** What production looks like now. */
  currentBaseline: ReleaseRecord['baseline'];
  /** Stacks that have changes to execute but no change set any more. */
  missingChangeSets: readonly string[];
}

export type Freshness =
  { fresh: true } | { fresh: false; reason: 'superseded' | 'stale'; details: string[] };

export function checkFreshness(input: FreshnessInput): Freshness {
  if (input.latestCandidate?.releaseId !== input.releaseId) {
    return superseded('a newer candidate has been prepared');
  }
  // A rollback's commit is old by design, so only a forward release is held to the head.
  if (input.kind === 'release') {
    if (input.mainHead === null) return superseded('the main head could not be read');
    if (input.mainHead !== input.commit)
      return superseded('the candidate is no longer the main head');
  }

  const stale = [
    ...baselineDifferences(input.baseline, input.currentBaseline),
    ...incompleteStacks(input.currentBaseline),
    ...input.missingChangeSets.map((stack) => `${stack}: change set no longer exists`),
  ];
  return stale.length > 0 ? { fresh: false, reason: 'stale', details: stale } : { fresh: true };
}

function superseded(detail: string): Freshness {
  return { fresh: false, reason: 'superseded', details: [detail] };
}

/** A stack that is still changing can match its own prepared status and still be unsafe to release onto. */
function incompleteStacks(now: ReleaseRecord['baseline']): string[] {
  return (['MaxHeight-Agent', 'MaxHeight-Frontend'] as const)
    .filter((stack) => !now.stackStatus[stack].endsWith('_COMPLETE'))
    .map((stack) => `${stack}: stack is ${now.stackStatus[stack]}, not complete`);
}

function baselineDifferences(
  before: ReleaseRecord['baseline'],
  now: ReleaseRecord['baseline'],
): string[] {
  const differences: string[] = [];
  if (before.knownGoodReleaseId !== now.knownGoodReleaseId) {
    differences.push('the known-good release changed');
  }
  for (const stack of ['MaxHeight-Agent', 'MaxHeight-Frontend'] as const) {
    if (before.stackStatus[stack] !== now.stackStatus[stack]) {
      differences.push(`${stack}: stack status changed`);
    }
    if (before.deployedTemplateSha256[stack] !== now.deployedTemplateSha256[stack]) {
      differences.push(`${stack}: deployed template changed`);
    }
  }
  return differences;
}
