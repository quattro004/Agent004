# Tasks: Continuous Delivery

**Input**: Design documents from `specs/004-continuous-delivery/`
**Prerequisites**: plan.md, spec.md, research.md, data-model.md, contracts/, quickstart.md

**Tests**: TDD is mandatory (constitution; `AGENTS.md` § Required engineering workflow). Every behavior task is preceded by a RED task. The RED task must fail for the intended reason before the GREEN task starts. Infra uses Jest (`cd packages/infra && pnpm run test`). The deployed smoke check uses Playwright. Workflow YAML and owner console steps have no unit-testable behavior; each names the check that replaces RED → GREEN. `pnpm run validate` is the final gate.

**Organization**: Tasks are grouped by user story. US1 and US2 are both P1 and ship together: a release path without its access and leak controls must not reach production. The supervised pilot (FR-016) is its own phase. It comes after US3 and US5, because the pilot needs the drift check, the hard-stop check and `record-human-check`, and it gates routine approvals.

## Format: `[ID] [P?] [Story] Description`

- **[P]**: Can run in parallel (different files, no dependency on an incomplete task)
- **[Story]**: User story label (US1–US5); Setup, Foundational, Pilot and Polish tasks carry none
- **Owner** marks a step only the owner can do: AWS console, temporary credentials or GitHub settings.

## Deviations from plan

| ID  | Deviation                                                                                                                                                                                                                                                                                                                                                                              | Source                     |
| --- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------- |
| C1  | Two modules added to `packages/infra/lib/delivery/` that the plan's source tree does not list. `approval.ts` holds the approvals-API checks (FR-011, FR-014). `verify.ts` holds the pure comparisons behind R11 checks 1–4. Both encode decisions that need tests, and `cli.ts` is meant to stay thin. For the same reason, the CLI gains `verify` and `cleanup` commands beyond the plan's `prepare`, `check-release`, `record` and `summary`.                                                                                 | `/speckit.tasks` 2026-12-18  |
| C2  | Research R11 described verification as a separate `verify` job, but the contract (`release-workflow.md`, `release` job step 5) puts it inside `release`, because every job that uses `production` needs its own approval. R11 was corrected in the same change; the contract was already right.                                                                                     | `/speckit.tasks` 2026-12-18  |
| C3  | `/speckit.analyze` findings applied across the artifacts. The `release` role is Region-scoped (`delivery-iam.md` property 8). `record-human-check` runs outside the production concurrency group. A forward candidate that is no longer the `main` head is refused as `superseded` at release (owner's choice over job-level concurrency; spec Clarifications). `VITE_*` outputs are masked. Partial failure and interruption get a `failureReason`. `release.yml` stays disabled until the pilot passes. US5 moves before the pilot, which uses its hard-stop check and `record-human-check`; IDs T044–T057 were renumbered. | `/speckit.analyze` 2026-12-18 |
| C4  | Research R14 called `aws-actions/configure-aws-credentials` Apache-2.0. The repository's license is MIT (`gh api`, T002). R14 was corrected; the P6 review outcome is unchanged. The pinned release is `v6.3.3`, commit `789683517d297d8e6dae7a179e3ab5483a61a739`. | T002 2026-12-18 |
| C5  | The `MaxHeight-Delivery` permissions boundary is an Allow with `NotAction` (`iam:*`, `organizations:*`, `account:*`, `sts:AssumeRole`) plus `iam:PassRole`, not a Deny. IAM has no way to deny "`iam:*` except `PassRole`". CloudFormation-Validate W2512 (NotAction) is acknowledged in the stack with this reason. | T005 2026-12-18 |
| C6  | The agent runtime ARN, its execution role and the BucketDeployment handler are CDK-generated names, so the delivery policies match name prefixes (`runtime/MaxHeightAgent*`, `role/MaxHeight-Agent-ExecutionRole*`, `function:MaxHeight-Frontend-CustomCDKBucketDeployment*`) instead of importing cross-stack values, which would add exports to Agent and Frontend and break "no resource changes" (T008). ECR read on `agent-deploy` and `ssm:GetParameter` on the service roles are guesses (R5). All are marked `T049` for the pilot to finalize. | T007 2026-12-18 |
| C7  | T010: the "Resources identical to the default synthesizer" assertion in `app.test.ts` is kept, with its scaffolding comment, because it expires when the owner runs T011 (not yet done), and until then it is the only check that the synthesizer switch changes nothing in the two deployed stacks. Delete it once T011 has deployed. | T010 2026-12-18 |
| C8  | The user narrowed scope to MVP (Setup, Foundational, US1, US2: T001–T010, T013–T034, T058, T062). US3, US5, US4 and the pilot are not implemented, except where C9–C11 say otherwise. Anything outside R1/R2 (and E1) classifies as `infrastructure` (T016), and nothing is stubbed for rollback. | scope change 2026-12-18 |
| C9  | **Owner decision: no drift check.** The owner expects console edits to be overwritten by a release. T038–T039 are dropped, FR-010's refusal is removed, and the `drift` refusal reason is never produced. The record's `baseline.drift` stays `[]`, and the `drift` baseline fields are not computed. Updated in spec (scenario 4, edge case, FR-010, FR-016, SC-006), research R8, quickstart, `classification.md`, `release-workflow.md` and `data-model.md`. The `get-agent-runtime` read stays for verification check 1. | user 2026-12-18 |
| C10 | **Owner decision: hard-stop check deferred.** T044–T045 (FR-021's `CONTROL#HALT` check, `confirm_hard_stop`, `record-human-check`) are not in the MVP. `baseline.hardStopActive` is always `false` and `confirmations.hardStop` is never set. Pausing is still GitHub's **Disable workflow**. The spend hard stop is not consulted by the release path until this is built. | user 2026-12-18 |
| C11 | **Owner decision: personality escalation only, from US3.** Built with TDD: rule E1 (`classify.ts`: a changed path under `packages/agent/src/personality/` raises `routine` to `behavior-change`, keeping its components), the golden-set approval check (`approval.ts`, T040–T041: a behavior change needs the owner's approval comment to contain `golden-set reviewed`; a routine one does not), and the behavior-change summary text (`sanitize.ts`, T042's first bullet). Still deferred: U1–U3, B1, I1/I2 distinctions, and the other T042 summary lines. (E2 was deferred here and is built now: C20.) | user 2026-12-18 |
| C12 | **`release.yml` MVP shape.** `workflow_dispatch` has one choice, `prepare-latest`; rollback, `record-human-check` and `confirm_hard_stop` are not built (C8, C10). The site URL is a `production-prepare` secret (`SITE_URL`) because the frontend build needs the redirect URIs; quickstart §1 now lists the real secret names. Shared bash lives in `.github/scripts/release-lib.sh`. The workflow is validated only by the pin test, a YAML parse and `bash -n` on each `run` block; the jq paths into the CDK asset manifests, `put-object --if-match` and the empty-change-set path are confirmed only by the owner pilot (T048/T050). | agent 2026-12-18 |
| C13 | **Security review S1: asset prefixes.** `MaxHeight-Agent` and `MaxHeight-Frontend` use `CliCredentialsStackSynthesizer({ bucketPrefix: 'md-release/', dockerTagPrefix: 'md-release-' })` (props confirmed in aws-cdk-lib 2.278.0); `prepare` may `PutObject`/`GetObject` only under `md-release/*`. `ListBucket`/`GetBucketLocation` stay bucket-wide so a missing key is a 404, not a 403 (key names only). ECR has **no** documented tag condition key for `PutImage`, so none was invented: the residual risk (a compromised `prepare` can push any image to the bootstrap repository) is recorded in `delivery-iam.md`, research R6 and quickstart §1, with the owner step of verifying `imageTagMutability` is `IMMUTABLE`. Cleanup deletes only images whose every tag starts with `md-release-`. The owner's T011 deploy re-uploads assets under the new prefix (quickstart §1). Tests: `delivery-stack.test.ts`, `app.test.ts`. | review 2026-12-19 |
| C14 | **Security review S2: store write scoping and safe cleanup.** `prepare` writes only `candidates/*` and `pointers/latest-candidate.json`; `release` alone writes `releases/*` (so a compromised `prepare` cannot replace an approved record, finding 6) and `pointers/known-good.json`. Every stored record is validated in full on each read (`validateRecord` now covers the whole schema; `validateKnownGood`, `validateLatestCandidate` added); cleanup anchors every digest to `^sha256:[0-9a-f]{64}$` (also re-checked in the workflow), keeps digests of `approved`/`releasing`/`verifying` records, and sends deletes with `--cli-input-json` instead of an unquoted expansion. | review 2026-12-19 |
| C15 | **Code review R1, R2, R6, R7.** (R1) Changed paths come from `git -c core.quotePath=false diff --no-renames --name-only -z` split on NUL; `classify.ts` also treats an empty path, one starting with `"`, or one with a control character as unreadable and **refuses the candidate as `infrastructure`** (stricter than escalating to `behavior-change`, same as E2/C11). (R2) Every `$(aws …)` capture is assigned first, then checked by `require_value` (empty, `None`, `null`), and masked before export, in `release.yml` and `release-lib.sh` (`read_baseline` included). (R6) `transition` rejects a patch touching `classification`, `artifacts`, `commit`, `kind`, `releaseId`, `rollbackOf` or `baseline`, and `verified` without `verification.result === 'pass'`. (R7) Malformed input, an invalid stored record, an illegal transition and an immutable patch exit **2**; a refusal or failed check exits 1 (a cleanup that needs a known-good pointer stays exit 1). | review 2026-12-19 |
| C16 | **Code review R4: CI gate for manual dispatch.** A new `gate` job (no environment, no AWS, `actions: read`) requires a successful `CI` workflow run for the exact commit on `main` (this covers the CI and Audit jobs), and a dispatch from `refs/heads/main`; otherwise `prepare` is skipped with a one-line summary, not a red build. It applies to `workflow_run` too (harmless there). | review 2026-12-19 |
| C17 | **Code review R3: the verification budget.** The browser install moved to its own step before any production change; the poll deadline is 480 s (was 780 s); every `curl` has `--max-time 20`, `aws` calls have 20 s read and 10 s connect timeouts with at most 2 attempts, and the smoke test runs under `timeout 120` (worst case about 800 s of 900 s). A deadline records `timeout` (was `fail`). `Record the outcome` now runs under `always()`, and a new best-effort `always()` step settles a record left `verifying` (as `failed`/`verification-failed` with a `timeout` verification) or `releasing` (as `interrupted`). Each poll round clears its previous output and returns early on any failed call, so a stale result is never reused. | review 2026-12-19 |
| C18 | **Code review R5: accepted exception to `delivery-iam.md` property 2.** Exact runtime and execution-role ARNs cannot be derived without a cross-stack reference (couples the stacks, blocks replacement) or a fixed role name (replaces a production role). The narrowest patterns are used: `runtime/MaxHeightAgent-??????????` and `role/MaxHeight-Agent-ExecutionRole605A040B-*` (the logical ID is pinned by an `app.test.ts` test). Tests pin both patterns exactly and assert no bare `*` in any `PassRole` resource. C6's looser `*` suffixes are superseded. T049 re-checks both against the real names. | review 2026-12-19 |
| C19 | **Review R8 and R9.** (R8) `delivery-stack.test.ts` asserts the release role has no `CreateChangeSet`, no `iam:PassRole` and no wildcard action; the `sts:AssumeRole` check is pattern-based so `sts:*` fails it. These are characterization tests (they passed on first run: the stack was already correct). (R9) `aws-cli-version.ts` and the `check-aws-cli` command fail both jobs at the start if the AWS CLI is older than 2.22.5, the first release with `s3api put-object --if-match` (`--if-none-match` arrived in 2.17.34). | review 2026-12-19 |
| C20 | **E2 built (user request).** An `unknown` commit range (first release, baseline commit unknown) with a routine result is now classified `behavior-change`, reason "baseline commit unknown", so the owner's approval comment containing `golden-set reviewed` releases it. This replaces C11's interim refusal as `infrastructure`. A no-op and an infrastructure result are unchanged. The first-release paths were checked: `prepare` and `check-release` tests cover a null `knownGoodReleaseId`, and the workflow still sends `before="unknown"`, `changed="unknown"` and `read_baseline ""`. | user 2026-12-19 |
| C21 | **PR #125 review, finding 1: a failed `git diff` is no longer "nothing changed".** `changed_paths` ran `git diff` inside `$(…)`, where errexit is off, so a failure produced `[]` and a persona change classified as routine, skipping the golden-set approval. The step now writes `git diff -z --name-only` to a file at its top level, where a failure stops the job; `prepare` parses the NUL list in TypeScript and exits 2 on a missing, cut-off or doubly-specified input. An empty file still means no changes. Extends C15 (R1). | PR #125 review 2026-12-23 |
| C22 | **Finding 2: the `main` head is read after the slow steps.** The dependency audit and browser install now run first; the check step reads the head next to the baseline, and only the GitHub deployment call sits between that read and Execute. The browser is installed even for a release that is then refused. | PR #125 review 2026-12-23 |
| C23 | **Finding 3: approval is bound to what prepare staged.** `check-release` requires the SHA-256 of the stored record to equal the one `prepare` output, before the approval is read. `plan-execute` decides from the approved record alone: every stack its components name needs a readable, executable change set with the UUID `prepare` created, and the agent digest and site bundle hash seen now must equal the approved ones. The workflow executes by change set ARN. `release` may read the bootstrap bucket under `md-release/` to re-hash the site archive. `prepare` outputs only the UUID, because the ARN holds the masked account ID and the runner skips any job output that contains a masked value (`Skip output '…' since it may contain secret`; GitHub Docs, Workflow syntax, `jobs.<job_id>.outputs`; checked in the runner's `JobExtension.cs`). | PR #125 review 2026-12-23 |
| C24 | **Finding 4: release-record writes chain on their own ETags.** `store_put` returns the ETag of the object it wrote; `record_put` writes the first record create-only and each later one conditional on the ETag of this run's previous write; `record_get` refuses a record that is not the one this run last wrote. Trade-off: a write that lands server-side but errors client-side leaves the chain stale, and the settle step leaves the record alone (fail closed; C31 picks it up). | PR #125 review 2026-12-23 |
| C25 | **Finding 5: a required change set is never skipped.** Covered by C23's `plan-execute`: an unreadable or non-executable change set for a stack the approved record names refuses the release as `stale`, instead of being skipped while verification could still pass. | PR #125 review 2026-12-23 |
| C26 | **Finding 6: `prepare` cannot write `releases/*` (IAM prefix split).** `prepare` stages its record, assembly and CDK failure logs under `candidates/<id>/` (create-only) and writes `pointers/latest-candidate.json`. `release` reads the candidate, verifies its hash (C23), copies exactly the four named assembly files to `releases/<id>/assembly/`, checks each template against the hash `prepare` recorded, and writes the decided record to `releases/<id>/` create-only. Only `release` writes `releases/*` and `pointers/known-good.json` (`delivery-iam.md` property 9). Cleanup reads both prefixes, so an unreleased candidate's images are still reclaimed. Trade-off: a rerun of `release` fails on the create-only write rather than overwriting. | PR #125 review 2026-12-23 |
| C27 | **Finding 7: an unfinished change set fails closed.** `classify` refuses as `infrastructure` any change set whose `Status` is not `CREATE_COMPLETE`, whose `ExecutionStatus` is not `AVAILABLE`, or that has a `NextToken`; `FAILED` with the no-changes reason still means unchanged. | PR #125 review 2026-12-23 |
| C28 | **Finding 8: raw AWS CLI stderr stays out of the public log.** `aws_run` (in `release-lib.sh`) keeps stderr in a private file and prints the caller's label plus the service's error code and operation name, built by the tested `describe-aws-error` command from an allow-list; text it does not recognise is never echoed. `store_get_optional`, `store_put`, `read_baseline` and every workflow read that let stderr through use it. `gh` calls are left alone: their text carries no AWS identifier. Cost: a failed call takes a few seconds longer to describe. | PR #125 review 2026-12-23 |
| C29 | **Finding 9: only a run that can prepare joins `max-height-production`.** GitHub keeps one pending run per group and replaces it with the newest, and CI fires this workflow for every completed run, so a failed CI run could cancel the real candidate waiting behind an approval. A dispatch on `main`, or CI success for a push from this repository, takes the shared group; every other run takes `release-ignored-<run_id>`. **Refinement of the gate's `if:`**: a dispatch from another branch also gets its own group (the gate step refuses it anyway). Keep the two conditions equal. GitHub's `queue: max` was not adopted. The expression is checked only as JavaScript over seven events; the pilot confirms it under GitHub's engine (T063). | PR #125 review 2026-12-23 |
| C30 | **Finding 10: the site-build log is archived on failure.** The build writes to `$RUNNER_TEMP/site-build.log`; on failure it is copied to `candidates/<id>/logs/site-build.log` (inside `prepare`'s existing grant) and the public log says only that the build failed and where its log is. If the copy also fails, the step says it could not be archived. | PR #125 review 2026-12-23 |
| C31 | **Finding 11: records stranded by a lost run are settled, in `release`, not `prepare`.** `approved → failed` is now a legal edge and `markInterrupted` covers `approved`. A best-effort `release` step has `in-flight-runs` name the run behind every other in-flight record and settles it as `interrupted` only when that run is `completed`, conditional on the ETag it just read. The plan put the sweep in `prepare`; C26 leaves the prepare role unable to write `releases/`, so it moved. A re-run attempt shares its run id, so its earlier record stays unswept, which is harmless. `RUN_URL` in `record.ts` and the record schema are unanchored at the end; the sweep matches in full, and tightening the validators is left alone (T065). | PR #125 review 2026-12-23 |
| C32 | **Finding 12: both environment jobs set `deployment: false`.** GitHub otherwise records its own deployment for each, which shows `success` for a refusal. `release` still opens and closes its own, whose status says whether the release verified. Two things are unverified and fail closed: that the OIDC `sub` still reads `environment:<name>` and that the approvals API still names the approver. The pilot checks both (T063); if either differs, `deployment: false` comes off. | PR #125 review 2026-12-23 |
| C33 | **Finding 13: the signed-out probe goes through the site.** `signedOutRuntimeUrl()` builds `https://<site>/runtimes/<arn>/invocations`, the path browsers use, and the new `probe-url` command exposes it to the workflow. It refuses a non-https site or an empty ARN without echoing either. | PR #125 review 2026-12-23 |
| C34 | **Finding 14: the deployment closes as `success` only when the outcome is recorded.** The step needs `steps.verify.outputs.result == 'pass'` and `steps.outcome.outcome == 'success'`; a skipped or failed record step is a failure. Step results reach the scripts through `env:`. The other `steps.*` values already did, so the `${{ }}`-inside-`run:` minor item needed no change. | PR #125 review 2026-12-23 |
| C35 | **Finding 15: cleanup fails when ECR could not delete an image.** `batch-delete-image` returns HTTP 200 with a `failures` list, so the exit status said nothing. The new `check-image-delete` command counts failures by an allow-listed code and never echoes the reason or the image ID; `ImageNotFound` is not a failure (the goal is the image being gone). Every batch is still tried, then the step fails. The batch list is read on fd 3 because the cmd.exe interop shim, and any command that reads stdin, consumed the loop's input and dropped 5 of 105 images in a probe. | PR #125 review 2026-12-23 |
| C36 | **Finding 16: a long CDK logical ID no longer crashes the refusal summary.** The secret-shaped-token scan refused any identifier of 32 or more characters, so `ExecutionRoleDefaultPolicy1234ABCD` broke the most common refusal. Only the structured `MaxHeight-(Agent|Frontend): <id>` label `classify.ts` writes is exempt from that one scan; ARN, email, key and account-ID scans still see it, and a secret-shaped token in free text is still refused. | PR #125 review 2026-12-23 |
| C37 | **Finding 17: the site marker is a content hash, not the commit SHA the plan proposed.** A SHA changes the site asset hash and the `BucketDeployment` `SourceObjectKeys` on every commit, so nothing could ever classify as a no-op and every docs, spec or wiki merge would need approval. `release.json` holds a SHA-256 over every file the site serves (path and content, sorted), excluding `max-height-build.json` and `release.json`; the record carries `artifacts.siteMarker`, and verify requires `/release.json` on the live site to equal it. The owner chose this option. CloudFront invalidation of `/release.json` is confirmed in code only (T063). | PR #125 review 2026-12-23 |
| C38 | **Finding 18: the foundation deploy's diff gate is passable.** Without `-c publishSite=true` the stack has no `SiteContent` resource, and the `md-release` prefixes change the runtime `ContainerUri`, `SiteContent` `SourceObjectKeys` and a Lambda `Code.S3Key` by design. Quickstart §1, research R4 and T011 now build the frontend as the release does, pass `publishSite`, and expect only those asset-reference changes. | PR #125 review 2026-12-23 |
| C39 | **Second batch, finding 1: the FR-016 gate is a repository variable, not `gh workflow disable`.** A workflow is live the moment it merges, and the merge's own CI run fires `workflow_run` before the owner can disable it. The gate job's `if:` and the concurrency group both require `vars.RELEASE_ENABLED == 'true'` (unset means off) and are held equal by `release-workflow.test.ts`; a skipped run takes `release-ignored-<run_id>`. Disabling the workflow still stops new triggers. C3, T026 and T046 are corrected. FR-016 and FR-021 gain the variable. | PR #125 review, second batch, finding 1 |
| C40 | **Second batch, finding 2: the known-good commit is trusted as the diff base only while production matches it.** If B deployed a persona change and failed verification, then C restoring A's persona diffs A to C and misses B to C. `prepare` now takes `knownGoodTemplateSha256` (the known-good record's `artifacts.templateSha256`) and compares it with the live templates in the baseline; the templates carry the image URI and site keys. Any mismatch treats the range as `unknown`, so rule E3 raises a routine result to `behavior-change` (golden-set approval). A missing hash for a stack is a mismatch, and a known-good record without the map stops the job. Unverified until the pilot: that CloudFormation's `get-template` hash equals the synthesized template's under `template_sha256` (if not, every release escalates, which fails closed; T063). | PR #125 review, second batch, finding 2 |
| C41 | **Second batch, finding 3: `plan-execute` rereads freshness itself.** Archiving the assembly and reading templates happen after the check's reads of the `main` head, latest candidate and baseline, so a merge in that window was invisible. The execute step now reads those three again after its own slow reads and passes them to `plan-execute`, which runs `checkFreshness` and records a `refused` outcome with reason `superseded` or `stale` (an `approved` record has no edge to `superseded`). A window remains between that read and the change set starting; nothing in this design closes it, and an executed change set deploys only the approved template. | PR #125 review, second batch, finding 3 |
| C42 | **Second batch, finding 4: the site archive is bound to an S3 object version, with detection around the frontend stack.** `prepare` can write `md-release/*` until `BucketDeployment` reads the archive, and `BucketDeployment` reads a key, not a version, so the write cannot be prevented from the release. `artifacts.siteBundle.versionId` (required) holds the version `prepare` hashed (read before and after the hash, which must agree). `plan-execute` refuses as `stale` when the current version differs, and a new `check-site-bundle` command checks it again immediately before and after the `MaxHeight-Frontend` change set; a difference records `failed` with the new reason `site-bundle-changed` and known-good does not move. After the stack the check can only detect: unapproved content may already be live, and the owner must redeploy by hand. Because the key is content-hashed, `prepare` replacing the archive needs the same key with different bytes. A bucket that is not versioned makes `prepare` stop, which fails closed; the pilot confirms the bootstrap bucket is versioned (T063). | PR #125 review, second batch, finding 4 |
| C43 | **Second batch, findings 6 and 10: the repository listing, not a record, decides what cleanup may delete.** `candidates/` records are written by `prepare`, so a forged digest in one could name an unrelated image, and an image staged by a run that failed or was cancelled before it wrote a record was invisible to cleanup and stayed forever. `computeDeleteSet` now takes the repository's images (`aws ecr describe-images`, already granted to the release role) and deletes only those whose tags are all `md-release-*` (untagged images, foreign tags and mixed tags are never deleted) and not in the keep set. Records still feed the keep set, so a forged record can only protect. No grace period was added: `prepare` and `release` share one concurrency group, so nothing is staging while cleanup runs, and the spec has no such number. `spec.md` Session 2026-12-18 changes from "images the pipeline recorded" to "images the pipeline published". Residual: an image published by something else under an `md-release-` tag is deletable, and only the owner-verified immutable tags and the prefix itself guard that. | PR #125 review, second batch, findings 6 and 10 |
| C44 | **Third batch, findings 3, 4 and 5: cleanup also keeps what production runs now, rechecks tags with the rule that chose the digest, and accepts one residual.** (3) Manual Agent deploys publish `md-release-*` images and move production without a record or the concurrency group, so the digest in this release's record can be stale. `cleanup` now needs a required `liveDigest`, read at cleanup time (runtime id, `get-agent-runtime` container URI, tag, `describe-images`), and keeps it; an unreadable runtime stops the step. A manual deploy that has uploaded but not yet deployed is still a window; the spec has no grace period, so none was invented, and AGENTS.md says not to deploy the Agent by hand while a release runs. (4) The per-digest recheck accepted `null` and `[]` tags (`jq '. == null or all(...)'`). A new `check-image-tags` command shares `isReleaseTagged` with `computeDeleteSet`: a non-empty list of tags that all start with `md-release-`. (5) The prepare role holds `PutImage` and `BatchGetImage`, so it can add an `md-release-*` tag to an unrelated untagged image and make it deletable. **Accepted residual, owner decision (option C)**: the listing stays the authority because deleting only digests named in release-role-written records would leave an image from a run that failed before release forever (finding 10). Deferred as T066. | PR #125 review, third batch, findings 3, 4 and 5 |
| C45 | **Third batch, findings 1 and 2: the change set and the site archive are checked against what this run built.** (1) A change set is approved by its ID, so `prepare` now reads each complete change set's original template (`get-template --change-set-name`), hashes it with `template_sha256`, and the new `check-change-set-templates` command refuses when it differs from the synthesized template, which names the recorded archive key and image tag. A stack with no readable change set is still left to the classifier. (2) `prepare` fetches the exact object version it recorded, unzips it and requires `diff -r` against `cdk.out/asset.<hash>`, instead of hashing whatever the bucket returned. Both are unverified until the pilot: that `get-template` for a change set hashes equal to the synthesized template, and that the staged directory is `asset.<hash>` with a content-equal unzip (T063); either failing makes `prepare` stop. | PR #125 review, third batch, findings 1 and 2 |
| C46 | **Third batch, findings 6 and 7: the summary no longer trusts a stale baseline or a hex neighbour.** (6) On a known-good template mismatch `prepare` records `deployedCommitBefore` as `unknown`, so the summary shows "unknown (pilot)", no compare link, and the signed-in check, and it now lists the reasons for a `behavior-change` as it does for infrastructure. (7) The 12-digit and account-ID scans had a hex-neighbour exemption for commit SHAs, so `Bucket123456789012a` passed. The exemption is gone: the two validated commit fields and the compare link are removed from the text before one strict scan. | PR #125 review, third batch, findings 6 and 7 |
| C47 | **Fourth batch, finding 1: an image tag that existed before the run must be vouched for.** prepare can write any tag, and cdk skips the build and the push when the tag exists (cdk 2.1149.0, `ContainerImageAssetHandler`), so a pre-created `md-release-<hash>` would make the recorded digest the attacker's and `release`'s live-digest check circular. Checking the local image alone would break reuse, the common case for a frontend-only release, so the `check-image-provenance` command decides: a local `cdkasset-<hash>` image must match the registry's manifest or config digest; with none, the digest must equal the known-good record's image or the image the runtime runs now. An unreleased candidate image from an earlier failed run then fails closed until the source changes or the owner deletes the tag. Accepted: a compromised running `prepare` job can still misreport what it read. | PR #125 review, fourth batch, finding 1 |
| C48 | **Fourth batch, finding 2: `prepare` may read an object version.** `s3api get-object --version-id` needs `s3:GetObjectVersion`, which C42's version binding introduced a need for and the role lacked, so the bundle check would have failed with AccessDenied. Only `prepare` gets it, on `md-release/*`; `release` never reads by version. | PR #125 review, fourth batch, finding 2 |
| C49 | **Fourth batch, finding 3: the security-header check reads values, not only names.** An empty CSP, `X-Frame-Options: ALLOWALL` or `max-age=0` passed. Each header now needs a sound value (CSP has `default-src`, `nosniff`, `DENY` or `SAMEORIGIN`, a strict referrer policy, a positive HSTS `max-age`); no numeric threshold was invented, and a mismatch names the header, never its value. | PR #125 review, fourth batch, finding 3 |
| C50 | **Fifth batch, the CSP check reads the effective script policy.** `default-src 'self'; script-src * 'unsafe-inline'` passed because only `default-src` was checked. The check now refuses wildcards in any directive, unsafe script keywords, and any script source beyond `'self'`, and it still passes the policy `frontend-stack.ts` sets. | PR #125 review, fifth batch |
| C51 | **Fifth batch: a stack mid-update is not releasable even if its status is unchanged.** Comparing prepared and current statuses alone let an `UPDATE_IN_PROGRESS` pair pass. Every released stack must now be `*_COMPLETE` at release time (`freshness.ts`). | PR #125 review, fifth batch |
| C52 | **Fifth batch, finding 1: the reused-image check binds the digest to its asset hash.** A tag pre-created for a new hash could point at an older attested digest and pass. The vouched values are now `(assetHash, digest)` pairs, from the known-good record and from the live runtime's tag (`md-release-<hash>`), and the candidate must match both. | PR #125 review, fifth batch |
| C53 | **Fifth batch: the release job re-reads `RELEASE_ENABLED` after approval.** The job-level `if` is evaluated when the run is queued, so a paused and then approved run would still release. The first step of `release` now refuses unless the variable is `'true'`, before checkout or credentials. | PR #125 review, fifth batch |
| C54 | **Fifth batch: the OIDC trust pins the `ref` claim to `refs/heads/main`.** The environment subject omits the branch, so the trust depended on a GitHub setting the pilot had not yet checked. Both roles now also require `ref` to be `refs/heads/main`, which both triggers satisfy. Confirm the claim value in the pilot (T063). | PR #125 review, fifth batch; own review |
| C55 | **Fifth batch: dependency install scripts do not run in jobs holding `id-token: write`.** The token is exposed to every step of a job, so `pnpm install` now uses `--ignore-scripts` in `prepare` and `release`. A fresh install and `pnpm run build` pass without them. | PR #125 review, fifth batch; own review |
| C56 | **Fifth batch: `prepare` removes every change set the pointer does not name.** `DeleteChangeSet` was granted but unused, so superseded or refused change sets stayed executable by hand. After the pointer is written, `prepare` deletes each `md-release-*` change set on the released stacks except the one `latest-candidate.json` names. | PR #125 review, fifth batch; own review |
| C57 | **Fifth batch, finding 5: the SSML stutter transform is persona source.** Rule E1 covered only `packages/agent/src/personality/`, but `voice/ssml.ts` shapes how the character sounds. The file is matched exactly, so its neighbours (`ssml.tsx`, other `voice/` files) do not escalate. | PR #125 review, fifth batch; own review |
| C58 | **Haiku 5.5 prices set to AWS's US West (Oregon) Geo rate, 2026-12-27.** The template carried the Global route's $0.10/$0.50 and an unverified cache-read rate. Input is now `110000` and output `550000` µUSD per 1M tokens, the AWS pricing page's Geo figures; cache read is `11000`, the Geo cache-read rate, which the old `0` rule would have under-counted if caching ever ran. Test first in `agent-stack.test.ts`. The other T182 items (spec text, the live invocation proof) stay open. | own review; AWS pricing page |
| C59 | **MaxTokensError on Haiku 5.5: thinking consumed the 250-token cap.** Haiku 5.5 uses adaptive thinking by default, at `medium` effort, and `maxTokens` caps thinking plus reply. The agent requests `thinking: adaptive` with `output_config.effort: low` through `additionalRequestFields` (Strands `BedrockModel`). `MAX_OUTPUT_TOKENS` is now `800`: the 400 run still cut off one correction case, and the 800 runs cut off none. Tests first in `packages/agent/tests/index.test.ts` and `agent-stack.test.ts`. Effort low is a behavior change, so the golden-set review applies before the next release. | live CloudWatch error 2026-12-27; AWS Bedrock adaptive-thinking docs; golden runs 2026-12-27 and 2026-12-28 |
| C60 | **Persona prompt v5, from the golden runs of 2026-12-28.** The stutter rule now asks for a self-check before sending (presence, not placement), the "Max Headroom" name is banned in replies while comparisons stay allowed, and "I'm an AI" wording is banned in plain terms. The refusal word target is dropped, so the length section keeps only the 80-word limit. The built prompt matches the golden-run text. Evidence: `docs/tdd-plans/2026-12-06-bedrock-testing/haiku5.5/replies-v5-final.jsonl`. The bible (`docs/max-personality-bible.md` §2.2a and §7) still states the old refusal target; it needs updating. | golden runs 2026-12-28 |
 Rule E1 covered only `packages/agent/src/personality/`, but `voice/ssml.ts` shapes how the character sounds. The file is matched exactly, so its neighbours (`ssml.tsx`, other `voice/` files) do not escalate. | PR #125 review, fifth batch; own review |
 `DeleteChangeSet` was granted but unused, so superseded or refused change sets stayed executable by hand. After the pointer is written, `prepare` deletes each `md-release-*` change set on the released stacks except the one `latest-candidate.json` names. | PR #125 review, fifth batch; own review |
## Path conventions

- Delivery logic: `packages/infra/lib/delivery/`, run in CI with `pnpm --filter @max-height/infra exec tsx lib/delivery/cli.ts <command>`
- Delivery tests: `packages/infra/test/delivery/`, fixtures in `packages/infra/test/delivery/fixtures/`
- Stack: `packages/infra/lib/delivery-stack.ts`, tested in `packages/infra/test/delivery-stack.test.ts`
- Workflow: `.github/workflows/release.yml`

---

## Phase 1: Setup

- [x] T001 Create `packages/infra/lib/delivery/` and `packages/infra/test/delivery/fixtures/`. No behavioral delta; the check is that `cd packages/infra && pnpm run test` stays green.
- [x] T002 [P] Do the P6 review of `aws-actions/configure-aws-credentials` (research R14): maintainer, license, latest **stable** release and its full commit SHA. Record the result in research R14. `packages/infra/test/workflow-pins.test.ts` already enforces the SHA pin, and Dependabot's `github-actions` entry keeps it current; no new guard.
- [x] T003 [P] Read the repo's OIDC subject template with `gh api /repos/quattro004/Agent004/actions/oidc/customization/sub` and record it in research R4. A customized template changes the `sub` strings that `delivery-iam.md` assumes (`repo:quattro004/Agent004:environment:<env>`).

---

## Phase 2: Foundational (blocking prerequisites)

**Purpose**: The owner-deployed identity, the release store, and synthesizer switches that every story needs. No story can run in CI until T012 is done.

- [x] T004 RED: In `packages/infra/test/delivery-stack.test.ts`, assert:
  - the GitHub OIDC provider exists;
  - the `prepare` and `release` roles each trust exactly one environment subject, with the `aud` condition and no wildcard in `sub` (`delivery-iam.md` property 1);
  - both roles carry the permissions boundary;
  - the release store "blocks public access, enforces TLS and has versioning enabled" (property 7).

  It fails because `delivery-stack.ts` does not exist.
- [x] T005 GREEN: Create `packages/infra/lib/delivery-stack.ts` (`MaxHeight-Delivery`) with the OIDC provider, both roles, the boundary and the release store, until T004 passes.
- [x] T006 RED: Add stack tests for `delivery-iam.md` properties 2–6 and 8:
  - no `iam:` action except `PassRole` on explicit ARNs;
  - no `sts:AssumeRole` on `cdk-*` roles, and no PassRole on `cfn-exec-role`;
  - `CreateChangeSet` is conditioned on `cloudformation:RoleArn`, and `ExecuteChangeSet` on `ChangeSetName` `md-release-*`;
  - no write to the control table, Cognito, AgentCore Memory, Budgets or the runtime role's policies (FR-020);
  - `ecr:BatchDeleteImage` only on `release`, only on the bootstrap container-assets repository;
  - every non-global statement carries `aws:RequestedRegion` = `us-west-2`, and `ecr:GetAuthorizationToken` is the only `*` resource (property 8; constitution P11, quality gate 7).

  Also assert that the `agent-deploy` and `frontend-deploy` service roles exist with only their contract permissions. The tests fail on the missing statements.
- [x] T007 GREEN: Add the `prepare` and `release` policies and the two CloudFormation service roles from `delivery-iam.md` until T006 passes. Action lists start from the contract. The pilot (T049) finalizes the exact names, so mark any guessed action with a comment pointing at T049.
- [x] T008 RED: In `packages/infra/test/app.test.ts`, assert:
  - `MaxHeight-Agent` and `MaxHeight-Frontend` use `CliCredentialsStackSynthesizer`;
  - `MaxHeight-Delivery` is in the app;
  - the Agent and Frontend `Resources` sections are identical to those from the default synthesizer.

  Use `context: { 'aws:cdk:disable-asset-staging': true }` (AGENTS.md § Windows CDK test serialization). The test fails on the synthesizer assertion.
- [x] T009 GREEN: Change `packages/infra/lib/max-height-app.ts` to switch the two synthesizers and add `MaxHeight-Delivery`, until T008 passes. Run all infra tests in band.
- [x] T010 REFACTOR: Apply the four guard-test conditions (AGENTS.md § When a guard test earns its keep) to the "Resources unchanged" assertion from T008. It expires once T011 deploys, so delete it as scaffolding unless it pins lasting behavior. Record the reasoning in the PR.
- [ ] T011 **Owner**: Build the frontend with `MAX_HEIGHT_DEPLOY=1` and the deployed `VITE_*` values, then run `cdk diff` for Agent and Frontend with the three required contexts and `-c publishSite=true`. It must show only asset-reference changes (Runtime `ContainerUri`, `SiteContent` `SourceObjectKeys`, Lambda `Code.S3Key`); stop on anything else (C38). Then deploy `MaxHeight-Delivery`, Agent and Frontend with temporary credentials (quickstart §1). Record in research R4 what the new synthesizer emits for the bootstrap version (pilot-unverified item).
- [ ] T012 **Owner**: Create the GitHub environments (quickstart §1):
  - `production-prepare`: deployment branch `main`, no reviewers.
  - `production`: deployment branch `main`, owner as required reviewer, self-review allowed (FR-014).

  Store the role ARNs and context values as environment secrets. Check by reading both environments back with `gh api /repos/quattro004/Agent004/environments`.

**Checkpoint**: Identity and store exist. CI can assume `prepare` from `main` and nothing else.

---

## Phase 3: User Story 1 — Release a merged change with one approval (P1) 🎯 MVP (with US2)

**Goal**: A green `main` commit becomes a prepared candidate. One owner approval applies it, and verification marks it known-good.

**Independent Test**: Merge a frontend-only change. Approve once. The live site serves the new entry assets within 30 minutes of approval, and the release record is `verified` (SC-002).

- [x] T013 [P] [US1] RED: `packages/infra/test/delivery/record.test.ts`. Cover the ReleaseRecord state machine from `data-model.md`: legal transitions, and illegal transitions throw. "Only a verified release becomes the known-good release" (FR-018). `known-good.history` keeps the last 5 (confirmed default). The record validates against `contracts/release-record.schema.json`, and a `failed` record needs a `failureReason`. A later run that finds a `releasing` or `verifying` record with no live run marks it `failed` with `interrupted` (spec edge case: cancelled mid-release).
- [x] T014 [US1] GREEN: Implement `packages/infra/lib/delivery/record.ts` (types, transitions, pointer updates) until T013 passes.
- [x] T015 [P] [US1] RED: `packages/infra/test/delivery/classify.test.ts` for the routine path:
  - an empty change set → `no-op`;
  - rule R1 (runtime container URI only) → `routine` `agent-image`;
  - rule R2 (BucketDeployment `SourceObjectKeys`/`SourceMarkers` only) → `routine` `site-content`;
  - both together → `routine`;
  - any other change → not `routine` (fail closed, FR-007).

  Fixtures in `test/delivery/fixtures/` follow the change-set JSON shape and are marked provisional until T048 replaces them with captured ones.
- [x] T016 [US1] GREEN: Implement the allowlist in `packages/infra/lib/delivery/classify.ts` until T015 passes. Everything outside R1/R2 classifies as `infrastructure` until US3 adds the full rules.
- [x] T017 [P] [US1] RED: `packages/infra/test/delivery/freshness.test.ts`:
  - A newer `latest-candidate` supersedes an older prepared one (reason `superseded`).
  - A forward candidate whose commit is no longer the `main` head is `superseded`; a rollback is exempt from this check (research R3, spec Clarifications).
  - A changed production baseline or a missing change set makes the candidate `stale` (FR-004, FR-005).
- [x] T018 [US1] GREEN: Implement `packages/infra/lib/delivery/freshness.ts` until T017 passes.
- [x] T019 [P] [US1] RED: `packages/infra/test/delivery/cleanup.test.ts` (research R10):
  - The keep set is `known-good` current and history, plus the latest candidate, plus the digest the deployed template references.
  - Only repository images whose tags are all `md-release-*` are ever deleted; a record never makes an image deletable (C43).
  - An unrecorded digest is never deleted.
  - Nothing to delete yields an empty set.
- [x] T020 [US1] GREEN: Implement `packages/infra/lib/delivery/cleanup.ts` until T019 passes.
- [x] T021 [P] [US1] RED: `packages/infra/test/delivery/verify.test.ts` (C1), covering R11 checks 1–4 as pure functions. The runtime must be `READY` with an image equal to the released digest. Each of `/`, `/privacy` and `/auth/callback` must reference the release manifest's entry assets. Required security headers and the HTTP→HTTPS redirect must be present. A signed-out runtime response must be an authorization error; a 2xx, or an HTML body with any status, fails. Each mismatch is named.
- [x] T022 [US1] GREEN: Implement `packages/infra/lib/delivery/verify.ts` until T021 passes.
- [x] T023 [US1] RED: `packages/infra/test/delivery/cli.test.ts`. Each command (`prepare`, `check-release`, `record`, `summary`, `verify`, `cleanup`) reads JSON input files and writes JSON output. A refusal exits non-zero with its reason code from `data-model.md`. An unknown command exits non-zero.
- [x] T024 [US1] GREEN: Implement `packages/infra/lib/delivery/cli.ts` as a thin dispatcher over the modules above, until T023 passes.
- [x] T025 [P] [US1] Create `packages/frontend/playwright.deployed.config.ts` (baseURL from env, no `webServer`) and `packages/frontend/tests/deployed/smoke.spec.ts` (R11 check 5: no failed asset request, no startup console error). RED: run it against `vite preview` of a build with one hashed asset deleted, and confirm it fails on that asset. GREEN: run it against an intact preview. Confirm the default `playwright.config.ts` does not pick it up.
- [x] T026 [US1] Write the `prepare` job in `.github/workflows/release.yml` per `contracts/release-workflow.md`:
  - `workflow_run` of `CI` on `main` gated on `conclusion == success`, `event == push` and a same-repo head. Both `CI` and `Audit` are jobs in the `CI` workflow, so a workflow-level success covers FR-001.
  - `workflow_dispatch` inputs, environment `production-prepare` and OIDC. Concurrency group `max-height-production` with `cancel-in-progress: false`, except `record-human-check`, which runs outside it (contract § Workflow-level settings).
  - Read the five `VITE_*` stack outputs into `$RUNNER_TEMP`, `::add-mask::` each value, and export them through `$GITHUB_ENV`; never echo them (research R6, FR-015).
  - A frontend build with `MAX_HEIGHT_DEPLOY=1`.
  - `cdk deploy MaxHeight-Agent MaxHeight-Frontend --exclusively --method prepare-change-set --change-set-name md-release-<id> --role-arn <service role> -c publishSite=true` plus the three contexts.
  - Classify, then write the record and `latest-candidate.json` with conditional writes.
  - Archive the Agent and Frontend templates and manifests only (`data-model.md` `assembly`).

  Land it with no `release` job first (plan phase 3). It is off until the owner sets the repository variable `RELEASE_ENABLED` to `true` (FR-016 gate, quickstart §1 step 4; C39), because `gh workflow disable release.yml` cannot stop the merge's own CI run from firing it. Check: set the variable, dispatch `prepare-latest`, and confirm a `prepared` record and change sets exist and production is unchanged (FR-002); then delete the variable again.
- [x] T027 [US1] Add the `release` job to `release.yml` (`contracts/release-workflow.md` steps 2–6):
  - re-run `pnpm audit --audit-level=moderate` (FR-006);
  - re-check freshness, including the `main`-head check for forward releases (T017);
  - run `aws cloudformation execute-change-set` for each non-empty stack, `MaxHeight-Agent` first, then `MaxHeight-Frontend`, waiting for each. A failure in either marks the release `failed` (`change-set-failed`) and leaves `known-good` unchanged, even if `MaxHeight-Agent` is already live (spec edge case: partial failure);
  - run the verification steps (T022 and T025, plus the signed-out request wired in T033) bounded at 15 minutes (FR-017);
  - update the record and pointers.

  The approval check is US2's T031. Check: the first live run is the pilot (T050).
- [x] T028 [US1] Add the GitHub deployment record to `release`: create a deployment in `production` for the candidate SHA, and mark it `success` or `failure` from the verification result (FR-018, SC-009). The check is part of T050.
- [x] T029 [US1] Add the ECR cleanup step after a `verified` release, using `cli.ts cleanup` and `ecr:BatchDeleteImage` with the computed delete set only. The check is part of T050 and of the rollback drill (T057).

**Checkpoint**: The release path exists end to end, but it must not be enabled for routine approvals until US2 and the pilot are done.

---

## Phase 4: User Story 2 — Nobody else can release, and nothing leaks (P1) 🎯 MVP (with US1)

**Goal**: Only `main` runs get credentials, only the owner can approve, and public output carries no sensitive identifiers.

**Independent Test**: Run the negative tests in quickstart §3. None of them obtains credentials or releases (SC-003). The pilot log audit finds 0 sensitive identifiers (SC-004).

- [x] T030 [P] [US2] RED: `packages/infra/test/delivery/approval.test.ts` (C1). The approver must be the owner login with state `approved` for environment `production`. Another approver, no approval, or a rejection refuses with reason `rejected`.
- [x] T031 [US2] GREEN: Implement `packages/infra/lib/delivery/approval.ts` until T030 passes. Wire it as the first step of the `release` job, reading `GET /repos/{owner}/{repo}/actions/runs/{run_id}/approvals`.
- [x] T032 [P] [US2] RED: `packages/infra/test/delivery/sanitize.test.ts`. The summary renders only commit SHAs, release IDs, class, component names and check results (research R13). It throws on input containing the account ID, an `arn:` string, an email address or a secret-shaped value. The account ID check uses the session's actual account ID. A generic 12-digit check may also be used, but it must not match digits inside a hex string. A RED case must pass a commit SHA that contains a run of 12 decimal digits: about 4% of SHAs do, so a naive `\d{12}` would refuse summaries at random. The approval request lists the candidate commit, the deployed commit, the commits between them, the components and the class (FR-003).
- [x] T033 [US2] GREEN: Implement `packages/infra/lib/delivery/sanitize.ts` until T032 passes. Wire the signed-out runtime request into the verification steps, and judge its response with `verify.ts` check 4 (tested in T021).
- [x] T034 [US2] Harden `release.yml` per R13:
  - `mask-aws-account-id: true`;
  - CDK and AWS CLI output go to `$RUNNER_TEMP` and on to the release store, never to the log;
  - the job summary comes only from `cli.ts summary`;
  - no `actions/upload-artifact`;
  - least `permissions:` per job (`id-token: write` only where credentials are needed).

  Check: read the YAML against R13 point by point, and do the T051 log audit.
- [ ] T035 [US2] Run the negative tests in quickstart §3 and record each result in its table: a fork PR, a Dependabot PR, a non-`main` dispatch, and a non-owner approver where possible. Test the two non-`main` barriers separately, on a throwaway branch deleted afterwards. A job with no environment must get an AWS refusal from `AssumeRoleWithWebIdentity` for both roles. A job naming `production-prepare` must be blocked by GitHub's branch policy before it gets a token. Expect 0 credentials and 0 releases (SC-003). Requires T026 and T031.

**Checkpoint**: MVP is code-complete. Routine approvals stay off until the pilot passes.

---

## Phase 5: User Story 3 — Unsafe or unexpected changes are stopped (P2)

**Goal**: Classification fails closed, drift blocks a release, and behavior changes need a golden-set confirmation.

**Independent Test**: Every fixture seeded with a deletion, replacement, IAM change, drifted setting or unclassifiable change is refused from the routine path (SC-006).

- [ ] T036 [P] [US3] RED: Extend `classify.test.ts` with the full rules from `contracts/classification.md` _(only E1 is done, C11; the rest is deferred)_:
  - U1 remove, U2 replacement (`True` or `Conditional`) and U3 unparseable or no baseline → `unsafe`;
  - I1 add and I2 any other modify → `infrastructure`;
  - B1 runtime env change of only `MODEL_ID`/`MAX_OUTPUT_TOKENS` → `behavior-change`;
  - a `PRICE_*` or limit variable → `infrastructure`;
  - E1, a path under `packages/agent/src/personality/` in the source diff, raises `routine` to `behavior-change`;
  - E2, an unknown baseline commit, also raises `routine` to `behavior-change` _(done, C20)_;
  - precedence is unsafe > infrastructure > behavior-change > routine.
- [ ] T037 [US3] GREEN: Complete `classify.ts` until T036 passes; T015 must stay green.
- [ ] T038 [P] [US3] ~~RED: `drift.test.ts`~~ **Dropped (C9).** The live runtime environment is not compared with the template.
- [ ] T039 [US3] ~~GREEN: `drift.ts`~~ **Dropped (C9).**
- [x] T040 [P] [US3] RED: Extend `approval.test.ts`. A `behavior-change` candidate needs an approval comment containing `golden-set reviewed`; a `routine` one does not (FR-011). _Done in the MVP (C11)._
- [x] T041 [US3] GREEN: Extend `approval.ts` until T040 passes. _Done in the MVP (C11)._
- [ ] T042 [P] [US3] RED: Extend `sanitize.test.ts` _(only the first bullet is done, C11)_:
  - The behavior-change request states that automated checks cannot detect a change to the character's behavior, and asks for the `golden-set reviewed` comment.
  - An `infrastructure` refusal tells the owner to deploy by hand with temporary credentials and `--role-arn` set to the bootstrap cfn-exec role (quickstart, manual infrastructure deploys).
  - An `unsafe` refusal says approval cannot override it (FR-009).
  - A `routine` candidate changing both `agent-image` and `site-content` carries the "not released atomically" warning (spec edge case).
  - The pilot, behavior-change releases and rollbacks carry the human-check prompt (FR-017).
  - A refused rollback says to roll forward or deploy by hand (research R10).
- [ ] T043 [US3] GREEN: Extend `sanitize.ts` until T042 passes.

**Checkpoint**: Every refusal path is unit-tested. SC-006 is met by the classifier and drift suites over the fixtures captured in T048.

---

## Phase 6: User Story 5 — Pause releases and confirm through the hard stop (P3)

**Goal**: The owner can pause and resume without a code change, and a release during an active hard stop needs explicit confirmation.

**Independent Test**: Disable the workflow and merge; nothing runs. Set `CONTROL#HALT` in a test-only way (fixture), and prepare refuses with `hard-stop` unless `confirm_hard_stop=true` is set, which the record shows.

- [ ] T044 [P] [US5] RED: _Deferred (C10)._ Extend `record.test.ts` and `cli.test.ts`:
  - `CONTROL#HALT` present → refused with `hard-stop`;
  - present with `confirm_hard_stop=true` → proceeds, and the record holds the confirmation (FR-021);
  - the release-time hard-stop re-check honors a confirmation recorded at preparation, and refuses when the halt appeared after preparation without one;
  - `record-human-check` writes only `confirmations.humanCheck` for an existing release ID. An unknown ID exits non-zero, which fails the run; it is not a refusal (T050 relies on this).
- [ ] T045 [US5] GREEN: Implement until T044 passes. Wire the `CONTROL#HALT` `GetItem` into `prepare`, and re-check it in `release`. Add the `record-human-check` dispatch path in `production-prepare` (`contracts/release-workflow.md`). Check: the dispatch in T050 writes the confirmation.
- [ ] T046 [US5] Pause and resume drill (quickstart, pause/resume). Run `gh variable delete RELEASE_ENABLED`, merge a trivial change and confirm the `release.yml` run skips every job. Then run `gh variable set RELEASE_ENABLED --body true` and dispatch `prepare-latest`. Add one check: with the variable deleted, approve a run that was prepared before the pause, and confirm its `Confirm releases are still switched on` step fails before any credentials are assumed (C53). Until T052, delete the variable again afterwards (FR-016 gate; C39).

---

## Phase 7: Supervised pilot (FR-016) — gates routine approvals

**Purpose**: Establish the baseline, confirm the pilot-unverified items in research, and run the first release under supervision. Follow quickstart §2.

- [ ] T047 **Owner**: Take the baseline inventory: the deployed revision, or an explicit record that it is unknown (E2 then applies, C20: the first release is a behavior change and needs a `golden-set reviewed` approval comment.). ~~Resolve the known `MAX_OUTPUT_TOKENS=400` console drift.~~ Dropped (C9): the release may overwrite it.
- [ ] T048 Capture real sanitized change sets from `prepare-latest` runs: a site-only change, an image-only change and a no-op. Replace the provisional fixtures. Confirm or correct the R1/R2 property paths, and whether an image change is an in-place update. Fix `contracts/classification.md` in the same change if it was wrong, and re-run T015/T036.
- [ ] T049 Use the access-denied errors from the pilot runs to finalize the action lists in `delivery-stack.ts` by name, removing every T049 placeholder comment. T006 must stay green. Re-check the two PassRole/runtime patterns (C18) against the real deployed names, and confirm the asset prefixes (C13) in the real asset manifests and the site key. **Owner** redeploys `MaxHeight-Delivery`.
- [ ] T050 First supervised release (quickstart §2 step 3):
  - The owner approves, then checks the release by hand. The owner holds the signed-in conversation and dispatches `record-human-check` (T045).
  - Confirm the GitHub deployment record (T028) and the cleanup step (T029).
  - Time approval-to-`verified` against SC-002 (30 minutes), and record it.
  - Confirm the owner gets GitHub's failed-run email (the notification path, contracts/release-workflow.md). Do not fail a production verification on purpose. If no natural failure occurs, dispatch `record-human-check` with an unknown release ID. T044 makes that a failed run that touches no production resource. The `verifying → failed` transition itself is covered by T013.
- [ ] T051 Log audit (SC-004): search every pilot run log and job summary for the account ID, `arn:`, the owner email and secret values; expect 0 hits. Snapshot the allowlist, spend ledger and halt state before and after; they must be unchanged (SC-007).
- [ ] T052 Record the pilot findings in research:
  - whether a job awaiting approval holds the `max-height-production` concurrency group;
  - the measured per-release image growth _D_ (update plan.md's cost table and SC-008 headroom);
  - any changed assumption.

  Then **Owner** leaves `release.yml` enabled (quickstart §1 step 4).

**Checkpoint**: The pilot gate is lifted; every green `main` commit now prepares a candidate. From here, SC-001 applies.

---

## Phase 8: User Story 4 — See what's live and roll back (P2)

**Goal**: The owner can name the live commit in under a minute, and can roll back to any retained known-good release without a rebuild.

**Independent Test**: The rollback drill (quickstart §4). After two verified releases, roll back to the first. It completes and verifies within 30 minutes, with no rebuild (SC-005).

- [ ] T053 [P] [US4] RED: Extend `record.test.ts` and `freshness.test.ts`:
  - A rollback target outside `known-good.history` is refused with `rollback-target-invalid`.
  - A target whose image digest, site archive or archived assembly is missing is refused with `artifacts-missing` (FR-019).
  - A rollback whose change set reverts a hand-deployed infrastructure change classifies as `infrastructure` or `unsafe` and is refused (research R10). Use a fixture.
  - A verified rollback moves `known-good.current` back.
- [ ] T054 [US4] GREEN: Extend `record.ts` and `freshness.ts` until T053 passes.
- [ ] T055 [US4] Add the rollback path to `release.yml`: dispatch `action: rollback`, `rollback_to: <id>` → `prepare` with `cdk deploy --app <archived assembly>` (research R10, nothing rebuilt) → the same approval → `release` and verification. The summary prompts the human check (FR-017). The check is T057.
- [ ] T056 [P] [US4] Document "what is live" (SC-009) in quickstart: read `known-good.json` from the release store, or the latest successful GitHub deployment on `production`. Time it once and record the time.
- [ ] T057 [US4] Rollback drill (quickstart §4): time it against SC-005, confirm no rebuild in the logs, snapshot the data as in T051 (SC-007), confirm cleanup (T029) left only the keep set in ECR, then do the human check. Record the result in quickstart.

---

## Phase 9: Polish and cross-cutting

- [x] T058 [P] Update `AGENTS.md` with the durable rules:
  - Releases go through `release.yml`.
  - Manual deploys of Agent or Frontend must pass `--role-arn` with the bootstrap cfn-exec role, because CloudFormation reuses the stored narrow role.
  - Never trust or pass a `cdk-*` bootstrap role from a delivery role.
  - Infrastructure stays a manual deploy.
- [ ] T059 [P] Propose the P11 PATCH amendment (research R15) to the owner through `/speckit.constitution`. Apply it only if the owner approves.
- [ ] T060 Wiki ingest (the `wiki` skill). Started 2026-12-23 as the draft `Component-Release-Workflow` (published with owner approval, wiki commit `9af3f5b`) with `Gotchas` rows for the errexit, concurrency, masked-output and batch-delete traps; finish it after the pilot, when it can drop `draft`:
  - a release-process page;
  - `Gotchas` rows for the bootstrap admin chain and the stored stack-role reuse (not yet verified, so not yet written);
  - a `Log` row;
  - update `Index`, run `pnpm run wiki:lint`, and get **owner approval before pushing**.
- [ ] T061 Before filing GitHub issues for deferred items, such as pinning the agent Dockerfile base image by digest (research R14), ask the owner.
- [x] T062 Run `pnpm run validate`; all five steps must pass.

---

## Phase 10: PR #125 review follow-ups

**Purpose**: What the fixes for PR #125's 18 review findings (C21–C38) could not settle before the pilot, plus one deferred decision. Nothing here blocks merging PR #125.

- [ ] T063 **Owner**: During the pilot (T048–T052), confirm what the fixes could only check with stubs or by reading documentation, and record each result in research:
  - which `cloudformation:ChangeSetName` form IAM evaluates for `ExecuteChangeSet` by change set ARN (C23); then remove the form that does not apply, with T049;
  - that `deployment: false` leaves the OIDC `sub` as `environment:<name>` and that `/actions/runs/{id}/approvals` still names the approver (C32); if either differs, take `deployment: false` off;
  - that the `max-height-production` group expression behaves as C29 says under GitHub's engine: a failed or cancelled CI run does not cancel a pending candidate;
  - that CloudFront serves the new `/release.json` after the deploy's invalidation (C37);
  - that `get-template` for each stack hashes equal to the synthesized template under `template_sha256` after a successful release, so the known-good match (C40) does not escalate every release, and that `RELEASE_ENABLED` unset really skips the run on the merge's own CI trigger (C39);
  - that the bootstrap bucket is versioned (`head-object` returns a `VersionId`; `prepare` stops if not), that a re-upload of the same key gives a new version, and that the bundle's object version still matches before and after the frontend stack (C42);
  - that `get-template --change-set-name` hashes equal to the synthesized template, and that cdk stages the site as `cdk.out/asset.<hash>` whose unzipped archive is `diff -r` equal (C45);
  - that `docker image inspect` `.Id` equals the registry manifest or config digest on the runner, that `cdkasset-<lowercase hash>` still exists when the provenance step runs, and the shape of the ECR manifest's `.config.digest` (C47);
  - that `get-object --version-id` works for the prepare role (C48);
  - the real `aws` and `gh` output behind `aws_run` (C28), a real `batch-delete-image` failure (C35) and the stranded-record sweep against the real Actions API (C31).
- [ ] T064 Deferred (not a GitHub issue; decided 2026-12-23): evaluate `actionlint` as a CI step. If adopted it also runs shellcheck over every `run:` block. Shellcheck's default checks would not have caught finding 1 (C21); that needs the optional SC2312.
- [ ] T066 Deferred: make cleanup delete only digests that a release-role-written `releases/` record names, so a prepare-role `PutImage` cannot make an unrelated image deletable (C44, finding 5). Cost: an image staged by a run that failed before release would never be reclaimed, which is the finding 10 leak; weigh that against the tag-adding risk, and decide it with the owner.
- [ ] T065 Deferred: anchor `RUN_URL` in `record.ts` (`validateRecord`) and `release-record.schema.json` at the end, so a stored record with a suffixed `runUrl` is invalid instead of merely left alone by the sweep (C31). Needs a RED test first.

---

## Dependencies and execution order

- **Setup (T001–T003)**: no dependencies.
- **Foundational (T004–T012)** blocks every story in CI. T011 and T012 are owner steps and need T009.
- **US1 (T013–T029)** and **US2 (T030–T035)** can be developed in parallel after Foundational. The workflow tasks (T026–T029, T031 wiring, T033 wiring, T034) touch the same file, so do them in order.
- **US3 (T036–T043)** needs T016 for classification. Drift (T038–T039) is independent.
- **US5 (T044–T046)**: T044–T045 can come any time after T024, and must land before the pilot, which uses `record-human-check` and the hard-stop check. The pause drill (T046) runs while `release.yml` is still disabled (T026); disable it again after the drill until T052.
- **Pilot (T047–T052)** needs US1, US2, US3 and T044–T045.
- **US4 (T053–T057)** needs the pilot, because the drill needs two verified releases.
- **Polish (T058–T062)**: last. T060 needs owner approval to push.
- **PR #125 follow-ups (T063–T066)**: T063 runs with the pilot (T048–T052); T064, T065 and T066 are deferred and need nothing else.

## Parallel opportunities

All RED tasks marked [P] in a phase touch different test files and can be written together. For example, after Foundational:

```text
T013 record.test.ts   T015 classify.test.ts   T017 freshness.test.ts
T019 cleanup.test.ts  T021 verify.test.ts     T025 deployed smoke spec
T030 approval.test.ts T032 sanitize.test.ts   T038 drift.test.ts
```

## Implementation strategy

1. **MVP = US1 + US2.** Neither ships alone: a release path without owner-only approval and sanitized output would violate FR-014 and FR-015 on a public repo.
2. Add US3 and US5 before the pilot. The pilot needs drift detection (FR-016), the full fail-closed classifier, the hard-stop check (FR-021) and `record-human-check` (FR-017).
3. Run the pilot, then enable routine approvals by leaving `release.yml` enabled.
4. Add US4. The rollback drill closes SC-005.
5. Every module lands RED → GREEN → REFACTOR. Workflow YAML and owner steps land with the check each names.
