import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

// Every `new cdk.App()` without an outdir creates a `cdk.out*` directory under
// os.tmpdir() and never removes it, which leaked gigabytes across runs. Point
// the run at a private directory that global-teardown.ts deletes. This works
// because the suite runs in band, in this same process. Jest loads this file
// without moduleNameMapper, so it imports nothing local.
export default function globalSetup(): void {
  const dir = mkdtempSync(join(tmpdir(), 'max-height-infra-jest-'));
  for (const name of ['TMPDIR', 'TMP', 'TEMP']) process.env[name] = dir;
  process.env.MAX_HEIGHT_JEST_TEMP = dir;
}
