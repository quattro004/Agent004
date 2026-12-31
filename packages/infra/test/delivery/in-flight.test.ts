import { inFlightRuns } from '../../lib/delivery/in-flight.js';
import type { ReleaseState } from '../../lib/delivery/record.js';
import { buildRecord } from './build-record.js';

const own = '20261218T101500Z-abc1234';
const runUrl = (id: number) => `https://github.com/quattro004/Agent004/actions/runs/${id}`;
const other = (n: number, state: ReleaseState, runId = 100 + n) =>
  buildRecord({ releaseId: `2026121${n}T101500Z-abc123${n}`, state, runUrl: runUrl(runId) });

describe('records a later run may find stranded (PR #125 review, finding 11)', () => {
  test('names the run behind each approved, releasing and verifying record', () => {
    const records = [other(1, 'approved'), other(2, 'releasing'), other(3, 'verifying')];

    expect(inFlightRuns(records, own)).toEqual([
      { releaseId: '20261211T101500Z-abc1231', runId: '101' },
      { releaseId: '20261212T101500Z-abc1232', runId: '102' },
      { releaseId: '20261213T101500Z-abc1233', runId: '103' },
    ]);
  });

  test.each(['prepared', 'superseded', 'refused', 'rejected', 'failed', 'verified'] as const)(
    'a %s record is not in flight',
    (state) => {
      expect(inFlightRuns([other(1, state), other(2, 'releasing')], own)).toEqual([
        { releaseId: '20261212T101500Z-abc1232', runId: '102' },
      ]);
    },
  );

  test('never names the record of the run that is asking', () => {
    const records = [buildRecord({ releaseId: own, state: 'releasing' }), other(1, 'verifying')];

    expect(inFlightRuns(records, own)).toEqual([
      { releaseId: '20261211T101500Z-abc1231', runId: '101' },
    ]);
  });

  // The run id is spliced into an API route, so anything but a plain run of this repository
  // is left alone rather than interpreted.
  test.each([
    'https://github.com/someone-else/Agent004/actions/runs/9',
    'https://github.com/quattro004/Agent004/actions/runs/9/../../../../user',
    'https://github.com/quattro004/Agent004/actions/runs/9?x=1',
    'https://github.com/quattro004/Agent004/actions/runs/',
  ])('a record whose run is %s is left alone', (url) => {
    const stranded = buildRecord({
      state: 'releasing',
      releaseId: '20261211T101500Z-abc1231',
      runUrl: url,
    });

    expect(inFlightRuns([stranded, other(2, 'verifying')], own)).toEqual([
      { releaseId: '20261212T101500Z-abc1232', runId: '102' },
    ]);
  });
});
