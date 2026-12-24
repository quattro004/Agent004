import { describeAwsError } from '../../lib/delivery/aws-error.js';

const account = '123456789012';
const role = `arn:aws:sts::${account}:assumed-role/MaxHeight-Delivery-ReleaseRole/GitHubActions`;
const bucket = 'max-height-release-store-abc123';

describe('describeAwsError: what the public log may say about a failed AWS call (PR #125 review, finding 8)', () => {
  test('names the service error code and the operation, and nothing else the CLI said', () => {
    const stderr =
      `\nAn error occurred (AccessDenied) when calling the GetObject operation: User: ${role} ` +
      `is not authorized to perform: s3:GetObject on resource: "arn:aws:s3:::${bucket}/releases/x" ` +
      'because no identity-based policy allows the s3:GetObject action\n';

    const message = describeAwsError(stderr);

    expect(message).toBe('AccessDenied (GetObject)');
    expect(message).not.toContain(account);
    expect(message).not.toContain(bucket);
    expect(message).not.toContain('arn:');
  });

  test('reads the numeric code `aws s3 cp` reports', () => {
    expect(
      describeAwsError(
        'fatal error: An error occurred (404) when calling the HeadObject operation: Not Found',
      ),
    ).toBe('404 (HeadObject)');
  });

  test('a missing credential is named without quoting the CLI', () => {
    expect(
      describeAwsError(
        'Unable to locate credentials. You can configure credentials by running "aws configure".',
      ),
    ).toBe('no credentials');
  });

  test.each([
    `Could not connect to the endpoint URL: "https://${bucket}.s3.us-west-2.amazonaws.com/x"`,
    `Read timeout on endpoint URL: "https://cloudformation.us-west-2.amazonaws.com/"`,
  ])('a network failure is a category, not the endpoint URL (%#)', (stderr) => {
    const message = describeAwsError(stderr);

    expect(message).toBe('network error');
    expect(message).not.toContain('https');
  });

  test('text it does not recognise is never echoed', () => {
    const message = describeAwsError(`something about ${role} and ${bucket} went wrong`);

    expect(message).toBe('unrecognised error');
  });

  test('a code that is not a plain token is refused, so text cannot ride in the parentheses', () => {
    const stderr = `An error occurred (AccessDenied ${role}) when calling the GetObject operation: x`;

    expect(describeAwsError(stderr)).toBe('unrecognised error');
  });

  test('an empty stderr is an unrecognised error rather than a blank message', () => {
    expect(describeAwsError('')).toBe('unrecognised error');
  });
});
