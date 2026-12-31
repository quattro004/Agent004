import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { runCli, type CliIo } from '../../lib/delivery/cli.js';
import type { ChangeSet } from '../../lib/delivery/classify.js';
import { validateRecord, type KnownGood, type ReleaseRecord } from '../../lib/delivery/record.js';
import { buildRecord } from './build-record.js';

const fixtureDir = join(dirname(fileURLToPath(import.meta.url)), 'fixtures');
const fixture = (name: string) =>
  JSON.parse(readFileSync(join(fixtureDir, `${name}.json`), 'utf8')) as ChangeSet;

const owner = 'quattro004';
const accountId = '123456789012';
const digest = (n: number) => `sha256:${n.toString(16).padStart(64, '0')}`;

/**
 * The fields the tests read from a command's JSON output. A command returns only some of
 * them; the tests that read an absent field assert it is absent with `toBeUndefined`.
 */
interface CliOutput {
  ok: boolean;
  message: string;
  markdown: string;
  url: string;
  digests: string[];
  runs: { releaseId: string; runId: string }[];
  plan: { stack: string; changeSetId: string }[];
  record: ReleaseRecord;
  latestCandidate: { releaseId: string } | null;
  knownGood: KnownGood;
  refused: { reason: string; details: string[] };
  verification: { result: 'pass' | 'fail'; checks: { name: string; result: 'pass' | 'fail' }[] };
  mismatches: Record<string, string[]>;
}

/** An in-memory stand-in for the file system and the two output streams. */
function harness(files: Record<string, unknown>) {
  const written: Record<string, string> = {};
  let stdout = '';
  let stderr = '';
  const io: CliIo = {
    readFile: (path) => {
      if (!(path in files)) throw new Error(`ENOENT ${path}`);
      const value = files[path];
      return typeof value === 'string' ? value : JSON.stringify(value);
    },
    writeFile: (path, text) => {
      written[path] = text;
    },
    stdout: (text) => {
      stdout += text;
    },
    stderr: (text) => {
      stderr += text;
    },
  };
  return {
    run: (...argv: string[]) => runCli(argv, io),
    out: () => JSON.parse(stdout || 'null') as CliOutput,
    stdout: () => stdout,
    stderr: () => stderr,
    written,
  };
}

const noChanges = {
  'MaxHeight-Agent': fixture('agent-no-changes'),
  'MaxHeight-Frontend': fixture('frontend-no-changes'),
};

function prepareInput(overrides: Record<string, unknown> = {}) {
  const { classification: _c, state: _s, ...base } = buildRecord();
  return {
    ...base,
    changeSets: { ...noChanges, 'MaxHeight-Agent': fixture('agent-image-only') },
    changedPaths: ['packages/infra/lib/agent-stack.ts'],
    ...overrides,
  };
}

describe('delivery CLI: dispatch', () => {
  test('an unknown command exits non-zero and says how to use it', () => {
    const h = harness({});

    expect(h.run('frobnicate')).toBe(2);
    expect(h.stderr()).toContain('Unknown command frobnicate');
    expect(h.stderr()).toContain('prepare');
  });

  test('no command exits non-zero', () => {
    expect(harness({}).run()).toBe(2);
  });

  test('a command with no --input exits non-zero', () => {
    const h = harness({});

    expect(h.run('prepare')).toBe(2);
    expect(h.stderr()).toContain('--input');
  });

  test('an unreadable input file exits non-zero', () => {
    expect(harness({}).run('prepare', '--input', 'missing.json')).toBe(2);
  });

  test('input that is not JSON exits non-zero', () => {
    expect(harness({ 'in.json': '{nope' }).run('prepare', '--input', 'in.json')).toBe(2);
  });

  test('--output writes the JSON to a file instead of stdout', () => {
    const h = harness({ 'in.json': prepareInput() });

    expect(h.run('prepare', '--input', 'in.json', '--output', 'out.json')).toBe(0);
    expect(h.stdout()).toBe('');
    expect(JSON.parse(h.written['out.json']).record.state).toBe('prepared');
  });
});

describe('delivery CLI: prepare', () => {
  test('a routine candidate becomes a valid prepared record and the latest candidate', () => {
    const h = harness({ 'in.json': prepareInput() });

    expect(h.run('prepare', '--input', 'in.json')).toBe(0);
    const { record, latestCandidate } = h.out();
    expect(record.state).toBe('prepared');
    expect(record.classification).toEqual({
      class: 'routine',
      components: ['agent-image'],
      reasons: [],
    });
    expect(validateRecord(record)).toEqual([]);
    expect(latestCandidate).toEqual({
      releaseId: record.releaseId,
      commit: record.commit,
      preparedAt: record.preparedAt,
    });
  });

  test('a persona change is prepared as a behavior change', () => {
    const h = harness({
      'in.json': prepareInput({ changedPaths: ['packages/agent/src/personality/persona.ts'] }),
    });

    expect(h.run('prepare', '--input', 'in.json')).toBe(0);
    expect(h.out().record.classification.class).toBe('behavior-change');
    expect(h.out().record.state).toBe('prepared');
  });

  test('a first release (baseline commit unknown) is prepared as a behavior change', () => {
    const h = harness({ 'in.json': prepareInput({ changedPaths: 'unknown' }) });

    expect(h.run('prepare', '--input', 'in.json')).toBe(0);
    expect(h.out().record.state).toBe('prepared');
    expect(h.out().record.classification).toEqual({
      class: 'behavior-change',
      components: ['agent-image'],
      reasons: ['baseline commit unknown'],
    });
    expect(validateRecord(h.out().record)).toEqual([]);
    expect(h.out().latestCandidate).not.toBeNull();
  });

  // PR #125 review, second batch, finding 2: after a partial or failed release the known-good
  // commit may not describe what is live. If B deployed a persona change and failed
  // verification, then C that restores A's persona diffs A to C and sees nothing, though the
  // live behavior changes from B to C. The templates carry the image URI and the site keys, so
  // a live template that is not the known-good release's means the commit cannot be trusted.
  describe('a baseline that no longer matches the known-good release', () => {
    const known = { 'MaxHeight-Agent': 'c'.repeat(64), 'MaxHeight-Frontend': 'c'.repeat(64) };

    test('is prepared as a behavior change even when the diff shows no persona change', () => {
      const h = harness({
        'in.json': prepareInput({
          knownGoodTemplateSha256: { ...known, 'MaxHeight-Agent': 'e'.repeat(64) },
        }),
      });

      expect(h.run('prepare', '--input', 'in.json')).toBe(0);
      expect(h.out().record.classification).toEqual({
        class: 'behavior-change',
        components: ['agent-image'],
        reasons: ['production does not match the known-good release'],
      });
      expect(validateRecord(h.out().record)).toEqual([]);
    });

    // PR #125 review, third batch, finding 6: the known-good commit is not what is live, so the
    // approval summary must not present it as "Deployed now" or link a comparison from it.
    test('records the deployed revision as unknown, never as the known-good commit', () => {
      const h = harness({
        'in.json': prepareInput({
          deployedCommitBefore: 'f'.repeat(40),
          knownGoodTemplateSha256: { ...known, 'MaxHeight-Agent': 'e'.repeat(64) },
        }),
      });

      h.run('prepare', '--input', 'in.json');

      expect(h.out().record.deployedCommitBefore).toBe('unknown');
      expect(validateRecord(h.out().record)).toEqual([]);
    });

    test('keeps the known-good commit as the deployed revision when production matches it', () => {
      const h = harness({
        'in.json': prepareInput({
          deployedCommitBefore: 'f'.repeat(40),
          knownGoodTemplateSha256: known,
        }),
      });

      h.run('prepare', '--input', 'in.json');

      expect(h.out().record.deployedCommitBefore).toBe('f'.repeat(40));
    });

    test('also applies when the known-good release recorded no hash for a stack', () => {
      const h = harness({
        'in.json': prepareInput({ knownGoodTemplateSha256: { 'MaxHeight-Agent': 'c'.repeat(64) } }),
      });

      h.run('prepare', '--input', 'in.json');

      expect(h.out().record.classification.reasons).toEqual([
        'production does not match the known-good release',
      ]);
    });

    test('is not an escalation when the live templates are the known-good release', () => {
      const h = harness({ 'in.json': prepareInput({ knownGoodTemplateSha256: known }) });

      h.run('prepare', '--input', 'in.json');

      expect(h.out().record.classification.class).toBe('routine');
    });

    test('still refuses an infrastructure change, which escalation never softens', () => {
      const h = harness({
        'in.json': prepareInput({
          knownGoodTemplateSha256: { ...known, 'MaxHeight-Agent': 'e'.repeat(64) },
          changeSets: { ...noChanges, 'MaxHeight-Frontend': fixture('frontend-added-resource') },
        }),
      });

      h.run('prepare', '--input', 'in.json');

      expect(h.out().record.refusal?.reason).toBe('infrastructure');
    });

    test('rejects a malformed known-good hash map instead of trusting the baseline', () => {
      const h = harness({ 'in.json': prepareInput({ knownGoodTemplateSha256: 'nope' }) });

      expect(h.run('prepare', '--input', 'in.json')).toBe(2);
      expect(h.stderr()).toContain('"knownGoodTemplateSha256" must be an object');
    });
  });

  test.each([
    [
      'infrastructure',
      { changeSets: { ...noChanges, 'MaxHeight-Frontend': fixture('frontend-added-resource') } },
      'infrastructure',
    ],
  ])(
    'a %s candidate is recorded as refused and is not a latest candidate',
    (_name, input, reason) => {
      const h = harness({ 'in.json': prepareInput(input) });

      // A refusal is a normal outcome of prepare, not a red build (release-workflow.md).
      expect(h.run('prepare', '--input', 'in.json')).toBe(0);
      expect(h.out().record.state).toBe('refused');
      expect(h.out().record.refusal?.reason).toBe(reason);
      expect(h.out().latestCandidate).toBeNull();
      expect(validateRecord(h.out().record)).toEqual([]);
    },
  );

  test('a rollback is not supported yet and exits non-zero (tasks.md C8)', () => {
    const h = harness({ 'in.json': prepareInput({ kind: 'rollback', rollbackOf: 'x' }) });

    expect(h.run('prepare', '--input', 'in.json')).toBe(2);
    expect(h.stderr()).toContain('rollback');
  });

  test('a missing stack response is refused, never a no-op', () => {
    const h = harness({
      'in.json': prepareInput({ changeSets: { 'MaxHeight-Agent': fixture('agent-no-changes') } }),
    });

    h.run('prepare', '--input', 'in.json');

    expect(h.out().record.refusal?.reason).toBe('infrastructure');
  });

  // PR #125 review, finding 1: the workflow used to build the list inside `$(...)`, where a
  // failed `git diff` yielded `[]` and a persona change slipped through as routine. The paths
  // now arrive as the raw `git diff -z` file, and anything but a complete file is an error.
  describe('changedPathsFile (a NUL-separated git diff -z file)', () => {
    const fileInput = (overrides: Record<string, unknown> = {}) =>
      prepareInput({ changedPaths: undefined, changedPathsFile: 'paths.bin', ...overrides });

    test('a persona path in the file makes a behavior change', () => {
      const h = harness({
        'in.json': fileInput(),
        'paths.bin': 'README.md\0packages/agent/src/personality/persona.ts\0',
      });

      expect(h.run('prepare', '--input', 'in.json')).toBe(0);
      expect(h.out().record.classification).toEqual({
        class: 'behavior-change',
        components: ['agent-image'],
        reasons: ['system prompt or persona source changed'],
      });
    });

    test('a path with a space or a newline is read whole, not split', () => {
      const h = harness({
        'in.json': fileInput(),
        'paths.bin': 'docs/a b.md\0packages/agent/src/personality/a\nb.ts\0',
      });

      expect(h.run('prepare', '--input', 'in.json')).toBe(0);
      // The newline inside a persona-directory name is an unreadable path, so it fails closed.
      expect(h.out().record.refusal?.reason).toBe('infrastructure');
    });

    test('other paths leave a routine candidate routine', () => {
      const h = harness({ 'in.json': fileInput(), 'paths.bin': 'README.md\0docs/x.md\0' });

      expect(h.run('prepare', '--input', 'in.json')).toBe(0);
      expect(h.out().record.classification.class).toBe('routine');
    });

    test('an empty file means no changed paths', () => {
      const h = harness({ 'in.json': fileInput(), 'paths.bin': '' });

      expect(h.run('prepare', '--input', 'in.json')).toBe(0);
      expect(h.out().record.classification.class).toBe('routine');
    });

    test('a file that cannot be read is an error, never an empty list', () => {
      const h = harness({ 'in.json': fileInput() });

      expect(h.run('prepare', '--input', 'in.json')).toBe(2);
      expect(h.stderr()).toContain('"changedPathsFile" could not be read');
      expect(h.stdout()).toBe('');
    });

    test('a file cut off mid-path is an error, because the rest could be a persona path', () => {
      const h = harness({
        'in.json': fileInput(),
        'paths.bin': 'README.md\0packages/agent/src/personal',
      });

      expect(h.run('prepare', '--input', 'in.json')).toBe(2);
      expect(h.stderr()).toContain('"changedPathsFile" is incomplete');
      expect(h.stdout()).toBe('');
    });

    test('a list and a file together are ambiguous, so they are an error', () => {
      const h = harness({
        'in.json': fileInput({ changedPaths: ['README.md'] }),
        'paths.bin': 'README.md\0',
      });

      expect(h.run('prepare', '--input', 'in.json')).toBe(2);
      expect(h.stderr()).toContain('only one of "changedPaths" and "changedPathsFile"');
    });

    test('a file that is not a path string is an error', () => {
      const h = harness({ 'in.json': fileInput({ changedPathsFile: 7 }) });

      expect(h.run('prepare', '--input', 'in.json')).toBe(2);
      expect(h.stderr()).toContain('"changedPathsFile" must be a file path');
    });
  });
});

describe('delivery CLI: check-release', () => {
  const approval = (comment = '') => ({
    state: 'approved',
    user: { login: owner },
    comment,
    environments: [{ name: 'production' }],
  });
  const candidate = buildRecord();

  function releaseInput(overrides: Record<string, unknown> = {}) {
    return {
      record: candidate,
      recordSha256: 'a'.repeat(64),
      expectedRecordSha256: 'a'.repeat(64),
      owner,
      approvals: [approval()],
      auditPassed: true,
      latestCandidate: { releaseId: candidate.releaseId, commit: candidate.commit },
      mainHead: candidate.commit,
      currentBaseline: candidate.baseline,
      missingChangeSets: [],
      now: '2026-12-18T11:00:00Z',
      ...overrides,
    };
  }

  // PR #125 review, finding 3: the owner approves what prepare published. Prepare's job
  // outputs are held by GitHub, so no AWS role can change the hash the release compares to.
  describe('the record is the one prepare wrote', () => {
    test('a stored record whose hash differs is refused as stale, before approval is read', () => {
      const h = harness({
        'in.json': releaseInput({
          recordSha256: '1'.repeat(64),
          expectedRecordSha256: '2'.repeat(64),
          // Would be rejected on approval grounds, so the reason proves the hash is read first.
          approvals: [{ ...approval(), user: { login: 'someone-else' } }],
        }),
      });

      expect(h.run('check-release', '--input', 'in.json')).toBe(1);
      expect(h.out().refused).toEqual({
        reason: 'stale',
        details: ['the stored record is not the one prepare wrote'],
      });
      expect(h.out().record).toMatchObject({ state: 'refused', refusal: { reason: 'stale' } });
      expect(validateRecord(h.out().record)).toEqual([]);
    });

    test.each(['recordSha256', 'expectedRecordSha256'])(
      'a missing %s is bad input, never a skipped check',
      (field) => {
        const h = harness({ 'in.json': releaseInput({ [field]: undefined }) });

        expect(h.run('check-release', '--input', 'in.json')).toBe(2);
        expect(h.stderr()).toContain(`The input needs "${field}"`);
      },
    );
  });

  test('an owner-approved fresh candidate is approved', () => {
    const h = harness({ 'in.json': releaseInput() });

    expect(h.run('check-release', '--input', 'in.json')).toBe(0);
    expect(h.out().record).toMatchObject({
      state: 'approved',
      approver: owner,
      approvedAt: '2026-12-18T11:00:00Z',
    });
    expect(validateRecord(h.out().record)).toEqual([]);
  });

  test('a behavior change needs the golden-set comment, and records the confirmation', () => {
    const behavior = buildRecord({
      classification: { class: 'behavior-change', components: ['agent-image'], reasons: [] },
    });
    const without = harness({
      'in.json': releaseInput({ record: behavior, approvals: [approval('lgtm')] }),
    });
    const withComment = harness({
      'in.json': releaseInput({ record: behavior, approvals: [approval('golden-set reviewed')] }),
    });

    expect(without.run('check-release', '--input', 'in.json')).toBe(1);
    expect(without.out().refused.reason).toBe('rejected');
    expect(withComment.run('check-release', '--input', 'in.json')).toBe(0);
    expect(withComment.out().record.confirmations).toEqual({ goldenSet: true });
    expect(validateRecord(withComment.out().record)).toEqual([]);
  });

  test('a first release, prepared with an unknown baseline commit, needs the golden-set comment', () => {
    const prepared = harness({ 'in.json': prepareInput({ changedPaths: 'unknown' }) });
    expect(prepared.run('prepare', '--input', 'in.json')).toBe(0);
    const first = prepared.out().record;
    const input = (comment: string) =>
      releaseInput({
        record: first,
        approvals: [approval(comment)],
        latestCandidate: { releaseId: first.releaseId, commit: first.commit },
        mainHead: first.commit,
        currentBaseline: first.baseline,
      });

    const without = harness({ 'in.json': input('lgtm') });
    const withComment = harness({ 'in.json': input('golden-set reviewed') });

    expect(first.baseline.knownGoodReleaseId).toBeNull();
    expect(without.run('check-release', '--input', 'in.json')).toBe(1);
    expect(withComment.run('check-release', '--input', 'in.json')).toBe(0);
    expect(withComment.out().record.state).toBe('approved');
  });

  test('another approver exits non-zero with reason rejected, and the record is rejected', () => {
    const h = harness({
      'in.json': releaseInput({ approvals: [{ ...approval(), user: { login: 'someone-else' } }] }),
    });

    expect(h.run('check-release', '--input', 'in.json')).toBe(1);
    expect(h.out().refused.reason).toBe('rejected');
    expect(h.out().record.state).toBe('rejected');
  });

  test('a failed audit exits non-zero with reason audit', () => {
    const h = harness({ 'in.json': releaseInput({ auditPassed: false }) });

    expect(h.run('check-release', '--input', 'in.json')).toBe(1);
    expect(h.out().refused.reason).toBe('audit');
    expect(h.out().record.state).toBe('refused');
  });

  test('a candidate that is no longer the main head ends superseded and exits non-zero', () => {
    const h = harness({ 'in.json': releaseInput({ mainHead: 'f'.repeat(40) }) });

    expect(h.run('check-release', '--input', 'in.json')).toBe(1);
    expect(h.out().refused.reason).toBe('superseded');
    expect(h.out().record.state).toBe('superseded');
    expect(validateRecord(h.out().record)).toEqual([]);
  });

  test('a candidate whose main head is not a string is a bad input, not superseded', () => {
    const h = harness({ 'in.json': releaseInput({ mainHead: 42 }) });

    expect(h.run('check-release', '--input', 'in.json')).toBe(2);
    expect(h.stderr()).toContain('The input "mainHead" must be a string');
  });

  test('a candidate whose change set has gone ends refused as stale', () => {
    const h = harness({ 'in.json': releaseInput({ missingChangeSets: ['MaxHeight-Agent'] }) });

    expect(h.run('check-release', '--input', 'in.json')).toBe(1);
    expect(h.out().refused).toEqual({
      reason: 'stale',
      details: ['MaxHeight-Agent: change set no longer exists'],
    });
    expect(h.out().record).toMatchObject({ state: 'refused', refusal: { reason: 'stale' } });
    expect(validateRecord(h.out().record)).toEqual([]);
  });

  test('only a prepared record can be released', () => {
    const h = harness({ 'in.json': releaseInput({ record: buildRecord({ state: 'verified' }) }) });

    expect(h.run('check-release', '--input', 'in.json')).toBe(2);
  });
});

// PR #125 review, findings 5 and 3: what is executed is decided from the approved record, and
// each change set must still be the one that was prepared. Anything else is a refusal, never
// a skip, because a skipped stack can still pass verification.
describe('delivery CLI: plan-execute', () => {
  const changeSetArn = (stack: string, uuid: string) =>
    `arn:aws:cloudformation:us-west-2:${accountId}:changeSet/md-release-20261218T101500Z-abc1234/${uuid}`;
  const agentUuid = '11111111-1111-4111-8111-111111111111';
  const frontendUuid = '22222222-2222-4222-8222-222222222222';
  const executable = (stack: string, uuid: string) => ({
    id: changeSetArn(stack, uuid),
    status: 'CREATE_COMPLETE',
    executionStatus: 'AVAILABLE',
  });
  const approved = (components: ('agent-image' | 'site-content')[]) =>
    buildRecord({
      state: 'approved',
      approver: owner,
      approvedAt: '2026-12-18T11:00:00Z',
      classification: { class: 'routine', components, reasons: [] },
    });

  function planInput(overrides: Record<string, unknown> = {}) {
    const record = approved(['agent-image']);
    return {
      record,
      changeSets: {
        'MaxHeight-Agent': executable('MaxHeight-Agent', agentUuid),
        'MaxHeight-Frontend': null,
      },
      expectedChangeSetIds: { 'MaxHeight-Agent': agentUuid, 'MaxHeight-Frontend': frontendUuid },
      observed: {
        agentImageDigest: record.artifacts.agentImage.digest,
        siteBundleSha256: record.artifacts.siteBundle.sha256,
        siteBundleVersionId: record.artifacts.siteBundle.versionId,
      },
      // Read again just before executing: the candidate is still the latest and the main head,
      // and production is as it was at preparation.
      latestCandidate: {
        releaseId: record.releaseId,
        commit: record.commit,
        preparedAt: record.preparedAt,
      },
      mainHead: record.commit,
      currentBaseline: record.baseline,
      ...overrides,
    };
  }

  const refusedDetails = (h: ReturnType<typeof harness>) => h.out().refused.details;

  // PR #125 review, second batch, finding 3: archiving and the template reads run after the
  // check's freshness reads, and a merge or a newer candidate in that window was invisible to
  // `plan-execute`, so a superseded candidate could still execute.
  describe('refuses a candidate that went out of date since the check', () => {
    function expectRefused(h: ReturnType<typeof harness>, reason: string, details: string[]) {
      expect(h.run('plan-execute', '--input', 'in.json')).toBe(1);
      expect(h.out().refused).toEqual({ reason, details });
      expect(h.out().record).toMatchObject({ state: 'refused', refusal: { reason } });
      expect(h.out().plan).toBeUndefined();
      expect(validateRecord(h.out().record)).toEqual([]);
    }

    test('a merge landed on main', () => {
      const h = harness({ 'in.json': planInput({ mainHead: 'f'.repeat(40) }) });

      expectRefused(h, 'superseded', ['the candidate is no longer the main head']);
    });

    test('a newer candidate was prepared', () => {
      const h = harness({
        'in.json': planInput({
          latestCandidate: {
            releaseId: '20261218T120000Z-fffffff',
            commit: 'f'.repeat(40),
            preparedAt: '2026-12-18T12:00:00Z',
          },
        }),
      });

      expectRefused(h, 'superseded', ['a newer candidate has been prepared']);
    });

    test('the main head could not be read', () => {
      const h = harness({ 'in.json': planInput({ mainHead: undefined }) });

      expectRefused(h, 'superseded', ['the main head could not be read']);
    });

    test('a main head that is not a string is a bad input, not an unreadable one', () => {
      const h = harness({ 'in.json': planInput({ mainHead: 42 }) });

      expect(h.run('plan-execute', '--input', 'in.json')).toBe(2);
      expect(h.stderr()).toContain('The input "mainHead" must be a string');
    });

    test('production changed under the candidate', () => {
      const { currentBaseline } = planInput() as unknown as {
        currentBaseline: { stackStatus: Record<string, string> };
      };
      const h = harness({
        'in.json': planInput({
          currentBaseline: {
            ...currentBaseline,
            stackStatus: {
              ...currentBaseline.stackStatus,
              'MaxHeight-Agent': 'UPDATE_ROLLBACK_COMPLETE',
            },
          },
        }),
      });

      expectRefused(h, 'stale', ['MaxHeight-Agent: stack status changed']);
    });
  });

  test('plans only the stacks the record releases, by change set ID', () => {
    const h = harness({ 'in.json': planInput() });

    expect(h.run('plan-execute', '--input', 'in.json')).toBe(0);
    expect(h.out().plan).toEqual([
      { stack: 'MaxHeight-Agent', changeSetId: changeSetArn('MaxHeight-Agent', agentUuid) },
    ]);
  });

  test('plans the agent first, then the site, when the record releases both', () => {
    const record = approved(['agent-image', 'site-content']);
    const h = harness({
      'in.json': planInput({
        record,
        changeSets: {
          'MaxHeight-Frontend': executable('MaxHeight-Frontend', frontendUuid),
          'MaxHeight-Agent': executable('MaxHeight-Agent', agentUuid),
        },
      }),
    });

    expect(h.run('plan-execute', '--input', 'in.json')).toBe(0);
    expect(h.out().plan.map((entry: { stack: string }) => entry.stack)).toEqual([
      'MaxHeight-Agent',
      'MaxHeight-Frontend',
    ]);
  });

  test('a change set for a component the record does not release is left alone', () => {
    const h = harness({
      'in.json': planInput({
        changeSets: {
          'MaxHeight-Agent': executable('MaxHeight-Agent', agentUuid),
          'MaxHeight-Frontend': { id: 'x', status: 'FAILED', executionStatus: 'UNAVAILABLE' },
        },
        observed: {
          agentImageDigest: approved(['agent-image']).artifacts.agentImage.digest,
          siteBundleSha256: 'not-read-for-an-agent-only-release',
        },
      }),
    });

    expect(h.run('plan-execute', '--input', 'in.json')).toBe(0);
    expect(h.out().plan).toHaveLength(1);
  });

  describe('refuses, as stale, and records the refusal', () => {
    function expectStale(h: ReturnType<typeof harness>, details: string[]) {
      expect(h.run('plan-execute', '--input', 'in.json')).toBe(1);
      expect(h.out().refused).toEqual({ reason: 'stale', details });
      expect(h.out().record).toMatchObject({ state: 'refused', refusal: { reason: 'stale' } });
      expect(h.out().plan).toBeUndefined();
      expect(validateRecord(h.out().record)).toEqual([]);
    }

    test('a required change set that could not be read, which used to be skipped', () => {
      const h = harness({
        'in.json': planInput({
          changeSets: { 'MaxHeight-Agent': null, 'MaxHeight-Frontend': null },
        }),
      });

      expectStale(h, ['MaxHeight-Agent: change set could not be read']);
    });

    test.each([
      ['not finished', { status: 'CREATE_IN_PROGRESS', executionStatus: 'UNAVAILABLE' }],
      ['failed', { status: 'FAILED', executionStatus: 'UNAVAILABLE' }],
      ['already obsolete', { status: 'CREATE_COMPLETE', executionStatus: 'OBSOLETE' }],
      ['already executed', { status: 'CREATE_COMPLETE', executionStatus: 'EXECUTE_COMPLETE' }],
    ])('a change set that is %s', (_name, state) => {
      const h = harness({
        'in.json': planInput({
          changeSets: {
            'MaxHeight-Agent': { ...executable('MaxHeight-Agent', agentUuid), ...state },
            'MaxHeight-Frontend': null,
          },
        }),
      });

      expectStale(h, ['MaxHeight-Agent: change set is not executable']);
    });

    test('a change set deleted and recreated under the same name since prepare', () => {
      const h = harness({
        'in.json': planInput({
          changeSets: {
            'MaxHeight-Agent': executable(
              'MaxHeight-Agent',
              '99999999-9999-4999-8999-999999999999',
            ),
            'MaxHeight-Frontend': null,
          },
        }),
      });

      expectStale(h, ['MaxHeight-Agent: change set was replaced since prepare']);
    });

    test('a change set ID that prepare did not publish', () => {
      const h = harness({
        'in.json': planInput({ expectedChangeSetIds: { 'MaxHeight-Frontend': frontendUuid } }),
      });

      expectStale(h, ['MaxHeight-Agent: the change set ID from prepare is missing']);
    });

    test('an agent image whose digest differs from the approved one', () => {
      const h = harness({
        'in.json': planInput({
          observed: {
            agentImageDigest: `sha256:${'e'.repeat(64)}`,
            siteBundleSha256: 'unused',
          },
        }),
      });

      expectStale(h, ['the agent image differs from the one that was approved']);
    });

    test('a site bundle whose hash differs from the approved one', () => {
      const record = approved(['site-content']);
      const h = harness({
        'in.json': planInput({
          record,
          changeSets: {
            'MaxHeight-Agent': null,
            'MaxHeight-Frontend': executable('MaxHeight-Frontend', frontendUuid),
          },
          observed: { agentImageDigest: 'unused', siteBundleSha256: 'f'.repeat(64) },
        }),
      });

      expectStale(h, ['the site bundle differs from the one that was approved']);
    });

    test('a site bundle that was replaced at the same key and holds the approved bytes', () => {
      const record = approved(['site-content']);
      const h = harness({
        'in.json': planInput({
          record,
          changeSets: {
            'MaxHeight-Agent': null,
            'MaxHeight-Frontend': executable('MaxHeight-Frontend', frontendUuid),
          },
          observed: {
            agentImageDigest: 'unused',
            siteBundleSha256: record.artifacts.siteBundle.sha256,
            siteBundleVersionId: 'version-written-later',
          },
        }),
      });

      expectStale(h, ['the site bundle was replaced after it was approved']);
    });

    test('says what changed without repeating an ARN or an account ID', () => {
      const h = harness({
        'in.json': planInput({
          changeSets: {
            'MaxHeight-Agent': executable(
              'MaxHeight-Agent',
              '99999999-9999-4999-8999-999999999999',
            ),
            'MaxHeight-Frontend': null,
          },
        }),
      });

      h.run('plan-execute', '--input', 'in.json');

      expect(JSON.stringify(refusedDetails(h))).not.toMatch(/arn:|\d{12}/);
    });
  });

  test('only an approved record can be executed', () => {
    const h = harness({ 'in.json': planInput({ record: buildRecord({ state: 'prepared' }) }) });

    expect(h.run('plan-execute', '--input', 'in.json')).toBe(2);
    expect(h.stderr()).toContain('Only an approved record can be executed, not prepared');
  });
});

describe('delivery CLI: record', () => {
  test('applies a legal transition and validates the result', () => {
    const h = harness({
      'in.json': {
        record: buildRecord({ state: 'approved' }),
        to: 'releasing',
        patch: { startedAt: '2026-12-18T11:01:00Z' },
      },
    });

    expect(h.run('record', '--input', 'in.json')).toBe(0);
    expect(h.out().record).toMatchObject({ state: 'releasing', startedAt: '2026-12-18T11:01:00Z' });
  });

  test('an illegal transition exits 2 (bad input), not 1 (a refusal)', () => {
    const h = harness({ 'in.json': { record: buildRecord(), to: 'verified' } });

    expect(h.run('record', '--input', 'in.json')).toBe(2);
    expect(h.stderr()).toContain('Illegal release state transition prepared -> verified');
  });

  test('a failure with no reason exits 2', () => {
    const h = harness({ 'in.json': { record: buildRecord({ state: 'releasing' }), to: 'failed' } });

    expect(h.run('record', '--input', 'in.json')).toBe(2);
  });

  test('a verified record moves the known-good pointer', () => {
    const h = harness({
      'in.json': {
        record: buildRecord({ state: 'verifying' }),
        to: 'verified',
        patch: { verification: { result: 'pass', checks: [] } },
        knownGood: { current: '20261217T090000Z-0000001', history: ['20261217T090000Z-0000001'] },
      },
    });

    expect(h.run('record', '--input', 'in.json')).toBe(0);
    expect(h.out().knownGood).toEqual({
      current: '20261218T101500Z-abc1234',
      history: ['20261218T101500Z-abc1234', '20261217T090000Z-0000001'],
    });
  });

  // R6/R7: nothing becomes known-good on a failed or missing verification, and a patch
  // cannot rewrite what was prepared.
  test('verified without a passing verification exits 2 and promotes nothing', () => {
    for (const patch of [{}, { verification: { result: 'fail', checks: [] } }]) {
      const h = harness({
        'in.json': { record: buildRecord({ state: 'verifying' }), to: 'verified', patch },
      });

      expect(h.run('record', '--input', 'in.json')).toBe(2);
      expect(h.stdout()).toBe('');
    }
  });

  test('a patch that rewrites the candidate exits 2', () => {
    const h = harness({
      'in.json': {
        record: buildRecord({ state: 'approved' }),
        to: 'releasing',
        patch: { commit: 'f'.repeat(40) },
      },
    });

    expect(h.run('record', '--input', 'in.json')).toBe(2);
    expect(h.stderr()).toContain('A transition cannot change commit');
  });

  test('any other transition leaves the known-good pointer out of the output', () => {
    const h = harness({ 'in.json': { record: buildRecord(), to: 'approved' } });

    h.run('record', '--input', 'in.json');

    expect(h.out()).not.toHaveProperty('knownGood');
  });

  test('a run that found a releasing record with no live run marks it interrupted', () => {
    const h = harness({
      'in.json': { record: buildRecord({ state: 'releasing' }), interrupted: true },
    });

    expect(h.run('record', '--input', 'in.json')).toBe(0);
    expect(h.out().record).toMatchObject({ state: 'failed', failureReason: 'interrupted' });
  });

  // The record is written back whole, so the stranded approved record must still be valid.
  test('an approved record with no live run is marked interrupted and stays valid', () => {
    const h = harness({
      'in.json': { record: buildRecord({ state: 'approved' }), interrupted: true },
    });

    expect(h.run('record', '--input', 'in.json')).toBe(0);
    expect(h.out().record).toMatchObject({ state: 'failed', failureReason: 'interrupted' });
  });
});

describe('delivery CLI: summary', () => {
  test('renders the sanitized markdown for a record', () => {
    const h = harness({ 'in.json': { record: buildRecord(), accountId } });

    expect(h.run('summary', '--input', 'in.json')).toBe(0);
    expect(h.out().markdown).toContain('### Max Height release candidate 20261218T101500Z-abc1234');
  });

  test('refuses sensitive content, exits non-zero, and does not echo it', () => {
    const record = buildRecord({
      classification: {
        class: 'infrastructure',
        components: [],
        reasons: ['mail owner@example.com'],
      },
    });
    const h = harness({ 'in.json': { record, accountId } });

    expect(h.run('summary', '--input', 'in.json')).toBe(1);
    expect(h.stderr()).toContain('sensitive');
    expect(h.stderr() + h.stdout()).not.toContain('owner@example.com');
  });
});

describe('delivery CLI: verify', () => {
  const passing = {
    releasedDigest: digest(1),
    runtime: { status: 'READY', imageDigest: digest(1) },
    entryAssets: ['index-abc123.js'],
    siteMarker: 'e'.repeat(64),
    releaseMarker: { status: 200, body: JSON.stringify({ site: 'e'.repeat(64) }) },
    pages: ['/', '/privacy', '/auth/callback'].map((path) => ({
      path,
      status: 200,
      html: '<script src="/assets/index-abc123.js">',
    })),
    security: {
      headers: {
        'content-security-policy': "default-src 'self'",
        'x-content-type-options': 'nosniff',
        'x-frame-options': 'DENY',
        'referrer-policy': 'no-referrer',
        'strict-transport-security': 'max-age=1',
      },
      redirect: { status: 301, location: 'https://example.invalid/' },
    },
    signedOutRuntime: { status: 403, contentType: 'application/json', body: '{}' },
  };

  test('all five checks passing exits zero', () => {
    const h = harness({ 'in.json': passing });

    expect(h.run('verify', '--input', 'in.json')).toBe(0);
    expect(h.out().verification).toEqual({
      result: 'pass',
      checks: [
        { name: 'runtime', result: 'pass' },
        { name: 'site-entry-assets', result: 'pass' },
        { name: 'site-release-marker', result: 'pass' },
        { name: 'security', result: 'pass' },
        { name: 'signed-out-runtime', result: 'pass' },
      ],
    });
  });

  test('a site whose entry assets match but whose release marker is stale fails', () => {
    const h = harness({
      'in.json': {
        ...passing,
        releaseMarker: { status: 200, body: JSON.stringify({ site: 'f'.repeat(64) }) },
      },
    });

    expect(h.run('verify', '--input', 'in.json')).toBe(1);
    expect(h.out().mismatches).toEqual({
      'site-release-marker': ["the site's release marker is not this release's"],
    });
  });

  test('a failing check exits non-zero and names the mismatch', () => {
    const h = harness({
      'in.json': {
        ...passing,
        signedOutRuntime: { status: 200, contentType: 'application/json', body: '{}' },
      },
    });

    expect(h.run('verify', '--input', 'in.json')).toBe(1);
    expect(h.out().verification.result).toBe('fail');
    expect(h.out().mismatches).toEqual({
      'signed-out-runtime': ['status is 200, not an authorization error'],
    });
  });
});

describe('delivery CLI: cleanup', () => {
  const records = [1, 2, 3].map((n) =>
    buildRecord({
      releaseId: `2026121${n}T090000Z-000000${n}`,
      state: 'verified',
      artifacts: { ...buildRecord().artifacts, agentImage: { digest: digest(n), assetHash: 'h' } },
    }),
  );
  const cleanupInput = (overrides: Record<string, unknown> = {}) => ({
    images: [1, 2, 3].map((n) => ({ imageDigest: digest(n), imageTags: [`md-release-h${n}`] })),
    records,
    knownGood: { current: records[2].releaseId, history: [records[2].releaseId] },
    latestCandidate: null,
    deployedDigest: digest(3),
    liveDigest: digest(3),
    ...overrides,
  });

  test('prints the digests that may be deleted', () => {
    const h = harness({ 'in.json': cleanupInput() });

    expect(h.run('cleanup', '--input', 'in.json')).toBe(0);
    expect(h.out()).toEqual({ digests: [digest(1), digest(2)] });
  });

  // PR #125 review, second batch, findings 6 and 10: a record cannot make an image deletable.
  test('deletes only release-tagged images from the listing, whatever a record names', () => {
    const h = harness({
      'in.json': cleanupInput({
        images: [
          { imageDigest: digest(1), imageTags: ['md-release-h1'] },
          { imageDigest: digest(2), imageTags: null },
          { imageDigest: digest(4), imageTags: ['md-release-orphan'] },
        ],
      }),
    });

    expect(h.run('cleanup', '--input', 'in.json')).toBe(0);
    expect(h.out()).toEqual({ digests: [digest(1), digest(4)] });
  });

  test.each([
    ['images that are not a list', { images: 'nope' }],
    ['an image that is not an object', { images: [null] }],
    [
      'an image whose tags are not a list',
      { images: [{ imageDigest: digest(1), imageTags: 'x' }] },
    ],
    ['an image tag that is not a string', { images: [{ imageDigest: digest(1), imageTags: [1] }] }],
  ])('exits 2 for %s', (_name, overrides) => {
    const h = harness({ 'in.json': cleanupInput(overrides) });

    expect(h.run('cleanup', '--input', 'in.json')).toBe(2);
    expect(h.stdout()).toBe('');
  });

  test('exits 1 rather than guess when the known-good pointer is missing', () => {
    const h = harness({ 'in.json': cleanupInput({ knownGood: null }) });

    expect(h.run('cleanup', '--input', 'in.json')).toBe(1);
  });

  // PR #125 review, third batch, finding 3.
  test('keeps the digest production is running now', () => {
    const h = harness({ 'in.json': cleanupInput({ liveDigest: digest(1) }) });

    expect(h.run('cleanup', '--input', 'in.json')).toBe(0);
    expect(h.out()).toEqual({ digests: [digest(2)] });
  });

  test.each([
    ['missing', undefined],
    ['null', null],
  ])('exits 1 rather than guess when the live digest is %s', (_name, liveDigest) => {
    const h = harness({ 'in.json': cleanupInput({ liveDigest }) });

    expect(h.run('cleanup', '--input', 'in.json')).toBe(1);
    expect(h.stdout()).toBe('');
  });

  // S2: the store is trusted by later runs, so a stored record that does not validate
  // stops the cleanup instead of contributing a digest to a delete command.
  test.each([
    ['a record that is not valid', { records: [...records, { ...records[0], commit: 'x' }] }],
    [
      'a forged digest',
      {
        records: [
          ...records,
          {
            ...records[0],
            releaseId: '20261219T090000Z-0000009',
            artifacts: {
              ...records[0].artifacts,
              agentImage: { digest: 'latest --repository-name other', assetHash: 'h' },
            },
          },
        ],
      },
    ],
    ['records that are not a list', { records: 'nope' }],
    ['a malformed known-good pointer', { knownGood: { current: 'x', history: ['x'] } }],
    [
      'a known-good history that does not start at current',
      { knownGood: { current: records[2].releaseId, history: [records[0].releaseId] } },
    ],
    ['a malformed latest candidate', { latestCandidate: { releaseId: 'x' } }],
  ])('exits 2 for %s, with nothing on stdout', (_name, overrides) => {
    const h = harness({ 'in.json': cleanupInput(overrides) });

    expect(h.run('cleanup', '--input', 'in.json')).toBe(2);
    expect(h.stdout()).toBe('');
    expect(h.stderr() + h.stdout()).not.toContain('--repository-name');
  });
});

// R7: the contract's exit codes. 2 is malformed input, validation or an illegal transition;
// 1 is a refusal or a failed check; 0 is done.
describe('delivery CLI: malformed input exits 2', () => {
  test.each([
    ['null changedPaths', { changedPaths: null }],
    ['changedPaths that is a string', { changedPaths: 'packages/agent/src/personality/x.ts' }],
    ['a changedPaths entry that is not a string', { changedPaths: [1] }],
    ['changeSets that is not an object', { changeSets: 'nope' }],
    ['null changeSets', { changeSets: null }],
    ['a base record that is not valid', { commit: 'abc' }],
  ])('prepare with %s', (_name, overrides) => {
    const h = harness({ 'in.json': prepareInput(overrides) });

    expect(h.run('prepare', '--input', 'in.json')).toBe(2);
    expect(h.stdout()).toBe('');
  });

  test('a stored record that is not valid is refused by every command that reads one', () => {
    const bad = { ...buildRecord(), state: 'done' };
    const inputs: [string, Record<string, unknown>][] = [
      [
        'check-release',
        { record: bad, owner, approvals: [], now: 'x', currentBaseline: {}, missingChangeSets: [] },
      ],
      ['record', { record: bad, to: 'approved' }],
      ['record', { record: bad, interrupted: true }],
      ['summary', { record: bad, accountId }],
    ];
    for (const [command, input] of inputs) {
      const h = harness({ 'in.json': input });

      expect(h.run(command, '--input', 'in.json')).toBe(2);
      expect(h.stdout()).toBe('');
    }
  });

  test('a malformed latest candidate or known-good pointer exits 2', () => {
    const candidate = buildRecord();
    const checkInput = {
      record: candidate,
      owner,
      approvals: [],
      auditPassed: true,
      mainHead: candidate.commit,
      currentBaseline: candidate.baseline,
      missingChangeSets: [],
      now: '2026-12-18T11:00:00Z',
    };
    const bad: [string, string, Record<string, unknown>][] = [
      ['check-release', 'latestCandidate', { ...checkInput, latestCandidate: { releaseId: 7 } }],
      [
        'record',
        'knownGood',
        {
          record: buildRecord({ state: 'verifying' }),
          to: 'verified',
          patch: { verification: { result: 'pass', checks: [] } },
          knownGood: { current: 'nope', history: [] },
        },
      ],
    ];
    for (const [command, , input] of bad) {
      const h = harness({ 'in.json': input });

      expect(h.run(command, '--input', 'in.json')).toBe(2);
    }
  });

  test('a quoted persona path is refused as infrastructure, not released (R1)', () => {
    const h = harness({
      'in.json': prepareInput({
        changedPaths: ['"packages/agent/src/personality/caf\\303\\251.ts"'],
      }),
    });

    expect(h.run('prepare', '--input', 'in.json')).toBe(0);
    expect(h.out().record).toMatchObject({
      state: 'refused',
      refusal: { reason: 'infrastructure' },
    });
    expect(h.out().latestCandidate).toBeNull();
  });
});

describe('delivery CLI: probe-url (PR #125 review, finding 13)', () => {
  const arn = 'arn:aws:bedrock-agentcore:us-west-2:123456789012:runtime/max_height-AbC123';

  test('prints the signed-out probe URL on the site, not on AgentCore', () => {
    const h = harness({ 'in.json': { siteUrl: 'https://max.example.com/', runtimeArn: arn } });

    expect(h.run('probe-url', '--input', 'in.json')).toBe(0);
    expect(h.out().url).toBe(
      'https://max.example.com/runtimes/arn%3Aaws%3Abedrock-agentcore%3Aus-west-2%3A123456789012%3Aruntime%2Fmax_height-AbC123/invocations?qualifier=DEFAULT',
    );
  });

  test('a site that is not https exits 2 and never echoes the input', () => {
    const h = harness({ 'in.json': { siteUrl: 'http://max.example.com', runtimeArn: arn } });

    expect(h.run('probe-url', '--input', 'in.json')).toBe(2);
    expect(h.stderr()).toContain('https');
    expect(h.stderr()).not.toContain(arn);
  });

  test('input without the runtime ARN exits 2', () => {
    const h = harness({ 'in.json': { siteUrl: 'https://max.example.com' } });

    expect(h.run('probe-url', '--input', 'in.json')).toBe(2);
    expect(h.stderr()).toContain('runtimeArn');
  });
});

describe('delivery CLI: check-image-delete (PR #125 review, finding 15)', () => {
  const digest = `sha256:${'b'.repeat(64)}`;

  test('a clean response exits 0', () => {
    const h = harness({ 'in.json': { response: { imageIds: [{ imageDigest: digest }] } } });

    expect(h.run('check-image-delete', '--input', 'in.json')).toBe(0);
    expect(h.out()).toMatchObject({ ok: true, failures: [] });
  });

  test('a per-image failure exits 1 and says which code, without the reason', () => {
    const h = harness({
      'in.json': {
        response: {
          failures: [
            {
              failureCode: 'KmsError',
              failureReason: 'arn:aws:kms:us-west-2:123456789012:key/x',
              imageId: { imageDigest: digest },
            },
          ],
        },
      },
    });

    expect(h.run('check-image-delete', '--input', 'in.json')).toBe(1);
    expect(h.out().message).toBe('Cleanup could not delete 1 image: KmsError (1).');
    expect(h.stdout()).not.toContain('123456789012');
  });

  test('a response it cannot read exits 2, so cleanup is never reported clean', () => {
    const h = harness({ 'in.json': { response: { failures: 'none' } } });

    expect(h.run('check-image-delete', '--input', 'in.json')).toBe(2);
    expect(h.stderr()).toContain('The delete response could not be read');
  });

  // An empty answer from aws becomes a null response; that must read as unreadable, not as a missing flag.
  test.each([
    ['no response', {}],
    ['a null response', { response: null }],
  ])('%s exits 2 and says the response could not be read', (_name, input) => {
    const h = harness({ 'in.json': input });

    expect(h.run('check-image-delete', '--input', 'in.json')).toBe(2);
    expect(h.stderr()).toContain('The delete response could not be read');
  });
});

// PR #125 review, third batch, finding 1: a change set is approved by its ID alone, so the
// template it was created from must be the one this run synthesized, the one that names the
// recorded archive key and image tag.
describe('delivery CLI: check-change-set-templates', () => {
  const expected = { 'MaxHeight-Agent': 'a'.repeat(64), 'MaxHeight-Frontend': 'b'.repeat(64) };

  test('exits 0 when every change set was made from the synthesized template', () => {
    const h = harness({ 'in.json': { expected, actual: { ...expected } } });

    expect(h.run('check-change-set-templates', '--input', 'in.json')).toBe(0);
  });

  test('a stack with no change set is left to the classifier, not refused here', () => {
    const h = harness({
      'in.json': { expected, actual: { 'MaxHeight-Agent': expected['MaxHeight-Agent'] } },
    });

    expect(h.run('check-change-set-templates', '--input', 'in.json')).toBe(0);
  });

  test('exits 1 and names the stack whose change set came from another template', () => {
    const h = harness({
      'in.json': { expected, actual: { ...expected, 'MaxHeight-Frontend': 'c'.repeat(64) } },
    });

    expect(h.run('check-change-set-templates', '--input', 'in.json')).toBe(1);
    expect(h.out().message).toBe(
      'The change set for MaxHeight-Frontend was not made from the template this run built.',
    );
  });

  test.each([
    ['an actual hash that is not a sha256', { 'MaxHeight-Agent': 'nope' }],
    ['an actual hash that is empty', { 'MaxHeight-Agent': '' }],
    ['an actual list', ['x']],
  ])('exits 2 for %s, never treating it as a match', (_name, actual) => {
    const h = harness({ 'in.json': { expected, actual } });

    expect(h.run('check-change-set-templates', '--input', 'in.json')).toBe(2);
    expect(h.stderr()).not.toContain('Unknown command');
  });

  test('exits 2 when a built template has no hash to compare with', () => {
    const h = harness({
      'in.json': { expected: { 'MaxHeight-Agent': '' }, actual: { 'MaxHeight-Agent': '' } },
    });

    expect(h.run('check-change-set-templates', '--input', 'in.json')).toBe(2);
    expect(h.stderr()).not.toContain('Unknown command');
  });
});

// PR #125 review, fourth batch, finding 1: a tag the prepare role can pre-create is no proof of
// what was built. CDK skips both build and push when the tag already exists, so an image this
// run built is compared with the registry's, and one that already existed must be a digest a
// release attested (a release record, or what production runs).
describe('delivery CLI: check-image-provenance', () => {
  const digest = `sha256:${'a'.repeat(64)}`;
  const config = `sha256:${'b'.repeat(64)}`;
  const other = `sha256:${'c'.repeat(64)}`;
  const hash = '1'.repeat(64);
  const otherHash = '2'.repeat(64);
  const attested = (assetHash: string, attestedDigest: string) => ({
    assetHash,
    digest: attestedDigest,
  });
  const base = {
    assetHash: hash,
    digest,
    registryConfigDigest: config,
    localImageId: null,
    attestedImages: [],
  };

  test.each([
    ['the registry config digest (classic image store)', config],
    ['the registry manifest digest (containerd image store)', digest],
  ])('a fresh push whose local image ID is %s exits 0', (_name, localImageId) => {
    const h = harness({ 'in.json': { ...base, localImageId } });

    expect(h.run('check-image-provenance', '--input', 'in.json')).toBe(0);
  });

  test('a fresh push whose registry image is not the local one exits 1, whatever is attested', () => {
    const h = harness({
      'in.json': { ...base, localImageId: other, attestedImages: [attested(hash, digest)] },
    });

    expect(h.run('check-image-provenance', '--input', 'in.json')).toBe(1);
    expect(h.out().message).toBe('The image in the repository is not the one this run built.');
  });

  test('a reused image that a release attested for this asset hash exits 0', () => {
    const h = harness({
      'in.json': {
        ...base,
        attestedImages: [attested(otherHash, other), attested(hash, digest)],
      },
    });

    expect(h.run('check-image-provenance', '--input', 'in.json')).toBe(0);
  });

  // PR #125 review: a tag pre-created for a new asset hash pointing at an older attested
  // digest must not pass, or the release would verify an image this candidate never built.
  test('a reused digest attested only for a different asset hash exits 1', () => {
    const h = harness({
      'in.json': { ...base, attestedImages: [attested(otherHash, digest)] },
    });

    expect(h.run('check-image-provenance', '--input', 'in.json')).toBe(1);
    expect(h.out().message).toBe(
      'The image tag existed before this run and no release or running runtime vouches for it.',
    );
  });

  test('a reused image that no release attests exits 1', () => {
    const h = harness({ 'in.json': { ...base, attestedImages: [attested(hash, other)] } });

    expect(h.run('check-image-provenance', '--input', 'in.json')).toBe(1);
    expect(h.out().message).toBe(
      'The image tag existed before this run and no release or running runtime vouches for it.',
    );
  });

  test('an empty local image ID means the image was not built here', () => {
    const h = harness({ 'in.json': { ...base, localImageId: '', attestedImages: [] } });

    expect(h.run('check-image-provenance', '--input', 'in.json')).toBe(1);
  });

  test.each([
    ['a digest that is not a sha256', { digest: 'nope' }],
    ['a local image ID that is not a sha256', { localImageId: 'latest' }],
    ['an asset hash that is not hex', { assetHash: 'latest' }],
    ['an attested entry holding a non-digest', { attestedImages: [attested(hash, 'nope')] }],
    ['an attested entry without an asset hash', { attestedImages: [{ digest }] }],
    ['an attested value that is not a list', { attestedImages: digest }],
    ['a registry config digest that is not a sha256', { registryConfigDigest: 'x' }],
  ])('exits 2 for %s, never treating it as a match', (_name, change) => {
    const h = harness({ 'in.json': { ...base, localImageId: config, ...change } });

    expect(h.run('check-image-provenance', '--input', 'in.json')).toBe(2);
    expect(h.stderr()).not.toContain('Unknown command');
  });
});

// PR #125 review, third batch, finding 4: the tags are read again right before a delete.
describe('delivery CLI: check-image-tags', () => {
  test.each([
    ['one release tag', ['md-release-h1']],
    ['two release tags', ['md-release-h1', 'md-release-h2']],
  ])('%s exits 0', (_name, imageTags) => {
    const h = harness({ 'in.json': { imageTags } });

    expect(h.run('check-image-tags', '--input', 'in.json')).toBe(0);
  });

  test.each([
    ['an untagged image (null)', null],
    ['an image with an empty tag list', []],
    ['a foreign tag beside a release tag', ['md-release-h1', 'latest']],
  ])('%s exits 1, so it is never deleted', (_name, imageTags) => {
    const h = harness({ 'in.json': { imageTags } });

    expect(h.run('check-image-tags', '--input', 'in.json')).toBe(1);
    expect(h.out().message).toContain('not tagged only by releases');
  });

  test('an input without imageTags exits 2', () => {
    const h = harness({ 'in.json': {} });

    expect(h.run('check-image-tags', '--input', 'in.json')).toBe(2);
  });
});

// PR #125 review, second batch, finding 4: `prepare` can still write the archive until the
// frontend stack's BucketDeployment reads it, so the object version it was approved at is
// checked again immediately before that stack runs and again after it completes.
describe('delivery CLI: check-site-bundle', () => {
  const record = buildRecord();

  test('the approved version is still the current one', () => {
    const h = harness({
      'in.json': { record, observedVersionId: record.artifacts.siteBundle.versionId },
    });

    expect(h.run('check-site-bundle', '--input', 'in.json')).toBe(0);
    expect(h.out()).toMatchObject({ ok: true });
  });

  test('a version written after the approval exits 1 and names neither version', () => {
    const h = harness({ 'in.json': { record, observedVersionId: 'version-written-later' } });

    expect(h.run('check-site-bundle', '--input', 'in.json')).toBe(1);
    expect(h.out().message).toBe('The site bundle was replaced after it was approved.');
    expect(h.stdout()).not.toContain('version-written-later');
  });

  test.each([
    ['no version', {}],
    ['an empty version', { observedVersionId: '' }],
    ['a null version', { observedVersionId: null }],
  ])('%s could not be read, so the release is not trusted', (_name, extra) => {
    const h = harness({ 'in.json': { record, ...extra } });

    expect(h.run('check-site-bundle', '--input', 'in.json')).toBe(1);
    expect(h.out().message).toBe('The site bundle version could not be read.');
  });

  test('a failed release may be recorded as site-bundle-changed', () => {
    const h = harness({
      'in.json': {
        record: buildRecord({
          state: 'releasing',
          approver: owner,
          approvedAt: '2026-12-18T11:00:00Z',
          startedAt: '2026-12-18T11:05:00Z',
        }),
        to: 'failed',
        patch: { failureReason: 'site-bundle-changed', endedAt: '2026-12-18T11:10:00Z' },
      },
    });

    expect(h.run('record', '--input', 'in.json')).toBe(0);
    expect(h.out().record).toMatchObject({ state: 'failed', failureReason: 'site-bundle-changed' });
  });
});

describe('delivery CLI: in-flight-runs (PR #125 review, finding 11)', () => {
  test('names the runs behind stranded records and leaves this run out', () => {
    const h = harness({
      'in.json': {
        ownReleaseId: '20261218T101500Z-abc1234',
        records: [
          buildRecord({ releaseId: '20261218T101500Z-abc1234', state: 'verifying' }),
          buildRecord({
            releaseId: '20261217T101500Z-abc1233',
            state: 'releasing',
            runUrl: 'https://github.com/quattro004/Agent004/actions/runs/777',
          }),
          buildRecord({ releaseId: '20261216T101500Z-abc1232', state: 'verified' }),
        ],
      },
    });

    expect(h.run('in-flight-runs', '--input', 'in.json')).toBe(0);
    expect(h.out()).toEqual({ runs: [{ releaseId: '20261217T101500Z-abc1233', runId: '777' }] });
  });

  test('a record that fails the schema exits 2 instead of being trusted', () => {
    const h = harness({
      'in.json': {
        ownReleaseId: '20261218T101500Z-abc1234',
        records: [{ ...buildRecord({ state: 'releasing' }), commit: 'not-a-sha' }],
      },
    });

    expect(h.run('in-flight-runs', '--input', 'in.json')).toBe(2);
    expect(h.stderr()).toContain('The record is not valid');
  });
});

describe('delivery CLI: describe-aws-error (PR #125 review, finding 8)', () => {
  test('prints the safe message for a failed call and exits 0', () => {
    const h = harness({
      'in.json': {
        stderr:
          'An error occurred (AccessDenied) when calling the PutObject operation: User: arn:aws:sts::123456789012:assumed-role/x is not authorized',
      },
    });

    expect(h.run('describe-aws-error', '--input', 'in.json')).toBe(0);
    expect(h.out()).toEqual({ message: 'AccessDenied (PutObject)' });
    expect(h.stdout()).not.toContain('123456789012');
  });

  test('input without stderr exits 2', () => {
    expect(harness({ 'in.json': {} }).run('describe-aws-error', '--input', 'in.json')).toBe(2);
  });
});

describe('delivery CLI: check-aws-cli (R9)', () => {
  const banner = (v: string) => `aws-cli/${v} Python/3.13.2 Linux/6.8 exe/x86_64 prompt/off\n`;

  test('a new enough CLI exits 0', () => {
    const h = harness({ 'in.json': { versionOutput: banner('2.27.1') } });

    expect(h.run('check-aws-cli', '--input', 'in.json')).toBe(0);
    expect(h.out().ok).toBe(true);
  });

  test('an old CLI exits 1 and says what to do', () => {
    const h = harness({ 'in.json': { versionOutput: banner('2.17.0') } });

    expect(h.run('check-aws-cli', '--input', 'in.json')).toBe(1);
    expect(h.out().message).toContain('2.22.5');
  });

  test('input without the version output exits 2', () => {
    expect(harness({ 'in.json': {} }).run('check-aws-cli', '--input', 'in.json')).toBe(2);
  });
});
