# Contract: Classification

**Implements**: FR-007, FR-008, FR-009, FR-011 | **Code**: `packages/infra/lib/delivery/classify.ts`

## Input

- One `DescribeChangeSet` response per stack (`MaxHeight-Agent`, `MaxHeight-Frontend`), fetched with `--include-property-values` and all pages read. If a stack has no changes, CloudFormation reports a `FAILED` change set with a "didn't contain changes" status reason. That is treated as an empty change list for that stack and as nothing else; any other `FAILED` reason is `unsafe`.
- The list of repository paths changed between `deployedCommitBefore` and the candidate commit, or `unknown`.
- ~~The baseline's `drift` list and whether a baseline exists.~~ Dropped (tasks.md C9): there is no drift list; the record's `drift` stays empty.

## Output

A [Classification](../data-model.md#classification): `{ class, components[], reasons[] }`.

## Rules

Evaluate every resource change in both stacks. Each change gets a class, and the candidate takes the most severe (`unsafe` > `infrastructure` > `behavior-change` > `routine` > `no-op`).

| #   | Condition                                                                                                                                                                                                  | Class             | Component      |
| --- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ----------------- | -------------- |
| U1  | `Action` is `Remove`, `Import`, `Dynamic` or anything not `Add`/`Modify`                                                                                                                                    | unsafe            | —              |
| U2  | `Replacement` is `True` or `Conditional`                                                                                                                                                                  | unsafe            | —              |
| U3  | The change set cannot be parsed, a stack is missing, a property's before/after values are absent where a rule needs them, or there is no baseline                                                          | unsafe            | —              |
| I1  | `Action` is `Add`                                                                                                                                                                                         | infrastructure    | —              |
| R1  | `AWS::BedrockAgentCore::Runtime` `Modify`, and every changed property path is the container image URI (`AgentRuntimeArtifact.ContainerConfiguration.ContainerUri`)                                            | routine           | `agent-image`  |
| R2  | `Custom::CDKBucketDeployment` `Modify`, and every changed property is `SourceObjectKeys` or `SourceMarkers`                                                                                                 | routine           | `site-content` |
| B1  | `AWS::BedrockAgentCore::Runtime` `Modify`, every changed property is in R1 or is `EnvironmentVariables`, and every changed key is `MODEL_ID` or `MAX_OUTPUT_TOKENS`                                         | behavior-change   | `agent-image`  |
| I2  | Any other `Modify` of any resource, property or environment variable                                                                                                                                       | infrastructure    | —              |

Escalation from source paths may only raise the class, never lower it:

| #   | Condition                                                                                          | Effect                                              |
| --- | -------------------------------------------------------------------------------------------------- | --------------------------------------------------- |
| E1  | A changed path under `packages/agent/src/personality/`, or the stutter-to-SSML transform `packages/agent/src/voice/ssml.ts`, and the result so far is `routine` | `behavior-change`, reason "system prompt or persona source changed" |
| E2  | Changed paths are `unknown` (pilot) and the result so far is `routine`                            | `behavior-change`, reason "baseline commit unknown"  |
| E3  | The live stack templates are not the known-good release's (`knownGoodTemplateSha256`), and the result so far is `routine` | `behavior-change`, reason "production does not match the known-good release"; the commit range is treated as `unknown` (C40) |

Applied after classification:

- ~~A non-empty baseline `drift` list is reported as its own refusal (`drift`), not as a class (FR-010).~~ Dropped (tasks.md C9). The `drift` refusal reason is never produced.
- An empty change list for both stacks is `no-op`.

## Fail-closed guarantees (each is a unit test)

- An unrecognized resource type or property path is never `routine`.
- A change-set JSON field the rules do not read cannot downgrade a result.
- Removing either stack's response from the input yields `unsafe`, not `no-op`.
- Fixtures recorded in the pilot from real change sets (image-only, site-only, both, env change, IAM change, replacement) are checked in under `packages/infra/test/delivery/fixtures/`. They are sanitized: account IDs and ARNs are replaced before commit.

## Pilot verification

- **Property names**: R1's exact property path and R2's property names are confirmed against the first real change sets; the rules are updated by TDD if they differ.
- **R1 assumption**: R1 assumes an image change updates the runtime in place. If CloudFormation reports a replacement, R1 never matches and the release is refused as `unsafe`, so the pilot cannot proceed until this contract is revised. That is the intended fail-closed outcome.
