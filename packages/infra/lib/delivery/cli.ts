/**
 * The release workflow's command line (contracts/release-workflow.md). Each
 * command reads one JSON file, calls the pure modules in this directory and
 * writes one JSON result; every AWS and GitHub call stays in the workflow's
 * own steps. Exit codes: 0 done, 1 a refusal or a failed check, 2 bad usage or
 * bad input.
 */

import { checkApproval, type Approval } from './approval.js';
import { checkAwsCliVersion } from './aws-cli-version.js';
import { describeAwsError } from './aws-error.js';
import { classify, type StackName } from './classify.js';
import { computeDeleteSet, isReleaseTagged, type CleanupInput } from './cleanup.js';
import { checkFreshness } from './freshness.js';
import { checkImageDeletion } from './image-delete.js';
import { inFlightRuns } from './in-flight.js';
import {
  RecordError,
  markInterrupted,
  promoteKnownGood,
  transition,
  validateKnownGood,
  validateLatestCandidate,
  validateRecord,
  type Component,
  type KnownGood,
  type ReleaseRecord,
  type ReleaseState,
} from './record.js';
import { renderSummary } from './sanitize.js';
import {
  checkEntryDocuments,
  checkReleaseMarker,
  checkRuntime,
  checkSecurity,
  checkSignedOutRuntime,
  signedOutRuntimeUrl,
  summarize,
} from './verify.js';

export interface CliIo {
  readFile(path: string): string;
  writeFile(path: string, text: string): void;
  stdout(text: string): void;
  stderr(text: string): void;
}

/** Bad usage or bad input: the caller's mistake, not a release decision. */
class UsageError extends Error {}

type Json = Record<string, unknown>;

const COMMANDS = [
  'prepare',
  'check-release',
  'plan-execute',
  'check-site-bundle',
  'record',
  'summary',
  'verify',
  'probe-url',
  'cleanup',
  'check-image-delete',
  'check-image-tags',
  'check-image-provenance',
  'check-change-set-templates',
  'in-flight-runs',
  'check-aws-cli',
  'describe-aws-error',
] as const;
type Command = (typeof COMMANDS)[number];

/** What a command returns: the JSON to print, and whether it ended in a refusal or failed check. */
interface Outcome {
  result: object;
  ok: boolean;
}

export function runCli(argv: readonly string[], io: CliIo): number {
  try {
    const [command, ...flags] = argv;
    if (!command || !(COMMANDS as readonly string[]).includes(command)) {
      throw new UsageError(
        `Unknown command ${command ?? '(none)'}. Use one of: ${COMMANDS.join(', ')}`,
      );
    }
    const input = readInput(flags, io);
    const outcome = HANDLERS[command as Command](input, io);
    const text = `${JSON.stringify(outcome.result, null, 2)}\n`;
    const output = flagValue(flags, '--output');
    if (output) io.writeFile(output, text);
    else io.stdout(text);
    return outcome.ok ? 0 : 1;
  } catch (error) {
    // The one place errors become exit codes. Messages come from our own modules,
    // which never include input values (sanitize.ts names a category only).
    if (error instanceof UsageError || error instanceof RecordError) {
      io.stderr(`${error.message}\n`);
      return 2;
    }
    io.stderr(`${error instanceof Error ? error.message : 'Unexpected failure'}\n`);
    return 1;
  }
}

function flagValue(flags: readonly string[], name: string): string | undefined {
  const at = flags.indexOf(name);
  return at >= 0 ? flags[at + 1] : undefined;
}

function readInput(flags: readonly string[], io: CliIo): Json {
  const path = flagValue(flags, '--input');
  if (!path) throw new UsageError('--input <file> is required');
  let text: string;
  try {
    text = io.readFile(path);
  } catch {
    throw new UsageError('The --input file could not be read');
  }
  let parsed: unknown;
  try {
    parsed = JSON.parse(text);
  } catch {
    // A parse error's message can quote the input, so say nothing about where.
    throw new UsageError('The --input file is not valid JSON');
  }
  if (typeof parsed !== 'object' || parsed === null || Array.isArray(parsed)) {
    throw new UsageError('The --input file must hold a JSON object');
  }
  return parsed as Json;
}

function need<T>(input: Json, field: string): T {
  if (input[field] === undefined || input[field] === null) {
    throw new UsageError(`The input needs "${field}"`);
  }
  return input[field] as T;
}

function optionalString(input: Json, field: string): string | null {
  const value = input[field];
  if (value === undefined || value === null) return null;
  if (typeof value !== 'string') throw new UsageError(`The input "${field}" must be a string`);
  return value;
}

function needRecord(input: Json, field = 'record'): ReleaseRecord {
  // Every record read from the store is validated in full: later runs trust what it says (S2).
  return validated(need<ReleaseRecord>(input, field));
}

/** Whatever a command reads or builds is checked against the record schema. */
function validated(record: ReleaseRecord): ReleaseRecord {
  const errors = validateRecord(record);
  if (errors.length > 0) throw new UsageError(`The record is not valid: ${errors.join('; ')}`);
  return record;
}

/** A pointer read from the store; absent is allowed, a malformed one is not. */
function optionalPointer<T>(
  input: Json,
  field: string,
  check: (value: unknown) => string[],
): T | null {
  const value = input[field];
  if (value === undefined || value === null) return null;
  const errors = check(value);
  if (errors.length > 0)
    throw new UsageError(`The input "${field}" is not valid: ${errors.join('; ')}`);
  return value as T;
}

const HANDLERS: Record<Command, (input: Json, io: CliIo) => Outcome> = {
  prepare,
  'check-release': checkRelease,
  'plan-execute': planExecute,
  'check-site-bundle': checkSiteBundle,
  record: recordCommand,
  summary,
  verify,
  'probe-url': probeUrl,
  cleanup,
  'check-image-delete': checkImageDelete,
  'check-image-tags': checkImageTags,
  'check-image-provenance': checkImageProvenance,
  'check-change-set-templates': checkChangeSetTemplates,
  'in-flight-runs': inFlightRunsCommand,
  'check-aws-cli': checkAwsCli,
  'describe-aws-error': describeAwsErrorCommand,
};

/**
 * The paths changed since the deployed commit: a list, "unknown" (pilot), or the raw output of
 * `git diff -z --name-only` in a file. A file is read strictly because an empty or cut-off one
 * must never be mistaken for "nothing changed": a persona path could be in the missing part.
 */
function resolveChangedPaths(input: Json, io: CliIo): readonly string[] | 'unknown' {
  const { changedPaths, changedPathsFile } = input;
  if (changedPaths !== undefined && changedPathsFile !== undefined) {
    throw new UsageError('Give only one of "changedPaths" and "changedPathsFile"');
  }
  if (changedPathsFile !== undefined) {
    if (typeof changedPathsFile !== 'string' || changedPathsFile === '') {
      throw new UsageError('"changedPathsFile" must be a file path');
    }
    let text: string;
    try {
      text = io.readFile(changedPathsFile);
    } catch {
      throw new UsageError('The "changedPathsFile" could not be read');
    }
    if (text === '') return [];
    if (!text.endsWith('\0')) {
      throw new UsageError('The "changedPathsFile" is incomplete: its last path is not terminated');
    }
    return text.slice(0, -1).split('\0');
  }
  if (changedPaths === undefined) {
    throw new UsageError('The input needs "changedPaths" or "changedPathsFile"');
  }
  const listOfStrings =
    Array.isArray(changedPaths) && changedPaths.every((path) => typeof path === 'string');
  if (changedPaths !== 'unknown' && !listOfStrings) {
    throw new UsageError('"changedPaths" must be a list of strings, or "unknown"');
  }
  return changedPaths;
}

const KNOWN_GOOD_MISMATCH = 'production does not match the known-good release';

/**
 * Whether the live templates are the ones the known-good release deployed. The templates carry
 * the agent image URI and the site object keys, so a match means the artifacts match too. A
 * missing or different hash for either stack is a mismatch: the known-good commit then cannot
 * say what is live (a failed release may have changed it), so the caller must not diff from it.
 */
function liveMatchesKnownGood(known: unknown, baseline: unknown): boolean {
  if (typeof known !== 'object' || known === null || Array.isArray(known)) {
    throw new UsageError('"knownGoodTemplateSha256" must be an object');
  }
  const live: unknown =
    typeof baseline === 'object' && baseline !== null
      ? (baseline as Record<string, unknown>).deployedTemplateSha256
      : undefined;
  const liveMap =
    typeof live === 'object' && live !== null ? (live as Record<string, unknown>) : {};
  return (['MaxHeight-Agent', 'MaxHeight-Frontend'] as const).every((stack) => {
    const expected = (known as Record<string, unknown>)[stack];
    return typeof expected === 'string' && expected !== '' && expected === liveMap[stack];
  });
}

function prepare(input: Json, io: CliIo): Outcome {
  const {
    changeSets,
    changedPaths: _list,
    changedPathsFile: _file,
    knownGoodTemplateSha256,
    ...base
  } = input;
  if (base.kind !== 'release') {
    throw new UsageError('prepare supports a forward release only; rollback is not supported yet');
  }
  if (changeSets === undefined) {
    throw new UsageError('The input needs "changeSets"');
  }
  if (typeof changeSets !== 'object' || changeSets === null || Array.isArray(changeSets)) {
    throw new UsageError('"changeSets" must be an object');
  }
  const listedPaths = resolveChangedPaths(input, io);
  const mismatch =
    knownGoodTemplateSha256 !== undefined &&
    !liveMatchesKnownGood(knownGoodTemplateSha256, base.baseline);
  const classification = classify({
    changeSets,
    changedPaths: mismatch ? 'unknown' : listedPaths,
    ...(mismatch ? { unknownReason: KNOWN_GOOD_MISMATCH } : {}),
  });
  // The known-good commit is not what is live on a mismatch, so it must not be shown as such.
  const prepared = {
    ...base,
    ...(mismatch ? { deployedCommitBefore: 'unknown' } : {}),
    classification,
    state: 'prepared',
  } as ReleaseRecord;

  if (
    classification.class === 'no-op' ||
    classification.class === 'infrastructure' ||
    classification.class === 'unsafe'
  ) {
    const refused = transition(prepared, 'refused', {
      refusal: { reason: classification.class, details: classification.reasons },
    });
    return { ok: true, result: { record: validated(refused), latestCandidate: null } };
  }
  validated(prepared);
  return {
    ok: true,
    result: {
      record: prepared,
      latestCandidate: {
        releaseId: prepared.releaseId,
        commit: prepared.commit,
        preparedAt: prepared.preparedAt,
      },
    },
  };
}

function checkRelease(input: Json): Outcome {
  const record = needRecord(input);
  if (record.state !== 'prepared') {
    throw new UsageError(`Only a prepared record can be released, not ${record.state}`);
  }
  const now = need<string>(input, 'now');
  const recordSha256 = need<string>(input, 'recordSha256');
  const expectedRecordSha256 = need<string>(input, 'expectedRecordSha256');
  const latestCandidate = optionalPointer<{ releaseId: string; commit: string }>(
    input,
    'latestCandidate',
    validateLatestCandidate,
  );
  const refuse = (state: ReleaseState, reason: string, details: string[]): Outcome =>
    refuseRecord(record, state, reason, details);

  // Read first: what the owner approved is what prepare published, whatever else the store now
  // says. The expected hash comes from prepare's job outputs, which no AWS role can write.
  if (recordSha256 !== expectedRecordSha256) {
    return refuse('refused', 'stale', ['the stored record is not the one prepare wrote']);
  }

  const approval = checkApproval(
    need<Approval[]>(input, 'approvals'),
    need<string>(input, 'owner'),
    record.classification.class,
  );
  if (!approval.approved) {
    return refuse('rejected', 'rejected', ['the owner did not approve this release']);
  }
  if (input.auditPassed !== true) {
    return refuse('refused', 'audit', ['the dependency audit did not pass']);
  }
  const freshness = checkFreshness({
    kind: record.kind,
    releaseId: record.releaseId,
    commit: record.commit,
    baseline: record.baseline,
    latestCandidate,
    mainHead: optionalString(input, 'mainHead'),
    currentBaseline: need<ReleaseRecord['baseline']>(input, 'currentBaseline'),
    missingChangeSets: need<string[]>(input, 'missingChangeSets'),
  });
  if (!freshness.fresh) {
    return refuse(
      freshness.reason === 'superseded' ? 'superseded' : 'refused',
      freshness.reason,
      freshness.details,
    );
  }

  const approved = transition(record, 'approved', {
    approver: approval.approver,
    approvedAt: now,
    ...(approval.goldenSet ? { confirmations: { ...record.confirmations, goldenSet: true } } : {}),
  });
  return { ok: true, result: { record: validated(approved) } };
}

/** A refusal is a recorded decision: the record moves to its end state and the caller stops. */
function refuseRecord(
  record: ReleaseRecord,
  state: ReleaseState,
  reason: string,
  details: string[],
): Outcome {
  const next =
    state === 'refused'
      ? transition(record, 'refused', {
          refusal: { reason, details } as ReleaseRecord['refusal'],
        })
      : transition(record, state);
  return { ok: false, result: { record: validated(next), refused: { reason, details } } };
}

/** The stack each releasable component is deployed by, in the order they are executed. */
const COMPONENT_STACKS: readonly (readonly [Component, StackName])[] = [
  ['agent-image', 'MaxHeight-Agent'],
  ['site-content', 'MaxHeight-Frontend'],
];

/** A DescribeChangeSet response reduced to what the plan reads; anything else is unreadable. */
function readObservedChangeSet(
  value: unknown,
): { id: string; status: string; executionStatus: string } | null {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) return null;
  const { id, status, executionStatus } = value as Json;
  return typeof id === 'string' && typeof status === 'string' && typeof executionStatus === 'string'
    ? { id, status, executionStatus }
    : null;
}

/**
 * Decides what the release executes, from the approved record alone (PR #125 review, findings 5
 * and 3). A required stack is never skipped: an unreadable or non-executable change set is a
 * refusal, because a skipped stack can still pass verification. Each change set must also be
 * the one prepare created (its UUID is a job output), and the artifacts it points at must still
 * be the ones that were approved, so deleting and recreating a change set, or overwriting an
 * archive, after approval cannot change what is deployed.
 */
function planExecute(input: Json): Outcome {
  const record = needRecord(input);
  if (record.state !== 'approved') {
    throw new UsageError(`Only an approved record can be executed, not ${record.state}`);
  }
  const changeSets = need<Json>(input, 'changeSets');
  const expectedIds = need<Json>(input, 'expectedChangeSetIds');
  const observed = need<Json>(input, 'observed');
  const { components } = record.classification;

  // The check's freshness reads are followed by archiving and template reads, so a merge or a
  // newer candidate can land before this point. Everything here is read again, last (PR #125
  // review, second batch, finding 3). A window remains between this read and the change set
  // starting; CloudFormation executes a change set that was created from the approved template.
  const freshness = checkFreshness({
    kind: record.kind,
    releaseId: record.releaseId,
    commit: record.commit,
    baseline: record.baseline,
    latestCandidate: optionalPointer<{ releaseId: string; commit: string }>(
      input,
      'latestCandidate',
      validateLatestCandidate,
    ),
    mainHead: typeof input.mainHead === 'string' ? input.mainHead : null,
    currentBaseline: need<ReleaseRecord['baseline']>(input, 'currentBaseline'),
    missingChangeSets: [],
  });
  if (!freshness.fresh) {
    return refuseRecord(record, 'refused', freshness.reason, freshness.details);
  }

  const stale: string[] = [];
  const plan: { stack: StackName; changeSetId: string }[] = [];
  for (const [component, stack] of COMPONENT_STACKS) {
    if (!components.includes(component)) continue;
    const found = readObservedChangeSet(changeSets[stack]);
    const expected = expectedIds[stack];
    if (!found) stale.push(`${stack}: change set could not be read`);
    else if (found.status !== 'CREATE_COMPLETE' || found.executionStatus !== 'AVAILABLE') {
      stale.push(`${stack}: change set is not executable`);
    } else if (typeof expected !== 'string' || expected === '') {
      stale.push(`${stack}: the change set ID from prepare is missing`);
    } else if (found.id.split('/').pop() !== expected) {
      stale.push(`${stack}: change set was replaced since prepare`);
    } else plan.push({ stack, changeSetId: found.id });
  }
  if (
    components.includes('agent-image') &&
    observed.agentImageDigest !== record.artifacts.agentImage.digest
  ) {
    stale.push('the agent image differs from the one that was approved');
  }
  if (
    components.includes('site-content') &&
    observed.siteBundleSha256 !== record.artifacts.siteBundle.sha256
  ) {
    stale.push('the site bundle differs from the one that was approved');
  } else if (
    components.includes('site-content') &&
    observed.siteBundleVersionId !== record.artifacts.siteBundle.versionId
  ) {
    stale.push('the site bundle was replaced after it was approved');
  }
  if (plan.length === 0 && stale.length === 0) {
    stale.push('the approved record releases no component');
  }
  if (stale.length > 0) return refuseRecord(record, 'refused', 'stale', stale);
  return { ok: true, result: { plan } };
}

function checkSiteBundle(input: Json): Outcome {
  const record = needRecord(input);
  const observed = input.observedVersionId;
  if (typeof observed !== 'string' || observed === '') {
    return {
      ok: false,
      result: { ok: false, message: 'The site bundle version could not be read.' },
    };
  }
  if (observed !== record.artifacts.siteBundle.versionId) {
    return {
      ok: false,
      result: { ok: false, message: 'The site bundle was replaced after it was approved.' },
    };
  }
  return { ok: true, result: { ok: true } };
}

function recordCommand(input: Json): Outcome {
  const record = needRecord(input);
  if (input.interrupted === true) {
    return { ok: true, result: { record: validated(markInterrupted(record)) } };
  }
  const to = need<ReleaseState>(input, 'to');
  const knownGood = optionalPointer<KnownGood>(input, 'knownGood', validateKnownGood);
  const next = validated(transition(record, to, input.patch ?? {}));
  if (next.state !== 'verified') return { ok: true, result: { record: next } };
  return { ok: true, result: { record: next, knownGood: promoteKnownGood(knownGood, next) } };
}

function summary(input: Json): Outcome {
  const markdown = renderSummary(needRecord(input), {
    accountId: need<string>(input, 'accountId'),
  });
  return { ok: true, result: { markdown } };
}

function verify(input: Json): Outcome {
  const security = need<Parameters<typeof checkSecurity>[0]>(input, 'security');
  const results = [
    checkRuntime(need(input, 'runtime'), need(input, 'releasedDigest')),
    checkEntryDocuments(need(input, 'pages'), need(input, 'entryAssets')),
    checkReleaseMarker(need(input, 'releaseMarker'), need(input, 'siteMarker')),
    checkSecurity({ headers: security.headers, redirect: security.redirect }),
    checkSignedOutRuntime(need(input, 'signedOutRuntime')),
  ];
  const verification = summarize(results);
  const mismatches = Object.fromEntries(
    results.filter((r) => r.result === 'fail').map((r) => [r.name, r.mismatches]),
  );
  return {
    ok: verification.result === 'pass',
    result: { verification, ...(verification.result === 'pass' ? {} : { mismatches }) },
  };
}

function probeUrl(input: Json): Outcome {
  const siteUrl = need<string>(input, 'siteUrl');
  const runtimeArn = need<string>(input, 'runtimeArn');
  try {
    return { ok: true, result: { url: signedOutRuntimeUrl(siteUrl, runtimeArn) } };
  } catch (error) {
    // A refusal here is bad input, not a failed check; the message names no value.
    throw new UsageError(error instanceof Error ? error.message : 'The probe URL was refused');
  }
}

function cleanup(input: Json): Outcome {
  const records = need<unknown[]>(input, 'records');
  if (!Array.isArray(records)) throw new UsageError('"records" must be a list');
  // Each stored record is validated in full before any digest in it can reach a delete (S2).
  const validRecords = records.map((record) => validated(record as ReleaseRecord));
  const images = need<unknown[]>(input, 'images');
  if (!Array.isArray(images)) throw new UsageError('"images" must be a list');
  for (const image of images) {
    const tags = (image as { imageTags?: unknown } | null)?.imageTags;
    if (
      typeof image !== 'object' ||
      image === null ||
      (tags !== null &&
        tags !== undefined &&
        !(Array.isArray(tags) && tags.every((tag) => typeof tag === 'string')))
    ) {
      throw new UsageError('"images" must be a list of repository images');
    }
  }
  const digests = computeDeleteSet({
    images: images.map((image) => {
      const { imageDigest, imageTags } = image as { imageDigest: string; imageTags?: string[] };
      return { imageDigest, imageTags: imageTags ?? null };
    }),
    records: validRecords,
    knownGood: optionalPointer<KnownGood>(input, 'knownGood', validateKnownGood),
    latestCandidate: optionalPointer<{ releaseId: string }>(
      input,
      'latestCandidate',
      validateLatestCandidate,
    ),
    deployedDigest: input.deployedDigest ?? null,
    liveDigest: input.liveDigest ?? null,
  } as CleanupInput);
  return { ok: true, result: { digests } };
}

const SHA256_HEX = /^[0-9a-f]{64}$/;
const RELEASED_STACKS = ['MaxHeight-Agent', 'MaxHeight-Frontend'] as const;

/**
 * A change set is approved by its ID, so what it was created from must be what this run built:
 * the synthesized template names the recorded site archive key and agent image tag. A stack
 * with no change set to read is left to the classifier, which refuses it as infrastructure.
 */
function checkChangeSetTemplates(input: Json): Outcome {
  const expected = need<Record<string, unknown>>(input, 'expected');
  const actual = need<Record<string, unknown>>(input, 'actual');
  for (const [name, map] of [
    ['expected', expected],
    ['actual', actual],
  ] as const) {
    if (typeof map !== 'object' || map === null || Array.isArray(map)) {
      throw new UsageError(`"${name}" must be an object`);
    }
  }
  const mismatched: string[] = [];
  for (const stack of RELEASED_STACKS) {
    const built = expected[stack];
    if (typeof built !== 'string' || !SHA256_HEX.test(built)) {
      throw new UsageError(`"expected" needs a sha256 template hash for ${stack}`);
    }
    if (!(stack in actual)) continue;
    const seen = actual[stack];
    if (typeof seen !== 'string' || !SHA256_HEX.test(seen)) {
      throw new UsageError(`"actual" has a hash for ${stack} that is not a sha256`);
    }
    if (seen !== built) mismatched.push(stack);
  }
  const ok = mismatched.length === 0;
  return {
    ok,
    result: {
      ok,
      ...(ok
        ? {}
        : {
            message: mismatched
              .map(
                (stack) =>
                  `The change set for ${stack} was not made from the template this run built.`,
              )
              .join(' '),
          }),
    },
  };
}

function checkImageTags(input: Json): Outcome {
  if (!('imageTags' in input)) throw new UsageError('The input needs "imageTags"');
  const ok = isReleaseTagged(input.imageTags);
  return {
    ok,
    result: { ok, ...(ok ? {} : { message: 'The image is not tagged only by releases.' }) },
  };
}

const IMAGE_DIGEST = /^sha256:[0-9a-f]{64}$/;
const ASSET_HASH = /^[0-9a-f]+$/;

function digestField(value: unknown, name: string): string {
  if (typeof value !== 'string' || !IMAGE_DIGEST.test(value)) {
    throw new UsageError(`"${name}" must be a sha256 digest`);
  }
  return value;
}

/**
 * The tag `md-release-<hash>` is not proof of what is in it: the prepare role can write any tag
 * first, and CDK skips both the build and the push when the tag exists. An image this run
 * built (a local image ID is present) must be the one the registry holds. One that already
 * existed was not built here, so it must be a digest a release or the running runtime vouches
 * for; neither is something the prepare role can write.
 */
function checkImageProvenance(input: Json): Outcome {
  const assetHash = hashField(input.assetHash, 'assetHash');
  const digest = digestField(input.digest, 'digest');
  const config = input.registryConfigDigest;
  const registryConfig = config == null ? null : digestField(config, 'registryConfigDigest');
  const local = input.localImageId;
  const localImageId = local == null || local === '' ? null : digestField(local, 'localImageId');
  const attested = need<unknown[]>(input, 'attestedImages');
  if (!Array.isArray(attested)) throw new UsageError('"attestedImages" must be a list');
  const vouched = attested.map((value) => attestedImage(value));

  if (localImageId !== null) {
    const ok = localImageId === digest || localImageId === registryConfig;
    return {
      ok,
      result: {
        ok,
        ...(ok ? {} : { message: 'The image in the repository is not the one this run built.' }),
      },
    };
  }
  // The pair, not the digest alone: a tag for a new asset hash can point at an older attested
  // image, and that image is not what this candidate's template refers to.
  const ok = vouched.some((image) => image.assetHash === assetHash && image.digest === digest);
  return {
    ok,
    result: {
      ok,
      ...(ok
        ? {}
        : {
            message:
              'The image tag existed before this run and no release or running runtime vouches for it.',
          }),
    },
  };
}

function hashField(value: unknown, name: string): string {
  if (typeof value !== 'string' || !ASSET_HASH.test(value)) {
    throw new UsageError(`"${name}" must be a hex asset hash`);
  }
  return value;
}

function attestedImage(value: unknown): { assetHash: string; digest: string } {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) {
    throw new UsageError('"attestedImages" must hold objects with an assetHash and a digest');
  }
  const entry = value as Json;
  return {
    assetHash: hashField(entry.assetHash, 'attestedImages.assetHash'),
    digest: digestField(entry.digest, 'attestedImages.digest'),
  };
}

function checkImageDelete(input: Json): Outcome {
  try {
    const check = checkImageDeletion(input.response);
    return { ok: check.ok, result: check };
  } catch (error) {
    // A response that cannot be read is bad input, never a clean cleanup; the message names no value.
    throw new UsageError(
      error instanceof Error ? error.message : 'The delete response was refused',
    );
  }
}

function inFlightRunsCommand(input: Json): Outcome {
  const records = need<unknown[]>(input, 'records');
  if (!Array.isArray(records)) throw new UsageError('"records" must be a list');
  // Stored records are validated in full before one is called stranded (S2).
  const runs = inFlightRuns(
    records.map((record) => validated(record as ReleaseRecord)),
    need<string>(input, 'ownReleaseId'),
  );
  return { ok: true, result: { runs } };
}

function checkAwsCli(input: Json): Outcome {
  const check = checkAwsCliVersion(need<string>(input, 'versionOutput'));
  return { ok: check.ok, result: check };
}

function describeAwsErrorCommand(input: Json): Outcome {
  return { ok: true, result: { message: describeAwsError(need<string>(input, 'stderr')) } };
}
