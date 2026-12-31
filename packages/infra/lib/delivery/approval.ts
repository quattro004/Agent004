/**
 * Reads the approvals GitHub recorded for this run
 * (`GET /repos/{owner}/{repo}/actions/runs/{run_id}/approvals`) and decides
 * whether the owner, and only the owner, approved the production environment.
 * The environment's required-reviewer rule is the first barrier; this is the
 * second, in the release job's own code (FR-011, FR-014).
 */

import type { ReleaseClass } from './record.js';

export interface Approval {
  state: string;
  user: { login: string };
  comment?: string;
  environments: { name: string }[];
}

export type ApprovalResult =
  { approved: true; approver: string; goldenSet?: true } | { approved: false; reason: 'rejected' };

const REFUSED: ApprovalResult = { approved: false, reason: 'rejected' };
const ENVIRONMENT = 'production';
const GOLDEN_SET_PHRASE = /golden-set reviewed/i;

export function checkApproval(
  approvals: readonly Approval[],
  owner: string,
  releaseClass: ReleaseClass = 'routine',
): ApprovalResult {
  if (!Array.isArray(approvals)) return REFUSED;
  const ownerLogin = owner.toLowerCase();
  const ownersApprovals = approvals.filter(
    (a) =>
      typeof a?.user?.login === 'string' &&
      a.user.login.toLowerCase() === ownerLogin &&
      Array.isArray(a.environments) &&
      a.environments.some((e: { name: string }) => e.name === ENVIRONMENT),
  );
  // Any rejection by the owner wins: ambiguity refuses.
  if (ownersApprovals.some((a) => a.state !== 'approved') || ownersApprovals.length === 0) {
    return REFUSED;
  }
  // Automated checks cannot see a behavior change, so the owner's own comment must say the golden set was reviewed.
  if (releaseClass === 'behavior-change') {
    const reviewed = ownersApprovals.some(
      (a) => typeof a.comment === 'string' && GOLDEN_SET_PHRASE.test(a.comment),
    );
    return reviewed ? { approved: true, approver: owner, goldenSet: true } : REFUSED;
  }
  return { approved: true, approver: owner };
}
