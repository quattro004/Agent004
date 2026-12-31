# Max Height: continuous delivery implementation plan

**Status:** Draft for review. Research and planning only; nothing has been deployed or configured. Superseded as the decision record by [`specs/004-continuous-delivery/spec.md`](../specs/004-continuous-delivery/spec.md): the AWS environment this plan calls "beta" is the only account and is production, so automatic deployment on merge is re-decided there.

**Evidence checked:** 2026-12-12, against checkout `878464a3cd3d4a391895804a98c0f95f4481135b`, the refreshed wiki, GitHub repository settings, the installed CDK CLI, and the primary sources below.

## 1. Problem and recommendation

Changes merged into GitHub currently do not have an automated path to the deployed AWS beta. Dependency updates must update the actual frontend bundle, agent container, and affected infrastructure assets, not merely make the repository green.

**Use GitHub Actions with AWS OIDC and the existing AWS CDK application.** Extend the existing CI workflow rather than introducing CodePipeline, CodeBuild, Amplify hosting, self-hosted runners, or a second deployment system.

Keep the existing AWS beta environment. Automatically release ordinary application changes after the exact main-branch commit passes both `CI` and `Audit`. Require an owner approval for infrastructure/security/state changes. Keep CDK as the single owner of AWS resources and site publication.

### Confirmed choices versus recommendations

| Topic                  | Decision                                                                                                                                                                                                              |
| ---------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Release trigger        | **User confirmed:** automatically deploy successful main-branch changes to beta.                                                                                                                                      |
| Environments           | **User confirmed:** existing beta now; design for production later. No second AWS environment in this implementation.                                                                                                 |
| Deployment scope       | **Recommendation for review:** automate agent-image and frontend-content updates; route infrastructure changes through an approval gate in the same delivery process.                                                 |
| Dependabot             | Merged updates use the same pipeline as human changes. Do not add automatic PR merging.                                                                                                                               |
| Live inference testing | **Recommendation for review:** automated non-inference smoke checks initially; human authenticated conversation checks for the pilot and high-risk changes. No stored Google login/refresh tokens or new auth bypass. |
| Rollback               | **Recommendation for review:** retained release artifacts plus an owner-triggered rollback. No automatic infrastructure rollback beyond CloudFormation's normal per-stack rollback.                                   |
| Methodology            | Recommend a new Spec Kit feature before implementation: new delivery IAM/storage resources, a cost model, and a P11 review trigger it. This draft is input to that feature, not permission to skip it.                |

Planning has no behavioral delta and needs no manufactured RED test. Implementation must follow RED -> GREEN -> REFACTOR for release policy, AWS trust, error handling, smoke checks, and recovery behavior.

## 2. What exists today

Repository paths below are relative to `C:\Users\ReeseHodge\source\repos\Agent004`.

| Verified finding                                                                                                          | Evidence and consequence                                                                                                                                                                                                               |
| ------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Existing PR/main CI runs lint, formatting, types, build, tests, and a separate dependency audit.                          | `.github\workflows\ci.yml:1-82`. Preserve the `CI` and `Audit` job names.                                                                                                                                                              |
| Main requires a PR and those two checks; strict up-to-date checks are off.                                                | GitHub ruleset `21937058`, read during this session. Therefore recheck the merged commit, not just its PR head.                                                                                                                        |
| Current workflow cancels in-progress runs on the same ref.                                                                | `.github\workflows\ci.yml:9-11`. This must not cancel a deployment after CloudFormation starts.                                                                                                                                        |
| The checked-in workflow has no delivery jobs. GitHub has only a `copilot` environment and returned no deployment records. | Local workflow inventory and GitHub environments/deployments APIs. There is no existing beta environment protection configuration to reuse.                                                                                            |
| GitHub uses its default, non-immutable OIDC subject format for this repository.                                           | OIDC API returned `use_default: true`, `use_immutable_subject: false`, prefix `repo:quattro004/Agent004`. Do not assume the newer ID-bearing format.                                                                                   |
| Seven application stacks exist.                                                                                           | `packages\infra\lib\max-height-app.ts:29-89`: Budget, Certificate, Data, Cognito, Agent, Ops, Frontend. All use `us-west-2` except Certificate in `us-east-1`.                                                                         |
| CDK owns an ARM64 AgentCore Runtime V2 container.                                                                         | `packages\infra\lib\agent-stack.ts:114-175`; `packages\agent\Dockerfile`. Build context is the repository root, filtered by `Dockerfile.dockerignore`.                                                                                 |
| Frontend CI builds are deliberately not publishable.                                                                      | `packages\frontend\src\config\buildConfig.ts:10-69`; `packages\frontend\vite.config.ts`. Deploy builds require `MAX_HEIGHT_DEPLOY=1` and five `VITE_*` values.                                                                         |
| Site publishing is opt-in and already guarded.                                                                            | `packages\infra\lib\frontend-stack.ts:43-65,175-184`; `max-height-app.ts:18-22,77-84`. Keep `publishSite=true`, the deploy marker, and CDK's `BucketDeployment`; do not replace them with an unrelated `s3 sync`.                      |
| The browser invokes the runtime's `DEFAULT` endpoint.                                                                     | `packages\frontend\src\hooks\useAgentStream.ts:150`. Runtime updates advance DEFAULT; a named-endpoint promotion/rollback design is not implemented. [S6]                                                                              |
| Existing Playwright tests target a local Vite development server.                                                         | `packages\frontend\playwright.config.ts:4-27`. They do not currently prove that the deployed bundle or AWS path works.                                                                                                                 |
| The manual runner is not a CI-ready release workflow.                                                                     | `packages\infra\scripts\deployment-runner.ts:325-365`. Its `--yes` authorizes the wrapper, but it does not disable CDK's interactive approval prompt. It also deploys one stack without release manifests or post-deploy smoke checks. |
| Bootstrap administrator scope was accepted for the earlier human-operated deployment.                                     | `specs\003-architecture-review\quickstart.md`, prerequisite 5; `plan.md`, P11 row. That is not approval to give unattended GitHub jobs the same effective authority.                                                                   |
| Persistent data must survive delivery.                                                                                    | Control table and Cognito pool explicitly use `RETAIN` in `data-stack.ts:49` and `cognito-stack.ts:89`. Do not assume equivalent protection for every other resource, especially Memory.                                               |
| Current dependency PRs have different deployment reach.                                                                   | #106 changes the CI action only. #107 changes the root and all three application package manifests plus the lockfile. The latter requires evaluation of all deployment assets, including Lambda bundles and CDK changes.               |

**Evidence boundary:** the user reports a deployed beta. This session did not read the AWS account, its live stack templates, the actual deployed revision, image digests, current credits, or production metrics. The first implementation step must inventory those with temporary read-only access.

**Documentation drift:** `wiki\Guide-Deployment.md` still describes a pre-deployment architecture and obsolete commands; `wiki\Index.md` still calls the budget $10. Constitution 1.9.0 sets $20 gross, $11 application degradation, $15 application admission stop, and a $5 non-application reserve. Spec 003's deployment results are also incomplete. Do not automate the historical wiki instructions; reconcile the owning pages with verified deployment evidence.

## 3. Delivery architecture

```text
Pull request
  -> CI + Audit, no AWS credentials
  -> human review / merge

Exact main commit
  -> CI + Audit
  -> trusted release preparation
       read existing stack outputs
       build deploy frontend and ARM64 agent assets
       synthesize CDK / publish assets / prepare change sets
       retain release manifest and artifacts privately
       classify the actual proposed changes
  -> no-op, automatic application release, or infrastructure approval
  -> execute the prepared changes in dependency order
  -> AWS readiness + deployed-site smoke checks
  -> record success/failure and notify the owner

Owner-triggered rollback
  -> select a previously successful release
  -> verify retained artifacts and compatibility
  -> review recovery diff
  -> redeploy those artifacts through CDK
  -> run the same smoke checks
```

### Release policy

| Change                                                                                                                                  | Initial handling                                                                                                                |
| --------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------- |
| Agent container artifact only, with unchanged runtime configuration, IAM, resource identity, and other stack properties                 | Automatic after both required checks pass.                                                                                      |
| Frontend deploy asset only, with unchanged hosting/security configuration                                                               | Automatic after both checks pass.                                                                                               |
| No deployable change                                                                                                                    | Record a no-op; no AWS execution. A CI-action update alone does not require republishing the application.                       |
| Infrastructure, IAM, Cognito, Memory, budget/ops controls, runtime configuration, CloudFront behavior, or Lambda handler/bundle changes | Owner approval of the actual change set before execution.                                                                       |
| Resource deletion/replacement, unknown change, missing baseline, or unexpected live drift                                               | Refuse the automatic lane. Require explicit recovery/migration review; approval is not a substitute for a data-protection plan. |
| Root lockfile/shared tooling change                                                                                                     | Consider all affected packages/assets. Never declare it frontend-only based on the PR title.                                    |
| Failed checks, stale SHA, invalid artifact, failed deployment, or unsuccessful smoke test                                               | No success record; stop and expose the failure. Do not advance the known-good release.                                          |

Use an allowlist of known resource/property changes, not a denylist of vaguely dangerous changes. Compare the synthesized templates and CloudFormation change details, including top-level outputs/parameters, against the deployed baseline. A filename filter or `cdk diff --security-only` is not an adequate deployment-risk decision.

Keep this policy small and testable inside the existing infra package. Native CDK and AWS CLI operations should do the deployment; do not build a general-purpose release framework.

## 4. GitHub and AWS foundation

### One-time, owner-operated setup

1. Confirm the account/Regions, existing bootstrap resources, stack identities/statuses, runtime readiness, and baseline release. Do not bootstrap again automatically.
2. Create a separately administered delivery foundation using CDK: GitHub OIDC provider if absent, scoped delivery roles/policies, and a private S3 release archive. Reuse an existing provider rather than creating a duplicate.
3. Keep delivery-foundation management outside the roles the pipeline can assume. The application pipeline must not be able to change its own trust, permissions, or approval controls.
4. Pre-create the GitHub environments and protections before enabling the workflow. GitHub can otherwise create an unprotected environment automatically. [S2]
5. Perform the first release with an owner approval, even if it qualifies for the automatic lane. Enable routine automation only after the pilot and rollback drill.

### Environment and identity boundaries

| GitHub environment    | Purpose                                                                       | AWS authority                                                                                                                                                       |
| --------------------- | ----------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `beta-prepare`        | Trusted main-only preparation; not a successful application deployment record | Read required metadata, publish scoped assets, store release artifacts, prepare change sets. No execute/update/delete authority over running stacks.                |
| `beta`                | Automatic application-only delivery                                           | Execute the vetted application changes against the existing Agent/Frontend stacks and read health metadata. No foundation administration or arbitrary role passing. |
| `beta-infrastructure` | Owner-approved infrastructure changes and recovery                            | Explicitly scoped infrastructure execution role; broader than the automatic lane but not blanket administrator access.                                              |

These are GitHub protection boundaries for **one AWS environment**, not three paid application deployments. Use `deployment: false` for preparation so it does not pollute deployment history. Record the logical AWS target and release ID consistently across the two execution environments.

All environments allow the branch `main` only, not arbitrary tags or PR merge refs. The approval environment names the owner as reviewer. For a solo maintainer, do not enable "prevent self-review" without another available reviewer.

Use `aws-actions/configure-aws-credentials` pinned to a reviewed full commit SHA. Grant `id-token: write` only to the jobs that need AWS, and keep the workflow's default `contents: read`. No long-lived `AWS_ACCESS_KEY_ID` or secret key is stored in GitHub.

For the currently verified OIDC format, trust conditions include exact audience `sts.amazonaws.com` and an exact environment subject, for example:

```text
repo:quattro004/Agent004:environment:beta
```

Use the corresponding exact subject for each role. An environment subject does not itself encode the branch, so the main-only GitHub environment restriction is mandatory. Never use `repo:quattro004/Agent004:*`. Recheck the repository's subject configuration immediately before setup. [S1]

**Important CDK privilege boundary:** restricting the GitHub entry role is insufficient if it can assume a bootstrap deployment role that passes an administrator CloudFormation execution role. Inventory and constrain the entire chain: entry role, lookup/file/image publishing roles, deployment role, execution role, `iam:PassRole`, and any mutable policy/trust targets. AWS documents `AdministratorAccess` as the default execution policy. Harden or replace that path before enabling unattended execution; do not silently extend the earlier manual exception. [S4]

### Configuration and privacy

- Store the alert email as a GitHub environment secret. Keep role ARNs/account identifiers out of public source and mask them in logs.
- Keep Region, Cognito prefix, and Google public client ID as configuration, not invented defaults.
- Read frontend values from deployed outputs: runtime ARN, Cognito host/client ID, and the existing HTTPS callback/sign-out URLs. Validate all five using the existing build guard.
- Google client secret remains in SSM SecureString and is applied by the existing Cognito custom resource. The pipeline does not need to print or decrypt it.
- Use temporary files outside the checkout. Never upload `.env` files, raw outputs, raw CDK assemblies, user data, or unsanitized infrastructure plans as public GitHub artifacts.
- The private archive holds the necessary release bundle, templates/assembly, asset references, and checksums. Use immutable release-ID keys, encryption, block-public-access, and least-privilege access. Decide retention before enabling lifecycle expiration.
- GitHub receives sanitized summaries: commit, release ID, changed components, check results, and artifact hashes. Disable shell tracing around sensitive configuration.

## 5. Workflow implementation

### A. Keep the existing quality gates

Extend `.github\workflows\ci.yml` with delivery jobs that depend on **both** existing jobs. Keep PR validation unprivileged, including Dependabot and fork PRs. Do not use `pull_request_target` to execute submitted code.

Use the exact commit from that main workflow run throughout. Do not fetch and build a moving `main` later. Avoid a separate `workflow_run` privilege boundary or duplicated validation workflow for the first implementation.

The current cancellation policy must change: PR runs may cancel superseded PR runs, but main delivery runs must not cancel in-progress cloud updates. Use one shared beta release concurrency group across main delivery, infrastructure execution, and manual recovery. Serialize the whole prepare/approve/execute interval, not merely each individual stack step.

For beta, use the standard single-pending behavior: finish the active release and retain the newest pending candidate. Intermediate pending commits may be coalesced. Recheck main freshness after acquiring the lock and before the first mutation; stale reruns do not overwrite a newer deployment. Rollback is a distinct approved operation and is exempt from "must be latest main" only for the retained artifact it selects. [S3]

### B. Build once for the release

Use the committed Node/pnpm toolchain and `pnpm install --frozen-lockfile`. Prefer a standard `ubuntu-24.04-arm` runner for container preparation: it matches the existing ARM64 target without adding QEMU or AWS build infrastructure. Verify the pinned actions, Docker, and dependency native binaries on that runner during the pilot. Standard public-repository ARM runners are available without runner-minute charges. [S5]

The unconfigured frontend build from CI is only a compile check. Build the **release** frontend after loading the beta configuration, with `MAX_HEIGHT_DEPLOY=1`; preserve its deploy marker until CDK validates it. Keep the marker excluded from publication.

Let CDK's `DockerImageAsset` build/publish the existing Dockerfile and CDK package its Lambda assets. Do not add a competing image repository/push pipeline. Record the actual published ECR digest, not just an asset tag or source SHA.

Pin the Docker base image to a reviewed Node 24 digest and add the matching Dependabot Docker update entry as part of reproducibility work. The current `node:24-alpine` tag can change independently of the source commit; a lockfile alone does not freeze the container.

Archive each release's commit, lockfile/toolchain identity, actual image digest, frontend archive/hash, CDK templates/assembly and asset references, configuration fingerprint, prerequisite resource IDs, previous known-good release, and smoke outcome. Do not store application credentials. Do not rebuild an old release during rollback.

### C. Prepare, approve when required, execute

Use native CDK change-set support. The installed CLI was checked and supports:

```text
cdk deploy --method prepare-change-set --change-set-name <release-specific-name>
cdk deploy --method execute-change-set --change-set-name <same-name>
```

Preparation publishes assets and creates change sets: it is **not** read-only and requires a scoped preparation role. It must not execute them. Use release-specific names to avoid overwriting another pending plan. [S7]

Synthesize against the existing beta configuration with the three required context values. For normal site releases always preserve `publishSite=true`, so the publication resource is not accidentally removed by a no-publish synthesis.

Review a sanitized summary of resource/property changes and classify it. Unknown or unresolved changes fail closed. When approval is needed, bind it to the exact commit, artifact digests, baseline, and prepared changes. If the baseline or required outputs change, invalidate that approval and prepare a new plan.

Use `--require-approval never` for preparation/execution only within this separately gated, non-interactive design; it is not a replacement for review. The local runner's `--yes` flag is not equivalent. Do not use hotswap, `--no-rollback`, broad `--all` deployments, or destruction commands.

For an application-only release, execute the Agent change first, wait for readiness, then publish Frontend if changed. Explicit stack selection and `--exclusively` prevent CDK from silently pulling prerequisite infrastructure into this lane.

For approved infrastructure work, follow the existing dependency order: Budget, Certificate, Data, Cognito, Agent, Ops, Frontend, changing only what is required. Changes to cross-stack outputs may require staged preparation after upstream updates; do not assume one precomputed set of change sets can handle every cross-stack replacement. Rebuild/review the dependent frontend configuration when upstream output values change.

Finish by reading deployed resource status/version and validating the site. Only then advance the known-good release record. A failed partial release remains failed even if one stack succeeded.

## 6. Smoke checks, compatibility, and recovery

### Automated checks for every executed release

- Confirm the intended stacks reach stable successful states, the runtime reports ready on V2 with the intended image/version, and required dependencies remain available.
- Request the deployed HTTPS `/`, `/privacy`, and `/auth/callback` routes; verify the returned entry document and its referenced assets match the released build, not just an HTTP 200.
- Check required security headers and HTTP-to-HTTPS behavior.
- Send a signed-out runtime request and require an authorization refusal, not HTML rewritten into a successful response. Never disable auth to make a smoke test pass.
- Run a small headless-browser check against the deployed site, separate from the existing local Vite Playwright suite. Fail on missing assets and meaningful page startup errors.
- Preserve signed-in-only spend protection, the halt flag, allowlist, spend ledger, and hard-stop deny policy. A deployment or rollback must never clear them.
- Use bounded waits/retries with values recorded in the spec or SDK waiter configuration. Do not conceal failures by retrying indefinitely.

Runtime readiness and signed-out checks do **not** prove a real model/tool/Polly conversation. Initially keep a human authenticated fresh-session check for the pilot, authentication/IAM/model changes, and recovery. Use the real existing sign-in flow; do not add a synthetic bypass or store a personal Google session in CI. Budget and approve any future automated paid smoke path separately.

### Lessons from the 2026-12-06 Bedrock personality testing

A throwaway CloudShell runner sent the spec 003 S1 golden set straight to Bedrock `Converse` (single-turn, no tools, `maxTokens` 250) and compared prompt variants and models. What it taught the delivery design:

- **A prompt or model change is a behavior change that the existing gates cannot see.** `pnpm run validate` passed on a prompt whose Haiku 4.5 replies hit the 250-token cap 40 times in 55 cases. The production fix for that (#112) was a console edit raising `MAX_OUTPUT_TOKENS` to 400. A change to `systemPrompt.ts`, `MODEL_ID` or `MAX_OUTPUT_TOKENS` must therefore stay in the **approved** lane, with a golden-set run attached to the approval, until the S1 harness (spec 003 T098–T100) exists and can gate it.
- **A golden-set run is cheap but not free.** 55 cases cost about $0.22 on Haiku 4.5 and $0.06 on Nova 2 Lite (token counts × list price; confirm in Cost Explorer). That fits an owner-approved run per prompt/model change, not a per-commit CI job. Any automated run needs its own budget line under §7 and P2.
- **Console edits create drift that CD must detect, not overwrite silently.** `MAX_OUTPUT_TOKENS=400` and any console model switch live outside the template, and a `cdk deploy` with an unchanged template does not revert them. The baseline inventory (CD-01) must read the runtime's actual environment and flag differences from the synthesized template before the first automated release.
- **Model switches are not application payload.** Changing `MODEL_ID` changes IAM (profile plus destination-Region foundation-model ARNs), the `PRICE_MODEL_*` meter and, for a non-Haiku-class model such as Nova 2 Lite, the constitution (amendment A2 / T097). The classifier (CD-04) must treat it as approved-lane infrastructure.
- **Automated personality checks are noisy.** The auto-fail regexes false-positive on in-character lines ("I cannot", a joke "Happy to help!", acknowledging the Max Headroom inspiration), and `countStutters` misses single-hyphen stutters. A golden-set result needs a human read before it blocks or approves a release.

Once the shorter prompt is deployed and live turns confirm no truncation, revert `MAX_OUTPUT_TOKENS` to the spec'd 250 through the same approved path, not the console.

### Compatibility limits to document

The current browser uses `qualifier=DEFAULT`. Updating the runtime changes the default version; a fresh session is needed when checking a new runtime. Existing session behavior must be exercised during the pilot. Do not promise instantaneous migration of active sessions. [S6, S11]

Frontend/backend releases are not an atomic transaction. Backend changes must remain compatible with the previously deployed frontend during the release and rollback interval. Breaking transport/configuration changes belong in the approved lane with an explicit rollout plan.

`BucketDeployment` currently prunes absent files by default and invalidates `/*`. An old open tab may later request a removed hashed asset. Test this during the pilot. For initial beta, document the refresh limitation rather than claiming zero-downtime publishing. If that is unacceptable at review, add deliberate previous-asset retention/versioned publication with bounded cleanup; do not silently accumulate assets or apply a lifecycle rule that can delete still-current files. [S10]

### Rollback runbook

1. Stop further automatic release attempts after a failed/unknown deployment until its state is reconciled. A manual workflow cancellation does not undo AWS work; inspect CloudFormation before retrying.
2. Select a previously successful release whose artifacts, image digest, configuration, and compatibility information are still available.
3. Verify the recovery diff and require owner approval. Reject an arbitrary branch, unverified SHA, or missing/expired artifact; never silently rebuild it. Recheck advisories for the selected release: previously green is not permanently safe. Any emergency exception needs an explicit owner decision and recorded reason, not a global gate bypass.
4. Redeploy the old application artifacts through CDK. Since the browser uses DEFAULT, restoring old agent code creates a new current runtime version using that old image; simply repointing an unused named endpoint would not roll back this application.
5. Republish the matching frontend archive through `BucketDeployment`, wait for invalidation, and repeat the smoke checks and fresh authenticated conversation.
6. Record the rollback as a new deployment and retain both the failed attempt and restored release identity.

CloudFormation can roll back an individual failed stack update. It does not provide an atomic rollback across these stacks and cannot reverse application data mutations. Never auto-restore old DynamoDB contents, Cognito users, Memory data, allowlists, or spend counters.

Artifact retention and garbage collection must preserve the known-good rollback window, including ECR layers and CDK asset objects. A previous release archive is useless if its referenced image was deleted. Do not schedule `cdk gc` blindly; AWS describes unused assets in terms of currently referenced stacks, not this project's complete rollback history. [S12]

## 7. Cost and operational considerations

The recommendation avoids standing CodePipeline/CodeBuild/self-hosted-runner charges and a duplicate AWS environment. **It does not make CD free on the AWS side.**

| Cost line                                        | Research result / treatment                                                                                                                                              |
| ------------------------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| GitHub standard public-repository runner compute | Free under the documented public-repository runner terms; larger runners and a future private-repo move must be reassessed. [S5]                                         |
| Private ECR images                               | Published storage rate is $0.10 per GB-month; new-customer allowance is time-limited and is not counted as permanent. Measure retained image/layer growth. [S8]          |
| S3 release archive and CDK assets in Oregon      | Verified regional rates: $0.023/GB-month, $0.005/1,000 PUT/COPY/POST/LIST, $0.0004/1,000 GET/other requests. [S9]                                                        |
| CloudFront invalidation                          | The first 1,000 paths per account/month are free; `/*` counts as one path, not one per asset. Existing publication uses that wildcard. [S13]                             |
| Additional charges                               | Include deployment Lambda execution, logs, transfer, any paid image scanning, and any explicitly authorized live inference tests. Do not assume free credits cover them. |

An initial incremental-cost formula is:

```text
monthly delivery storage/request cost
  = 0.10 * retained ECR GB-month
  + 0.023 * retained S3 GB-month
  + 0.000005 * S3 write/list requests
  + 0.0000004 * S3 read requests
  + deployment compute/logging/transfer/invalidation overages
  + any approved paid tests or scanning
```

Before enabling CD, measure artifact sizes and agree release frequency/retention; add that forecast to the existing gross AWS projection. It must fit P2's $20 ceiling and $5 non-application reserve, with mitigation when the gross projection exceeds $16. The application spend breaker does not measure deployment storage/build overhead. Recheck the actual AWS account plan and remaining credits; old December-expiry notes are not current account evidence.

Use GitHub deployment records and workflow failure notifications first, plus the existing AWS observability. Record commit-to-release-to-runtime-version/image-digest mapping. No new chat integration, dashboard, or scheduled paid canary is needed for the first delivery setup.

The current `pnpm audit --audit-level=moderate` gate is not a container OS scan or a guarantee of zero low-severity advisories. Preserve the gate, inspect advisory reach for dependency releases, and define a separate container scanning policy before claiming coverage for Docker/Alpine vulnerabilities.

## 8. Dependency-ordered implementation todos

These are proposed implementation tasks, not work authorized or performed by this planning session.

| ID    | Task and concrete output                                                                                                                                                                      | Prerequisites                        | Completion evidence                                                                                                                                                           |
| ----- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------ | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| CD-01 | Create the next Spec Kit feature; resolve the proposed lane split, smoke limitation, artifact retention, wait/retry bounds, and cost projection. Inventory the actual AWS baseline read-only. | Draft approval                       | Spec/constitution review; sanitized baseline including last deployed SHA or an explicit unknown-revision recovery step.                                                       |
| CD-02 | Implement/test the delivery foundation and effective IAM boundaries. Configure protected GitHub environments and required settings through an owner-operated setup.                           | CD-01                                | CDK trust/permission assertions; positive main-environment assumption and negative unauthorized-subject checks; no reachable administrator execution path from auto delivery. |
| CD-03 | Implement reproducible release packaging/private manifest storage. Preserve existing build guards; pin the base image and configure its update path.                                          | CD-01, CD-02 for live archive access | Deploy build from a clean checkout, recorded ARM64 image digest, verified archive hashes, no secret/public-artifact leakage.                                                  |
| CD-04 | Implement the narrow release classifier and baseline/freshness checks, using native CDK change details.                                                                                       | CD-01                                | RED -> GREEN cases for safe application changes, no-op, infrastructure changes, replacements, unknown shapes, and stale baselines.                                            |
| CD-05 | Wire main-only delivery into existing CI, dependent on both gates; fix cancellation/concurrency; prepare/execute exact changes with conditional approval.                                     | CD-02, CD-03, CD-04                  | PRs remain unprivileged; failed CI or Audit cannot deploy; concurrent/stale runs cannot overwrite the environment.                                                            |
| CD-06 | Add deployed-target smoke coverage and sanitized release reporting; leave existing local Playwright behavior intact.                                                                          | CD-01, CD-03                         | Negative fixtures fail for stale HTML/assets, HTML auth refusals, bad runtime readiness, and startup errors; real deployed target passes.                                     |
| CD-07 | Implement approved rollback dispatch using retained artifacts and the same publication path. Document recovery from partial stack updates.                                                    | CD-03, CD-04, CD-05, CD-06           | Recovery restores matching frontend/agent artifacts without touching data or spend controls; missing artifacts fail explicitly.                                               |
| CD-08 | Run the full validation gate, dry-run preparation, first owner-approved release, failure/concurrency scenarios, and rollback drill. Then enable automatic application delivery.               | CD-02 through CD-07                  | `pnpm run validate` and Audit pass; end-to-end release and recovery evidence recorded before routine automation.                                                              |
| CD-09 | Publish the operational runbook and durable research; reconcile stale wiki claims and steering guidance.                                                                                      | CD-08                                | Wiki owning pages, Index, Log, Gotchas updated; `pnpm run wiki:lint` passes; wiki publication explicitly approved.                                                            |

### Likely files/components

- `.github\workflows\ci.yml`: dependent release jobs, permissions, concurrency, guarded manual dispatch.
- `.github\dependabot.yml` and `packages\agent\Dockerfile`: stable base-image digest update path.
- `packages\infra\lib\delivery-stack.ts` and a separate `packages\infra\bin\delivery.ts`: proposed owner-managed delivery foundation, not self-managed by the automatic application workflow.
- `packages\infra\lib\delivery\` and a thin package-level script if needed: release policy/manifest orchestration around native CDK/AWS commands. Reuse suitable existing deployment validation rather than copying the whole manual runner.
- `packages\infra\test\`: focused policy, trust, workflow, and recovery tests; preserve the existing action-SHA guard.
- `packages\frontend\playwright.deploy.config.ts` and focused deployed smoke tests, or equivalent separation using the current test tooling.
- New Spec Kit artifacts; do not regenerate spec 003's existing plan/tasks.
- Wiki: new CD research/decision/feature pages plus corrections to `Guide-Deployment`, `Guide-Validation-Gate`, `Component-Infra-Stacks`, budget references, Index, Log, and relevant Gotchas. Update AGENTS.md with only the durable operating rules.

No root-level decision scripts, custom git/deploy wrappers duplicating native commands, new issue creation, or wiki publication without approval.

## 9. Acceptance and TDD plan

| Behavior to prove                                            | Test/check that should fail before the feature exists                                                                                                                |
| ------------------------------------------------------------ | -------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Only trusted main environments can obtain delivery authority | CDK trust-policy assertions plus a controlled GitHub/AWS trust integration check; unit assertions alone do not prove live IAM.                                       |
| Both quality gates are required                              | Focused workflow guard/integration exercise: failing CI or Audit must leave deployment unstarted. No duplicate guard for checks already covered by existing tooling. |
| Only application payload changes auto-release                | Release-policy fixtures: image/content-only passes; runtime/IAM/data/unknown changes require review or fail closed.                                                  |
| Changes are evaluated since the real release baseline        | A skipped/failed intermediate commit cannot hide an infrastructure change in a later dependency release.                                                             |
| Prepared and executed releases match                         | Tampered checksums, changed outputs/baseline, stale SHA, and mismatched change-set names prevent execution.                                                          |
| Builds cannot accidentally publish compile-check output      | Reuse existing frontend/CDK marker coverage; add only missing release-wiring behavior tests.                                                                         |
| Failures remain failures                                     | Readiness, deployment, and smoke failures do not update known-good state or emit success-shaped results.                                                             |
| Rollback is reproducible                                     | Saved artifact/digest selected, no rebuild; expired/missing artifacts rejected; protected application state unchanged.                                               |
| Public reporting is sanitized                                | Fixtures containing account identifiers, alert email, and secret-shaped values do not leak through summaries/artifact selection.                                     |
| User-visible publication works                               | Deployed HTTPS routes/assets/auth-refusal checks and a fresh authenticated pilot conversation.                                                                       |

For each new behavior, first run the smallest failing test and confirm the intended failure; then implement and refactor. Keep lasting behavior/regression tests, not probes that only verify a third-party API exists. Finish implementation with `pnpm run validate`, the independent audit, and wiki lint when publishing documentation.

## 10. Deliberately deferred

- Separate production account/environment, automatic promotion, and environment parameterization of current fixed domains/resource names.
- Named AgentCore endpoints/canaries or blue-green hosting. They require actual frontend qualifier support and a separate rollout design, not just an extra endpoint.
- Automatic authenticated paid smoke tests, synthetic-user identity design, scheduled canaries, and expanded model/personality evaluation (see §6, *Lessons from the 2026-12-06 Bedrock personality testing*, for why prompt/model changes stay owner-approved until then).
- Automatic Dependabot merging, arbitrary preview environments, and deployment on PR branches.
- Attestations/SBOM publication and expanded image scanning beyond the defined first-release gate, subject to privacy, tool review, and cost.

Design the release manifest and environment configuration so these can be added later. Do not pre-provision them now.

## 11. Primary research sources

All were consulted during this drafting session. Reverify external capabilities and rates when implementing.

- **S1:** [GitHub: OIDC in AWS](https://docs.github.com/en/actions/how-tos/secure-your-work/security-harden-deployments/oidc-in-aws) - exact audience/subject, environment subjects, immutable-subject qualification.
- **S2:** [GitHub: managing deployment environments](https://docs.github.com/en/actions/how-tos/deploy/configure-and-manage-deployments/manage-environments) and [deployment control](https://docs.github.com/en/actions/how-tos/deploy/configure-and-manage-deployments/control-deployments) - branch restrictions, approval, environment creation, deployment history.
- **S3:** [GitHub: concurrency controls](https://docs.github.com/en/actions/how-tos/write-workflows/choose-when-workflows-run/control-workflow-concurrency) - in-progress versus pending cancellation, queue semantics, conditional cancellation.
- **S4:** [AWS: CDK security best practices](https://docs.aws.amazon.com/cdk/v2/guide/best-practices-security.html) - bootstrap role chain and default administrator execution policy.
- **S5:** [GitHub: hosted runner reference](https://docs.github.com/en/actions/reference/runners/github-hosted-runners) - standard public ARM64 runners and pricing qualification.
- **S6:** [AWS: AgentCore runtime versions/endpoints](https://docs.aws.amazon.com/bedrock-agentcore/latest/devguide/agent-runtime-versioning.html) - immutable runtime versions and DEFAULT advancement.
- **S7:** [AWS: cdk deploy](https://docs.aws.amazon.com/cdk/v2/guide/ref-cli-cmd-deploy.html) and [cloud assemblies](https://docs.aws.amazon.com/cdk/v2/guide/deploy.html) - prepare/execute change sets and deployable assemblies; command support also checked with this checkout's installed CLI.
- **S8:** [AWS: ECR pricing](https://aws.amazon.com/ecr/pricing/) - private storage example, allowance limitations, and transfer.
- **S9:** [AWS: Oregon S3 regional offer](https://pricing.us-east-1.amazonaws.com/offers/v1.0/aws/AmazonS3/20261210175531/us-west-2/index.json) - rate dimensions `USW2-TimedStorage-ByteHrs`, `USW2-Requests-Tier1`, `USW2-Requests-Tier2`, effective 2026-12-01; [S3 pricing](https://aws.amazon.com/s3/pricing/) for billing qualifications.
- **S10:** [AWS CDK: BucketDeployment](https://docs.aws.amazon.com/cdk/api/v2/docs/aws-cdk-lib.aws_s3_deployment.BucketDeployment.html) - pruning/invalidation; defaults verified in installed `aws-s3-deployment\lib\bucket-deployment.d.ts:60-105`.
- **S11:** [AWS: runtime initialization troubleshooting](https://repost.aws/knowledge-center/bedrock-troubleshoot-runtime) - use a new session when verifying updated runtime configuration/code.
- **S12:** [AWS: cdk gc](https://docs.aws.amazon.com/cdk/v2/guide/ref-cli-cmd-gc.html) - asset reference and rollback-buffer behavior.
- **S13:** [AWS: invalidation billing](https://docs.aws.amazon.com/AmazonCloudFront/latest/DeveloperGuide/PayingForInvalidation.html) - account-wide allowance and wildcard path counting.

## Review focus

The principal trade-off is **automatic application releases, approved infrastructure releases**, not unattended `cdk deploy --all`. The other material choices are the initial authenticated-smoke limitation, the rollback/retention policy, and accepting the current beta's non-atomic frontend publication behavior. Those decisions and actual account/cost evidence belong in CD-01 before implementation starts.
