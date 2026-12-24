import type { ReleaseRecord } from '../../lib/delivery/record.js';

const hex = 'c'.repeat(64);

/** A valid `prepared` release record; tests override what they care about. */
export function buildRecord(overrides: Partial<ReleaseRecord> = {}): ReleaseRecord {
  return {
    releaseId: '20261218T101500Z-abc1234',
    kind: 'release',
    commit: 'a'.repeat(40),
    deployedCommitBefore: 'unknown',
    classification: { class: 'routine', components: ['agent-image'], reasons: [] },
    artifacts: {
      agentImage: { digest: `sha256:${'b'.repeat(64)}`, assetHash: 'd1' },
      siteBundle: { objectKey: 'site.zip', versionId: 'version-approved', sha256: hex },
      entryAssets: ['index-abc123.js'],
      siteMarker: hex,
      assembly: 'releases/20261218T101500Z-abc1234/assembly/',
      templateSha256: { 'MaxHeight-Agent': hex, 'MaxHeight-Frontend': hex },
    },
    baseline: {
      knownGoodReleaseId: null,
      stackStatus: {
        'MaxHeight-Agent': 'UPDATE_COMPLETE',
        'MaxHeight-Frontend': 'UPDATE_COMPLETE',
      },
      deployedTemplateSha256: { 'MaxHeight-Agent': hex, 'MaxHeight-Frontend': hex },
      // Drift is not checked (tasks.md C9) and the hard stop is deferred (C10).
      drift: [],
      hardStopActive: false,
    },
    state: 'prepared',
    runUrl: 'https://github.com/quattro004/Agent004/actions/runs/123',
    preparedAt: '2026-12-18T10:15:00Z',
    ...overrides,
  };
}
