import { computeDeleteSet } from '../../lib/delivery/cleanup.js';
import type { KnownGood, ReleaseRecord } from '../../lib/delivery/record.js';

const digestOf = (n: number) => `sha256:${n.toString(16).padStart(64, '0')}`;
const id = (n: number) => `20261218T10150${n}Z-abc123${n}`;

function recorded(n: number): Pick<ReleaseRecord, 'releaseId' | 'artifacts' | 'state'> {
  return {
    releaseId: id(n),
    state: 'verified',
    artifacts: {
      agentImage: { digest: digestOf(n), assetHash: `h${n}` },
    } as ReleaseRecord['artifacts'],
  };
}

const records = [1, 2, 3, 4, 5, 6, 7, 8].map(recorded);
const knownGood: KnownGood = { current: id(7), history: [id(7), id(6), id(5), id(4), id(3)] };

function deleteSet(overrides: Partial<Parameters<typeof computeDeleteSet>[0]> = {}): string[] {
  return computeDeleteSet({
    records,
    knownGood,
    latestCandidate: { releaseId: id(8) },
    deployedDigest: digestOf(7),
    ...overrides,
  });
}

describe('ECR cleanup delete set (research R10)', () => {
  test('keeps known-good current and history, the latest candidate and the deployed digest', () => {
    // 1 and 2 are the only recorded digests outside every keep rule.
    expect(deleteSet()).toEqual([digestOf(1), digestOf(2)]);
  });

  test('keeps the digest the deployed template references even if no record keeps it', () => {
    expect(deleteSet({ deployedDigest: digestOf(1) })).toEqual([digestOf(2)]);
  });

  test('keeps the latest candidate', () => {
    expect(deleteSet({ latestCandidate: { releaseId: id(1) } })).toEqual([
      digestOf(2),
      digestOf(8),
    ]);
  });

  test('works with no latest candidate', () => {
    expect(deleteSet({ latestCandidate: null })).toEqual([digestOf(1), digestOf(2), digestOf(8)]);
  });

  test('only digests recorded in our release records are ever deleted', () => {
    // The unrecorded digest never appears: the function is never given the repository's images.
    const result = deleteSet();

    expect(
      result.every((digest) => records.some((r) => r.artifacts.agentImage.digest === digest)),
    ).toBe(true);
    expect(result).not.toContain(digestOf(99));
  });

  test('a digest shared by a kept and a deletable record is kept', () => {
    const shared = [
      ...records,
      { ...recorded(9), releaseId: id(9), artifacts: records[0].artifacts },
    ];
    const result = deleteSet({ records: shared, knownGood: { current: id(1), history: [id(1)] } });

    expect(result).not.toContain(digestOf(1));
  });

  test('lists each digest once', () => {
    const duplicated = [...records, { ...records[0], releaseId: id(9) }];

    expect(deleteSet({ records: duplicated }).filter((d) => d === digestOf(1))).toHaveLength(1);
  });

  test('nothing to delete yields an empty set', () => {
    expect(deleteSet({ records: records.slice(2) })).toEqual([]);
    expect(deleteSet({ records: [] })).toEqual([]);
  });

  test.each([
    ['known-good pointer', { knownGood: null }],
    ['deployed digest', { deployedDigest: null }],
  ])('refuses to guess without the %s', (_name, missing) => {
    expect(() => deleteSet(missing)).toThrow('cleanup');
  });

  // S2: a digest reaches `aws ecr batch-delete-image`, so a forged record must not be able to
  // smuggle anything else into the command.
  test.each([
    ['a tag-style reference', 'latest'],
    ['a short digest', 'sha256:abc'],
    ['trailing text', `${digestOf(1)} --repository-name other`],
    ['a trailing newline', `${digestOf(1)}\n`],
    ['uppercase hex', `sha256:${'A'.repeat(64)}`],
    ['another algorithm', `sha512:${'a'.repeat(64)}`],
  ])('refuses a recorded digest that is %s', (_name, bad) => {
    const forged = [...records, { ...recorded(9), artifacts: { agentImage: { digest: bad } } }];

    expect(() => deleteSet({ records: forged as typeof records })).toThrow(
      'not a sha256 image digest',
    );
  });

  test('refuses a malformed deployed digest', () => {
    expect(() => deleteSet({ deployedDigest: 'oops' })).toThrow('not a sha256 image digest');
  });

  test('keeps the digest of a release that is still in flight', () => {
    const inFlight = records.map((r) =>
      r.releaseId === id(1) ? { ...r, state: 'verifying' as const } : r,
    );

    expect(deleteSet({ records: inFlight })).toEqual([digestOf(2)]);
  });

  test('the delete set never includes any kept digest', () => {
    const kept = new Set([
      digestOf(3),
      digestOf(4),
      digestOf(5),
      digestOf(6),
      digestOf(7),
      digestOf(8),
    ]);

    expect(deleteSet().filter((d) => kept.has(d))).toEqual([]);
  });
});
