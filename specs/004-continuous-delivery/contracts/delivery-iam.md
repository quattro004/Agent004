# Contract: Delivery IAM

**Implements**: FR-012, FR-013, FR-014, FR-020 | **Code**: `packages/infra/lib/delivery-stack.ts` | **Tests**: `packages/infra/test/delivery-stack.test.ts`

`MaxHeight-Delivery` is deployed only by the owner, with temporary credentials (P11). No role it creates can modify `MaxHeight-Delivery`, its own trust or policies, or any other IAM entity.

## OIDC provider

`token.actions.githubusercontent.com`, audience `sts.amazonaws.com`. If the account already has the provider, it is imported, not duplicated.

## Roles assumed by GitHub

| Role      | Trust: `sub` StringEquals                                          | Used by jobs                                   |
| --------- | ------------------------------------------------------------------ | ---------------------------------------------- |
| `prepare` | `repo:quattro004/Agent004:environment:production-prepare`          | `prepare` (forward and rollback), `record-human-check` |
| `release` | `repo:quattro004/Agent004:environment:production`                  | `release` (including its verification steps)    |

Both roles also require `aud` = `sts.amazonaws.com` and `ref` = `refs/heads/main`. The environment subject does not carry the branch, so the `ref` condition is what stops a job on another branch from assuming a role if an environment's branch policy is loosened. Each has a maximum session of 1 hour and a permissions boundary that denies all of `iam:*` except `iam:PassRole`, plus `organizations:*`, `account:*` and `sts:AssumeRole`. The boundary is not a substitute for the policies below; it backs them up.

## `prepare` permissions

All statements are Region-scoped to `us-west-2` (`aws:RequestedRegion`) unless the action is global.

| Purpose                                    | Actions                                                                                         | Resource / condition                                                                                               |
| ------------------------------------------ | ----------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------ |
| Read stacks and outputs (baseline, `VITE_*`) | `cloudformation:DescribeStacks`, `GetTemplate`, `DescribeChangeSet`, `ListChangeSets`, `DescribeStackEvents` | The Agent, Frontend, Cognito and Data stack ARNs |
| Stage change sets                          | `cloudformation:CreateChangeSet`                                                                | Agent and Frontend stack ARNs; `cloudformation:RoleArn` StringEquals that stack's service role; `cloudformation:ChangeSetName` StringLike `md-release-*` |
| Clean up own change sets                   | `cloudformation:DeleteChangeSet`                                                                | Same stacks; `cloudformation:ChangeSetName` StringLike `md-release-*` |
| Pass the narrow service roles              | `iam:PassRole`                                                                                  | The two service-role ARNs only (exact patterns and the accepted exception: see "Accepted exception" below); `iam:PassedToService` = `cloudformation.amazonaws.com` |
| Publish assets (image)                     | `ecr:GetAuthorizationToken` (`*`, required by the API); `ecr:BatchCheckLayerAvailability`, `InitiateLayerUpload`, `UploadLayerPart`, `CompleteLayerUpload`, `PutImage`, `BatchGetImage`, `DescribeImages`, `DescribeRepositories` (the asset publisher resolves the repository URI before a push) | The bootstrap container-assets repository ARN. **No tag condition is possible: see "Residual risk (S1)" below.** |
| Publish assets (site bundle)               | `s3:PutObject`, `s3:GetObject`, `s3:GetObjectVersion` (reads the bundle by the version it records) | `<bootstrap file-assets bucket>/md-release/*` only (S1) |
| Publish assets (existence check)           | `s3:ListBucket`, `s3:GetBucketLocation`                                                         | The bootstrap file-assets bucket (a bucket-level action cannot be scoped to a key prefix without breaking the CDK publisher's "does it exist" check, which would see 403 instead of 404; it exposes key names only) |
| Drift and hard-stop reads                  | `bedrock-agentcore:GetAgentRuntime`                                                              | The runtime ARN |
| CDK bootstrap version check                | `ssm:GetParameter`                                                                               | `/cdk-bootstrap/hnb659fds/version` only |
| Drift and hard-stop reads                  | `dynamodb:GetItem`                                                                               | Control table; `dynamodb:LeadingKeys` = `CONTROL#HALT` |
| Release store (write)                      | `s3:PutObject`                                                                                   | `candidates/*` and `pointers/latest-candidate.json` only (S2; PR #125 review, finding 6). **Never `releases/*` or `pointers/known-good.json`.** |
| Release store (read)                       | `s3:GetObject`, `s3:ListBucket`                                                                  | Release store bucket |

## `release` permissions

All statements are Region-scoped to `us-west-2` (`aws:RequestedRegion`) unless the action is global.

| Purpose                     | Actions                                                                       | Resource / condition                                                                |
| --------------------------- | ----------------------------------------------------------------------------- | ----------------------------------------------------------------------------------- |
| Execute staged change sets  | `cloudformation:ExecuteChangeSet`                                              | Agent and Frontend stack ARNs; `cloudformation:ChangeSetName` StringLike `md-release-*` **or** `arn:aws:cloudformation:us-west-2:<acct>:changeSet/md-release-*/*`. `release` executes by change set ARN, and which of the two forms IAM evaluates for that call is confirmed in the pilot (tasks.md T049). |
| Observe                     | `cloudformation:DescribeStacks`, `GetTemplate`, `DescribeChangeSet`, `DescribeStackEvents` | Agent and Frontend stack ARNs                                                      |
| Re-hash the site archive    | `s3:GetObject`                                                                  | The bootstrap assets bucket under `md-release/*` only (S1). Read-only: `release` can write nothing there. |
| Re-check and verify         | `bedrock-agentcore:GetAgentRuntime`, `dynamodb:GetItem` (as above)             | As above                                                                            |
| Release store (write)       | `s3:PutObject`                                                                  | `releases/*` and `pointers/known-good.json` only (S2). It is the only role that can move the known-good pointer. |
| Release store (read)        | `s3:GetObject`, `s3:ListBucket`                                                 | Release store bucket                                                                |
| ECR cleanup (research R10)  | `ecr:DescribeImages`, `ecr:BatchDeleteImage`                                    | The bootstrap container-assets repository ARN only                                  |

`release` has no `CreateChangeSet` and no `iam:PassRole`. It can only execute what `prepare` staged under a narrow service role ([research R4](../research.md#r4-identity-github-oidc-environment-scoped-trust-no-cdk-bootstrap-roles)).

## Release asset prefix (S1)

`prepare` has no reviewer, and it writes into the bootstrap assets bucket and repository that every stack shares. So the two released stacks (`MaxHeight-Agent`, `MaxHeight-Frontend`) use a `CliCredentialsStackSynthesizer` with `bucketPrefix: 'md-release/'` and `dockerTagPrefix: 'md-release-'`, and `prepare` may write only under that key prefix. A compromised `prepare` therefore cannot overwrite an asset that another stack's owner-run deploy uses.

`ecr:PutImage` and the layer-upload actions have no documented condition key for the image tag (the Service Authorization Reference for Amazon ECR lists only `aws:RequestTag`, `aws:ResourceTag`, `aws:TagKeys`, `ecr:AccountSetting` and `ecr:ResourceTag/${TagKey}`, none of which constrain the tag being pushed). A condition on one would be invented, so none is used.

### Residual risk (S1, ECR)

`prepare` can push any image to the whole bootstrap repository, not only to `md-release-*` tags. Mitigation is outside IAM:

- The bootstrap template (CDK CLI 2.1149.0) creates the repository with `ImageTagMutability: IMMUTABLE`, so an existing tag cannot be overwritten. The owner must verify this once: `aws ecr describe-repositories --repository-names cdk-hnb659fds-container-assets-<account>-us-west-2 --query 'repositories[0].imageTagMutability'` must print `IMMUTABLE` (quickstart step 1). If it prints `MUTABLE`, re-bootstrap with a current CLI before the pilot.
- A new tag can still be added, and so can a tag pre-created with a different image: cdk skips both the build and the push when the tag exists, so the digest `prepare` records would be the attacker's and `release`'s later check of the live image against that record would be circular (PR #125 review, fourth batch, finding 1). `prepare` therefore runs `check-image-provenance` before it records the digest. An image this run built (the local `cdkasset-<hash>` image exists) must match the registry's manifest or config digest. An image that already existed must equal the known-good record's image digest or the image the runtime runs now; neither is writable by `prepare`. A rerun whose unreleased candidate image is neither fails closed: change the source, or the owner deletes that tag. **Accepted: a compromised `prepare` job that is running can still misreport what it read**; this closes the stolen-credential pre-creation case only.
- **Accepted: the same role can make an image deletable.** `PutImage` also lets `prepare` add an `md-release-*` tag to an unrelated untagged image, which cleanup then treats as ours (PR #125 review, third batch, finding 5). Tags are immutable, so it cannot change an existing tag, and cleanup still keeps the deployed, live and known-good digests. Closing it (delete only digests a release-role-written record names) would stop reclaiming an image staged by a run that failed before release, so it is deferred (tasks.md T066).
- Cleanup deletes only images whose every tag starts with `md-release-`, found by listing the repository (`ecr:DescribeImages`, already granted) and not in the keep set. A record names an image to keep, never one to delete, because the prepare role writes the candidate records.

## Accepted exception to property 2 (R5)

Property 2 asks for explicit role ARNs. The agent runtime and its execution role get CDK-generated physical names, so an exact ARN cannot be written without a cross-stack reference (which would couple `MaxHeight-Delivery` to `MaxHeight-Agent` and block replacing either) or a fixed name (which would replace an existing production role). The narrowest patterns CDK's naming allows are used, and a test pins them exactly, so any widening fails the build:

- Runtime: `runtime/MaxHeightAgent-??????????` (the 10-character suffix AgentCore appends to the runtime name).
- Execution role: `role/MaxHeight-Agent-ExecutionRole605A040B-*` (the stack's logical ID plus CloudFormation's random suffix). `app.test.ts` pins that logical ID, so a rename of the construct fails there rather than silently breaking `PassRole`.

Neither pattern has a bare `*` as a whole resource. Re-check both against the real deployed names in the pilot (tasks.md T049).

## CloudFormation service roles

Trusted by `cloudformation.amazonaws.com` with `aws:SourceAccount` = this account. Neither role is assumable by GitHub.

| Role               | Permissions (exact list confirmed in the pilot; never wildcarded to pass)                                                                                                                               |
| ------------------ | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `agent-deploy`     | `bedrock-agentcore:UpdateAgentRuntime`, `GetAgentRuntime` on the runtime ARN (plus its endpoints if CloudFormation touches them); `iam:PassRole` on the runtime execution role with `iam:PassedToService` = `bedrock-agentcore.amazonaws.com`; ECR read on the bootstrap repository if AgentCore validates the image with the caller's rights |
| `frontend-deploy`  | `lambda:InvokeFunction` on the `BucketDeployment` handler function                                                                                                                                       |

## Required properties (stack tests)

1. Each role's trust names exactly one environment subject, the `aud` condition, the `ref` condition for `refs/heads/main`, and no wildcard in `sub`.
2. No policy in the stack grants `iam:` actions other than `iam:PassRole`, and every `PassRole` names explicit role ARNs (the two CDK-generated runtime ARNs are the accepted pattern exception above, pinned exactly by a test; no `PassRole` resource is a bare `*`).
3. No statement grants `sts:AssumeRole` on any `cdk-*` bootstrap role, and no role can pass the bootstrap `cfn-exec-role`.
4. `CreateChangeSet` always carries the `cloudformation:RoleArn` condition, and `ExecuteChangeSet` always carries the `ChangeSetName` condition (the `md-release-*` name pattern, plus its change-set ARN form for `release`).
5. Nothing grants write access to the control table, Cognito, AgentCore Memory, Budgets or the runtime role's policies (FR-020).
6. `ecr:BatchDeleteImage` is granted only to `release`, only on the bootstrap container-assets repository. No other delete action on any artifact store exists.
7. The release store blocks public access, enforces TLS and has versioning enabled.
8. Every statement in the `prepare`, `release` and service-role policies carries `aws:RequestedRegion` = `us-west-2`, except statements whose actions are global. `ecr:GetAuthorizationToken` is the only statement with a `*` resource (constitution P11, quality gate 7).
9. `prepare` can write the bootstrap bucket only under `md-release/`, and the release store only under `candidates/*` and `pointers/latest-candidate.json`. Only `release` can write `releases/*` (the approved records and their archived assembly) and `pointers/known-good.json`, and `release` can read the bootstrap bucket only under `md-release/` and cannot write it. The `release` role has no `CreateChangeSet` and no `iam:PassRole`, and neither role has a wildcard `sts:` action.

These are behavioral security properties of a file we author. A wrong grant is a human mistake the build would not catch, so these are proper tests, not guard tests.
