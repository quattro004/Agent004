# Research: Continuous Delivery to Production

**Feature**: [spec.md](./spec.md) | **Plan**: [plan.md](./plan.md) | **Date**: 2026-12-18

Each entry records a decision, why, and what was rejected. **Verified** means checked against a primary source or the code on 2026-12-18. **Pilot** means the fact can only be confirmed against the live account and is an explicit pilot task, not an assumption to build on silently.

Input: [`docs/continuous-delivery-plan.md`](../../docs/continuous-delivery-plan.md), whose beta framing the spec corrected. Its research is reused where still true; its source list is not repeated here.

## R1. Trigger: prepare on merge, release on approval

- **Decision**: A new workflow runs when the `CI` workflow completes successfully for a `push` to `main`. It prepares a candidate with no approval, then a release job in a protected `production` environment waits for the owner's approval.
- **Rationale**: Confirmed by the owner (spec Clarifications). GitHub environment required reviewers are available on public repositories under the Free plan; a waiting job fails after 30 days (verified, GitHub Docs _Deployments and environments_).
- **Alternatives**: Automatic release of application-only changes (unsafe without staging); dispatch-only (the owner learns what a release contains only after starting it).

## R2. A separate workflow triggered by `workflow_run`, not jobs inside `ci.yml`

- **Decision**: `.github/workflows/release.yml`, triggered by `workflow_run` (workflow `CI`, type `completed`, branch `main`) plus `workflow_dispatch` for rollback and hard-stop confirmation. Jobs run only when `workflow_run.conclusion == 'success'`, `workflow_run.event == 'push'` and `workflow_run.head_repository.full_name == github.repository`, and always check out `workflow_run.head_sha`.
- **Rationale**:
  - `ci.yml` cancels in-progress runs per ref (`ci.yml:9-11`). Release jobs inside it would be cancelled mid-CloudFormation by the next merge, and making that conditional would change the required `CI`/`Audit` gate's behavior. A separate workflow leaves `ci.yml` untouched.
  - The `CI` workflow's conclusion covers both the `CI` and `Audit` jobs, so `success` means both passed.
  - `workflow_run` workflows run from the default branch's copy of the workflow file, so a pull request cannot alter the release workflow.
  - Pausing (FR-021) is then GitHub's own **Disable workflow** on `release.yml`, with no code and no flag to maintain (AGENTS.md: do not build tooling a tool already provides).
- **Risk handled**: `workflow_run` also fires for pull-request CI runs, including forks. The three `if` conditions above are the guard. Even if they fail, the protected environment's branch policy (`main` only) and the OIDC trust (R4) refuse credentials.
- **Alternatives**: Jobs in `ci.yml` with `needs: [ci, audit]` (rejected: shares the cancellation policy and couples pausing to CI); `on: push` in a second workflow (rejected: does not wait for the gates).

## R3. Serialization and supersession

- **Decision**: Every job that reads or changes production (prepare and release, forward or rollback) shares one concurrency group, `max-height-production`, with `cancel-in-progress: false`. `record-human-check` runs outside it (contract § Workflow-level settings). A run the `gate` job would skip (CI failed or was cancelled, a pull request, a fork, a dispatch from another branch) is not a candidate and gets its own group, `release-ignored-<run_id>`: otherwise it would replace the one pending candidate behind an approval (PR #125 review, finding 9). Correctness does **not** depend on GitHub's queue behavior. Each prepare writes a _latest candidate_ pointer to the private release store. A release refuses, as _superseded_, any candidate that is not the latest. A forward release is also refused as _superseded_ unless its commit is still the `main` head when it is approved. It is refused as _stale_ if the production baseline differs from the one recorded at preparation.
- **Rationale**: GitHub keeps at most one pending run per group and replaces it with the newest (verified, GitHub Docs _Control the concurrency of workflows and jobs_). That gives coalescing for free but does not guarantee the job awaiting approval is the newest. A run waiting for approval probably holds the group, so a newer merge cannot even prepare until the older run ends; the `latest-candidate` pointer alone would not catch that. The `main`-head check does (decided 2026-12-18, `/speckit.analyze` finding C1). Approving a stale candidate refuses it, the run ends, and the newer pending run prepares everything since the deployed baseline. The cost is at most one wasted approval. If the newest `main` commit then fails CI, nothing releases until the next green commit, which is the intended outcome. Rollbacks skip the `main`-head check, because their commit is old by design. CloudFormation also refuses to create a change set while the stack is updating, so prepare must not overlap a release.
- **Alternative rejected**: job-level concurrency on `prepare` only. It relies on unverified GitHub behavior for jobs waiting on an environment, and lets a prepare's `CreateChangeSet` collide with a release in progress.
- **Pilot**: Observe whether a job waiting for environment approval holds the concurrency group. Either way, the `main`-head check keeps FR-005 true; the observation only tells the owner whether to expect the one wasted approval.

## R4. Identity: GitHub OIDC, environment-scoped trust, no CDK bootstrap roles

- **Decision**:
  - An IAM OIDC identity provider for `token.actions.githubusercontent.com` (reuse it if it already exists).
  - Two roles: `prepare` (trusted for subject `repo:quattro004/Agent004:environment:production-prepare`) and `release` (subject `repo:quattro004/Agent004:environment:production`), each also requiring audience `sts.amazonaws.com`.
  - Credentials come from `aws-actions/configure-aws-credentials`, pinned to a full commit SHA. Only jobs that need AWS get `id-token: write`.
- **Rationale**: Short-lived, no stored keys (FR-012, P11). An environment subject does not encode the branch, so each environment's deployment-branch policy must be `main` only. The repository uses the default subject format (`use_default: true`, verified 2026-12-12 in the input plan; re-check at setup).
- **The CDK bootstrap chain is the trap.** `DefaultStackSynthesizer` deploys by assuming `cdk-hnb659fds-deploy-role`, which can pass `cdk-hnb659fds-cfn-exec-role`. That role has `AdministratorAccess` by default. Giving CI the deploy role would make the pipeline administrator-equivalent (FR-013).
- **Decision**: Switch **only** `MaxHeight-Agent` and `MaxHeight-Frontend` to `CliCredentialsStackSynthesizer`. That synthesizer uses the caller's own credentials and the existing bootstrap bucket and repository, and assumes no bootstrap roles (verified, CDK Developer Guide _Customize CDK stack synthesis_). Each change set is created with `--role-arn` set to a narrow, per-stack **CloudFormation service role** (R5).
- **Rationale for the conditions**: CloudFormation reuses a stack's **previously associated service role** when a caller omits one. Both stacks were last deployed with the admin execution role, so an unconditioned `CreateChangeSet` would inherit it. The `prepare` role therefore allows `cloudformation:CreateChangeSet` only when `cloudformation:RoleArn` equals that stack's narrow role; an absent key fails `StringEquals`. `cloudformation:RoleArn` is a documented condition key for `CreateChangeSet` (verified, Service Authorization Reference, CloudFormation).
- **`ExecuteChangeSet` takes no `RoleArn` condition** (it supports only `cloudformation:ChangeSetName`). The `release` role can therefore execute only change sets whose names start with the pipeline's prefix (`md-release-`). Such change sets can only be created by `prepare`, and so carry the narrow role. The owner never uses that prefix by hand. `release` executes by change set ARN, not by name, so one deleted and recreated under the same name is not run in its place (PR #125's review). The documentation does not say whether the `ChangeSetName` key holds the name or the ARN when an ARN is passed, so the role allows both forms, each only for `md-release-*`; the pilot confirms which one IAM evaluates (tasks.md T049).
- **Owner's manual deploys keep working, with one new step**: they use the owner's own temporary administrator credentials. Once the pipeline has released, CloudFormation remembers the narrow service role on each of the two stacks and would reuse it for a manual deploy, which then fails on any infrastructure change. Manual deploys of `MaxHeight-Agent` and `MaxHeight-Frontend` therefore pass `--role-arn` with the bootstrap `cfn-exec-role` explicitly ([quickstart § 6](./quickstart.md#6-infrastructure-changes)). This trap belongs on the wiki `Gotchas` page when the feature ships.
- **Alternatives**:
  - Re-bootstrapping with a narrower execution policy. Rejected: manual infrastructure deploys need broad rights, and it changes every stack.
  - Granting CI the deploy role. Rejected: administrator-equivalent.
  - Skipping CDK and calling CloudFormation directly with `cdk-assets`. Rejected: duplicates what `cdk deploy --method prepare-change-set` already does.
- **Pilot**: Confirm the synthesizer switch changes only asset references for either stack (the runtime `ContainerUri`, `SiteContent`'s `SourceObjectKeys` and a Lambda `Code.S3Key`, all of which now carry the `md-release` prefixes), and nothing else, with the frontend built as the release builds it and `-c publishSite=true` passed (PR #125's review; quickstart §1). It must be shipped by the owner's manual deploy first, under constitution P11 review.
- **OIDC subject template (T003, 2026-12-18)**: `gh api /repos/quattro004/Agent004/actions/oidc/customization/sub` returned `{"use_default":true,"use_immutable_subject":false,"sub_claim_prefix":"repo:quattro004/Agent004"}`. The template is the default, so a job that names an environment gets `sub` = `repo:quattro004/Agent004:environment:<env>`, which is what [delivery-iam.md](./contracts/delivery-iam.md) assumes. The owner re-checks it at setup (quickstart §1 step 3).

## R5. Narrow CloudFormation service roles

- **Decision**: One service role per stack, trusted by `cloudformation.amazonaws.com`, Region-scoped to `us-west-2`:
  - **Agent**: update and read the one runtime (`bedrock-agentcore:UpdateAgentRuntime`, `GetAgentRuntime` on that runtime's ARN). It can pass only the existing runtime execution role (`iam:PassRole`, `iam:PassedToService` = `bedrock-agentcore.amazonaws.com`), and read the bootstrap version parameter.
  - **Frontend**: invoke only the `BucketDeployment` handler function (`lambda:InvokeFunction` on that ARN) and read the bootstrap version parameter. The handler's own role already writes the site bucket and creates the invalidation.
- **Rationale**: A change set that needs anything else fails at execution with access denied. That is a second, independent barrier behind the classifier (R7). Neither role holds any `iam:*` write action, so no permissions change can be executed even if misclassified (FR-013).
- **Pilot**: The exact action list is confirmed by a dry run against the real stacks. No wildcard is added to make it pass; a missing action is added by name with the error that required it. Whether a container-URI change updates the runtime in place (no replacement) is confirmed then too; the classifier refuses replacements either way.

## R6. Build once, publish through CDK

- **Decision**: The `prepare` job:
  1. Installs with `pnpm install --frozen-lockfile`.
  2. Reads the five public `VITE_*` values from the deployed Agent and Cognito stack outputs into a file under `$RUNNER_TEMP`. It registers each value with `::add-mask::` before exporting it through `$GITHUB_ENV`, and never echoes it. One value is the runtime ARN, which FR-015 keeps out of public logs even though the deployed bundle serves it. Stack outputs are not secrets, so GitHub does not mask them automatically.
  3. Builds the frontend with `MAX_HEIGHT_DEPLOY=1`.
  4. Runs `cdk deploy MaxHeight-Agent MaxHeight-Frontend --exclusively --method prepare-change-set --change-set-name md-release-<id> --role-arn <stack role> -c publishSite=true` plus the three required contexts. CDK builds the ARM64 image and publishes assets to the bootstrap repository and bucket.

  It then archives the synthesized Agent and Frontend templates, asset manifests and the recorded image digest to the private release store.
- **Runner**: `ubuntu-24.04-arm`, GitHub's standard hosted Arm64 Linux runner, free for public repositories. It builds the ARM64 image natively, without QEMU. It satisfies FR-022's "standard runners"; larger runners are not used. The `release` job is `ubuntu-latest` (x64) on purpose: nothing built there ships, so it keeps the default runner (PR #125 review, minor item). The `gate` job uses the Arm runner only to match `prepare`; it does no architecture-sensitive work.
- **Prepare-role rights this implies**: with `CliCredentialsStackSynthesizer` the caller publishes assets, so `prepare` needs push rights to the bootstrap ECR repository and put rights to the bootstrap bucket. It also needs whatever bootstrap-version read the synthesizer still emits (pilot: inspect the synthesized template).
- **Asset isolation (security review S1)**: `prepare` has no reviewer, and the bootstrap bucket and repository are shared by every stack in the account. The two released stacks therefore use `new CliCredentialsStackSynthesizer({ bucketPrefix: 'md-release/', dockerTagPrefix: 'md-release-' })` (both props exist in aws-cdk-lib 2.278.0; the `app.test.ts` asset-manifest test pins that every file key and image tag carries them). `prepare` gets `s3:PutObject` and `GetObject` only on `<bucket>/md-release/*`; `ListBucket` stays bucket-wide because the publisher's "does it exist" probe would otherwise get 403 instead of 404 (key names only are exposed). The consequence: **the first release re-uploads the assets under the new prefix** (the owner's foundation deploy does this, quickstart §1).
  - **ECR cannot be scoped the same way.** The Service Authorization Reference for Amazon ECR documents no condition key on the pushed tag for `PutImage` or the layer-upload actions (only `aws:RequestTag`, `aws:ResourceTag`, `aws:TagKeys`, `ecr:AccountSetting`, `ecr:ResourceTag/${TagKey}`), so none is used rather than inventing one. Residual risk: `prepare` can push any image to the bootstrap repository. Mitigations: the bootstrap repository is created with immutable tags (CLI 2.1149.0 template; the owner verifies it, quickstart §1), the released runtime is pinned by digest in an owner-approved record and re-verified live, and cleanup deletes only `md-release-*` images in validated records. Recorded as an accepted residual risk in [contracts/delivery-iam.md](./contracts/delivery-iam.md).
- **Release store writes (security review S2)**: `prepare` may write only `candidates/*` and `pointers/latest-candidate.json`; only `release` may write `releases/*` and `pointers/known-good.json` (the split is PR #125 review finding 6: a compromised `prepare` could otherwise overwrite an approved record). Both roles read the whole store. So a compromised `prepare` cannot forge a known-good pointer, and a hostile record is still validated in full (every field, every digest anchored to `^sha256:[0-9a-f]{64}$`) before anything reads it.
- **Rationale**: No competing image pipeline; CDK's existing build guards (`assertPublishable`, deploy marker) stay in force. `--method prepare-change-set` and `--exclusively` exist in the pinned CLI 2.1149.0 (verified, `cdk deploy --help`).
- **Context values in CI**: The app requires `budgetAlertEmail`, `cognitoDomainPrefix` and `googleClientId` to synthesize at all (`max-height-app.ts`). They are stored as `production-prepare` environment secrets or variables, so GitHub masks them in logs.
- **Alternatives**: Building the image on an x64 runner with QEMU (slow); a separate ECR push (two sources of truth).

## R7. Classification from the change set, escalated by source diff

- **Decision**: After preparation, run `aws cloudformation describe-change-set --include-property-values` for each stack and save the JSON privately. A pure function in `packages/infra/lib/delivery/` classifies the two results. Classes are `no-op`, `routine`, `behavior-change`, `infrastructure` and `unsafe`, using an **allowlist**:

  | Allowed routine change                                                                                                                                      | Class             |
  | ----------------------------------------------------------------------------------------------------------------------------------------------------------- | ----------------- |
  | `AWS::BedrockAgentCore::Runtime` `Modify`, `Replacement: False`, only the container image URI changes                                                       | routine           |
  | `Custom::CDKBucketDeployment` `Modify`, `Replacement: False`, only source object keys/markers change                                                        | routine           |
  | Runtime environment variables `MODEL_ID` or `MAX_OUTPUT_TOKENS` change, and nothing else outside the allowlist                                            | behavior-change   |
  | Any other resource type or property, any other environment variable (including every `PRICE_*`, `BREAKER_*`, `TURN_*` and `SESSION_*` spend bound), any add | infrastructure    |
  | Any `Remove`, any `Replacement` of `True` or `Conditional`, an unparseable change set, or a missing baseline                                               | unsafe            |

  A source diff between the deployed commit and the candidate **can only raise** the class, never lower it. A change to `packages/agent/src/personality/` raises a routine candidate to `behavior-change`: the prompt ships inside the image, so the change set cannot see it.
- **In practice a model switch is infrastructure.** A new `MODEL_ID` normally also changes the `PRICE_MODEL_*` rates and the runtime role's model grants (`agent-stack.ts:23-24`, AGENTS.md inference-profile rule). The combined change set is classified as infrastructure and refused, which is the intended outcome: spend settings are owner decisions. A pure `MAX_OUTPUT_TOKENS` change or a prompt change is a releasable behavior change.
- **Rationale**: FR-007 requires classification from actual changes; `cdk diff --security-only` and filename filters cannot see replacements or the hidden prompt change. `IncludePropertyValues` returns before/after values (CloudFormation `DescribeChangeSet` API).
- **Pilot**: Capture real change sets for an image-only and a site-only release as test fixtures.

## R8. Drift and baseline

- **Decision**:
  - _Production baseline_: the latest release record (if any) plus live state read during preparation. Live state means the stack status, a template fingerprint per stack (`get-template`, then a SHA-256 hash of the text) and the runtime's environment variables (`get-agent-runtime`).
  - _Drift_: **dropped by owner decision 2026-12-18 (tasks.md C9).** The owner expects console edits to be overwritten by a release, so nothing compares live runtime values with the template, and the record's `drift` list stays empty. The `get-agent-runtime` read remains only for verification check 1.
  - At release time, the template fingerprints are re-read. If either differs from the prepared baseline, the release is refused as stale.
- **Rationale**: A deploy with an unchanged template leaves console edits alone (`docs/tdd-plans/2026-12-06-bedrock-testing.md` row 5.11). A release that updates the runtime is expected to reapply the coded values, silently undoing the 2026-12-06 `MAX_OUTPUT_TOKENS=400` edit. Refusing on drift makes the owner reconcile it on purpose. CloudFormation drift detection was not relied on: its support for this resource type was not verified, and a direct comparison of the values that matter is simpler.
- **Pilot**: ~~The first preparation is expected to report `MAX_OUTPUT_TOKENS` drift unless it was reverted under row 5.4a.~~ Superseded by C9: the pilot's first release that updates the runtime is expected to overwrite the console `MAX_OUTPUT_TOKENS=400`, and the owner accepts that.

## R9. Release store

- **Decision**: A private S3 bucket in a new owner-deployed `MaxHeight-Delivery` stack. It is encrypted (SSE-S3), blocks all public access, enforces TLS and has versioning on. Keys:
  - `candidates/<release-id>/` for what `prepare` stages: the unapproved record, the assembly and the CDK failure logs.
  - `releases/<release-id>/` for what `release` decided: the approved or refused record, and the templates and manifests copied from the candidate after the approval check.
  - `pointers/latest-candidate.json` and `pointers/known-good.json`.
- **Rationale**: FR-015 keeps full records out of public logs and artifacts. GitHub artifacts on a public repository are downloadable by signed-in users, so none are uploaded. Records are a few kilobytes each and are kept indefinitely; no lifecycle rule is needed (FR-018 records are the audit trail).
- **Alternatives**: GitHub artifacts (public); DynamoDB control table (mixes delivery data with spend-control data that releases must never touch, FR-020).

## R10. Retention and rollback

- **Decision**: Rollback is a `workflow_dispatch` input naming a release ID. It must be one of the last 5 known-good releases (confirmed default). It re-runs the same prepare/approve/release path against that release's **archived** cloud assembly via `cdk deploy --app <archived assembly>`. Assets already exist, so nothing is rebuilt. A missing image or site archive fails explicitly (FR-019).
- **Rollback is classified like any candidate.** If an infrastructure change was deployed by hand after the target release, the rollback's change set would revert it. It then classifies as `infrastructure` or `unsafe` and is refused. FR-019's "any retained known-good release" therefore means any one still reachable without an infrastructure change. Across that boundary, the owner rolls forward with a fix or deploys by hand. The refusal summary says so.
- **Artifact deletion (confirmed by the owner 2026-12-18)**: A bounded ECR cleanup is part of this feature. Without it, storage grows with every release and the cost model's upper bound breaches SC-008 within a year ([plan.md § Cost model](./plan.md#cost-model)). Keeping 3 instead of 5 would save at most about $0.03/month once cleanup exists, so retention stays at 5.
  - **When**: After a release or rollback is verified, as the last steps of the `release` job (`packages/infra/lib/delivery/cleanup.ts`).
  - **Keep set**: `known-good.current`, every ID in `known-good.history`, the `latest-candidate`, and the digest the deployed `MaxHeight-Agent` template references.
  - **Delete set**: only digests that appear in one of **our** release records and are not in the keep set. Images the pipeline never recorded are never deleted: those from manual deploys, from before the pilot, or from any other CDK app sharing the account-wide bootstrap repository. Every stored record is validated in full first, every digest must match `^sha256:[0-9a-f]{64}$`, digests of `approved`, `releasing` and `verifying` records are also kept, the request is sent as `--cli-input-json` (never an expanded word list), and an image with any tag outside `md-release-*` is skipped.
  - **On failure**: Cleanup failing fails the run visibly. The release stays `verified`, because production is already correct. `aws ecr batch-delete-image` answers HTTP 200 and exits 0 even when it deleted nothing, and lists each image it could not delete in `failures` (`failureCode` is one of `InvalidImageDigest`, `ImageNotFound`, `ImageReferencedByManifestList`, `KmsError`, `UpstreamAccessDenied`, and others). So each response goes to the CLI's `check-image-delete` (`lib/delivery/image-delete.ts`): any failure fails the step, except `ImageNotFound`, because an image that is already gone is what cleanup wanted. Every batch is still tried before the step fails. The message names only the failure codes and how many images each affected, never the reason or the image ID, which can carry the account or repository; a response that cannot be read fails the step too (PR #125 review, finding 15). The batch list is read on its own file descriptor so nothing run inside the loop can consume it.
  - **Not in scope**: S3 site archives, which cost about $0.02/month at month 12 and share the bootstrap bucket with every stack's file assets. Not `cdk gc` either: it keeps only assets the currently deployed templates reference, so it would delete rollback targets.
- **Pilot**: Rollback drill (quickstart scenario 6).

## R11. Verification

- **Decision**: Verification steps inside the `release` job, after every release and rollback, bounded by the confirmed 15-minute window. They are steps rather than a separate job because every job that uses the protected `production` environment needs its own approval. They check:
  1. The runtime status is `READY` and its image URI equals the released digest.
  2. `https://<site>/`, `/privacy` and `/auth/callback` return the released entry document (the asset file names match the release manifest), and `https://<site>/release.json` holds the release's site marker. The marker is a hash over every file the site serves, which the frontend build writes and the record keeps as `artifacts.siteMarker`. Entry hashes alone cannot tell apart two releases that differ only in `public/` or `index.html`; a hash of the content can, and it does not change for a release that changes nothing, so a docs-only commit stays a no-op (PR #125 review, finding 17). BucketDeployment invalidates `/*` (`frontend-stack.ts`), so CloudFront does not keep serving the old marker; a round that still sees one fails and is retried until the deadline. Whether the invalidation lands within the window is confirmed at the pilot.
  3. The security headers and HTTP→HTTPS redirect are in place.
  4. A signed-out runtime request is refused with an authorization error, not HTML. The request goes to `https://<site>/runtimes/<arn>/invocations?qualifier=DEFAULT`, the route browsers use, not to AgentCore directly, so a broken CloudFront route or origin policy fails verification (`signedOutRuntimeUrl` in `verify.ts`, the CLI's `probe-url`; PR #125 review, finding 13).
  5. A headless-browser load of the site shows no failed asset request or startup error.

  It uses the existing `@playwright/test` dependency through a separate `playwright.deployed.config.ts`, leaving the local-dev suite alone. It makes no spend-bearing call (FR-017).
- **The 15-minute budget (security/code review R3)**: the verify step has `timeout-minutes: 15` and nothing else counts against it. The browser is installed in an earlier step, before any production change. The poll starts no new round after 480 s; one round is bounded by `curl --max-time 20` and `aws --cli-read-timeout 20` (at most 2 attempts), about 200 s worst case; the smoke test runs under `timeout 120`. Total worst case is about 800 s. A deadline records `verification.result = timeout`; a failed check records `fail`. A final `always()` step settles a record left `verifying` (as `failed`, `verification-failed`, `timeout`) or `releasing` or `approved` (as `interrupted`) if the step was cut off, best effort while the role's credentials are valid. When even that step cannot run (the runner was lost), the next run's `Settle records stranded by earlier runs` step does it: it lists `releases/`, has the CLI (`in-flight-runs`) name the run behind each record that is `approved`, `releasing` or `verifying` other than its own, asks `GET /repos/{owner}/{repo}/actions/runs/{id}` for that run's `status`, and marks the record `interrupted` only when it is `completed`, with a write conditional on the ETag it just read. The run id comes from a `runUrl` matched in full (`^https://github.com/quattro004/Agent004/actions/runs/[0-9]+$`) because it is spliced into an API route; a record whose URL does not match is left alone. It is bookkeeping, best effort and `continue-on-error`: a run that cannot be read is skipped, and one invalid stored record stops the sweep (as it stops cleanup) rather than being trusted. It sits in the `release` job, not `prepare` as first planned, because the prefix split (finding 6) leaves the prepare role unable to write `releases/` (tasks.md C31; PR #125 review, finding 11).
- **AWS CLI floor (review R9)**: the release store's conditional writes use `s3api put-object --if-match`, which needs AWS CLI v2 2.22.5 or later (`--if-none-match` arrived in 2.17.34). Both jobs print `aws --version` and fail at the start with a clear message if it is older (`lib/delivery/aws-cli-version.ts`, `release-lib.sh: require_aws_cli`).
- **Human check**: For the pilot, behavior-change releases and rollbacks, the release summary prompts the owner to hold a short signed-in conversation and record the result in the release record via a follow-up dispatch input.
- **Alternatives**: An automated signed-in conversation, rejected by the owner (spec Clarifications).

## R12. Hard stop and pause

- **Decision**: Preparation reads `CONTROL#HALT` from the control table (`dynamodb:GetItem` on that one key, scoped by `dynamodb:LeadingKeys`). If present, the candidate is refused with a message. The owner can override with `workflow_dispatch` input `confirm_hard_stop=true`, recorded in the release record (FR-021). Pausing all releases is GitHub's **Disable workflow** on `release.yml` (R2).
- **Rationale**: `CONTROL#HALT` is the documented halt signal (`specs/003-architecture-review/contracts/spend-control.md:21,57`). The delivery roles have no write access to the control table, the runtime role's policies or Budgets, so a release cannot clear the hard stop (FR-020).

## R13. Public-log hygiene

- **Decision**:
  - `configure-aws-credentials` runs with `mask-aws-account-id: true`.
  - Role ARNs and context values are environment secrets, so they are masked. Values read from AWS at run time (the `VITE_*` stack outputs) are masked with `::add-mask::` before use (R6).
  - CDK, site-build and AWS CLI output is written to files under `$RUNNER_TEMP`, uploaded to the release store, and never echoed. A failed `cdk deploy` or site build archives its log to `candidates/<id>/logs/` (`cdk-<stack>.log`, `site-build.log`), because the runner is discarded and a failed build otherwise left nothing to read; the public log says only that the build failed, and whether the archive worked (PR #125 review, finding 10).
  - The AWS CLI's stderr quotes role ARNs and resource names, and only the account ID is masked. So every AWS call whose failure text could reach the log goes through `aws_run` in `release-lib.sh`, which keeps stderr in a private file and prints the caller's label plus the service's error code and operation name (`AccessDenied (GetObject)`). `describeAwsError` (`packages/infra/lib/delivery/aws-error.ts`) builds that note from an allow-list: a code made of letters, digits, `.`, `_` or `-`, an operation name, or a fixed category. Text it does not recognise is never echoed. The sanitizer's deny-list is the wrong tool here, because the CLI's text has no fixed shape to scan. Calls that already discard stderr (`2>/dev/null`) are unchanged (PR #125 review, finding 8).
  - `gh api` calls are not wrapped: `gh` reports GitHub's own error message and HTTP status, which carry no AWS identifier.
  - The job summary is produced by a sanitizer in `packages/infra/lib/delivery/` that emits only commit SHAs, release IDs, class, component names and check results.
  - No `actions/upload-artifact`.
- **Verification**: A sanitizer unit test, the `aws-error.test.ts` cases (an ARN, an account ID and resource names in the CLI's text never reach the note) plus the pilot log audit (SC-004).

## R14. New dependencies

- **Decision**: One new GitHub Action, `aws-actions/configure-aws-credentials`, pinned to a full SHA and reviewed under P6 (maintained by AWS, MIT). No new npm packages: AWS calls use the AWS CLI preinstalled on GitHub runners, and the classifier and sanitizer read its JSON output. Playwright and tsx are already dev dependencies.
- **P6 review (T002, 2026-12-18, read with `gh api`)**:
  - **Maintainer**: the `aws-actions` GitHub organization (AWS). The repository is not archived and was last pushed 2026-12-15.
  - **License**: MIT (`spdx_id: MIT`). The earlier "Apache-2.0" in this entry was wrong, and is corrected above (tasks.md deviation C4).
  - **Latest stable release**: `v6.3.3`, published 2026-12-15, `prerelease: false`. It runs on `node24`, and its `action.yml` has the `mask-aws-account-id`, `role-to-assume`, `role-session-name` and `aws-region` inputs the workflow uses.
  - **Pinned commit**: `789683517d297d8e6dae7a179e3ab5483a61a739`. `refs/tags/v6.3.3` is a lightweight tag that points straight at this commit, whose message is `chore(main): release 6.3.3 (#2063)` and whose signature GitHub reports as verified.
  - **Keeping it current**: `packages/infra/test/workflow-pins.test.ts` enforces the 40-character pin, and Dependabot's `github-actions` entry proposes newer SHAs. No new guard.
- **Deferred**: Pinning the agent Dockerfile base image by digest. A rollback reuses the archived image, so reproducible rebuilds are not needed for this feature.

## R15. Constitution P11 wording

- **Finding**: P11's list of credential mechanisms is written for local developer access. Federated, short-lived CI credentials meet its stated guarantee ("short-lived and narrowly scoped"), and its least-privilege clause already covers build-time identities. The plan treats the design as compliant.
- **Recommendation**: A PATCH amendment naming GitHub OIDC federation as the CI mechanism, so a future reader does not mistake it for an exception. It does not block this feature.
