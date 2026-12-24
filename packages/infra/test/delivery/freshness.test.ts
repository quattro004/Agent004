import { checkFreshness, type FreshnessInput } from '../../lib/delivery/freshness.js';
import type { ReleaseRecord } from '../../lib/delivery/record.js';

const hex = 'e'.repeat(64);
const commit = 'a'.repeat(40);
const baseline: ReleaseRecord['baseline'] = {
  knownGoodReleaseId: '20261217T090000Z-0000001',
  stackStatus: { 'MaxHeight-Agent': 'UPDATE_COMPLETE', 'MaxHeight-Frontend': 'UPDATE_COMPLETE' },
  deployedTemplateSha256: { 'MaxHeight-Agent': hex, 'MaxHeight-Frontend': hex },
  drift: [],
  hardStopActive: false,
};

function input(overrides: Partial<FreshnessInput> = {}): FreshnessInput {
  return {
    kind: 'release',
    releaseId: '20261218T101500Z-abc1234',
    commit,
    baseline,
    latestCandidate: { releaseId: '20261218T101500Z-abc1234', commit },
    mainHead: commit,
    currentBaseline: baseline,
    missingChangeSets: [],
    ...overrides,
  };
}

describe('freshness (FR-004, FR-005, research R3)', () => {
  test('the latest candidate at the main head on an unchanged baseline is fresh', () => {
    expect(checkFreshness(input())).toEqual({ fresh: true });
  });

  test('a newer latest-candidate supersedes an older prepared one', () => {
    const result = checkFreshness(
      input({ latestCandidate: { releaseId: '20261218T111500Z-def5678', commit: 'b'.repeat(40) } }),
    );

    expect(result).toMatchObject({ fresh: false, reason: 'superseded' });
  });

  test('no latest-candidate at all is not fresh', () => {
    expect(checkFreshness(input({ latestCandidate: null }))).toMatchObject({
      fresh: false,
      reason: 'superseded',
    });
  });

  test('a forward candidate that is no longer the main head is superseded', () => {
    expect(checkFreshness(input({ mainHead: 'b'.repeat(40) }))).toMatchObject({
      fresh: false,
      reason: 'superseded',
    });
  });

  test('an unreadable main head fails closed rather than passing', () => {
    expect(checkFreshness(input({ mainHead: null }))).toMatchObject({
      fresh: false,
      reason: 'superseded',
    });
  });

  test('a rollback is exempt from the main-head check', () => {
    expect(checkFreshness(input({ kind: 'rollback', mainHead: 'b'.repeat(40) }))).toEqual({
      fresh: true,
    });
  });

  test('a rollback is still superseded by a newer candidate', () => {
    const result = checkFreshness(
      input({
        kind: 'rollback',
        latestCandidate: { releaseId: '20261218T111500Z-def5678', commit: 'b'.repeat(40) },
      }),
    );

    expect(result).toMatchObject({ fresh: false, reason: 'superseded' });
  });

  test.each([
    ['the known-good release', { knownGoodReleaseId: '20261217T120000Z-0000002' }],
    [
      'a stack status',
      {
        stackStatus: {
          'MaxHeight-Agent': 'UPDATE_IN_PROGRESS',
          'MaxHeight-Frontend': 'UPDATE_COMPLETE',
        },
      },
    ],
    [
      'a deployed template',
      { deployedTemplateSha256: { 'MaxHeight-Agent': hex, 'MaxHeight-Frontend': 'f'.repeat(64) } },
    ],
  ])('a changed %s makes the candidate stale', (_name, change) => {
    const result = checkFreshness(input({ currentBaseline: { ...baseline, ...change } }));

    expect(result).toMatchObject({ fresh: false, reason: 'stale' });
  });

  // PR #125 review: a stack mid-update matches its own prepared status, so comparing the two
  // alone let a release run during another update.
  test('a stack still mid-update is stale even though its status has not changed', () => {
    const changing = {
      ...baseline,
      stackStatus: {
        'MaxHeight-Agent': 'UPDATE_IN_PROGRESS',
        'MaxHeight-Frontend': 'UPDATE_COMPLETE',
      },
    };
    const result = checkFreshness(input({ baseline: changing, currentBaseline: changing }));

    expect(result).toMatchObject({ fresh: false, reason: 'stale' });
    expect(result).toHaveProperty('details', [expect.stringContaining('MaxHeight-Agent')]);
  });

  test('a missing change set makes the candidate stale', () => {
    const result = checkFreshness(input({ missingChangeSets: ['MaxHeight-Frontend'] }));

    expect(result).toMatchObject({ fresh: false, reason: 'stale' });
    expect(result).toHaveProperty('details', [expect.stringContaining('MaxHeight-Frontend')]);
  });

  test('superseded is reported before stale', () => {
    const result = checkFreshness(
      input({
        mainHead: 'b'.repeat(40),
        currentBaseline: { ...baseline, knownGoodReleaseId: null },
      }),
    );

    expect(result).toMatchObject({ reason: 'superseded' });
  });
});
