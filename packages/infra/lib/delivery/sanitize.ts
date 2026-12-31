/**
 * The public job summary (research R13, contracts/release-workflow.md). The
 * summary is the only thing a release job writes to a public page, so every
 * field comes from an allowlist and free text from AWS never passes through.
 * Anything sensitive-shaped makes this throw; the message names the category,
 * never the value.
 */

import {
  CLASSES,
  COMPONENTS,
  FAILURE_REASONS,
  type Classification,
  type ReleaseRecord,
} from './record.js';

const REPO = 'https://github.com/quattro004/Agent004';

export interface SummaryInput {
  releaseId: string;
  kind?: ReleaseRecord['kind'];
  commit: string;
  deployedCommitBefore: string;
  classification: Classification;
  state: ReleaseRecord['state'];
  refusal?: ReleaseRecord['refusal'];
  failureReason?: ReleaseRecord['failureReason'];
  verification?: ReleaseRecord['verification'];
}

const CLASS_LABELS: Record<Classification['class'], string> = {
  'no-op': 'no-op',
  routine: 'routine',
  'behavior-change': 'behavior change',
  infrastructure: 'infrastructure',
  unsafe: 'unsafe',
};
const COMPONENT_LABELS = { 'agent-image': 'agent image', 'site-content': 'site content' } as const;

const RELEASE_ID = /^[0-9]{8}T[0-9]{6}Z-[0-9a-f]{7}$/;
const SHA = /^[0-9a-f]{40}$/;
const CHECK_NAME = /^[a-z0-9-]+$/;
/** Logical IDs, stack names and plain words; no slash, so no path or URL can ride along. */
const REASON = /^[A-Za-z0-9 _:.,;()'-]{1,200}$/;

/**
 * What classify.ts writes to name a resource: one released stack and one CloudFormation logical
 * ID. CDK appends a hash to every construct path, so such an ID is routinely longer than the
 * secret-shaped threshold below; only this structurally validated form is exempt from that
 * one scan. Every other scan still sees it.
 */
const RESOURCE_LABEL = /\bMaxHeight-(?:Agent|Frontend): [A-Za-z0-9]{1,255}\b/g;

const SENSITIVE: [string, RegExp][] = [
  ['an ARN', /arn:/i],
  ['an email address', /[^\s@]+@[^\s@]+\.[^\s@]+/],
  ['an access key', /\b(?:AKIA|ASIA)[0-9A-Z]{16}\b/],
  ['a GitHub token', /\b(?:gh[pousr]_[A-Za-z0-9]{20,}|github_pat_)/],
  ['a JWT', /eyJ[A-Za-z0-9_-]{5,}\.[A-Za-z0-9_-]{5,}\./],
  ['a private key', /-----BEGIN/],
  ['a URL', /:\/\//],
  ['a 12-digit number', /\d{12}/],
];

function scan(text: string, accountId: string): void {
  const found = SENSITIVE.find(([, pattern]) => pattern.test(text));
  if (found) throw new Error(`Summary refused: it contains sensitive content (${found[0]})`);
  if (text.includes(accountId)) {
    throw new Error('Summary refused: it contains sensitive content (the account ID)');
  }
  // A long token that is not a plain hex string looks like a secret; a SHA is all hex.
  const token = text
    .replace(RESOURCE_LABEL, '')
    .match(/[A-Za-z0-9+/_=-]{32,}/g)
    ?.find((t) => !/^[0-9a-f]+$/.test(t));
  if (token)
    throw new Error('Summary refused: it contains sensitive content (a secret-shaped value)');
}

function outcome(input: SummaryInput): string {
  switch (input.state) {
    case 'prepared':
      return 'awaiting approval';
    case 'refused':
      return `refused: ${input.refusal?.reason ?? 'unknown'}`;
    case 'failed': {
      const failed = input.verification?.checks.find((c) => c.result === 'fail');
      return `failed: ${failed?.name ?? input.failureReason ?? 'unknown'}`;
    }
    default:
      return input.state;
  }
}

export function renderSummary(input: SummaryInput, session: { accountId: string }): string {
  if (!/^\d{12}$/.test(session.accountId)) throw new Error('accountId must be 12 digits');
  if (!RELEASE_ID.test(input.releaseId)) throw new Error('Summary refused: malformed releaseId');
  if (!SHA.test(input.commit)) throw new Error('Summary refused: malformed commit');
  const deployedKnown = input.deployedCommitBefore !== 'unknown';
  if (deployedKnown && !SHA.test(input.deployedCommitBefore)) {
    throw new Error('Summary refused: malformed deployedCommitBefore');
  }
  const { classification } = input;
  if (!CLASSES.includes(classification.class)) throw new Error('Summary refused: unknown class');
  if (!classification.components.every((c) => COMPONENTS.includes(c))) {
    throw new Error('Summary refused: unknown component');
  }
  for (const check of input.verification?.checks ?? []) {
    if (!CHECK_NAME.test(check.name)) throw new Error('Summary refused: malformed check name');
  }
  if (input.failureReason && !FAILURE_REASONS.includes(input.failureReason)) {
    throw new Error('Summary refused: unknown failureReason');
  }
  for (const reason of classification.reasons) {
    scan(reason, session.accountId);
    if (!REASON.test(reason))
      throw new Error('Summary refused: a reason has characters outside the allowlist');
  }

  const components = classification.components.map((c) => COMPONENT_LABELS[c]).join(', ');
  const compare = deployedKnown
    ? `${REPO}/compare/${input.deployedCommitBefore}...${input.commit}`
    : undefined;
  const lines = [
    `### Max Height release candidate ${input.releaseId}`,
    '',
    '| Field | Value |',
    '| --- | --- |',
    `| Candidate | ${input.commit} |`,
    `| Deployed now | ${deployedKnown ? input.deployedCommitBefore : 'unknown (pilot)'} |`,
    ...(compare ? [`| Commits | ${compare} |`] : []),
    `| Classification | ${CLASS_LABELS[classification.class]} |`,
    `| Components | ${components || 'none'} |`,
    `| Outcome | ${outcome(input)} |`,
    '',
  ];

  const notes: string[] = [];
  if (classification.class === 'behavior-change') {
    notes.push(
      "Automated checks cannot detect a change to the character's behavior. Approve only after reviewing the golden set, and put `golden-set reviewed` in your approval comment.",
    );
  }
  if (classification.class === 'routine' && classification.components.length === 2) {
    notes.push(
      'Frontend and agent are not released atomically. Check for a breaking change between them.',
    );
  }
  if (
    classification.class === 'infrastructure' ||
    classification.class === 'unsafe' ||
    classification.class === 'behavior-change'
  ) {
    notes.push(...classification.reasons.map((reason) => `- ${reason}`));
  }
  if (!deployedKnown || input.kind === 'rollback' || classification.class === 'behavior-change') {
    notes.push('Hold a short signed-in conversation, then record the result.');
  }
  for (const note of notes) lines.push(note, '');

  const text = lines.join('\n');
  // Only the commit fields, validated above as 40 hex characters, may carry digit runs; all
  // other text is scanned with no hex exemption, so a reason cannot hide an account ID beside
  // a hex letter.
  const shas = [input.commit, ...(deployedKnown ? [input.deployedCommitBefore] : [])];
  const rest = compare ? text.replace(compare, '') : text;
  scan(
    shas.reduce((left, sha) => left.split(sha).join(''), rest),
    session.accountId,
  );
  return text;
}
