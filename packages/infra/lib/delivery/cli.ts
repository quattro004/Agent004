/**
 * The release workflow's command line (contracts/release-workflow.md). Each
 * command reads one JSON file, calls the pure modules in this directory and
 * writes one JSON result; every AWS and GitHub call stays in the workflow's
 * own steps. Exit codes: 0 done, 1 a refusal or a failed check, 2 bad usage or
 * bad input.
 */

import { checkApproval, type Approval } from './approval.js';
import { checkAwsCliVersion } from './aws-cli-version.js';
import { classify } from './classify.js';
import { computeDeleteSet, type CleanupInput } from './cleanup.js';
import { checkFreshness } from './freshness.js';
import {
  RecordError,
  markInterrupted,
  promoteKnownGood,
  transition,
  validateKnownGood,
  validateLatestCandidate,
  validateRecord,
  type KnownGood,
  type ReleaseRecord,
  type ReleaseState,
} from './record.js';
import { renderSummary } from './sanitize.js';
import {
  checkEntryDocuments,
  checkRuntime,
  checkSecurity,
  checkSignedOutRuntime,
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

type Json = Record<string, any>;

const COMMANDS = [
  'prepare',
  'check-release',
  'record',
  'summary',
  'verify',
  'cleanup',
  'check-aws-cli',
] as const;
type Command = (typeof COMMANDS)[number];

/** What a command returns: the JSON to print, and whether it ended in a refusal or failed check. */
interface Outcome {
  result: Json;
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
  record: recordCommand,
  summary,
  verify,
  cleanup,
  'check-aws-cli': checkAwsCli,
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

function prepare(input: Json, io: CliIo): Outcome {
  const { changeSets, changedPaths: _list, changedPathsFile: _file, ...base } = input;
  if (base.kind !== 'release') {
    throw new UsageError('prepare supports a forward release only; rollback is not supported yet');
  }
  if (changeSets === undefined) {
    throw new UsageError('The input needs "changeSets"');
  }
  if (typeof changeSets !== 'object' || changeSets === null || Array.isArray(changeSets)) {
    throw new UsageError('"changeSets" must be an object');
  }
  const changedPaths = resolveChangedPaths(input, io);
  const classification = classify({ changeSets, changedPaths });
  const prepared = { ...base, classification, state: 'prepared' } as ReleaseRecord;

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
  const latestCandidate = optionalPointer<{ releaseId: string; commit: string }>(
    input,
    'latestCandidate',
    validateLatestCandidate,
  );
  const refuse = (state: ReleaseState, reason: string, details: string[]): Outcome => {
    const next =
      state === 'refused'
        ? transition(record, 'refused', {
            refusal: { reason, details } as ReleaseRecord['refusal'],
          })
        : transition(record, state);
    return { ok: false, result: { record: validated(next), refused: { reason, details } } };
  };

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
    mainHead: input.mainHead ?? null,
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
  const security = need<Json>(input, 'security');
  const results = [
    checkRuntime(need(input, 'runtime'), need(input, 'releasedDigest')),
    checkEntryDocuments(need(input, 'pages'), need(input, 'entryAssets')),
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

function cleanup(input: Json): Outcome {
  const records = need<unknown[]>(input, 'records');
  if (!Array.isArray(records)) throw new UsageError('"records" must be a list');
  // Each stored record is validated in full before any digest in it can reach a delete (S2).
  const validRecords = records.map((record) => validated(record as ReleaseRecord));
  const digests = computeDeleteSet({
    records: validRecords,
    knownGood: optionalPointer<KnownGood>(input, 'knownGood', validateKnownGood),
    latestCandidate: optionalPointer<{ releaseId: string }>(
      input,
      'latestCandidate',
      validateLatestCandidate,
    ),
    deployedDigest: input.deployedDigest ?? null,
  } as CleanupInput);
  return { ok: true, result: { digests } };
}

function checkAwsCli(input: Json): Outcome {
  const check = checkAwsCliVersion(need<string>(input, 'versionOutput'));
  return { ok: check.ok, result: check };
}
