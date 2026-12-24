import {
  computeDeleteSet,
  isReleaseTagged,
  type RepositoryImage,
} from '../../lib/delivery/cleanup.js';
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

const image = (n: number, tags: string[] | null = [`md-release-h${n}`]): RepositoryImage => ({
  imageDigest: digestOf(n),
  imageTags: tags,
});

const records = [1, 2, 3, 4, 5, 6, 7, 8].map(recorded);
const images = [1, 2, 3, 4, 5, 6, 7, 8].map((n) => image(n));
const knownGood: KnownGood = { current: id(7), history: [id(7), id(6), id(5), id(4), id(3)] };

function deleteSet(overrides: Partial<Parameters<typeof computeDeleteSet>[0]> = {}): string[] {
  return computeDeleteSet({
    images,
    records,
    knownGood,
    latestCandidate: { releaseId: id(8) },
    deployedDigest: digestOf(7),
    liveDigest: digestOf(7),
    ...overrides,
  });
}

describe('ECR cleanup delete set (research R10)', () => {
  test('keeps known-good current and history, the latest candidate and the deployed digest', () => {
    // 1 and 2 are the only images outside every keep rule.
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

  test('a digest shared by a kept and a deletable record is kept', () => {
    const shared = [
      ...records,
      { ...recorded(9), releaseId: id(9), artifacts: records[0].artifacts },
    ];
    const result = deleteSet({ records: shared, knownGood: { current: id(1), history: [id(1)] } });

    expect(result).not.toContain(digestOf(1));
  });

  test('lists each digest once', () => {
    expect(
      deleteSet({ images: [...images, image(1)] }).filter((d) => d === digestOf(1)),
    ).toHaveLength(1);
  });

  test('nothing to delete yields an empty set', () => {
    expect(deleteSet({ images: images.slice(2) })).toEqual([]);
    expect(deleteSet({ images: [] })).toEqual([]);
  });

  test.each([
    ['known-good pointer', { knownGood: null }],
    ['deployed digest', { deployedDigest: null }],
    ['live digest', { liveDigest: null }],
  ])('refuses to guess without the %s', (_name, missing) => {
    expect(() => deleteSet(missing)).toThrow('cleanup');
  });

  // PR #125 review, third batch, finding 3: a manual Agent deploy publishes md-release-* images
  // and moves production without a release record, so what is live right now is the one digest
  // that cannot be inferred from this release's record.
  test('keeps the image production is running now, even when no record or deploy names it', () => {
    expect(deleteSet({ liveDigest: digestOf(1) })).toEqual([digestOf(2)]);
  });

  test('refuses a live digest that is not exactly a sha256 digest', () => {
    expect(() => deleteSet({ liveDigest: 'latest' })).toThrow('not a sha256 image digest');
  });

  // PR #125 review, third batch, finding 4: the recheck before each delete must agree with
  // the rule that chose the digest, so an image whose tags were removed meanwhile is spared.
  describe('isReleaseTagged', () => {
    test.each([
      ['a single release tag', ['md-release-h1'], true],
      ['several release tags', ['md-release-h1', 'md-release-h2'], true],
      ['no tags (null)', null, false],
      ['no tags (empty)', [], false],
      ['a mix of release and other tags', ['md-release-h1', 'latest'], false],
      ['a tag that only contains the prefix', ['x-md-release-h1'], false],
      ['a value that is not a list', 'md-release-h1', false],
      ['a tag that is not a string', ['md-release-h1', 1], false],
    ])('%s', (_name, tags, expected) => {
      expect(isReleaseTagged(tags)).toBe(expected);
    });
  });

  test('keeps the digest of a release that is still in flight', () => {
    const inFlight = records.map((r) =>
      r.releaseId === id(1) ? { ...r, state: 'verifying' as const } : r,
    );

    expect(deleteSet({ records: inFlight })).toEqual([digestOf(2)]);
  });

  // PR #125 review, second batch, finding 10: staging can publish the image and then fail
  // before any record exists, so the repository is the only place such an image is visible.
  test('reclaims a release image that no record names, such as one staged by a failed run', () => {
    expect(deleteSet({ images: [...images, image(90, ['md-release-abandoned'])] })).toEqual([
      digestOf(1),
      digestOf(2),
      digestOf(90),
    ]);
  });

  // PR #125 review, second batch, finding 6: the prepare role writes candidate records, so a
  // record's digest is not evidence that the image is ours to delete. Records only protect.
  describe('a record is never the authority to delete an image', () => {
    const forged = (digest: string) => ({
      ...recorded(9),
      releaseId: id(9),
      artifacts: { agentImage: { digest, assetHash: 'h9' } } as ReleaseRecord['artifacts'],
    });

    test.each([
      ['an untagged image', image(50, null)],
      ['an image tagged by another app', image(51, ['3f9c2a'])],
      ['an image with one tag outside the release prefix', image(52, ['md-release-x', 'prod'])],
      ['an image with an empty tag list', image(53, [])],
    ])('%s is never deleted, even when a record names it', (_name, foreign) => {
      const result = deleteSet({
        images: [...images, foreign],
        records: [...records, forged(foreign.imageDigest)],
      });

      expect(result).toEqual([digestOf(1), digestOf(2)]);
    });

    test('a digest that only a record names is not deleted, because the repository does not hold it', () => {
      expect(deleteSet({ records: [...records, forged(digestOf(77))] })).toEqual([
        digestOf(1),
        digestOf(2),
      ]);
    });

    test('a record can still protect a release image from deletion', () => {
      const inFlight = { ...forged(digestOf(1)), state: 'verifying' as const };

      expect(deleteSet({ records: [...records, inFlight] })).toEqual([digestOf(2)]);
    });
  });

  // S2: a digest reaches `aws ecr batch-delete-image`, so a forged record or a forged listing
  // must not be able to smuggle anything else into the command.
  describe('refuses a digest that is not exactly a sha256 digest', () => {
    const cases = [
      ['a tag-style reference', 'latest'],
      ['a short digest', 'sha256:abc'],
      ['trailing text', `${digestOf(1)} --repository-name other`],
      ['a trailing newline', `${digestOf(1)}\n`],
      ['uppercase hex', `sha256:${'A'.repeat(64)}`],
      ['another algorithm', `sha512:${'a'.repeat(64)}`],
    ];

    test.each(cases)('in a record: %s', (_name, bad) => {
      const forged = [...records, { ...recorded(9), artifacts: { agentImage: { digest: bad } } }];

      expect(() => deleteSet({ records: forged as typeof records })).toThrow(
        'not a sha256 image digest',
      );
    });

    test.each(cases)('in the repository listing: %s', (_name, bad) => {
      expect(() =>
        deleteSet({ images: [...images, { imageDigest: bad, imageTags: ['md-release-x'] }] }),
      ).toThrow('not a sha256 image digest');
    });
  });

  test('refuses a malformed deployed digest', () => {
    expect(() => deleteSet({ deployedDigest: 'oops' })).toThrow('not a sha256 image digest');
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
