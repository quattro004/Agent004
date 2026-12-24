import { checkImageDeletion } from '../../lib/delivery/image-delete.js';

const digest = `sha256:${'a'.repeat(64)}`;
const failure = (failureCode: string, failureReason = 'x') => ({
  failureCode,
  failureReason,
  imageId: { imageDigest: digest },
});

// `aws ecr batch-delete-image` answers HTTP 200 and exit 0 even when it deleted nothing, and
// reports each image it could not delete in `failures` (PR #125 review, finding 15).
describe('reading what batch-delete-image answered', () => {
  test('a response with no failures is a clean cleanup', () => {
    expect(checkImageDeletion({ imageIds: [{ imageDigest: digest }], failures: [] })).toMatchObject(
      { ok: true, failures: [] },
    );
    expect(checkImageDeletion({ imageIds: [{ imageDigest: digest }] })).toMatchObject({ ok: true });
  });

  test('a failure fails cleanup and the message names its code and count', () => {
    const check = checkImageDeletion({
      failures: [
        failure('KmsError'),
        failure('KmsError'),
        failure('ImageReferencedByManifestList'),
      ],
    });

    expect(check.ok).toBe(false);
    expect(check.failures).toEqual([
      { code: 'ImageReferencedByManifestList', count: 1 },
      { code: 'KmsError', count: 2 },
    ]);
    expect(check.message).toBe(
      'Cleanup could not delete 3 images: ImageReferencedByManifestList (1), KmsError (2).',
    );
  });

  test('an image that is already gone is what cleanup wanted, so it is not a failure', () => {
    expect(checkImageDeletion({ failures: [failure('ImageNotFound')] })).toMatchObject({
      ok: true,
      failures: [],
    });

    const mixed = checkImageDeletion({
      failures: [failure('ImageNotFound'), failure('UpstreamAccessDenied')],
    });

    expect(mixed.ok).toBe(false);
    expect(mixed.message).toBe('Cleanup could not delete 1 image: UpstreamAccessDenied (1).');
  });

  // The reason and the image ID can carry the repository or account, and this reaches a public log.
  test('only the failure code is ever reported', () => {
    const check = checkImageDeletion({
      failures: [
        failure('KmsError', 'arn:aws:kms:us-west-2:123456789012:key/secret-key'),
        failure('arn:aws:iam::123456789012:role/Release'),
        failure('Bad Code; rm -rf'),
        { failureReason: 'no code at all' },
        'not an object',
      ],
    });

    expect(check.ok).toBe(false);
    expect(check.message).toBe(
      'Cleanup could not delete 5 images: KmsError (1), unrecognised (4).',
    );
    expect(check.message).not.toMatch(/arn:|123456789012|sha256|secret/);
  });

  test.each([
    ['null', null],
    ['a list', []],
    ['text', 'ok'],
    ['failures that are not a list', { failures: 'none' }],
  ])('%s is a response it cannot read, never a clean cleanup', (_name, response) => {
    expect(() => checkImageDeletion(response)).toThrow('The delete response could not be read');
  });
});
