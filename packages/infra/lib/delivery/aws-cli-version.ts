/**
 * The release workflow writes the known-good pointer with `aws s3api put-object
 * --if-match`, which AWS CLI v2 supports from 2.22.5 (its changelog). Checking the
 * installed version first means the pilot finds an old CLI at the start of a run,
 * not after a record is already `releasing`.
 */

export const AWS_CLI_MINIMUM = [2, 22, 5] as const;

export interface AwsCliCheck {
  ok: boolean;
  /** Names only parsed version numbers, never the raw output. */
  message: string;
}

const BANNER = /^aws-cli\/([0-9]+)\.([0-9]+)\.([0-9]+)(?=[\s]|$)/;

export function checkAwsCliVersion(versionOutput: string): AwsCliCheck {
  const found = typeof versionOutput === 'string' ? BANNER.exec(versionOutput) : null;
  if (!found) return { ok: false, message: 'The installed AWS CLI version could not be read' };

  const version = [Number(found[1]), Number(found[2]), Number(found[3])];
  const text = version.join('.');
  const minimum = AWS_CLI_MINIMUM.join('.');
  for (let i = 0; i < AWS_CLI_MINIMUM.length; i += 1) {
    if (version[i] !== AWS_CLI_MINIMUM[i]) {
      if (version[i] > AWS_CLI_MINIMUM[i]) break;
      return {
        ok: false,
        message: `AWS CLI ${text} is too old: the release needs ${minimum} or newer (AWS CLI v2) for s3api put-object --if-match`,
      };
    }
  }
  return { ok: true, message: `AWS CLI ${text} supports s3api put-object --if-match` };
}
