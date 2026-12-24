# Contract: Release Workflow

**Implements**: FR-001 to FR-006, FR-012, FR-014 to FR-019, FR-021 | **File**: `.github/workflows/release.yml`

## Triggers

| Trigger             | Filter                                                                                                                                                            | Starts         |
| ------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------- | -------------- |
| `workflow_run`      | `workflows: [CI]`, `types: [completed]`, `branches: [main]`. Jobs also require `conclusion == 'success'`, `event == 'push'` and `head_repository.full_name == github.repository` | Forward release |
| `workflow_dispatch` | Inputs below; ref must be `main` (environment branch policy)                                                                                                     | Rollback, or re-prepare with hard-stop confirmation |

Inputs for `workflow_dispatch`:

| Input               | Type    | Meaning                                                                         |
| ------------------- | ------- | ------------------------------------------------------------------------------- |
| `action`            | choice  | `rollback`, `prepare-latest` or `record-human-check`                            |
| `rollback_to`       | string  | Release ID; must be in `known-good.history` (FR-019)                            |
| `confirm_hard_stop` | boolean | Default `false`. Required `true` to prepare while `CONTROL#HALT` exists (FR-021) |
| `release_id`, `human_check` | string, choice | Only for `record-human-check`: the release and `pass` or `fail`             |

Pause and resume (FR-021): delete or set the repository variable `RELEASE_ENABLED` (`gh variable delete RELEASE_ENABLED`, `gh variable set RELEASE_ENABLED --body true`). While it is not exactly `true` the gate job and every later job are skipped, and the run takes a concurrency group of its own. The `release` job also re-reads the variable after approval, before any credentials, so a run that was paused after preparation and then approved still refuses. Disabling `release.yml` in GitHub (**Actions → Release → Disable workflow**) also stops new triggers. A run already waiting for approval is rejected by the owner, or expires after 30 days.

## Workflow-level settings

```yaml
permissions:
  contents: read
concurrency:
  group: ${{ inputs.action == 'record-human-check' && format('max-height-human-check-{0}', github.run_id) || 'max-height-production' }}
  cancel-in-progress: false
```

- Every run that can prepare, release or roll back shares `max-height-production`.
- A run that cannot prepare takes a group of its own, `release-ignored-<run_id>`. GitHub keeps only one pending run per group, and a newly queued run replaces it. CI fires this workflow for every completed run, including failed, cancelled and pull-request ones, and those only skip; sharing the group let a failed CI run cancel the one real candidate waiting behind an approval (PR #125 review, finding 9). A run qualifies when it is a `workflow_dispatch` on `main`, or CI succeeded for a `push` from this repository. Keep that equal to the `gate` job's `if:`; a dispatch from another branch is refused by the gate step, so it stays out of the shared group too. `release.yml` implements this today; the `record-human-check` branch in the snippet is added with that action.
- `record-human-check` runs outside it. GitHub keeps only one pending run per group, so a later merge would otherwise cancel the dispatch and lose the confirmation. It touches no production resource, and its write to the record is conditional on the object's ETag, so it needs no serialization.
- A run waiting for approval probably holds the group, so a newer merge waits behind it. Correctness does not depend on this ([research R3](../research.md#r3-serialization-and-supersession)): `release` refuses a forward candidate that is no longer the `main` head.
- Both environment jobs set `deployment: false`. GitHub otherwise records its own deployment for each one, which shows `success` for a refusal; `release` opens and closes its own, whose status says whether the release verified (PR #125 review, finding 12). GitHub documents that required reviewers, wait timers and branch policies still apply. It does not say that the OIDC `sub` claim still reads `environment:<name>` or that `/actions/runs/{id}/approvals` still records the approver, and both roles' trust and the approver check depend on those. The pilot confirms both (tasks.md T063); if either differs the job fails closed (no credentials, or no approver found) and `deployment: false` comes off.

Jobs add `id-token: write` only where they assume an AWS role, and `deployments: write` only where they create a deployment record.

## Jobs

| Job       | Runner             | Environment          | Does                                                                                                                                                                                                                                                       |
| --------- | ------------------ | -------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `gate`    | `ubuntu-24.04-arm` | none (no AWS)        | `actions: read` only. Passes only if the `CI` workflow (its test, lint and audit jobs) concluded `success` for this exact commit on `main` (`GET /repos/{owner}/{repo}/actions/workflows/ci.yml/runs?head_sha=…`), and for a manual dispatch only from `refs/heads/main`. Otherwise it writes a one-line summary and `prepare` is skipped: a refusal, not a red build (tasks.md C16). |
| `prepare` | `ubuntu-24.04-arm` | `production-prepare` | Needs `gate`. 1. Check out `workflow_run.head_sha`, or the rollback target's commit (rollbacks skip the build). 2. Run `pnpm install --frozen-lockfile`, then print `aws --version` and fail if it is older than 2.22.5. 3. Read the baseline (hard stop and drift are not checked yet: tasks.md C9, C10). 4. Build the site with `MAX_HEIGHT_DEPLOY=1`; the build also writes `release.json`, a hash of every file the site serves, which `prepare` records as `artifacts.siteMarker` (PR #125 review, finding 17). 5. Run `cdk deploy … --method prepare-change-set`. 6. Describe and classify the change sets; changed paths come from `git -c core.quotePath=false diff --no-renames --name-only -z`, split on NUL. 7. Write the record and the assembly under `candidates/<id>/`, create-only, and `latest-candidate`; `prepare` cannot write `releases/*`, where approved records live. The job outputs the SHA-256 of the record it stored and each change set's UUID (the UUID only: the ARN carries the masked account ID, and an output holding a masked value is dropped). No AWS role can write a job output. 8. Write the public summary. |
| `release` | `ubuntu-latest`    | `production` (owner approval) | Runs only when `prepare` produced a releasable class. 1. Read the approval with `GET /repos/{owner}/{repo}/actions/runs/{run_id}/approvals`; the approver must be the owner, and for a behavior change the approval comment must contain `golden-set reviewed` (FR-011, FR-014). 2. Re-run `pnpm audit --audit-level=moderate`. The smoke-test browser is installed and the audit run before anything else reads state, so the `main` head and the baseline in step 3 are read after the slow steps, with only the GitHub deployment call before step 4 (PR #125 review, finding 2). 3. Re-check the latest candidate, baseline, hard stop (honoring a `hardStop` confirmation recorded at preparation) and the change sets' existence. The stored record must also be the bytes `prepare` wrote (its SHA-256 equals prepare's output), checked before the approval is read, so an edit to the record after `prepare` is a `stale` refusal rather than an approved release. After the check, whatever it decides is written to `releases/<id>/record.json`, create-only, together with a copy of the four named assembly files; each copied template's hash must equal the one the record holds, or the job stops before writing. For a forward release, also refuse as `superseded` unless the candidate commit is still the `main` head (`GET /repos/{owner}/{repo}/commits/main`); rollbacks skip this check. 4. Run `plan-execute`, which first reads the latest candidate pointer, the `main` head and the production baseline again, last, after the archive and artifact reads, and refuses as `superseded` or `stale` on any difference from the approved record (the same rules as step 3; PR #125 review, second batch, finding 3). It then decides from the approved record alone: every stack the record's components name (`agent-image` is `MaxHeight-Agent`, `site-content` is `MaxHeight-Frontend`) must have a readable change set that is `CREATE_COMPLETE` and `AVAILABLE`, whose UUID is the one `prepare` created, and the agent image digest and site bundle hash observed now must equal the approved record's. A required stack is never skipped, and any miss is a recorded `stale` refusal with nothing executed. Then run `aws cloudformation execute-change-set` by change set ARN for each planned stack, `MaxHeight-Agent` first, then `MaxHeight-Frontend`, waiting for each. The site archive's S3 object version must equal the approved record's (`artifacts.siteBundle.versionId`) when `plan-execute` runs, and `check-site-bundle` checks it again immediately before and after `MaxHeight-Frontend`; a change records `failed` with `failureReason: site-bundle-changed` (after the stack this only detects, so unapproved content may be live; PR #125 review, second batch, finding 4). If either fails, the release is `failed` with `failureReason: change-set-failed`; `known-good` does not move, even if `MaxHeight-Agent` is already live. 5. Run the verification steps from [research R11](../research.md#r11-verification), bounded at 15 minutes. They fetch the live `release.json` and send the signed-out request through the site, not to AgentCore directly (PR #125 review, findings 17 and 13). 6. Write the record, each write conditional on the ETag of the run's previous write (PR #125 review, finding 4). On a pass it moves `known-good` and, once that outcome is recorded, marks the GitHub deployment `success`; otherwise, including when the outcome could not be recorded, it marks it `failure` (PR #125 review, finding 14). Before step 3, a best-effort step settles records an earlier run left `approved`, `releasing` or `verifying` once the Actions API reports that run `completed`; it never fails the run ([research R11](../research.md#r11-verification); PR #125 review, finding 11). |

- Verification runs as steps of `release`, not as a separate job. Every job that references a protected environment waits for its own approval, so a separate job would ask the owner twice.
- `release` also needs `actions: read` to read the approval.
- A refused candidate ends `prepare` successfully with a summary, so a refusal is not a red build. A failed check (CloudFormation error, verification failure, missing artifact) fails the job and notifies the owner through GitHub's failed-run email.
- The GitHub deployment record (environment `production`) carries the commit SHA and the release ID as its description.

## Change-set names

`md-release-<releaseId>`. Nothing else creates names with that prefix (delivery IAM contract).

## Public job summary

Rendered by `sanitize.ts`. Every field comes from an allowlist; free text from AWS never passes through.

```markdown
### Max Height release candidate <releaseId>

| Field          | Value                                            |
| -------------- | ------------------------------------------------ |
| Candidate      | <40-char SHA>                                     |
| Deployed now   | <40-char SHA or "unknown (pilot)">               |
| Commits        | <compare link deployed...candidate>              |
| Classification | routine \| behavior change \| infrastructure \| unsafe \| no-op |
| Components     | agent image, site content                        |
| Outcome        | awaiting approval \| refused: <reason> \| released \| verified \| failed: <check> |

<For behavior change: "Automated checks cannot see behavior changes. Approve only after the golden-set review (FR-011).">
<For routine with both agent image and site content: "Frontend and agent are not released atomically. Check for a breaking change between them.">
<For infrastructure/unsafe: the readable reasons from classification, using logical resource IDs only.>
<For the pilot, behavior changes and rollbacks: "Hold a short signed-in conversation, then record the result.">
```

- **Allowed content**: logical IDs such as `Runtime` or `SiteContent`, commit SHAs, release IDs, class names and check names.
- **Forbidden content** (sanitizer unit tests): the account ID, `arn:` strings, email addresses, physical resource IDs, URLs other than github.com compare/run links, and raw CLI output.

## Human-check follow-up

After the owner's signed-in conversation, they dispatch with `action: record-human-check`, `release_id` and `human_check`. That run writes `confirmations.humanCheck` and touches nothing else. It runs in `production-prepare`, which has no approval step, and outside the production concurrency group (see Workflow-level settings).
