# Tasks: Continuous Delivery

**Input**: Design documents from `specs/004-continuous-delivery/`
**Prerequisites**: plan.md, spec.md, research.md, data-model.md, contracts/, quickstart.md

**Tests**: TDD is mandatory (constitution; `AGENTS.md` § Required engineering workflow). Every behavior task is preceded by a RED task. The RED task must fail for the intended reason before the GREEN task starts. Infra uses Jest (`cd packages/infra && pnpm run test`). The deployed smoke check uses Playwright. Workflow YAML and owner console steps have no unit-testable behavior; each names the check that replaces RED → GREEN. `pnpm run validate` is the final gate.

**Organization**: Tasks are grouped by user story. US1 and US2 are both P1 and ship together: a release path without its access and leak controls must not reach production. The supervised pilot (FR-016) is its own phase. It comes after US3, because the pilot needs the drift check, and it gates routine approvals.

## Format: `[ID] [P?] [Story] Description`

- **[P]**: Can run in parallel (different files, no dependency on an incomplete task)
- **[Story]**: User story label (US1–US5); Setup, Foundational, Pilot and Polish tasks carry none
- **Owner** marks a step only the owner can do: AWS console, temporary credentials or GitHub settings.

## Deviations from plan

| ID  | Deviation                                                                                                                                                                                                                                                                                                                                                                              | Source                     |
| --- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------- |
| C1  | Two modules added to `packages/infra/lib/delivery/` that the plan's source tree does not list. `approval.ts` holds the approvals-API checks (FR-011, FR-014). `verify.ts` holds the pure comparisons behind R11 checks 1–4. Both encode decisions that need tests, and `cli.ts` is meant to stay thin.                                                                                 | `/speckit.tasks` 2026-12-18  |
| C2  | Research R11 described verification as a separate `verify` job, but the contract (`release-workflow.md`, `release` job step 5) puts it inside `release`, because every job that uses `production` needs its own approval. R11 was corrected in the same change; the contract was already right.                                                                                     | `/speckit.tasks` 2026-12-18  |

## Path conventions

- Delivery logic: `packages/infra/lib/delivery/`, run in CI with `pnpm --filter @max-height/infra exec tsx lib/delivery/cli.ts <command>`
- Delivery tests: `packages/infra/test/delivery/`, fixtures in `packages/infra/test/delivery/fixtures/`
- Stack: `packages/infra/lib/delivery-stack.ts`, tested in `packages/infra/test/delivery-stack.test.ts`
- Workflow: `.github/workflows/release.yml`

---

## Phase 1: Setup

- [ ] T001 Create `packages/infra/lib/delivery/` and `packages/infra/test/delivery/fixtures/`. No behavioral delta; the check is that `cd packages/infra && pnpm run test` stays green.
- [ ] T002 [P] Do the P6 review of `aws-actions/configure-aws-credentials` (research R14): maintainer, license, latest **stable** release and its full commit SHA. Record the result in research R14. `packages/infra/test/workflow-pins.test.ts` already enforces the SHA pin, and Dependabot's `github-actions` entry keeps it current; no new guard.
- [ ] T003 [P] Read the repo's OIDC subject template with `gh api /repos/quattro004/Agent004/actions/oidc/customization/sub` and record it in research R4. A customized template changes the `sub` strings that `delivery-iam.md` assumes (`repo:quattro004/Agent004:environment:<env>`).

---

## Phase 2: Foundational (blocking prerequisites)

**Purpose**: The owner-deployed identity, the release store, and synthesizer switches that every story needs. No story can run in CI until T012 is done.

- [ ] T004 RED: In `packages/infra/test/delivery-stack.test.ts`, assert:
  - the GitHub OIDC provider exists;
  - the `prepare` and `release` roles each trust exactly one environment subject, with the `aud` condition and no wildcard in `sub` (`delivery-iam.md` property 1);
  - both roles carry the permissions boundary;
  - the release store "blocks public access, enforces TLS and has versioning enabled" (property 7).

  It fails because `delivery-stack.ts` does not exist.
- [ ] T005 GREEN: Create `packages/infra/lib/delivery-stack.ts` (`MaxHeight-Delivery`) with the OIDC provider, both roles, the boundary and the release store, until T004 passes.
- [ ] T006 RED: Add stack tests for `delivery-iam.md` properties 2–6:
  - no `iam:` action except `PassRole` on explicit ARNs;
  - no `sts:AssumeRole` on `cdk-*` roles, and no PassRole on `cfn-exec-role`;
  - `CreateChangeSet` is conditioned on `cloudformation:RoleArn`, and `ExecuteChangeSet` on `ChangeSetName` `md-release-*`;
  - no write to the control table, Cognito, AgentCore Memory, Budgets or the runtime role's policies (FR-020);
  - `ecr:BatchDeleteImage` only on `release`, only on the bootstrap container-assets repository.

  Also assert that the `agent-deploy` and `frontend-deploy` service roles exist with only their contract permissions. The tests fail on the missing statements.
- [ ] T007 GREEN: Add the `prepare` and `release` policies and the two CloudFormation service roles from `delivery-iam.md` until T006 passes. Action lists start from the contract. The pilot (T046) finalizes the exact names, so mark any guessed action with a comment pointing at T046.
- [ ] T008 RED: In `packages/infra/test/app.test.ts`, assert:
  - `MaxHeight-Agent` and `MaxHeight-Frontend` use `CliCredentialsStackSynthesizer`;
  - `MaxHeight-Delivery` is in the app;
  - the Agent and Frontend `Resources` sections are identical to those from the default synthesizer.

  Use `context: { 'aws:cdk:disable-asset-staging': true }` (AGENTS.md § Windows CDK test serialization). The test fails on the synthesizer assertion.
- [ ] T009 GREEN: Change `packages/infra/lib/max-height-app.ts` to switch the two synthesizers and add `MaxHeight-Delivery`, until T008 passes. Run all infra tests in band.
- [ ] T010 REFACTOR: Apply the four guard-test conditions (AGENTS.md § When a guard test earns its keep) to the "Resources unchanged" assertion from T008. It expires once T011 deploys, so delete it as scaffolding unless it pins lasting behavior. Record the reasoning in the PR.
- [ ] T011 **Owner**: Run `cdk diff` for Agent and Frontend with the three required contexts. It must show no resource changes; stop if it does. Then deploy `MaxHeight-Delivery`, Agent and Frontend with temporary credentials (quickstart §1). Record in research R4 what the new synthesizer emits for the bootstrap version (pilot-unverified item).
- [ ] T012 **Owner**: Create the GitHub environments (quickstart §1):
  - `production-prepare`: deployment branch `main`, no reviewers.
  - `production`: deployment branch `main`, owner as required reviewer, self-review allowed (FR-014).

  Store the role ARNs and context values as environment secrets. Check by reading both environments back with `gh api /repos/quattro004/Agent004/environments`.

**Checkpoint**: Identity and store exist. CI can assume `prepare` from `main` and nothing else.

---

## Phase 3: User Story 1 — Release a merged change with one approval (P1) 🎯 MVP (with US2)

**Goal**: A green `main` commit becomes a prepared candidate. One owner approval applies it, and verification marks it known-good.

**Independent Test**: Merge a frontend-only change. Approve once. The live site serves the new entry assets within 30 minutes of approval, and the release record is `verified` (SC-002).

- [ ] T013 [P] [US1] RED: `packages/infra/test/delivery/record.test.ts`. Cover the ReleaseRecord state machine from `data-model.md`: legal transitions, and illegal transitions throw. "Only a verified release becomes the known-good release" (FR-018). `known-good.history` keeps the last 5 (confirmed default). The record validates against `contracts/release-record.schema.json`.
- [ ] T014 [US1] GREEN: Implement `packages/infra/lib/delivery/record.ts` (types, transitions, pointer updates) until T013 passes.
- [ ] T015 [P] [US1] RED: `packages/infra/test/delivery/classify.test.ts` for the routine path:
  - an empty change set → `no-op`;
  - rule R1 (runtime container URI only) → `routine` `agent-image`;
  - rule R2 (BucketDeployment `SourceObjectKeys`/`SourceMarkers` only) → `routine` `site-content`;
  - both together → `routine`;
  - any other change → not `routine` (fail closed, FR-007).

  Fixtures in `test/delivery/fixtures/` follow the change-set JSON shape and are marked provisional until T045 replaces them with captured ones.
- [ ] T016 [US1] GREEN: Implement the allowlist in `packages/infra/lib/delivery/classify.ts` until T015 passes. Everything outside R1/R2 classifies as `infrastructure` until US3 adds the full rules.
- [ ] T017 [P] [US1] RED: `packages/infra/test/delivery/freshness.test.ts`. A newer `latest-candidate` supersedes an older prepared one (reason `superseded`). A changed production baseline or a missing change set makes the candidate `stale` (FR-004, FR-005).
- [ ] T018 [US1] GREEN: Implement `packages/infra/lib/delivery/freshness.ts` until T017 passes.
- [ ] T019 [P] [US1] RED: `packages/infra/test/delivery/cleanup.test.ts` (research R10):
  - The keep set is `known-good` current and history, plus the latest candidate, plus the digest the deployed template references.
  - Only digests recorded in our release records are ever deleted.
  - An unrecorded digest is never deleted.
  - Nothing to delete yields an empty set.
- [ ] T020 [US1] GREEN: Implement `packages/infra/lib/delivery/cleanup.ts` until T019 passes.
- [ ] T021 [P] [US1] RED: `packages/infra/test/delivery/verify.test.ts` (C1), covering R11 checks 1–3 as pure functions. The runtime must be `READY` with an image equal to the released digest. Each of `/`, `/privacy` and `/auth/callback` must reference the release manifest's entry assets. Required security headers and the HTTP→HTTPS redirect must be present. Each mismatch is named.
- [ ] T022 [US1] GREEN: Implement `packages/infra/lib/delivery/verify.ts` until T021 passes.
- [ ] T023 [US1] RED: `packages/infra/test/delivery/cli.test.ts`. Each command (`prepare`, `check-release`, `record`, `summary`, `verify`, `cleanup`) reads JSON input files and writes JSON output. A refusal exits non-zero with its reason code from `data-model.md`. An unknown command exits non-zero.
- [ ] T024 [US1] GREEN: Implement `packages/infra/lib/delivery/cli.ts` as a thin dispatcher over the modules above, until T023 passes.
- [ ] T025 [P] [US1] Create `packages/frontend/playwright.deployed.config.ts` (baseURL from env, no `webServer`) and `packages/frontend/tests/deployed/smoke.spec.ts` (R11 check 5: no failed asset request, no startup console error). RED: run it against `vite preview` of a build with one hashed asset deleted, and confirm it fails on that asset. GREEN: run it against an intact preview. Confirm the default `playwright.config.ts` does not pick it up.
- [ ] T026 [US1] Write the `prepare` job in `.github/workflows/release.yml` per `contracts/release-workflow.md`:
  - `workflow_run` of `CI` on `main` gated on `conclusion == success`, `event == push` and a same-repo head. Both `CI` and `Audit` are jobs in the `CI` workflow, so a workflow-level success covers FR-001.
  - `workflow_dispatch` inputs, concurrency group `max-height-production` with `cancel-in-progress: false`, environment `production-prepare` and OIDC.
  - A frontend build with `MAX_HEIGHT_DEPLOY=1`.
  - `cdk deploy MaxHeight-Agent MaxHeight-Frontend --exclusively --method prepare-change-set --change-set-name md-release-<id> --role-arn <service role> -c publishSite=true` plus the three contexts.
  - Classify, then write the record and `latest-candidate.json` with conditional writes.
  - Archive the Agent and Frontend templates and manifests only (`data-model.md` `assembly`).

  Land it with no `release` job first (plan phase 3). Check: dispatch `prepare-latest` and confirm a `prepared` record and change sets exist and production is unchanged (FR-002).
- [ ] T027 [US1] Add the `release` job to `release.yml` (`contracts/release-workflow.md` steps 2–6):
  - re-run `pnpm audit --audit-level=moderate` (FR-006);
  - re-check freshness;
  - run `aws cloudformation execute-change-set` for each non-empty stack and wait;
  - run the verification steps (T022 and T025, plus the signed-out refusal from T033) bounded at 15 minutes (FR-017);
  - update the record and pointers.

  The approval check is US2's T031. Check: the first live run is the pilot (T047).
- [ ] T028 [US1] Add the GitHub deployment record to `release`: create a deployment in `production` for the candidate SHA, and mark it `success` or `failure` from the verification result (FR-018, SC-009). The check is part of T047.
- [ ] T029 [US1] Add the ECR cleanup step after a `verified` release, using `cli.ts cleanup` and `ecr:BatchDeleteImage` with the computed delete set only. The check is part of T047 and of the rollback drill (T057).

**Checkpoint**: The release path exists end to end, but it must not be enabled for routine approvals until US2 and the pilot are done.

---

## Phase 4: User Story 2 — Nobody else can release, and nothing leaks (P1) 🎯 MVP (with US1)

**Goal**: Only `main` runs get credentials, only the owner can approve, and public output carries no sensitive identifiers.

**Independent Test**: Run the negative tests in quickstart §3. None of them obtains credentials or releases (SC-003). The pilot log audit finds 0 sensitive identifiers (SC-004).

- [ ] T030 [P] [US2] RED: `packages/infra/test/delivery/approval.test.ts` (C1). The approver must be the owner login with state `approved` for environment `production`. Another approver, no approval, or a rejection refuses with reason `rejected`.
- [ ] T031 [US2] GREEN: Implement `packages/infra/lib/delivery/approval.ts` until T030 passes. Wire it as the first step of the `release` job, reading `GET /repos/{owner}/{repo}/actions/runs/{run_id}/approvals`.
- [ ] T032 [P] [US2] RED: `packages/infra/test/delivery/sanitize.test.ts`. The summary renders only commit SHAs, release IDs, class, component names and check results (research R13). It throws on input containing a 12-digit account ID, an `arn:` string, an email address or a secret-shaped value. The approval request lists the candidate commit, the deployed commit, the commits between them, the components and the class (FR-003).
- [ ] T033 [US2] GREEN: Implement `packages/infra/lib/delivery/sanitize.ts` until T032 passes. Add the signed-out runtime request to the verification steps; it must be refused with an authorization error, not HTML (R11 check 4).
- [ ] T034 [US2] Harden `release.yml` per R13:
  - `mask-aws-account-id: true`;
  - CDK and AWS CLI output go to `$RUNNER_TEMP` and on to the release store, never to the log;
  - the job summary comes only from `cli.ts summary`;
  - no `actions/upload-artifact`;
  - least `permissions:` per job (`id-token: write` only where credentials are needed).

  Check: read the YAML against R13 point by point, and do the T047 log audit.
- [ ] T035 [US2] Run the negative tests in quickstart §3 and record each result in its table: a fork PR, a Dependabot PR, a non-`main` dispatch, and a non-owner approver where possible. Expect 0 credentials and 0 releases (SC-003). Requires T026 and T031.

**Checkpoint**: MVP is code-complete. Routine approvals stay off until the pilot passes.

---

## Phase 5: User Story 3 — Unsafe or unexpected changes are stopped (P2)

**Goal**: Classification fails closed, drift blocks a release, and behavior changes need a golden-set confirmation.

**Independent Test**: Every fixture seeded with a deletion, replacement, IAM change, drifted setting or unclassifiable change is refused from the routine path (SC-006).

- [ ] T036 [P] [US3] RED: Extend `classify.test.ts` with the full rules from `contracts/classification.md`:
  - U1 remove, U2 replacement (`True` or `Conditional`) and U3 unparseable or no baseline → `unsafe`;
  - I1 add and I2 any other modify → `infrastructure`;
  - B1 runtime env change of only `MODEL_ID`/`MAX_OUTPUT_TOKENS` → `behavior-change`;
  - a `PRICE_*` or limit variable → `infrastructure`;
  - E1, a path under `packages/agent/src/personality/` in the source diff, raises `routine` to `behavior-change`;
  - E2, an unknown baseline commit, also raises `routine` to `behavior-change`;
  - precedence is unsafe > infrastructure > behavior-change > routine.
- [ ] T037 [US3] GREEN: Complete `classify.ts` until T036 passes; T015 must stay green.
- [ ] T038 [P] [US3] RED: `packages/infra/test/delivery/drift.test.ts`. The live runtime environment is compared with the template literals, and each drifted name is reported. A missing or extra variable counts as drift. Values never appear in the public result, only names (FR-010, FR-015).
- [ ] T039 [US3] GREEN: Implement `packages/infra/lib/delivery/drift.ts` until T038 passes. In `prepare`, read the runtime with `aws bedrock-agentcore-control get-agent-runtime` (output to `$RUNNER_TEMP`) and refuse with reason `drift`.
- [ ] T040 [P] [US3] RED: Extend `approval.test.ts`. A `behavior-change` candidate needs an approval comment containing `golden-set reviewed`; a `routine` one does not (FR-011).
- [ ] T041 [US3] GREEN: Extend `approval.ts` until T040 passes.
- [ ] T042 [P] [US3] RED: Extend `sanitize.test.ts`:
  - The behavior-change request states that automated checks cannot detect a change to the character's behavior, and asks for the `golden-set reviewed` comment.
  - An `infrastructure` refusal tells the owner to deploy by hand with temporary credentials and `--role-arn` set to the bootstrap cfn-exec role (quickstart, manual infrastructure deploys).
  - An `unsafe` refusal says approval cannot override it (FR-009).
- [ ] T043 [US3] GREEN: Extend `sanitize.ts` until T042 passes.

**Checkpoint**: Every refusal path is unit-tested. SC-006 is met by the classifier and drift suites over the fixtures captured in T045.

---

## Phase 6: Supervised pilot (FR-016) — gates routine approvals

**Purpose**: Establish the baseline, confirm the pilot-unverified items in research, and run the first release under supervision. Follow quickstart §2.

- [ ] T044 **Owner**: Take the baseline inventory: the deployed revision, or an explicit record that it is unknown (E2 then applies). Resolve the known `MAX_OUTPUT_TOKENS=400` console drift. Either revert it in the console, or change the code and deploy by hand. A `cdk deploy` with an unchanged template does not revert a console edit.
- [ ] T045 Capture real sanitized change sets from `prepare-latest` runs: a site-only change, an image-only change and a no-op. Replace the provisional fixtures. Confirm or correct the R1/R2 property paths, and whether an image change is an in-place update. Fix `contracts/classification.md` in the same change if it was wrong, and re-run T015/T036.
- [ ] T046 Use the access-denied errors from the pilot runs to finalize the action lists in `delivery-stack.ts` by name, removing every T046 placeholder comment. T006 must stay green. **Owner** redeploys `MaxHeight-Delivery`.
- [ ] T047 First supervised release (quickstart §2 step 3):
  - The owner approves, then checks the release by hand. The owner holds the signed-in conversation and dispatches `record-human-check` (T055).
  - Confirm the GitHub deployment record (T028) and the cleanup step (T029).
  - Confirm the owner is notified when verification fails, using a deliberately failing verification on a dispatch if no natural failure occurs.
- [ ] T048 Log audit (SC-004): search every pilot run log and job summary for the account ID, `arn:`, the owner email and secret values; expect 0 hits. Snapshot the allowlist, spend ledger and halt state before and after; they must be unchanged (SC-007).
- [ ] T049 Record the pilot findings in research:
  - whether a job awaiting approval holds the `max-height-production` concurrency group;
  - the measured per-release image growth _D_ (update plan.md's cost table and SC-008 headroom);
  - any changed assumption.

**Checkpoint**: Routine approvals are enabled. From here, SC-001 applies.

---

## Phase 7: User Story 4 — See what's live and roll back (P2)

**Goal**: The owner can name the live commit in under a minute, and can roll back to any retained known-good release without a rebuild.

**Independent Test**: The rollback drill (quickstart §4). After two verified releases, roll back to the first. It completes and verifies within 30 minutes, with no rebuild (SC-005).

- [ ] T050 [P] [US4] RED: Extend `record.test.ts` and `freshness.test.ts`:
  - A rollback target outside `known-good.history` is refused with `rollback-target-invalid`.
  - A target whose image digest, site archive or archived assembly is missing is refused with `artifacts-missing` (FR-019).
  - A verified rollback moves `known-good.current` back.
- [ ] T051 [US4] GREEN: Extend `record.ts` and `freshness.ts` until T050 passes.
- [ ] T052 [US4] Add the rollback path to `release.yml`: dispatch `action: rollback`, `rollback_to: <id>` → `prepare` with `cdk deploy --app <archived assembly>` (research R10, nothing rebuilt) → the same approval → `release` and verification. The summary prompts the human check (FR-017). The check is T054.
- [ ] T053 [P] [US4] Document "what is live" (SC-009) in quickstart: read `known-good.json` from the release store, or the latest successful GitHub deployment on `production`. Time it once and record the time.
- [ ] T054 [US4] Rollback drill (quickstart §4): time it against SC-005, confirm no rebuild in the logs, snapshot the data as in T048 (SC-007), confirm cleanup (T029) left only the keep set in ECR, then do the human check. Record the result in quickstart.

---

## Phase 8: User Story 5 — Pause releases and confirm through the hard stop (P3)

**Goal**: The owner can pause and resume without a code change, and a release during an active hard stop needs explicit confirmation.

**Independent Test**: Disable the workflow and merge; nothing runs. Set `CONTROL#HALT` in a test-only way (fixture), and prepare refuses with `hard-stop` unless `confirm_hard_stop=true` is set, which the record shows.

- [ ] T055 [P] [US5] RED: Extend `record.test.ts` and `cli.test.ts`:
  - `CONTROL#HALT` present → refused with `hard-stop`;
  - present with `confirm_hard_stop=true` → proceeds, and the record holds the confirmation (FR-021);
  - `record-human-check` writes only `confirmations.humanCheck` for an existing release ID, and rejects an unknown ID.
- [ ] T056 [US5] GREEN: Implement until T055 passes. Wire the `CONTROL#HALT` `GetItem` into `prepare`, and re-check it in `release`. Add the `record-human-check` dispatch path in `production-prepare` (`contracts/release-workflow.md`). Check: the dispatch in T047 writes the confirmation.
- [ ] T057 [US5] Pause and resume drill (quickstart, pause/resume). Run `gh workflow disable release.yml`, merge a trivial change and confirm no `release.yml` run. Then run `gh workflow enable release.yml` and dispatch `prepare-latest`.

---

## Phase 9: Polish and cross-cutting

- [ ] T058 [P] Update `AGENTS.md` with the durable rules:
  - Releases go through `release.yml`.
  - Manual deploys of Agent or Frontend must pass `--role-arn` with the bootstrap cfn-exec role, because CloudFormation reuses the stored narrow role.
  - Never trust or pass a `cdk-*` bootstrap role from a delivery role.
  - Infrastructure stays a manual deploy.
- [ ] T059 [P] Propose the P11 PATCH amendment (research R15) to the owner through `/speckit.constitution`. Apply it only if the owner approves.
- [ ] T060 Wiki ingest (the `wiki` skill):
  - a release-process page;
  - `Gotchas` rows for the bootstrap admin chain and the stored stack-role reuse;
  - a `Log` row;
  - update `Index`, run `pnpm run wiki:lint`, and get **owner approval before pushing**.
- [ ] T061 Before filing GitHub issues for deferred items, such as pinning the agent Dockerfile base image by digest (research R14), ask the owner.
- [ ] T062 Run `pnpm run validate`; all five steps must pass.

---

## Dependencies and execution order

- **Setup (T001–T003)**: no dependencies.
- **Foundational (T004–T012)** blocks every story in CI. T011 and T012 are owner steps and need T009.
- **US1 (T013–T029)** and **US2 (T030–T035)** can be developed in parallel after Foundational. The workflow tasks (T026–T029, T031 wiring, T034) touch the same file, so do them in order.
- **US3 (T036–T043)** needs T016 for classification. Drift (T038–T039) is independent.
- **Pilot (T044–T049)** needs US1, US2 and US3. T047 needs T055–T056 for `record-human-check`. Write those first or record the human check by hand in the pilot.
- **US4 (T050–T054)** needs the pilot, because the drill needs two verified releases.
- **US5 (T055–T057)**: T055–T056 can come any time after T024. T057 needs the pilot.
- **Polish (T058–T062)**: last. T060 needs owner approval to push.

## Parallel opportunities

All RED tasks marked [P] in a phase touch different test files and can be written together. For example, after Foundational:

```text
T013 record.test.ts   T015 classify.test.ts   T017 freshness.test.ts
T019 cleanup.test.ts  T021 verify.test.ts     T025 deployed smoke spec
T030 approval.test.ts T032 sanitize.test.ts   T038 drift.test.ts
```

## Implementation strategy

1. **MVP = US1 + US2.** Neither ships alone: a release path without owner-only approval and sanitized output would violate FR-014 and FR-015 on a public repo.
2. Add US3 before the pilot, because the pilot needs drift detection (FR-016) and the full fail-closed classifier.
3. Run the pilot, then enable routine approvals.
4. Add US4, then US5. The rollback drill and the pause drill close SC-005 and FR-021.
5. Every module lands RED → GREEN → REFACTOR. Workflow YAML and owner steps land with the check each names.
