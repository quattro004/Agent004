# Quickstart: Continuous Delivery to Production

**Feature**: [spec.md](./spec.md) | **Plan**: [plan.md](./plan.md)

These are owner-only steps. Every AWS step uses temporary credentials in environment variables (P11), never `~/.aws`. Nothing in this file is run by CI.

## 1. One-time setup

1. **Deploy the foundation by hand.** On the merged branch that adds `MaxHeight-Delivery` and the synthesizer switch:

   Build the frontend the way the release does, with the deployed `VITE_*` values, then diff with `-c publishSite=true`. Without that flag the stack template has no `SiteContent` resource, so the diff shows it removed.

   ```sh
   cd packages/frontend
   MAX_HEIGHT_DEPLOY=1 pnpm run build   # with the deployed VITE_* values in the environment
   cd ../infra
   npx cdk diff MaxHeight-Agent MaxHeight-Frontend MaxHeight-Delivery -c budgetAlertEmail=<owner email> -c cognitoDomainPrefix=<prefix> -c googleClientId=<client id> -c publishSite=true
   ```

   The Agent and Frontend diffs must show **only asset-reference changes**, because the new prefixes are part of every asset key and tag:
   - `MaxHeight-Agent`: the runtime's `ContainerUri` (image tag) and the `Code.S3Key` of a CDK-managed Lambda.
   - `MaxHeight-Frontend`: `SiteContent`'s `SourceObjectKeys`, and the `Code.S3Key` of a CDK-managed Lambda.

   Anything else (a changed policy, a replaced or removed resource, an altered property) means stop. Otherwise deploy those three stacks with the same contexts, including `-c publishSite=true` for `MaxHeight-Frontend`. Deploying without it would leave the site as it is (`retainOnDelete`) but removes `SiteContent` from the stack, which the first release would then see as a resource change.

   **Two things this deploy does that you should know about.** (a) The two stacks now publish assets under the dedicated key prefix `md-release/` and image tag prefix `md-release-` (security review S1), so this deploy **re-uploads** the Agent image and the site bundle under the new names; the first deploy is slower and one extra image lands in the bootstrap repository. Nothing already in the repository is changed. (b) `prepare` can write only under that prefix in the bucket.

   **Verify the bootstrap repository has immutable tags** (ECR has no IAM condition on the pushed tag, so this is the control on `prepare`'s push right; see [contracts/delivery-iam.md](./contracts/delivery-iam.md), "Residual risk (S1, ECR)"):

   ```sh
   aws ecr describe-repositories --repository-names cdk-hnb659fds-container-assets-<account>-us-west-2 --query 'repositories[0].imageTagMutability' --output text
   ```

   It must print `IMMUTABLE`. If it prints `MUTABLE`, re-bootstrap with a current CDK CLI (the 2.1149.0 template creates it immutable), or record the exception, before the pilot.

   **Confirm the AWS CLI** that the workflow runners use is 2.22.5 or later (`aws --version` is printed at the start of both jobs and the job fails if it is older). GitHub-hosted runners ship a current v2; a self-hosted runner would need an upgrade.

2. **Create the GitHub environments** (Settings → Environments):

   | Environment          | Deployment branches | Required reviewers | Prevent self-review | Secrets / variables |
   | -------------------- | ------------------- | ------------------ | ------------------- | ------------------- |
   | `production-prepare` | `main` only         | none               | —                   | secrets (masked): `PREPARE_ROLE_ARN`, `AGENT_DEPLOY_ROLE_ARN`, `FRONTEND_DEPLOY_ROLE_ARN` (the two per-stack service roles), `RELEASE_STORE`, `BUDGET_ALERT_EMAIL`, `COGNITO_DOMAIN_PREFIX`, `GOOGLE_CLIENT_ID`, `SITE_URL` |
   | `production`         | `main` only         | owner              | **off** (sole maintainer, FR-014) | secrets: `RELEASE_ROLE_ARN`, `RELEASE_STORE`, `SITE_URL` |

3. **Confirm the OIDC subject format is still the default** (`gh api /repos/quattro004/Agent004/actions/oidc/customization/sub` returns `use_default: true`). If it is not, the role trust in [contracts/delivery-iam.md](./contracts/delivery-iam.md) must change first.

4. **Keep releases off until the pilot passes.** `release.yml` is on the moment it merges, and that merge's own CI run fires it, so the gate is a repository variable instead of a workflow setting: nothing prepares unless `RELEASE_ENABLED` is exactly `true`, and it does not exist until you create it (FR-016; PR #125's review, second batch, finding 1). During the pilot, run `gh variable set RELEASE_ENABLED --body true` only while running a pilot step, and `gh variable delete RELEASE_ENABLED` afterwards. Leave it set once §2 is complete.

## 2. Supervised pilot (FR-016)

1. **Baseline inventory.** Record which commit production is running, or record it as unknown. (An unknown baseline makes the first candidate a `behavior-change` with the reason "baseline commit unknown", so approve it with a comment containing `golden-set reviewed`: tasks.md C20.) (There is no drift step: tasks.md C9. A release that updates the runtime overwrites console edits such as `MAX_OUTPUT_TOKENS=400`; the owner accepts that.)
2. **Merge a small routine change** (for example, site copy). Watch `prepare`:
   - Classification is `routine` with component `site-content`.
   - The public summary contains no account ID, ARN or email (SC-004). Search the full log for the account ID and the `arn:` pattern.
3. **Approve.** Watch the release and verification steps, then hold a short signed-in conversation and dispatch `record-human-check`.
4. **Capture fixtures.** Save the real change sets (sanitized) as classifier fixtures.
5. **Adjust permissions.** Add any IAM action the dry run proved missing, by name.
6. **Merge an agent-only change.** Measure _D_, the ECR storage growth, against the [cost model](./plan.md#cost-model). Confirm the cleanup deleted nothing outside the delete set in [research R10](./research.md#r10-retention-and-rollback); during the pilot there are no older release images to delete.

## 3. Negative tests (SC-003, SC-006)

| Attempt                                                                  | Expected                                             |
| ------------------------------------------------------------------------ | ---------------------------------------------------- |
| A fork pull request (or a PR from a branch) whose CI passes              | `release.yml` jobs skipped; no credentials requested |
| A `workflow_dispatch` from a non-`main` branch                          | Environment branch policy blocks the job             |
| On a throwaway branch, a job with `id-token: write` and **no** environment calls `sts:AssumeRoleWithWebIdentity` for each role | AWS refuses: the token's `sub` is `repo:…:ref:refs/heads/<branch>`, which matches neither trust policy. Delete the branch afterwards |
| On the same branch, a job naming `production-prepare`                   | GitHub blocks the job before it gets a token (deployment branch policy) |
| Approval by a non-owner                                                  | Not possible: the owner is the only reviewer; `release` also checks the approver |
| A candidate with a seeded IAM change, a deletion, a replacement or an unknown property | Refused as `infrastructure` or `unsafe`, with no approval prompt |
| ~~A drifted runtime setting (console edit)~~ (dropped, C9)               | Not checked; the release overwrites it               |
| Two merges in a row, then approve the older                              | Older refused as `superseded`; only the newest releases |
| `CONTROL#HALT` present                                                   | Refused as `hard-stop` until dispatched with `confirm_hard_stop` |
| A behavior change approved without `golden-set reviewed` in the comment | Refused by `release`; nothing executed               |

## 4. Rollback drill (US4, SC-005)

1. After two verified releases, dispatch `action: rollback`, `rollback_to: <first release ID>`.
2. Approve. Confirm:
   - No build step ran.
   - The live site serves the first release's entry assets and its release marker.
   - Verification passed.
   - A new rollback record exists.
3. Confirm the allowlist, the spend ledger and `CONTROL#HALT` are unchanged (SC-007).

A rollback past an infrastructure change deployed by hand is refused as `infrastructure` or `unsafe`, because it would revert that change ([research R10](./research.md#r10-retention-and-rollback)). Roll forward with a fix, or deploy by hand (§6).

## 5. Pause and resume

- **Pause**, in this order:
  1. `gh variable delete RELEASE_ENABLED` (or `gh workflow disable release.yml`).
  2. Reject every run waiting for approval: open **Actions → Release**, open each waiting run, and choose **Reject**. Do this before you approve anything else.
  3. Check that none is waiting. A run that is approved during a pause refuses at its first step, after approval and before any credentials, so this is a second barrier, not the only one.
- Pausing does not cancel a run that is already preparing. Let it finish, or cancel it in the Actions UI; either way nothing is released.
- **Resume**: `gh variable set RELEASE_ENABLED --body true` (and `gh workflow enable release.yml` if it was disabled). The next green `main` commit prepares a candidate, or dispatch `prepare-latest`.

## 6. Infrastructure changes

When a candidate is refused as `infrastructure`, deploy it by hand as today (`npx cdk deploy …` with temporary credentials). The next candidate is prepared against the new baseline.

For `MaxHeight-Agent` and `MaxHeight-Frontend` only, add `--role-arn arn:aws:iam::<account>:role/cdk-hnb659fds-cfn-exec-role-<account>-us-west-2`. Without it, CloudFormation reuses the narrow service role the last pipeline release left on the stack, and the deploy fails with access denied ([research R4](./research.md#r4-identity-github-oidc-environment-scoped-trust-no-cdk-bootstrap-roles)).
