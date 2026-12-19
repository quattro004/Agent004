# Quickstart: Continuous Delivery to Production

**Feature**: [spec.md](./spec.md) | **Plan**: [plan.md](./plan.md)

These are owner-only steps. Every AWS step uses temporary credentials in environment variables (P11), never `~/.aws`. Nothing in this file is run by CI.

## 1. One-time setup

1. **Deploy the foundation by hand.** On the merged branch that adds `MaxHeight-Delivery` and the synthesizer switch:

   ```sh
   cd packages/infra
   npx cdk diff MaxHeight-Agent MaxHeight-Frontend MaxHeight-Delivery -c budgetAlertEmail=<owner email> -c cognitoDomainPrefix=<prefix> -c googleClientId=<client id>
   ```

   The Agent and Frontend diffs must show **no resource changes**; only the synthesizer's parameters and rules may differ. If any resource changes, stop. Otherwise deploy those three stacks with the same contexts.

2. **Create the GitHub environments** (Settings → Environments):

   | Environment          | Deployment branches | Required reviewers | Prevent self-review | Secrets / variables |
   | -------------------- | ------------------- | ------------------ | ------------------- | ------------------- |
   | `production-prepare` | `main` only         | none               | —                   | prepare role ARN, release store name, `budgetAlertEmail`, `cognitoDomainPrefix`, `googleClientId` (all **secrets**, so they are masked) |
   | `production`         | `main` only         | owner              | **off** (sole maintainer, FR-014) | release role ARN, release store name, site URL (secrets) |

3. **Confirm the OIDC subject format is still the default** (`gh api /repos/quattro004/Agent004/actions/oidc/customization/sub` returns `use_default: true`). If it is not, the role trust in [contracts/delivery-iam.md](./contracts/delivery-iam.md) must change first.

4. **Keep `release.yml` disabled until the pilot passes** (`gh workflow disable release.yml` as soon as it merges). This is the FR-016 gate: nothing prepares on merge until the owner chooses to. During the pilot, enable it only while running a pilot step, and disable it again afterwards. Leave it enabled once §2 is complete.

## 2. Supervised pilot (FR-016)

1. **Baseline inventory.** Record which commit production is running, or record it as unknown. Resolve drift first: revert the console `MAX_OUTPUT_TOKENS=400` per `docs/tdd-plans/2026-12-06-bedrock-testing.md` row 5.4a, or change the code through a reviewed PR.
2. **Merge a small routine change** (for example, site copy). Watch `prepare`:
   - Classification is `routine` with component `site-content`.
   - The public summary contains no account ID, ARN or email (SC-004). Search the full log for the account ID and the `arn:` pattern.
3. **Approve.** Watch the release and verification steps, then hold a short signed-in conversation and dispatch `record-human-check`.
4. **Capture fixtures.** Save the real change sets (sanitized) as classifier fixtures.
5. **Adjust permissions.** Add any IAM action the dry run proved missing, by name.
6. **Merge an agent-only change.** Measure _D_, the ECR storage growth, against the [cost model](./plan.md#cost-model). Confirm the cleanup deleted nothing outside the delete set in [research R10](./research.md#r10-retention-and-rollback); during the pilot there are no older recorded images to delete.

## 3. Negative tests (SC-003, SC-006)

| Attempt                                                                  | Expected                                             |
| ------------------------------------------------------------------------ | ---------------------------------------------------- |
| A fork pull request (or a PR from a branch) whose CI passes              | `release.yml` jobs skipped; no credentials requested |
| A `workflow_dispatch` from a non-`main` branch                          | Environment branch policy blocks the job             |
| On a throwaway branch, a job with `id-token: write` and **no** environment calls `sts:AssumeRoleWithWebIdentity` for each role | AWS refuses: the token's `sub` is `repo:…:ref:refs/heads/<branch>`, which matches neither trust policy. Delete the branch afterwards |
| On the same branch, a job naming `production-prepare`                   | GitHub blocks the job before it gets a token (deployment branch policy) |
| Approval by a non-owner                                                  | Not possible: the owner is the only reviewer; `release` also checks the approver |
| A candidate with a seeded IAM change, a deletion, a replacement or an unknown property | Refused as `infrastructure` or `unsafe`, with no approval prompt |
| A drifted runtime setting (console edit)                                 | Refused as `drift`, naming the key                   |
| Two merges in a row, then approve the older                              | Older refused as `superseded`; only the newest releases |
| `CONTROL#HALT` present                                                   | Refused as `hard-stop` until dispatched with `confirm_hard_stop` |
| A behavior change approved without `golden-set reviewed` in the comment | Refused by `release`; nothing executed               |

## 4. Rollback drill (US4, SC-005)

1. After two verified releases, dispatch `action: rollback`, `rollback_to: <first release ID>`.
2. Approve. Confirm:
   - No build step ran.
   - The live site serves the first release's entry assets.
   - Verification passed.
   - A new rollback record exists.
3. Confirm the allowlist, the spend ledger and `CONTROL#HALT` are unchanged (SC-007).

A rollback past an infrastructure change deployed by hand is refused as `infrastructure` or `unsafe`, because it would revert that change ([research R10](./research.md#r10-retention-and-rollback)). Roll forward with a fix, or deploy by hand (§6).

## 5. Pause and resume

- **Pause**: `gh workflow disable release.yml`. Reject any run already waiting for approval.
- **Resume**: `gh workflow enable release.yml`. The next green `main` commit prepares a candidate, or dispatch `prepare-latest`.

## 6. Infrastructure changes

When a candidate is refused as `infrastructure`, deploy it by hand as today (`npx cdk deploy …` with temporary credentials). The next candidate is prepared against the new baseline.

For `MaxHeight-Agent` and `MaxHeight-Frontend` only, add `--role-arn arn:aws:iam::<account>:role/cdk-hnb659fds-cfn-exec-role-<account>-us-west-2`. Without it, CloudFormation reuses the narrow service role the last pipeline release left on the stack, and the deploy fails with access denied ([research R4](./research.md#r4-identity-github-oidc-environment-scoped-trust-no-cdk-bootstrap-roles)).
