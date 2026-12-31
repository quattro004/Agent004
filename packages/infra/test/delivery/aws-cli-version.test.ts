import { AWS_CLI_MINIMUM, checkAwsCliVersion } from '../../lib/delivery/aws-cli-version.js';

const banner = (version: string) =>
  `aws-cli/${version} Python/3.13.2 Linux/6.8.0-1021-azure exe/x86_64.ubuntu.24 prompt/off\n`;

// `aws s3api put-object --if-match` (the known-good pointer's conditional write) arrived in
// AWS CLI v2.22.5. A pilot that discovered an older CLI mid-release would leave a record
// `releasing`, so the workflow checks first.
describe('AWS CLI version gate (R9)', () => {
  test('the minimum is 2.22.5', () => {
    expect(AWS_CLI_MINIMUM).toEqual([2, 22, 5]);
  });

  test.each(['2.22.5', '2.22.6', '2.23.0', '2.100.1', '3.0.0'])('%s is accepted', (version) => {
    expect(checkAwsCliVersion(banner(version))).toEqual({
      ok: true,
      message: `AWS CLI ${version} supports s3api put-object --if-match`,
    });
  });

  test.each(['2.22.4', '2.17.34', '2.9.99', '2.0.0', '1.40.0', '1.99.99'])(
    '%s is refused with the minimum named',
    (version) => {
      const result = checkAwsCliVersion(banner(version));

      expect(result.ok).toBe(false);
      expect(result.message).toContain(`AWS CLI ${version} is too old`);
      expect(result.message).toContain('2.22.5');
      expect(result.message).toContain('put-object --if-match');
    },
  );

  test('compares numbers, not strings (2.9.0 is older than 2.22.5)', () => {
    expect(checkAwsCliVersion(banner('2.9.0')).ok).toBe(false);
    expect(checkAwsCliVersion(banner('2.22.10')).ok).toBe(true);
  });

  test.each([
    ['empty output', ''],
    ['an error message', 'bash: aws: command not found'],
    ['a banner with no version', 'aws-cli/ Python/3.13'],
    ['a two-part version', 'aws-cli/2.22 Python/3.13'],
    ['a version that is not at the start', 'x aws-cli/2.30.0'],
  ])('%s is refused, and the output is not echoed', (_name, output) => {
    const result = checkAwsCliVersion(output);

    expect(result.ok).toBe(false);
    expect(result.message).toBe('The installed AWS CLI version could not be read');
  });

  test('a non-string is refused', () => {
    expect(checkAwsCliVersion(undefined as unknown as string).ok).toBe(false);
  });
});
