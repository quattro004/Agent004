/**
 * What the release workflow may print about a failed AWS CLI call. The workflow log
 * is public (research R13) and the CLI's own message quotes role ARNs, bucket names
 * and resource names, so the text goes to a private file and only a fixed vocabulary
 * is printed: the service's error code and operation name, or a category.
 */

// Codes are plain tokens (`AccessDenied`, `NoSuchKey`, `404`); anything else is not a code.
const SERVICE_ERROR =
  /An error occurred \(([A-Za-z0-9._-]{1,64})\) when calling the ([A-Za-z0-9]{1,64}) operation/;
const NO_CREDENTIALS = /Unable to locate credentials/;
const NETWORK =
  /Could not connect to the endpoint URL|Read timeout on endpoint URL|Connect timeout on endpoint URL/;

export function describeAwsError(stderr: string): string {
  const service = SERVICE_ERROR.exec(stderr);
  if (service) return `${service[1]} (${service[2]})`;
  if (NO_CREDENTIALS.test(stderr)) return 'no credentials';
  if (NETWORK.test(stderr)) return 'network error';
  return 'unrecognised error';
}
