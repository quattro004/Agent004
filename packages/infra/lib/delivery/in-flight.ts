/**
 * Which stored records a later run may find stranded: in flight, but not the run asking.
 * Whether their run has really ended is the Actions API's answer, asked by the workflow, so
 * this only names the runs worth asking about (data-model.md, `interrupted`).
 */

import { IN_FLIGHT_STATES, type ReleaseRecord } from './record.js';

/** Exactly a run of this repository; the id is spliced into an API route, so nothing else may pass. */
const RUN_URL = /^https:\/\/github\.com\/quattro004\/Agent004\/actions\/runs\/([0-9]+)$/;

export interface InFlightRun {
  releaseId: string;
  runId: string;
}

export function inFlightRuns(
  records: readonly ReleaseRecord[],
  ownReleaseId: string,
): InFlightRun[] {
  const runs: InFlightRun[] = [];
  for (const record of records) {
    if (record.releaseId === ownReleaseId || !IN_FLIGHT_STATES.includes(record.state)) continue;
    // A record whose run cannot be identified is left alone: nothing proves it is stranded.
    const runId = RUN_URL.exec(record.runUrl)?.[1];
    if (runId) runs.push({ releaseId: record.releaseId, runId });
  }
  return runs;
}
