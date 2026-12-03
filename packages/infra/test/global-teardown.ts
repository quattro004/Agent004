import { rmSync } from 'node:fs';

/** Deletes the temp directory global-setup.ts created for this run. */
export default function globalTeardown(): void {
  const dir = process.env.MAX_HEIGHT_JEST_TEMP;
  if (!dir) return;
  rmSync(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
}
