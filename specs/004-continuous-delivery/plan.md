# Implementation Plan: Continuous Delivery to Production

**Branch**: `004-continuous-delivery` | **Date**: 2026-12-18 | **Spec**: [spec.md](./spec.md)

**Input**: Feature specification from `specs/004-continuous-delivery/spec.md`

## Summary

Every `main` commit that passes `CI` and `Audit` is prepared automatically as a release candidate:

1. Build the agent image and site once.
2. Stage CloudFormation change sets for `MaxHeight-Agent` and `MaxHeight-Frontend` only.
3. Classify the previewed changes against an allowlist.
4. Check the runtime for drift and the spend hard stop.
5. Record the candidate privately.

A protected GitHub environment then waits for the owner's approval of that exact candidate. On approval, the pipeline re-checks freshness and the audit, executes the staged change sets and verifies production without spend. Only then is the release recorded as known-good. Rollback re-deploys an archived release through the same approved path.

The main technical choice ([research R4](./research.md#r4-identity-github-oidc-environment-scoped-trust-no-cdk-bootstrap-roles)) is identity. CI never uses the CDK bootstrap roles, because they reach `AdministratorAccess`. The two released stacks switch to `CliCredentialsStackSynthesizer`, and each change set runs under a narrow per-stack CloudFormation service role, enforced by IAM conditions. Infrastructure changes stay manual (spec FR-008).

## Technical Context

**Language/Version**: TypeScript 6 on Node.js 24 (repo toolchain); GitHub Actions YAML

**Primary Dependencies**:

- Existing, in use: `aws-cdk-lib` 2.278.0 and the `aws-cdk` CLI 2.1149.0 (`--method prepare-change-set`, `--role-arn`, `--exclusively`, verified), `tsx`, and `@playwright/test` 1.65.2.
- Preinstalled on runners: the AWS CLI v2.
- New GitHub Action: `aws-actions/configure-aws-credentials`, pinned by SHA and reviewed under P6.
- No new npm packages.

**Storage**: One new private S3 bucket (the release store) in a new owner-deployed `MaxHeight-Delivery` stack. The existing CDK bootstrap ECR repository and bucket hold the artifacts.

**Testing**:

- Jest (`packages/infra`, `--runInBand`) covers the delivery logic and stack assertions.
- A deployed-site Playwright config in `packages/frontend` covers verification.
- An owner pilot and negative tests cover what only the live account can show ([quickstart.md](./quickstart.md)).

**Target Platform**: GitHub-hosted `ubuntu-24.04-arm` (prepare: native ARM64 image build) and `ubuntu-latest` (release, including verification); AWS `us-west-2`.

**Project Type**: Delivery pipeline added to the existing pnpm monorepo (workflow + infra package code).

**Performance Goals**: Routine release live and verified within 30 minutes of approval (SC-002); rollback within 30 minutes (SC-005); verification bounded at 15 minutes.

**Constraints**:

- No production change without approval of the exact candidate.
- Fail closed.
- Nothing sensitive in public logs (FR-015).
- No spend-bearing verification calls.
- ≤ $0.50/month added (SC-008).
- Never touch user data or spend controls (FR-020).

**Scale/Scope**:

- Sole approver.
- About 1 release per week, with Dependabot bursts (spec Assumptions).
- 2 released stacks; the other 5 stay manual.

## Constitution Check

_GATE: Must pass before Phase 0 research. Re-checked after Phase 1 design._

| Principle / gate                     | Assessment                                                                                                                                                                                                                                                                                                                                                         | Pre | Post |
| ------------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | --- | ---- |
| P1 Cloud-only AI                     | Unaffected. No model work moves to the browser.                                                                                                                                                                                                                                                                                                                       | ✅  | ✅   |
| P2 Budget / cost-model gate          | Cost model below. It is a non-application line inside the $5 reserve, and verification makes no spend-bearing call. Releases cannot clear `CONTROL#HALT` or the deny policy, and a release under hard stop needs explicit confirmation (FR-020, FR-021).                                                                                                                | ✅  | ✅ |
| P3 Personality gate / P5 offline eval | Behavior-change candidates require the owner to confirm a golden-set review (FR-011). The pipeline never scores output with an LLM.                                                                                                                                                                                                                                       | ✅  | ✅   |
| P4 IP / naming                       | Workflow names, summaries and environments use "Max Height".                                                                                                                                                                                                                                                                                                              | ✅  | ✅   |
| P6 Supply chain                      | One new Action (`configure-aws-credentials`), SHA-pinned with a review recorded in research R14. `--frozen-lockfile` builds, and audit re-runs before release (FR-006).                                                                                                                                                                                                       | ✅  | ✅   |
| P7 Audience                          | No change to sign-in or allowlist. Verification confirms signed-out requests are still refused.                                                                                                                                                                                                                                                                         | ✅  | ✅   |
| P8 Degradation                       | Unchanged by delivery. Verification catches a site that fails to load (white screen).                                                                                                                                                                                                                                                                                         | ✅  | ✅   |
| P9 Observability                     | Releases are traceable by commit, record and GitHub deployment (SC-009). No new user-visible latency path.                                                                                                                                                                                                                                                                   | ✅  | ✅   |
| P10 / test gate                      | The classifier, drift comparison, freshness and supersession rules, sanitizer, record transitions and IAM policy shape are pure or synth-testable, so they are built TDD. Workflow YAML is glue; it is exercised by the pilot and negative tests, with no guard test (AGENTS.md § guard tests).                                                                                      | ✅  | ✅   |
| P11 / credential gate                | No stored AWS keys. GitHub OIDC gives short-lived credentials whose trust is scoped to repo, environment and `main`. Roles are least privilege, Region-scoped and condition-bound (research R4–R5). P11's mechanism list names only local access; a PATCH clarification is recommended, not required (research R15).                                                                   | ✅  | ✅   |

No violations; Complexity Tracking is empty.

## Cost model

These are estimates for `us-west-2` at about 52 releases a year. Rates are from AWS public pricing as recorded in `docs/continuous-delivery-plan.md`, and are re-checked at implementation per AGENTS.md.

| Line                                            | Basis                                                                                                                                                                                                                                                                                                                       | Month 1           | Month 12            |
| ----------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ----------------- | ------------------- |
| Agent images (bootstrap ECR, $0.10/GB-month)    | New storage per release, _D_. Fresh runners rebuild the `node_modules` layer with new file timestamps, so expect _D_ ≈ the compressed dependency layer plus `dist`. Estimate _D_ = 30–150 MB. Cleanup (research R10) caps the pipeline's images at the keep set: at most 7 images (5 known-good, the latest candidate, and the deployed one if it differs). | $0.01–$0.06       | **$0.02–$0.11**     |
| Site bundles (bootstrap S3, $0.023/GB-month)    | One source archive per release, ≤ 20 MB assumed (greeting audio included); not cleaned, grows about $0.02 a year | < $0.01           | ≈ $0.02             |
| Release store (S3)                              | Records, templates, manifests and sanitized change summaries, < 1 MB per release; requests in the hundreds                                                                                                                                                                                                                      | < $0.01           | < $0.01             |
| CloudFront invalidation                         | 1 path (`/*`) per release. The first 1,000 paths a month are free.                                                                                                                                                                                                                                                        | $0                | $0                  |
| Verification traffic, Lambda, DynamoDB `GetItem`, STS | A few dozen requests or invocations per release, inside always-free allowances                                                                                                                                                                                                                                                    | ≈ $0              | ≈ $0                |
| CloudFormation                                  | No charge for AWS resource types or custom resources                                                                                                                                                                                                                                                                         | $0                | $0                  |
| GitHub Actions                                  | Public repository, standard hosted runners                                                                                                                                                                                                                                                                                  | $0                | $0                  |
| **Total**                                       |                                                                                                                                                                                                                                                                                                                             | **≈ $0.02–$0.08** | **≈ $0.04–$0.14**   |

**Why cleanup is in scope.** Without cleanup, the agent-image line would grow to $0.16–$0.78 by month 12, and the upper bound breaches SC-008 about 8 months in. With cleanup the cost stays flat. Retaining 3 instead of 5 would save at most about $0.03/month, so the confirmed 5 stays (owner, 2026-12-18). The pilot measures _D_ to confirm the estimate. All lines sit inside P2's $5 non-application reserve, and none is application-measured, so the $11 and $15 application thresholds are unaffected.

## Project Structure

### Documentation (this feature)

```text
specs/004-continuous-delivery/
├── spec.md
├── plan.md              # This file
├── research.md          # Phase 0
├── data-model.md        # Phase 1
├── quickstart.md        # Phase 1 — owner setup, pilot, negative tests, drills
├── contracts/
│   ├── release-workflow.md     # triggers, inputs, environments, jobs, public summary
│   ├── classification.md       # allowlist and class rules
│   ├── delivery-iam.md         # OIDC trust, roles, conditions
│   └── release-record.schema.json
├── checklists/requirements.md
└── tasks.md             # Phase 2 (/speckit.tasks)
```

### Source Code (repository root)

```text
.github/workflows/
└── release.yml                     # NEW — prepare → approve → release (verification steps); rollback via dispatch

packages/infra/
├── bin/app.ts                      # unchanged entry point
├── lib/
│   ├── max-height-app.ts           # Agent + Frontend use CliCredentialsStackSynthesizer; adds MaxHeight-Delivery
│   ├── delivery-stack.ts           # NEW — OIDC provider, prepare/release roles, per-stack CFN service roles, release store
│   └── delivery/                   # NEW — pure logic, run in CI with tsx
│       ├── classify.ts             # change sets + source diff → Classification
│       ├── drift.ts                # live runtime env vs template literals
│       ├── freshness.ts            # latest-candidate and baseline checks
│       ├── record.ts               # ReleaseRecord transitions and known-good pointer rules
│       ├── cleanup.ts              # ECR keep set (from release records) / delete set (from the repository listing) (research R10)
│       ├── sanitize.ts             # public job-summary rendering
│       └── cli.ts                  # thin entry: prepare | check-release | record | summary
└── test/
    ├── delivery-stack.test.ts      # NEW — trust subjects, conditions, no admin chain
    └── delivery/                   # NEW — unit tests + recorded change-set fixtures

packages/frontend/
├── playwright.deployed.config.ts   # NEW — baseURL from env, no dev server
└── tests/deployed/smoke.spec.ts    # NEW — site loads, no failed assets (R11 check 5)
```

**Structure Decision**: The delivery logic lives in `packages/infra`. It already owns the stack definitions the classifier interprets, has Jest and tsx, and AGENTS.md says logic that encodes a decision belongs in a workspace package rather than a root script. The workflow YAML only wires steps. No new workspace package is needed.

## Phase outline (for `/speckit.tasks`)

1. **Owner-deployed foundation**
   - Write `MaxHeight-Delivery` with TDD stack tests.
   - Switch the synthesizer for Agent and Frontend, and prove the switch changes no resources.
   - The owner deploys both by hand with temporary credentials.
   - The owner creates the `production-prepare` and `production` environments.
2. **Delivery logic (TDD)**: build the classifier, drift check, freshness checks, record, ECR cleanup and sanitizer against recorded fixtures.
3. **Workflow**: write `release.yml`. Prepare only first: no `release` job, and releases switched off by the `RELEASE_ENABLED` repository variable outside pilot steps (C39). Then add the `release` job, which includes the verification steps. The `production` approval gate is never turned off (FR-001).
4. **Verification**: add the deployed Playwright config and the HTTP and runtime checks.
5. **Pilot (FR-016)**:
   - Take the baseline inventory and resolve drift.
   - Run the first supervised release.
   - Measure _D_ to confirm the cost estimate.
   - Audit the logs.
6. **Negative tests and rollback drill**, per quickstart.
7. **Wiki ingest** (approval required before pushing):
   - Release process page.
   - Gotchas: bootstrap admin chain; stored stack role reuse.
   - Log entry.

## Complexity Tracking

None.
