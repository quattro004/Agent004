# Data Model: Continuous Delivery to Production

**Feature**: [spec.md](./spec.md) | **Plan**: [plan.md](./plan.md)

All delivery state lives in the private release store, an S3 bucket in `MaxHeight-Delivery` ([research R9](./research.md#r9-release-store)). None of it is in the control table, so a release cannot touch spend-control or user data (FR-020). The record's JSON shape is in [contracts/release-record.schema.json](./contracts/release-record.schema.json).

## Entities

### ReleaseRecord

One per release attempt: a forward release from a candidate, or a rollback. `prepare` stores it at `candidates/<releaseId>/record.json`; `release` stores what it decides at `releases/<releaseId>/record.json`, which is the record every later read uses. The first write is create-only, and every later write in the run is conditional on the ETag the run's previous write returned, never on a fresh read, so a record changed by anyone else stops the run instead of being overwritten.

| Field                | Type                                                     | Rule                                                                                                                                                         |
| -------------------- | -------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `releaseId`          | string                                                   | `<UTC yyyymmddThhmmssZ>-<short sha>`; also the suffix of the change-set name `md-release-<releaseId>`                                                       |
| `kind`               | `release` \| `rollback`                                  | A rollback has `rollbackOf` set to the target `releaseId`                                                                                                    |
| `commit`             | 40-char SHA                                              | The exact `main` commit; for a rollback, the target's commit                                                                                                 |
| `deployedCommitBefore` | SHA \| `unknown`                                       | From the known-good pointer; `unknown` only for the pilot (FR-016)                                                                                           |
| `classification`     | [Classification](#classification)                        | Set at preparation, immutable                                                                                                                                |
| `artifacts`          | [ArtifactSet](#artifactset)                               | Set at preparation, immutable                                                                                                                                |
| `baseline`           | [ProductionBaseline](#productionbaseline)                | As observed at preparation                                                                                                                                   |
| `state`              | [state](#releaserecord-states)                           |                                                                                                                                                              |
| `refusal`            | `{ reason, details[] }` \| null                          | Set when `state = refused`. Reasons: `no-op`, `superseded`, `stale`, `infrastructure`, `unsafe`, `drift` (never produced: C9), `hard-stop` (deferred: C10), `audit`, `artifacts-missing`, `rollback-target-invalid` |
| `failureReason`      | `change-set-failed` \| `verification-failed` \| `interrupted` \| `site-bundle-changed` \| null | Set when `state = failed`. `interrupted` means a later run found the record still `approved`, `releasing` or `verifying` with no live run. `site-bundle-changed` means the site archive's object version was no longer the approved one before or after the frontend stack ran |
| `approver`           | GitHub login \| null                                     | From the environment approval; must be the owner                                                                                                             |
| `confirmations`      | `{ goldenSet?: bool, hardStop?: bool, humanCheck?: { result: 'pass' \| 'fail', note? } }` | `goldenSet` is required for behavior change, taken from the owner's approval comment ([release workflow](./contracts/release-workflow.md#jobs)); `hardStop` from the `confirm_hard_stop` input; `humanCheck` is recorded after the pilot, behavior-change releases and rollbacks |
| `verification`       | `{ result: 'pass' \| 'fail' \| 'timeout', checks[] }` \| null | Each check `{ name, result }`; no raw responses                                                                                                         |
| `runUrl`             | URL                                                      | The GitHub Actions run; public anyway                                                                                                                        |
| `preparedAt`, `approvedAt`, `startedAt`, `endedAt` | ISO-8601 UTC                   |                                                                                                                                                              |

#### ReleaseRecord states

```text
prepared ──(newer candidate prepared)──▶ superseded           (terminal)
prepared ──(classification/hard-stop refusal; hard-stop deferred, tasks.md C10)──▶ refused (terminal)
prepared ──(owner rejects or 30-day expiry)──▶ rejected       (terminal)
prepared ──(approved)──▶ approved
approved ──(freshness, audit, hard-stop re-check fails)──▶ refused  (terminal)
approved ──(change sets executing)──▶ releasing
releasing ──(CloudFormation failure; stack rolled back by CFN)──▶ failed (terminal)
releasing ──(stacks complete)──▶ verifying
verifying ──(all checks pass in 15 min)──▶ verified           (terminal; becomes known-good)
verifying ──(a check fails, or the 15-minute deadline passes: result `timeout`)──▶ failed      (terminal; owner notified)
approved, releasing, verifying ──(found by a later run, or settled by the run's own final step, with no live run)──▶ failed (terminal; interrupted, or verification-failed with a `timeout` verification)
```

- `verified` requires `verification.result = pass`; `transition` rejects it otherwise. A transition cannot change `classification`, `artifacts`, `commit`, `kind`, `releaseId`, `rollbackOf` or `baseline`.
- `no-op` candidates are recorded as `refused` with reason `no-op`. Nothing is released, and they never wait for approval.
- Transitions are validated in `record.ts`. Any transition not shown above is an error, never a silent overwrite.
- `rejected` is inferred when a later run finds a `prepared` record whose approval job ended as rejected or expired. GitHub provides no hook for it.
- `interrupted` is inferred the same way: a later run finds an `approved`, `releasing` or `verifying` record whose run has ended, because it was cancelled or the runner was lost. The `release` job does this before it checks its own candidate (`Settle records stranded by earlier runs`): it asks the Actions API for the run behind each in-flight record and settles only one that is `completed`; a run that is queued, running, waiting or unreadable leaves its record alone. It sits in `release`, not `prepare`, because only the release role can write `releases/` (tasks.md C31). The next candidate is prepared against live state, not against that record, so a stuck record only holds its image digest out of cleanup (spec edge case: a run is cancelled mid-release; PR #125 review, finding 11).

### Classification

`{ class, components[], reasons[] }`

- `class` is one of `no-op`, `routine`, `behavior-change`, `infrastructure` or `unsafe`.
- `components` is a subset of `agent-image` and `site-content`.
- `reasons` holds one readable line per non-routine change, e.g. `MaxHeight-Agent: Runtime property NetworkConfiguration modified`.

The rules are in [contracts/classification.md](./contracts/classification.md). The order of severity is `unsafe` > `infrastructure` > `behavior-change` > `routine` > `no-op`. The result is the most severe class across both stacks and the source-diff escalation.

### ArtifactSet

The exact artifacts a release deploys, retained for rollback (spec _Retained artifact set_).

| Field             | Rule                                                                                                                        |
| ----------------- | --------------------------------------------------------------------------------------------------------------------------- |
| `agentImage`      | `{ digest: 'sha256:…', assetHash }`; the repository URI is not stored in the public summary                                 |
| `siteBundle`      | `{ objectKey, versionId, sha256 }` of the BucketDeployment source archive in the bootstrap bucket; `versionId` is its S3 object version at preparation                                       |
| `entryAssets`     | File names of the hashed JS/CSS referenced by `index.html`, used by verification to prove the live site serves this build   |
| `siteMarker`      | SHA-256 over every file the site serves, written to `release.json` by the frontend build. Verification fetches the live `release.json` and requires the same value, which also catches a release that changes only `public/` or `index.html` |
| `assembly`        | `releases/<releaseId>/assembly/` once approved (`prepare` stages it under `candidates/<releaseId>/assembly/`), holding the Agent and Frontend templates and asset manifests only, never the Budget or Ops templates (they contain the email) |
| `templateSha256`  | Per stack, SHA-256 of the synthesized template                                                                               |

### ProductionBaseline

What production looked like when a candidate was prepared. A release must find the same baseline before executing (FR-004).

| Field                         | Rule                                                                           |
| ----------------------------- | ------------------------------------------------------------------------------ |
| `knownGoodReleaseId`          | From the known-good pointer, or null before the pilot                          |
| `stackStatus`                 | Per stack; must be `*_COMPLETE` (not `*_IN_PROGRESS`, not `*_FAILED`) |
| `deployedTemplateSha256`      | Per stack, from `get-template` |
| `runtimeEnvironment`          | Keys → values from `GetAgentRuntime`; compared, then reduced to key names + match flag before storing (values like `MODEL_ID` are not secret, but the record stores only what drift needs) |
| `drift`                       | **Unused (tasks.md C9): always `[]`.** Originally the keys whose live value differed from the template (FR-010) |
| `hardStopActive`              | Whether `CONTROL#HALT` exists. **Deferred (C10): always `false` for now.** |

### Pointers

Small JSON objects under `pointers/`, each written with an S3 conditional write (`If-Match` on the previous ETag, or `If-None-Match: *` for the first), so two runs cannot both win.

| Pointer               | Content                                       | Written when                                  |
| --------------------- | --------------------------------------------- | --------------------------------------------- |
| `latest-candidate.json` | `{ releaseId, commit, preparedAt }`         | A candidate reaches `prepared`, or a rollback is requested |
| `known-good.json`     | `{ current: releaseId, history: releaseId[] }` | A release or rollback reaches `verified`; `history` lists the last 5 known-good release IDs, newest first |

- Only a `verified` record moves `known-good` (FR-018).
- A rollback target must be in `history`, and its artifacts must exist (FR-019).

## Relationships

```text
latest-candidate ──▶ ReleaseRecord (prepared)
known-good.current ──▶ ReleaseRecord (verified) ──▶ ArtifactSet ──▶ ECR image digest, S3 site archive, archived assembly
ReleaseRecord(rollback).rollbackOf ──▶ ReleaseRecord (verified, in known-good.history)
```
