import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  HISTORY_LENGTH,
  STATES,
  markInterrupted,
  promoteKnownGood,
  transition,
  validateKnownGood,
  validateLatestCandidate,
  validateRecord,
  type ReleaseRecord,
  type ReleaseState,
} from '../../lib/delivery/record.js';

const sha = 'a'.repeat(40);
const digest = `sha256:${'b'.repeat(64)}`;
const hex = 'c'.repeat(64);

function record(overrides: Partial<ReleaseRecord> = {}): ReleaseRecord {
  return {
    releaseId: '20261218T101500Z-abc1234',
    kind: 'release',
    commit: sha,
    deployedCommitBefore: 'unknown',
    classification: { class: 'routine', components: ['agent-image'], reasons: [] },
    artifacts: {
      agentImage: { digest, assetHash: 'd1' },
      siteBundle: { objectKey: 'site.zip', versionId: 'version-approved', sha256: hex },
      entryAssets: ['index-abc123.js'],
      siteMarker: hex,
      assembly: 'releases/20261218T101500Z-abc1234/assembly/',
      templateSha256: { 'MaxHeight-Agent': hex, 'MaxHeight-Frontend': hex },
    },
    baseline: {
      knownGoodReleaseId: null,
      stackStatus: {
        'MaxHeight-Agent': 'UPDATE_COMPLETE',
        'MaxHeight-Frontend': 'UPDATE_COMPLETE',
      },
      deployedTemplateSha256: { 'MaxHeight-Agent': hex, 'MaxHeight-Frontend': hex },
      drift: [],
      hardStopActive: false,
    },
    state: 'prepared',
    runUrl: 'https://github.com/quattro004/Agent004/actions/runs/123',
    preparedAt: '2026-12-18T10:15:00Z',
    ...overrides,
  };
}

describe('ReleaseRecord transitions (data-model.md)', () => {
  // Every edge in the state diagram, and only those.
  const legal: [ReleaseState, ReleaseState][] = [
    ['prepared', 'superseded'],
    ['prepared', 'refused'],
    ['prepared', 'rejected'],
    ['prepared', 'approved'],
    ['approved', 'refused'],
    ['approved', 'releasing'],
    ['approved', 'failed'],
    ['releasing', 'failed'],
    ['releasing', 'verifying'],
    ['verifying', 'verified'],
    ['verifying', 'failed'],
  ];
  const patch: Partial<Record<ReleaseState, Partial<ReleaseRecord>>> = {
    refused: { refusal: { reason: 'stale', details: [] } },
    failed: { failureReason: 'change-set-failed' },
    verified: { verification: { result: 'pass', checks: [] } },
  };

  test.each(legal)('%s -> %s is legal', (from, to) => {
    expect(transition(record({ state: from }), to, patch[to]).state).toBe(to);
  });

  const illegal = STATES.flatMap((from) =>
    STATES.filter((to) => !legal.some(([f, t]) => f === from && t === to)).map(
      (to): [ReleaseState, ReleaseState] => [from, to],
    ),
  );

  test.each(illegal)('%s -> %s throws', (from, to) => {
    expect(() => transition(record({ state: from }), to, patch[to])).toThrow(
      `Illegal release state transition ${from} -> ${to}`,
    );
  });

  test('a refusal must say why', () => {
    expect(() => transition(record(), 'refused')).toThrow('refusal');
  });

  test('a failure must say why', () => {
    expect(() => transition(record({ state: 'releasing' }), 'failed')).toThrow('failureReason');
  });

  test('does not mutate the record it was given', () => {
    const before = record();
    transition(before, 'approved');

    expect(before.state).toBe('prepared');
  });

  // R6: what was prepared is what gets released; a transition records progress, it never
  // rewrites the candidate.
  test.each([
    ['classification', { classification: { class: 'routine', components: [], reasons: [] } }],
    ['artifacts', { artifacts: record().artifacts }],
    ['commit', { commit: 'f'.repeat(40) }],
    ['kind', { kind: 'rollback' }],
    ['releaseId', { releaseId: '20261218T101500Z-fffffff' }],
    ['rollbackOf', { rollbackOf: '20261218T101500Z-fffffff' }],
    ['baseline', { baseline: record().baseline }],
  ] as [string, Partial<ReleaseRecord>][])('a transition cannot overwrite %s', (field, change) => {
    expect(() => transition(record(), 'approved', change)).toThrow(
      `A transition cannot change ${field}`,
    );
  });

  test('a transition can still record progress fields', () => {
    const approved = transition(record(), 'approved', {
      approver: 'octocat',
      approvedAt: '2026-12-18T10:16:00Z',
      confirmations: { goldenSet: true },
    });

    expect(approved.approver).toBe('octocat');
  });

  describe('verifying -> verified needs a passing verification (FR-016)', () => {
    const verifying = (): ReleaseRecord => record({ state: 'verifying' });

    test('without a verification', () => {
      expect(() => transition(verifying(), 'verified')).toThrow('verification');
    });

    test.each(['fail', 'timeout'] as const)('with a %s verification', (result) => {
      expect(() =>
        transition(verifying(), 'verified', { verification: { result, checks: [] } }),
      ).toThrow('verification');
    });

    test('a record already holding a passing verification may become verified', () => {
      const withPass = record({
        state: 'verifying',
        verification: { result: 'pass', checks: [] },
      });

      expect(transition(withPass, 'verified').state).toBe('verified');
    });
  });
});

describe('interrupted releases', () => {
  // An approved record whose run died before it started releasing (PR #125 review, finding 11).
  test.each(['approved', 'releasing', 'verifying'] as const)(
    'a %s record with no live run fails as interrupted',
    (state) => {
      const result = markInterrupted(record({ state }));

      expect(result.state).toBe('failed');
      expect(result.failureReason).toBe('interrupted');
    },
  );

  test.each(['prepared', 'verified', 'failed', 'refused'] as const)(
    'a %s record is left alone',
    (state) => {
      const before = record({ state });

      expect(markInterrupted(before)).toBe(before);
    },
  );
});

describe('known-good pointer', () => {
  const verified = (releaseId: string) => record({ releaseId, state: 'verified' });
  const id = (n: number) => `20261218T10150${n}Z-abc123${n}`;

  test('only a verified release becomes known-good (FR-018)', () => {
    for (const state of STATES.filter((s) => s !== 'verified')) {
      expect(() => promoteKnownGood(null, record({ state }))).toThrow('verified');
    }
  });

  test('the first verified release starts the history', () => {
    expect(promoteKnownGood(null, verified(id(1)))).toEqual({ current: id(1), history: [id(1)] });
  });

  test('history is newest first and keeps the last 5', () => {
    let pointer = promoteKnownGood(null, verified(id(1)));
    for (const n of [2, 3, 4, 5, 6, 7]) pointer = promoteKnownGood(pointer, verified(id(n)));

    expect(HISTORY_LENGTH).toBe(5);
    expect(pointer.current).toBe(id(7));
    expect(pointer.history).toEqual([id(7), id(6), id(5), id(4), id(3)]);
  });

  test('rolling back to an earlier release moves it to the front once', () => {
    const pointer = { current: id(3), history: [id(3), id(2), id(1)] };

    expect(promoteKnownGood(pointer, verified(id(1))).history).toEqual([id(1), id(3), id(2)]);
  });
});

describe('stored pointers (S2)', () => {
  const id = (n: number) => `20261218T10150${n}Z-abc123${n}`;

  test('a known-good pointer is the current release first in a history of at most 5', () => {
    expect(validateKnownGood({ current: id(1), history: [id(1), id(2)] })).toEqual([]);
  });

  test.each([
    ['not an object', 'x'],
    ['a malformed current', { current: 'x', history: ['x'] }],
    ['history that does not start with current', { current: id(1), history: [id(2)] }],
    ['an empty history', { current: id(1), history: [] }],
    ['history longer than 5', { current: id(1), history: [1, 1, 2, 3, 4, 5].map(id) }],
    ['a malformed history entry', { current: id(1), history: [id(1), 'x'] }],
    ['an extra field', { current: id(1), history: [id(1)], x: 1 }],
  ])('rejects a known-good pointer that is %s', (_name, pointer) => {
    expect(validateKnownGood(pointer)).not.toEqual([]);
  });

  test('a latest-candidate pointer names a release and its commit', () => {
    expect(validateLatestCandidate({ releaseId: id(1), commit: sha })).toEqual([]);
    expect(
      validateLatestCandidate({
        releaseId: id(1),
        commit: sha,
        preparedAt: '2026-12-18T10:15:00Z',
      }),
    ).toEqual([]);
  });

  test.each([
    ['not an object', 1],
    ['a malformed release ID', { releaseId: 7, commit: sha }],
    ['a malformed commit', { releaseId: id(1), commit: 'abc' }],
    ['a malformed preparedAt', { releaseId: id(1), commit: sha, preparedAt: 'soon' }],
    ['an extra field', { releaseId: id(1), commit: sha, x: 1 }],
  ])('rejects a latest-candidate pointer that is %s', (_name, pointer) => {
    expect(validateLatestCandidate(pointer)).not.toEqual([]);
  });
});

describe('record validation against release-record.schema.json', () => {
  const schema = JSON.parse(
    readFileSync(
      join(
        dirname(fileURLToPath(import.meta.url)),
        '..',
        '..',
        '..',
        '..',
        'specs',
        '004-continuous-delivery',
        'contracts',
        'release-record.schema.json',
      ),
      'utf8',
    ),
  ) as { properties: { state: { enum: string[] } }; required: string[] };

  test('the states are exactly the schema states', () => {
    expect([...STATES].sort()).toEqual([...schema.properties.state.enum].sort());
  });

  test('a prepared record is valid', () => {
    expect(validateRecord(record())).toEqual([]);
  });

  test('every required field is required', () => {
    for (const field of schema.required) {
      const broken: Record<string, unknown> = { ...record() };
      delete broken[field];

      expect(validateRecord(broken)).toContainEqual(expect.stringContaining(field));
    }
  });

  test.each([
    ['a short commit', { commit: 'abc123' }],
    ['an unknown state', { state: 'done' }],
    ['a malformed release ID', { releaseId: '2026-12-18' }],
    ['a run URL outside this repository', { runUrl: 'https://example.com/runs/1' }],
    ['an unknown extra field', { surprise: true }],
    [
      'an unknown component',
      { classification: { class: 'routine', components: ['database'], reasons: [] } },
    ],
  ])('rejects %s', (_name, overrides) => {
    expect(validateRecord({ ...record(), ...overrides }).length).toBeGreaterThan(0);
  });

  // PR #125 review (second batch), finding 8: the CLI prints these lines to the public run log,
  // and a stored record or pointer can hold any key at all, so a key name (an email, an ARN)
  // must never be repeated. The line names the object, which is ours, and says one is present.
  describe('an unknown field name is never echoed', () => {
    const LEAK = 'owner@example.com';
    const valid = record();
    const id = (n: number) => `20261218T10150${n}Z-abc123${n}`;

    test.each([
      ['the record', validateRecord({ ...valid, [LEAK]: 1 })],
      ['artifacts', validateRecord({ ...valid, artifacts: { ...valid.artifacts, [LEAK]: 1 } })],
      ['confirmations', validateRecord({ ...valid, confirmations: { [LEAK]: true } })],
      ['a known-good pointer', validateKnownGood({ current: id(1), history: [id(1)], [LEAK]: 1 })],
      [
        'a latest-candidate pointer',
        validateLatestCandidate({ releaseId: id(1), commit: sha, [LEAK]: 1 }),
      ],
    ])('in %s', (_name, errors) => {
      expect(errors).toContainEqual(expect.stringMatching(/not allowed/));
      expect(JSON.stringify(errors)).not.toContain(LEAK);
    });
  });

  test('the artifacts must carry the site marker verify compares the live site against', () => {
    const { siteMarker: _marker, ...withoutMarker } = record().artifacts;

    expect(validateRecord({ ...record(), artifacts: withoutMarker })).toContainEqual(
      expect.stringContaining('siteMarker'),
    );
  });

  test('a rollback must name its target', () => {
    expect(validateRecord(record({ kind: 'rollback' }))).toContainEqual(
      expect.stringContaining('rollbackOf'),
    );
  });

  test('a refused record needs a refusal', () => {
    expect(validateRecord(record({ state: 'refused' }))).toContainEqual(
      expect.stringContaining('refusal'),
    );
  });

  test('a failed record needs a failureReason', () => {
    expect(validateRecord(record({ state: 'failed' }))).toContainEqual(
      expect.stringContaining('failureReason'),
    );
    expect(validateRecord(record({ state: 'failed', failureReason: 'interrupted' }))).toEqual([]);
    expect(
      validateRecord(record({ state: 'failed', failureReason: 'site-bundle-changed' })),
    ).toEqual([]);
  });

  test('a behavior change past approval needs the golden-set confirmation', () => {
    const behavior = {
      classification: { class: 'behavior-change' as const, components: [], reasons: [] },
      state: 'approved' as const,
    };

    expect(validateRecord(record(behavior))).toContainEqual(expect.stringContaining('goldenSet'));
    expect(validateRecord(record({ ...behavior, confirmations: { goldenSet: true } }))).toEqual([]);
  });

  test('rejects a value that is not an object', () => {
    expect(validateRecord('nope')).toEqual(['record must be an object']);
  });

  // R6: the whole schema, not just the fields a release acts on. A stored record is trusted
  // by later runs, so every shape the schema fixes is checked on every read.
  const valid = record();
  const broken: [string, Record<string, unknown>][] = [
    ['an unknown refusal reason', { refusal: { reason: 'because', details: [] } }],
    ['a refusal without details', { refusal: { reason: 'stale' } }],
    ['an extra refusal field', { refusal: { reason: 'stale', details: [], x: 1 } }],
    ['an unknown failureReason', { failureReason: 'oops' }],
    ['a non-string approver', { approver: 7 }],
    ['an unknown confirmation', { confirmations: { goldenSet: true, other: true } }],
    ['a non-boolean goldenSet', { confirmations: { goldenSet: 'yes' } }],
    ['a bad humanCheck result', { confirmations: { humanCheck: { result: 'maybe' } } }],
    ['an unknown verification result', { verification: { result: 'ok', checks: [] } }],
    ['verification checks that are not a list', { verification: { result: 'pass', checks: 1 } }],
    [
      'a verification check with a bad result',
      { verification: { result: 'pass', checks: [{ name: 'a', result: 'meh' }] } },
    ],
    ['a malformed rollbackOf', { rollbackOf: 'yesterday' }],
    ['a malformed deployedCommitBefore', { deployedCommitBefore: 'abc' }],
    ['a timestamp that is not a date', { preparedAt: 'soon' }],
    ['an approvedAt that is not a date', { approvedAt: 'later' }],
    ['a non-string assembly', { artifacts: { ...valid.artifacts, assembly: 3 } }],
    [
      'an asset hash that is not a string',
      { artifacts: { ...valid.artifacts, agentImage: { digest, assetHash: 1 } } },
    ],
    [
      'an unanchored digest',
      {
        artifacts: { ...valid.artifacts, agentImage: { digest: `${digest}\n--x`, assetHash: 'd' } },
      },
    ],
    [
      'a site bundle without an object key',
      {
        artifacts: {
          ...valid.artifacts,
          siteBundle: { versionId: 'version-approved', sha256: hex },
        },
      },
    ],
    [
      'a site bundle without the object version it was approved at',
      { artifacts: { ...valid.artifacts, siteBundle: { objectKey: 'site.zip', sha256: hex } } },
    ],
    [
      'a site bundle with an empty object version',
      {
        artifacts: {
          ...valid.artifacts,
          siteBundle: { objectKey: 'site.zip', versionId: '', sha256: hex },
        },
      },
    ],
    ['an extra artifacts field', { artifacts: { ...valid.artifacts, extra: 1 } }],
    ['a site marker that is not a sha256', { artifacts: { ...valid.artifacts, siteMarker: 'x' } }],
    ['an unanchored site marker', { artifacts: { ...valid.artifacts, siteMarker: `${hex}\n--x` } }],
    [
      'a template hash that is not a sha256',
      {
        artifacts: {
          ...valid.artifacts,
          templateSha256: { 'MaxHeight-Agent': 'x', 'MaxHeight-Frontend': hex },
        },
      },
    ],
    [
      'a template hash for only one stack',
      { artifacts: { ...valid.artifacts, templateSha256: { 'MaxHeight-Agent': hex } } },
    ],
    [
      'duplicate components',
      {
        classification: {
          class: 'routine',
          components: ['agent-image', 'agent-image'],
          reasons: [],
        },
      },
    ],
    ['non-string reasons', { classification: { class: 'routine', components: [], reasons: [1] } }],
    [
      'an extra classification field',
      { classification: { class: 'routine', components: [], reasons: [], x: 1 } },
    ],
    ['a baseline missing a field', { baseline: { ...valid.baseline, drift: undefined } }],
    [
      'a baseline with a bad known-good ID',
      { baseline: { ...valid.baseline, knownGoodReleaseId: 'x' } },
    ],
    [
      'a baseline with a non-boolean hardStopActive',
      { baseline: { ...valid.baseline, hardStopActive: 'no' } },
    ],
    ['a baseline with non-string drift', { baseline: { ...valid.baseline, drift: [1] } }],
    [
      'a baseline missing a stack status',
      { baseline: { ...valid.baseline, stackStatus: { 'MaxHeight-Agent': 'X' } } },
    ],
    [
      'a baseline template hash that is not a sha256',
      {
        baseline: {
          ...valid.baseline,
          deployedTemplateSha256: { 'MaxHeight-Agent': 'x', 'MaxHeight-Frontend': hex },
        },
      },
    ],
    ['an extra baseline field', { baseline: { ...valid.baseline, x: 1 } }],
  ];

  test.each(broken)('rejects %s', (_name, overrides) => {
    expect(validateRecord({ ...valid, ...overrides }).length).toBeGreaterThan(0);
  });

  test('a null refusal, failureReason and verification are valid', () => {
    expect(
      validateRecord(record({ refusal: null, failureReason: null, verification: null })),
    ).toEqual([]);
  });

  test('a full record with every optional field is valid', () => {
    expect(
      validateRecord(
        record({
          state: 'verified',
          approver: 'octocat',
          confirmations: {
            goldenSet: true,
            hardStop: true,
            humanCheck: { result: 'pass', note: 'ok' },
          },
          verification: { result: 'pass', checks: [{ name: 'smoke', result: 'pass' }] },
          approvedAt: '2026-12-18T10:16:00Z',
          startedAt: '2026-12-18T10:17:00Z',
          endedAt: '2026-12-18T10:20:00Z',
        }),
      ),
    ).toEqual([]);
  });

  test('a failed record with a null failureReason is invalid', () => {
    expect(validateRecord(record({ state: 'failed', failureReason: null }))).not.toEqual([]);
  });
});
