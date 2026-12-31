/**
 * The release record: its types, its state machine and its known-good pointer
 * (specs/004-continuous-delivery/data-model.md). Pure functions only; the CLI
 * does the S3 reads and conditional writes.
 */

export const STATES = [
  'prepared',
  'superseded',
  'refused',
  'rejected',
  'approved',
  'releasing',
  'failed',
  'verifying',
  'verified',
] as const;
export type ReleaseState = (typeof STATES)[number];

/** A release in one of these states may still be using its artifacts, so a run must still be behind it. */
export const IN_FLIGHT_STATES: readonly ReleaseState[] = ['approved', 'releasing', 'verifying'];

export const REFUSAL_REASONS = [
  'no-op',
  'superseded',
  'stale',
  'infrastructure',
  'unsafe',
  'drift',
  'hard-stop',
  'audit',
  'artifacts-missing',
  'rollback-target-invalid',
] as const;
export type RefusalReason = (typeof REFUSAL_REASONS)[number];

export const FAILURE_REASONS = [
  'change-set-failed',
  'verification-failed',
  'interrupted',
  'site-bundle-changed',
] as const;
export type FailureReason = (typeof FAILURE_REASONS)[number];

export const CLASSES = ['no-op', 'routine', 'behavior-change', 'infrastructure', 'unsafe'] as const;
export type ReleaseClass = (typeof CLASSES)[number];

export const COMPONENTS = ['agent-image', 'site-content'] as const;
export type Component = (typeof COMPONENTS)[number];

export interface Classification {
  class: ReleaseClass;
  components: Component[];
  reasons: string[];
}

export interface PerStack<T> {
  'MaxHeight-Agent': T;
  'MaxHeight-Frontend': T;
}

export interface ReleaseRecord {
  releaseId: string;
  kind: 'release' | 'rollback';
  rollbackOf?: string;
  commit: string;
  deployedCommitBefore: string;
  classification: Classification;
  artifacts: {
    agentImage: { digest: string; assetHash: string };
    siteBundle: { objectKey: string; versionId: string; sha256: string };
    entryAssets: string[];
    siteMarker: string;
    assembly: string;
    templateSha256: PerStack<string>;
  };
  baseline: {
    knownGoodReleaseId: string | null;
    stackStatus: PerStack<string>;
    deployedTemplateSha256: PerStack<string>;
    drift: string[];
    hardStopActive: boolean;
  };
  state: ReleaseState;
  refusal?: { reason: RefusalReason; details: string[] } | null;
  failureReason?: FailureReason | null;
  approver?: string | null;
  confirmations?: {
    goldenSet?: boolean;
    hardStop?: boolean;
    humanCheck?: { result: 'pass' | 'fail'; note?: string };
  };
  verification?: {
    result: 'pass' | 'fail' | 'timeout';
    checks: { name: string; result: 'pass' | 'fail' | 'skipped' }[];
  } | null;
  runUrl: string;
  preparedAt: string;
  approvedAt?: string;
  startedAt?: string;
  endedAt?: string;
}

/** Every edge of the data-model.md state diagram; any other move is an error, never an overwrite. */
const TRANSITIONS: Record<ReleaseState, readonly ReleaseState[]> = {
  prepared: ['superseded', 'refused', 'rejected', 'approved'],
  approved: ['refused', 'releasing', 'failed'],
  releasing: ['failed', 'verifying'],
  verifying: ['verified', 'failed'],
  superseded: [],
  refused: [],
  rejected: [],
  failed: [],
  verified: [],
};

/**
 * What `prepare` fixed. A transition records progress; it never rewrites the candidate, so a
 * later step cannot swap the artifacts or the classification a reviewer approved.
 */
const IMMUTABLE_FIELDS = [
  'classification',
  'artifacts',
  'commit',
  'kind',
  'releaseId',
  'rollbackOf',
  'baseline',
] as const;

/** A transition or record the state machine refuses; the CLI reports it as bad input (exit 2). */
export class RecordError extends Error {}

export function transition(
  record: ReleaseRecord,
  next: ReleaseState,
  patch: Partial<ReleaseRecord> = {},
): ReleaseRecord {
  if (!TRANSITIONS[record.state].includes(next)) {
    throw new RecordError(`Illegal release state transition ${record.state} -> ${next}`);
  }
  for (const field of IMMUTABLE_FIELDS) {
    if (patch[field] !== undefined) throw new RecordError(`A transition cannot change ${field}`);
  }
  const result: ReleaseRecord = { ...record, ...patch, state: next };
  if (next === 'refused' && !result.refusal) {
    throw new RecordError('A refused record needs a refusal reason');
  }
  if (next === 'failed' && !result.failureReason) {
    throw new RecordError('A failed record needs a failureReason');
  }
  if (next === 'verified' && result.verification?.result !== 'pass') {
    throw new RecordError('A verified record needs a passing verification');
  }
  return result;
}

/**
 * A later run found `approved`, `releasing` or `verifying` with no live run behind it: the
 * run was cancelled or the runner was lost. Every other state is left alone.
 */
export function markInterrupted(record: ReleaseRecord): ReleaseRecord {
  if (!IN_FLIGHT_STATES.includes(record.state)) return record;
  return transition(record, 'failed', { failureReason: 'interrupted' });
}

/** FR-019: a rollback target must be one of the last 5 known-good releases. */
export const HISTORY_LENGTH = 5;

export interface KnownGood {
  current: string;
  /** Newest first, and `history[0]` is `current`. */
  history: string[];
}

/** FR-018: only a verified record moves the known-good pointer. */
export function promoteKnownGood(pointer: KnownGood | null, record: ReleaseRecord): KnownGood {
  if (record.state !== 'verified') {
    throw new RecordError(`Only a verified release becomes known-good, not ${record.state}`);
  }
  const earlier = (pointer?.history ?? []).filter((id) => id !== record.releaseId);
  return {
    current: record.releaseId,
    history: [record.releaseId, ...earlier].slice(0, HISTORY_LENGTH),
  };
}

const RELEASE_ID = /^[0-9]{8}T[0-9]{6}Z-[0-9a-f]{7}$/;
const SHA = /^[0-9a-f]{40}$/;
const SHA256 = /^[0-9a-f]{64}$/;
const DIGEST = /^sha256:[0-9a-f]{64}$/;
const RUN_URL = /^https:\/\/github\.com\/quattro004\/Agent004\/actions\/runs\/[0-9]+/;
const TIMESTAMP =
  /^[0-9]{4}-[0-9]{2}-[0-9]{2}T[0-9]{2}:[0-9]{2}:[0-9]{2}(\.[0-9]+)?(Z|[+-][0-9]{2}:[0-9]{2})$/;
const STACKS = ['MaxHeight-Agent', 'MaxHeight-Frontend'] as const;
const REQUIRED = [
  'releaseId',
  'kind',
  'commit',
  'deployedCommitBefore',
  'classification',
  'artifacts',
  'baseline',
  'state',
  'runUrl',
  'preparedAt',
] as const;
const KNOWN = new Set<string>([
  ...REQUIRED,
  'rollbackOf',
  'refusal',
  'failureReason',
  'approver',
  'confirmations',
  'verification',
  'approvedAt',
  'startedAt',
  'endedAt',
]);

function isObject(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function isString(value: unknown): value is string {
  return typeof value === 'string';
}

function isTimestamp(value: unknown): boolean {
  return isString(value) && TIMESTAMP.test(value) && !Number.isNaN(Date.parse(value));
}

/** Present (a key holding `undefined` counts as absent, as it would after JSON). */
function has(value: Record<string, unknown>, field: string): boolean {
  return value[field] !== undefined;
}

/** `value` must hold exactly `fields` (required) plus `optional`; one line per problem. */
function shape(
  name: string,
  value: unknown,
  required: readonly string[],
  optional: readonly string[] = [],
): string[] {
  if (!isObject(value)) return [`${name} must be an object`];
  const errors: string[] = [];
  for (const field of required) {
    if (!has(value, field)) errors.push(`${name}.${field} is required`);
  }
  // The key's name is never repeated: it comes from a stored object that anyone with write
  // access to the store shaped, and these lines reach the public run log (finding 8).
  const unknown = Object.keys(value).some(
    (field) => value[field] !== undefined && !required.includes(field) && !optional.includes(field),
  );
  if (unknown) errors.push(`${name} has a field that is not allowed`);
  return errors;
}

function perStack(name: string, value: unknown, valid: (v: unknown) => boolean): string[] {
  const errors = shape(name, value, STACKS);
  if (errors.length > 0 || !isObject(value)) return errors;
  return STACKS.filter((stack) => !valid(value[stack])).map(
    (stack) => `${name}.${stack} is malformed`,
  );
}

/**
 * Checks `value` against contracts/release-record.schema.json, by hand because
 * the repo declares no JSON-schema library (the test pins the two together).
 * Returns one line per problem, so an empty list means valid.
 */
export function validateRecord(value: unknown): string[] {
  if (!isObject(value)) return ['record must be an object'];
  const errors: string[] = [];
  for (const field of REQUIRED) {
    if (!has(value, field)) errors.push(`${field} is required`);
  }
  if (Object.keys(value).some((field) => value[field] !== undefined && !KNOWN.has(field))) {
    errors.push('the record has a field that is not allowed');
  }
  const matches = (field: string, pattern: RegExp) =>
    has(value, field) && !(isString(value[field]) && pattern.test(value[field]));

  if (matches('releaseId', RELEASE_ID)) errors.push('releaseId is malformed');
  if (matches('rollbackOf', RELEASE_ID)) errors.push('rollbackOf is malformed');
  if (matches('commit', SHA)) errors.push('commit must be a 40-character SHA');
  if (has(value, 'deployedCommitBefore') && value.deployedCommitBefore !== 'unknown') {
    if (matches('deployedCommitBefore', SHA))
      errors.push('deployedCommitBefore must be a SHA or unknown');
  }
  if (matches('runUrl', RUN_URL)) errors.push('runUrl must be a run of this repository');
  if (has(value, 'kind') && value.kind !== 'release' && value.kind !== 'rollback') {
    errors.push('kind must be release or rollback');
  }
  if (has(value, 'state') && !(STATES as readonly unknown[]).includes(value.state)) {
    errors.push('state is not a known state');
  }
  for (const field of ['preparedAt', 'approvedAt', 'startedAt', 'endedAt']) {
    if (has(value, field) && !isTimestamp(value[field]))
      errors.push(`${field} must be a timestamp`);
  }
  errors.push(...validateClassification(value.classification));
  errors.push(...validateArtifacts(value.artifacts));
  errors.push(...validateBaseline(value.baseline));
  errors.push(...validateRefusal(value.refusal));
  errors.push(...validateOptionalFields(value));

  if (value.kind === 'rollback' && !value.rollbackOf)
    errors.push('rollbackOf is required for a rollback');
  if (value.state === 'refused' && !value.refusal) errors.push('refusal is required when refused');
  if (value.state === 'failed' && !isString(value.failureReason)) {
    errors.push('failureReason is required when failed');
  }
  if (
    isObject(value.classification) &&
    value.classification.class === 'behavior-change' &&
    ['approved', 'releasing', 'verifying', 'verified', 'failed'].includes(String(value.state))
  ) {
    const confirmations = value.confirmations;
    if (!isObject(confirmations) || typeof confirmations.goldenSet !== 'boolean') {
      errors.push('confirmations.goldenSet is required for a behavior change');
    }
  }
  return errors;
}

/** `pointers/known-good.json`: checked on every read, because rollback and cleanup trust it. */
export function validateKnownGood(value: unknown): string[] {
  const errors = shape('knownGood', value, ['current', 'history']);
  if (!isObject(value)) return errors;
  const { current, history } = value;
  if (has(value, 'current') && !(isString(current) && RELEASE_ID.test(current))) {
    errors.push('knownGood.current is malformed');
  }
  if (has(value, 'history')) {
    const ok =
      Array.isArray(history) &&
      history.length >= 1 &&
      history.length <= HISTORY_LENGTH &&
      history.every((id) => isString(id) && RELEASE_ID.test(id)) &&
      history[0] === current;
    if (!ok) errors.push(`knownGood.history must list 1-${HISTORY_LENGTH} releases, newest first`);
  }
  return errors;
}

/** `pointers/latest-candidate.json`. */
export function validateLatestCandidate(value: unknown): string[] {
  const errors = shape('latestCandidate', value, ['releaseId', 'commit'], ['preparedAt']);
  if (!isObject(value)) return errors;
  if (has(value, 'releaseId') && !(isString(value.releaseId) && RELEASE_ID.test(value.releaseId))) {
    errors.push('latestCandidate.releaseId is malformed');
  }
  if (has(value, 'commit') && !(isString(value.commit) && SHA.test(value.commit))) {
    errors.push('latestCandidate.commit is malformed');
  }
  if (has(value, 'preparedAt') && !isTimestamp(value.preparedAt)) {
    errors.push('latestCandidate.preparedAt must be a timestamp');
  }
  return errors;
}

function validateClassification(value: unknown): string[] {
  if (value === undefined) return [];
  const errors = shape('classification', value, ['class', 'components', 'reasons']);
  if (!isObject(value)) return errors;
  if (has(value, 'class') && !(CLASSES as readonly unknown[]).includes(value.class))
    errors.push('classification.class is unknown');
  const components = value.components;
  if (
    has(value, 'components') &&
    (!Array.isArray(components) ||
      !components.every((c) => (COMPONENTS as readonly unknown[]).includes(c)) ||
      new Set(components).size !== components.length)
  ) {
    errors.push('classification.components must list each known component once');
  }
  if (has(value, 'reasons') && !(Array.isArray(value.reasons) && value.reasons.every(isString))) {
    errors.push('classification.reasons must be a list of strings');
  }
  return errors;
}

function validateArtifacts(value: unknown): string[] {
  if (value === undefined) return [];
  const errors = shape('artifacts', value, [
    'agentImage',
    'siteBundle',
    'entryAssets',
    'siteMarker',
    'assembly',
    'templateSha256',
  ]);
  if (!isObject(value)) return errors;
  if (has(value, 'agentImage')) {
    const agentImage = value.agentImage;
    errors.push(...shape('artifacts.agentImage', agentImage, ['digest', 'assetHash']));
    if (isObject(agentImage)) {
      if (
        has(agentImage, 'digest') &&
        !(isString(agentImage.digest) && DIGEST.test(agentImage.digest))
      ) {
        errors.push('artifacts.agentImage.digest must be a sha256 digest');
      }
      if (has(agentImage, 'assetHash') && !isString(agentImage.assetHash)) {
        errors.push('artifacts.agentImage.assetHash must be a string');
      }
    }
  }
  if (has(value, 'siteBundle')) {
    const siteBundle = value.siteBundle;
    errors.push(...shape('artifacts.siteBundle', siteBundle, ['objectKey', 'versionId', 'sha256']));
    if (isObject(siteBundle)) {
      if (has(siteBundle, 'objectKey') && !isString(siteBundle.objectKey)) {
        errors.push('artifacts.siteBundle.objectKey must be a string');
      }
      if (
        has(siteBundle, 'versionId') &&
        !(isString(siteBundle.versionId) && siteBundle.versionId !== '')
      ) {
        errors.push('artifacts.siteBundle.versionId must be a non-empty string');
      }
      if (
        has(siteBundle, 'sha256') &&
        !(isString(siteBundle.sha256) && SHA256.test(siteBundle.sha256))
      ) {
        errors.push('artifacts.siteBundle.sha256 must be a sha256');
      }
    }
  }
  if (
    has(value, 'entryAssets') &&
    !(
      Array.isArray(value.entryAssets) &&
      value.entryAssets.length > 0 &&
      value.entryAssets.every(isString)
    )
  ) {
    errors.push('artifacts.entryAssets must list at least one asset');
  }
  if (has(value, 'siteMarker') && !(isString(value.siteMarker) && SHA256.test(value.siteMarker))) {
    errors.push('artifacts.siteMarker must be a sha256');
  }
  if (has(value, 'assembly') && !isString(value.assembly)) {
    errors.push('artifacts.assembly must be a string');
  }
  if (has(value, 'templateSha256')) {
    errors.push(
      ...perStack(
        'artifacts.templateSha256',
        value.templateSha256,
        (v) => isString(v) && SHA256.test(v),
      ),
    );
  }
  return errors;
}

function validateBaseline(value: unknown): string[] {
  if (value === undefined) return [];
  const errors = shape('baseline', value, [
    'knownGoodReleaseId',
    'stackStatus',
    'deployedTemplateSha256',
    'drift',
    'hardStopActive',
  ]);
  if (!isObject(value)) return errors;
  const known = value.knownGoodReleaseId;
  if (
    has(value, 'knownGoodReleaseId') &&
    known !== null &&
    !(isString(known) && RELEASE_ID.test(known))
  ) {
    errors.push('baseline.knownGoodReleaseId must be a release ID or null');
  }
  if (has(value, 'stackStatus')) {
    errors.push(...perStack('baseline.stackStatus', value.stackStatus, isString));
  }
  if (has(value, 'deployedTemplateSha256')) {
    errors.push(
      ...perStack(
        'baseline.deployedTemplateSha256',
        value.deployedTemplateSha256,
        (v) => isString(v) && SHA256.test(v),
      ),
    );
  }
  if (has(value, 'drift') && !(Array.isArray(value.drift) && value.drift.every(isString))) {
    errors.push('baseline.drift must be a list of strings');
  }
  if (has(value, 'hardStopActive') && typeof value.hardStopActive !== 'boolean') {
    errors.push('baseline.hardStopActive must be a boolean');
  }
  return errors;
}

function validateRefusal(value: unknown): string[] {
  if (value === undefined || value === null) return [];
  const errors = shape('refusal', value, ['reason', 'details']);
  if (!isObject(value)) return errors;
  if (has(value, 'reason') && !(REFUSAL_REASONS as readonly unknown[]).includes(value.reason)) {
    errors.push('refusal.reason is unknown');
  }
  if (has(value, 'details') && !(Array.isArray(value.details) && value.details.every(isString))) {
    errors.push('refusal.details must be a list of strings');
  }
  return errors;
}

function validateOptionalFields(value: Record<string, unknown>): string[] {
  const errors: string[] = [];
  const failure = value.failureReason;
  if (
    has(value, 'failureReason') &&
    failure !== null &&
    !(FAILURE_REASONS as readonly unknown[]).includes(failure)
  ) {
    errors.push('failureReason is unknown');
  }
  if (has(value, 'approver') && value.approver !== null && !isString(value.approver)) {
    errors.push('approver must be a string or null');
  }
  if (has(value, 'confirmations')) {
    const c = value.confirmations;
    errors.push(...shape('confirmations', c, [], ['goldenSet', 'hardStop', 'humanCheck']));
    if (isObject(c)) {
      for (const field of ['goldenSet', 'hardStop']) {
        if (has(c, field) && typeof c[field] !== 'boolean')
          errors.push(`confirmations.${field} must be a boolean`);
      }
      if (has(c, 'humanCheck')) {
        const h = c.humanCheck;
        errors.push(...shape('confirmations.humanCheck', h, ['result'], ['note']));
        if (isObject(h)) {
          if (has(h, 'result') && h.result !== 'pass' && h.result !== 'fail') {
            errors.push('confirmations.humanCheck.result must be pass or fail');
          }
          if (has(h, 'note') && !isString(h.note))
            errors.push('confirmations.humanCheck.note must be a string');
        }
      }
    }
  }
  const verification = value.verification;
  if (has(value, 'verification') && verification !== null) {
    errors.push(...shape('verification', verification, ['result', 'checks']));
    if (isObject(verification)) {
      if (
        has(verification, 'result') &&
        !['pass', 'fail', 'timeout'].includes(String(verification.result))
      ) {
        errors.push('verification.result must be pass, fail or timeout');
      }
      const checks = verification.checks;
      if (has(verification, 'checks')) {
        const ok =
          Array.isArray(checks) &&
          checks.every(
            (check) =>
              isObject(check) &&
              shape('check', check, ['name', 'result']).length === 0 &&
              isString(check.name) &&
              ['pass', 'fail', 'skipped'].includes(String(check.result)),
          );
        if (!ok) errors.push('verification.checks must be a list of {name, result}');
      }
    }
  }
  return errors;
}
