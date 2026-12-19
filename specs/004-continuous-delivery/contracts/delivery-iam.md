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

Both roles also require `aud` = `sts.amazonaws.com`. Each has a maximum session of 1 hour and a permissions boundary that denies all of `iam:*` except `iam:PassRole`, plus `organizations:*`, `account:*` and `sts:AssumeRole`. The boundary is not a substitute for the policies below; it backs them up.

## `prepare` permissions

All statements are Region-scoped to `us-west-2` (`aws:RequestedRegion`) unless the action is global.

| Purpose                                    | Actions                                                                                         | Resource / condition                                                                                               |
| ------------------------------------------ | ----------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------ |
| Read stacks and outputs (baseline, `VITE_*`) | `cloudformation:DescribeStacks`, `GetTemplate`, `DescribeChangeSet`, `ListChangeSets`, `DescribeStackEvents` | The Agent, Frontend, Cognito and Data stack ARNs |
| Stage change sets                          | `cloudformation:CreateChangeSet`                                                                | Agent and Frontend stack ARNs; `cloudformation:RoleArn` StringEquals that stack's service role; `cloudformation:ChangeSetName` StringLike `md-release-*` |
| Clean up own change sets                   | `cloudformation:DeleteChangeSet`                                                                | Same stacks; `cloudformation:ChangeSetName` StringLike `md-release-*` |
| Pass the narrow service roles              | `iam:PassRole`                                                                                  | The two service-role ARNs only; `iam:PassedToService` = `cloudformation.amazonaws.com`                            |
| Publish assets                             | `ecr:GetAuthorizationToken` (`*`, required by the API); `ecr:BatchCheckLayerAvailability`, `InitiateLayerUpload`, `UploadLayerPart`, `CompleteLayerUpload`, `PutImage`, `BatchGetImage`, `DescribeImages` | The bootstrap container-assets repository ARN |
| Publish assets                             | `s3:PutObject`, `s3:GetObject`, `s3:ListBucket`, `s3:GetBucketLocation`                         | The bootstrap file-assets bucket |
| Drift and hard-stop reads                  | `bedrock-agentcore:GetAgentRuntime`                                                              | The runtime ARN |
| CDK bootstrap version check                | `ssm:GetParameter`                                                                               | `/cdk-bootstrap/hnb659fds/version` only |
| Drift and hard-stop reads                  | `dynamodb:GetItem`                                                                               | Control table; `dynamodb:LeadingKeys` = `CONTROL#HALT` |
| Release store                              | `s3:GetObject`, `s3:PutObject`, `s3:ListBucket`                                                  | Release store bucket |

## `release` permissions

All statements are Region-scoped to `us-west-2` (`aws:RequestedRegion`) unless the action is global.

| Purpose                     | Actions                                                                       | Resource / condition                                                                |
| --------------------------- | ----------------------------------------------------------------------------- | ----------------------------------------------------------------------------------- |
| Execute staged change sets  | `cloudformation:ExecuteChangeSet`                                              | Agent and Frontend stack ARNs; `cloudformation:ChangeSetName` StringLike `md-release-*` |
| Observe                     | `cloudformation:DescribeStacks`, `GetTemplate`, `DescribeChangeSet`, `DescribeStackEvents` | Agent and Frontend stack ARNs                                                      |
| Re-check and verify         | `bedrock-agentcore:GetAgentRuntime`, `dynamodb:GetItem` (as above)             | As above                                                                            |
| Release store               | `s3:GetObject`, `s3:PutObject`, `s3:ListBucket`                                 | Release store bucket                                                                |
| ECR cleanup (research R10)  | `ecr:DescribeImages`, `ecr:BatchDeleteImage`                                    | The bootstrap container-assets repository ARN only                                  |

`release` has no `CreateChangeSet` and no `iam:PassRole`. It can only execute what `prepare` staged under a narrow service role ([research R4](../research.md#r4-identity-github-oidc-environment-scoped-trust-no-cdk-bootstrap-roles)).

## CloudFormation service roles

Trusted by `cloudformation.amazonaws.com` with `aws:SourceAccount` = this account. Neither role is assumable by GitHub.

| Role               | Permissions (exact list confirmed in the pilot; never wildcarded to pass)                                                                                                                               |
| ------------------ | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `agent-deploy`     | `bedrock-agentcore:UpdateAgentRuntime`, `GetAgentRuntime` on the runtime ARN (plus its endpoints if CloudFormation touches them); `iam:PassRole` on the runtime execution role with `iam:PassedToService` = `bedrock-agentcore.amazonaws.com`; ECR read on the bootstrap repository if AgentCore validates the image with the caller's rights |
| `frontend-deploy`  | `lambda:InvokeFunction` on the `BucketDeployment` handler function                                                                                                                                       |

## Required properties (stack tests)

1. Each role's trust names exactly one environment subject, the `aud` condition, and no wildcard in `sub`.
2. No policy in the stack grants `iam:` actions other than `iam:PassRole`, and every `PassRole` names explicit role ARNs.
3. No statement grants `sts:AssumeRole` on any `cdk-*` bootstrap role, and no role can pass the bootstrap `cfn-exec-role`.
4. `CreateChangeSet` always carries the `cloudformation:RoleArn` condition, and `ExecuteChangeSet` always carries the `ChangeSetName` condition.
5. Nothing grants write access to the control table, Cognito, AgentCore Memory, Budgets or the runtime role's policies (FR-020).
6. `ecr:BatchDeleteImage` is granted only to `release`, only on the bootstrap container-assets repository. No other delete action on any artifact store exists.
7. The release store blocks public access, enforces TLS and has versioning enabled.
8. Every statement in the `prepare`, `release` and service-role policies carries `aws:RequestedRegion` = `us-west-2`, except statements whose actions are global. `ecr:GetAuthorizationToken` is the only statement with a `*` resource (constitution P11, quality gate 7).

These are behavioral security properties of a file we author. A wrong grant is a human mistake the build would not catch, so these are proper tests, not guard tests.
