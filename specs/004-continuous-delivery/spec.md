# Feature Specification: Continuous Delivery to Production

**Feature Branch**: `004-continuous-delivery`

**Created**: 2026-12-18

**Status**: Draft

**Input**: User description: "Spec out continuous delivery from GitHub to AWS. It probably shouldn't just deploy to AWS on merge to main — should it be on demand? What are most people doing with public repos? We only have one AWS account and it is production; creating another account is out of scope."

## Context

Today nothing carries a merged change to the deployed site. The owner deploys by hand from a laptop with temporary credentials, so production drifts from `main` (merged dependency patches are not live until someone remembers to deploy) and the deployed revision is not recorded anywhere.

`docs/continuous-delivery-plan.md` (2026-12-13) is the research input to this spec. It assumed the AWS environment was a **beta** and recommended automatic deployment on merge. That premise is wrong: the only AWS account **is production**, used by real friends-and-family users, and there is no pre-production environment in which a bad release can fail harmlessly. This spec re-decides the trigger model on that basis. Where the plan and this spec disagree, this spec wins.

### How public repositories typically deliver, and why it matters here

Three patterns dominate; the research is summarized so the decision in FR-001 is made, not inherited.

| Pattern                                                                                                                  | Who uses it                                                                       | Fit for a solo-maintained, production-only public repo                                                                                                                   |
| ------------------------------------------------------------------------------------------------------------------------ | --------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| **Continuous deployment** — every merge to `main` goes live automatically                                                | Teams with a staging environment, strong automated tests, and someone on call     | Poor. No staging, no automated proof of the character's behavior, and every merged dependency bump would reach users unseen.                                            |
| **Continuous delivery with an approval gate** — every merge is built and prepared automatically, then waits for a person | The common default for production environments on GitHub Actions                  | Good. The owner sees exactly what will change, approves when convenient, and can batch several merges into one release. Required-reviewer gates are free for public repos. |
| **On-demand / tag-driven** — a person dispatches a release or pushes a release tag                                       | Open-source libraries and apps that publish versioned releases                    | Workable, but nothing is prepared until asked, so the owner learns what a release contains only after starting it.                                                       |

The chosen model (confirmed 2026-12-18), **"prepare on merge, release on approval"**, is the second row: it is on-demand in every way that matters (nothing reaches production without the owner's click), while still doing the build and change preview automatically.

## Clarifications

### Session 2026-12-18

- Q: Trigger model — release automatically on merge, on approval, or only on manual dispatch? → A: Prepare on merge, release on owner approval, for every classification (FR-001).
- Q: Should the pipeline also release infrastructure changes? → A: No. It releases the agent image and site content only; infrastructure is refused and deployed by hand. The owner expects few infrastructure changes (FR-008).
- Q: Should each release include an automated signed-in conversation? → A: No. Automated checks stay free of spend; the owner holds a signed-in conversation for the pilot, behavior changes and rollbacks (FR-017).
- Q: Proposed numbers? → A: Confirmed: 5 retained releases, 15-minute verification window, ≤ $0.50/month, 30-minute release and rollback targets.
- Q: Should releases create git tags or GitHub Releases? → A: No. Max Height is a continuously delivered website, not a versioned distributable; GitHub deployment records plus the private release record (FR-018) identify each release by commit and artifact fingerprints. This also keeps the delivery job from needing repository write access.
- Q: Should old release images be cleaned up, and would retaining fewer than 5 save money? → A: Clean up from the start. Without cleanup, image storage grows with every release and could exceed SC-008 within a year. With cleanup, retaining 3 instead of 5 saves at most about $0.03/month, so retention stays at 5. Cleanup deletes only images the pipeline itself published, meaning every tag starts with `md-release-`; a release record can protect an image but never makes one deletable (plan.md § Cost model, research R10).
- Q: A run waiting for approval probably blocks newer merges from preparing. How should a newer merge supersede a pending candidate? → A: At release time, a forward candidate is refused as superseded unless its commit is still the `main` head. This holds regardless of GitHub's queue behavior and costs at most one wasted approval. Rollbacks are exempt (US1 scenario 5, research R3).

## User Scenarios & Testing _(mandatory)_

### User Story 1 - Release a merged change with one approval (Priority: P1)

After a pull request merges to `main` and both required checks (`CI` and `Audit`) pass on the merged commit, the system automatically prepares a release candidate: it builds the deployable artifacts once, works out exactly what would change in production, and asks the owner for approval. The owner reads a short summary — which components change, from which deployed revision to which commit — and approves. The system applies the change, verifies the live site, records the release, and notifies the owner of the outcome.

**Why this priority**: This is the feature. Without it, merged fixes (including security patches) do not reach users until someone deploys by hand.

**Independent Test**: Merge a change that only alters frontend copy. Confirm a release candidate appears awaiting approval, production is unchanged until approval, and after approval the live site serves the new copy and the release is recorded against that commit.

**Acceptance Scenarios**:

1. **Given** a merged commit whose `CI` and `Audit` both passed, **When** preparation finishes, **Then** a release candidate awaits owner approval showing the changed components and the deployed-to-candidate revision range, and production is unchanged.
2. **Given** a release candidate awaiting approval, **When** the owner approves, **Then** the prepared change is applied exactly as previewed, the live site is verified, and the release is recorded as the new known-good release.
3. **Given** a merged commit where `CI` or `Audit` failed, **When** the run completes, **Then** no release candidate is prepared and production is untouched.
4. **Given** a merged commit that changes nothing deployable (for example only CI configuration or documentation), **When** preparation finishes, **Then** it records a no-op and asks for no approval.
5. **Given** a candidate is awaiting approval, **When** a newer commit is merged, **Then** the older candidate can no longer be released: approving it refuses it as superseded, and the newer commit is prepared next.

---

### User Story 2 - Nobody else can release, and nothing sensitive leaks (Priority: P1)

The repository is public. Anyone can open a pull request, fork it, read workflow logs and download workflow artifacts. Only the owner, acting on a commit already on `main`, can cause anything to change in production, and the public can learn nothing from the delivery process that they could not learn from the source code.

**Why this priority**: The delivery identity is the most powerful credential the repository will ever hold. Shipping US1 without this would hand production to anyone who finds a gap.

**Independent Test**: From a fork pull request, a non-`main` branch and a manually dispatched run on a non-`main` ref, attempt to obtain production access; each attempt is refused by AWS, not merely skipped by the workflow. Then audit the public logs and artifacts of a real release for account identifiers, resource identifiers, email addresses and configuration values.

**Acceptance Scenarios**:

1. **Given** a pull request from a fork or from a branch in the repository, **When** its checks run, **Then** they run with no production credentials and cannot request any.
2. **Given** a run on any ref other than `main`, **When** it attempts to assume a delivery identity, **Then** AWS refuses it.
3. **Given** any completed release, **When** its public logs and artifacts are inspected, **Then** they contain no AWS account ID, resource ARN, email address, client secret or unsanitized change preview.
4. **Given** a person other than the owner, **When** they try to approve a release, **Then** the approval is refused.

---

### User Story 3 - Unsafe or unexpected changes stop before production (Priority: P2)

Some changes must never go out through the routine one-click path: anything that touches identity and access, user data, spend controls, model or prompt behavior, or that deletes or replaces a resource. Production may also have drifted from the code (settings edited in the console). The system detects these cases during preparation and refuses the routine release, telling the owner why and what path to take instead.

**Why this priority**: With no staging environment, preparation is the only place a dangerous change can be caught before users see it.

**Independent Test**: Prepare candidates that (a) change an IAM permission, (b) replace a data resource, (c) change the model or output-token setting, and (d) target a production environment whose runtime settings differ from the code. Each is refused from the routine path with a specific reason.

**Acceptance Scenarios**:

1. **Given** a candidate whose change preview includes a deletion or replacement of any resource, **When** it is classified, **Then** the routine release is refused and the owner is told which resource and why.
2. **Given** a candidate that changes access permissions, sign-in, the spend controls, data stores or memory, **When** it is classified, **Then** it is handled per FR-008 rather than as a routine release.
3. **Given** a candidate that changes the model, the system prompt or the output-token cap, **When** it is classified, **Then** the approval request states that this is a behavior change that the automated checks cannot see, and links the owner's golden-set evidence requirement.
4. ~~**Given** production runtime settings differ from what the code declares, **When** a candidate is prepared, **Then** the drift is reported by name and the release is refused until the owner reconciles it (in code or in the console).~~ _Dropped by owner decision 2026-12-18 (tasks.md C9): console edits are expected to be overwritten by a release, so there is no drift check._
5. **Given** a candidate whose change cannot be classified, **When** it is classified, **Then** it is refused (fail closed), never treated as routine.

---

### User Story 4 - See what is live and roll back on demand (Priority: P2)

The owner can always answer "what commit is running in production, and when did it go live?", and can return production to a previous known-good release without rebuilding it.

**Why this priority**: Without a staging environment, recovery speed is the main safety net once something bad does reach users.

**Independent Test**: After two successful releases, request a rollback to the first. Confirm the retained artifacts are redeployed unchanged, the live site serves the earlier version, verification passes, and the rollback is recorded as its own release.

**Acceptance Scenarios**:

1. **Given** at least one recorded release, **When** the owner asks what is live, **Then** the release record names the commit, artifacts, approval and time.
2. **Given** a retained previous release, **When** the owner requests and approves a rollback to it, **Then** its original artifacts are redeployed without rebuilding and verified the same way as a forward release.
3. **Given** a requested rollback target whose artifacts are no longer retained, **When** the rollback is requested, **Then** it fails explicitly rather than silently rebuilding from source.
4. **Given** any rollback, **When** it completes, **Then** user data, the allowlist, the spend ledger, the halt flag and the hard-stop state are unchanged.

---

### User Story 5 - Pause all releases (Priority: P3)

The owner can stop the delivery process from releasing anything — during an event when friends are using Max Height, while investigating an incident, or while the spend hard stop is active — and resume it later, without editing code.

**Why this priority**: Useful operational control, but the approval gate in US1 already prevents unattended releases, so this is a convenience rather than a safeguard.

**Independent Test**: Pause releases, merge a deployable change, and confirm no approval request is raised (or approval is refused) until releases are resumed.

**Acceptance Scenarios**:

1. **Given** releases are paused, **When** a deployable change is merged, **Then** a candidate may be prepared but cannot be released until releases are resumed.
2. **Given** the spend hard stop is active, **When** a release is requested, **Then** the owner is warned and must explicitly confirm before it proceeds.

### Edge Cases

- **Console drift silently reverted.** `MAX_OUTPUT_TOKENS` was raised from the coded `250` to `400` in the console on 2026-12-06 (#112). A deploy that changes nothing in the runtime's template leaves such edits alone, but a release that _does_ update the runtime (for example a new agent image) is expected to reapply every coded setting, silently undoing the console edit. This is unverified. **Owner decision 2026-12-18 (tasks.md C9): this is accepted.** There is no drift refusal, and a release that updates the runtime may overwrite console edits; the owner makes lasting settings changes in code.
- **Unknown starting point.** No record says which commit is in production today. The first release has no trustworthy baseline and must be handled as a supervised pilot (FR-016).
- **A live conversation during a release.** The browser always talks to the runtime's default endpoint, so a release changes the backend under active sessions. A user mid-conversation may see a dropped turn or the signal-lost state.
- **Stale browser tabs.** Publishing a new frontend removes files that an already-open tab may request later. The tab breaks until refreshed.
- **Frontend and backend are not released atomically.** For a window during every release, the old frontend talks to the new backend (or the reverse); a breaking change between them is not routine.
- **An advisory is published between merge and approval.** The approval may come days later; a commit that passed `Audit` at merge time may no longer pass.
- **A run is cancelled mid-release.** Cancelling the workflow does not undo cloud changes already started; the next release must start from the real production state, not the last recorded one.
- **Two merges in quick succession.** Releases must never run concurrently, and an older candidate must never overwrite a newer release.
- **Partial failure.** One component updates and the next fails. The release is a failure as a whole, even though part of it is live.
- **The spend hard stop is active.** Releasing does not lift the hard stop, and nothing in a release may reattach a policy the hard stop removed or clear the halt flag.
- **A merged Dependabot update** reaches production exactly like a human change; the approval is the last human look at it.
- **Approval never comes.** A pending candidate expires (GitHub fails a job left unapproved for 30 days) or is superseded; neither is a failure that needs attention.
- **AWS or GitHub outage mid-release.** Treated as a failed release; no automatic retry of a partially applied change.

## Requirements _(mandatory)_

### Functional Requirements

**Trigger and approval**

- **FR-001**: The system MUST prepare a release candidate automatically for every commit on `main` whose `CI` and `Audit` checks both pass, and MUST NOT change production until the owner approves that specific candidate. No change of any classification is released without approval.
- **FR-002**: Preparation MUST NOT modify running production resources. It may publish artifacts and stage the change, but applying it is a separate, approved step.
- **FR-003**: The approval request MUST show, without exposing sensitive identifiers publicly: the candidate commit, the currently deployed commit, the commits between them, the components that would change, and the classification from FR-007.
- **FR-004**: An approval MUST apply only to the exact candidate it was shown — the same commit, artifacts and staged change. If the production baseline changes after preparation, the approval MUST be invalidated and the candidate re-prepared.
- **FR-005**: A newer prepared candidate MUST supersede any older candidate still awaiting approval. Releases, rollbacks and preparations MUST be serialized so that at most one changes production at a time, and an in-progress release MUST never be cancelled by a newer merge.
- **FR-006**: The dependency audit MUST be re-run immediately before an approved candidate is applied; a newly failing audit MUST block the release.

**Classification and scope**

- **FR-007**: Preparation MUST classify each candidate from the actual previewed production changes (not from file names or pull-request titles) as one of: _no-op_, _routine_ (only the agent application image and/or the frontend site content change), _behavior change_ (model, system prompt or output-token cap), _infrastructure_ (anything else), or _unsafe_ (any deletion or replacement, any unclassifiable change, or a missing baseline). Classification MUST use an allowlist of known routine changes and fail closed.
- **FR-008**: The pipeline MUST release only _routine_ and _behavior change_ candidates. It MUST refuse _infrastructure_ candidates and tell the owner to deploy them by hand with the existing temporary-credential process; the next candidate is then prepared against the new production baseline.
- **FR-009**: _Unsafe_ candidates MUST be refused outright. Approval MUST NOT override a deletion or replacement; that needs an explicit migration and data-protection plan outside this pipeline.
- **FR-010**: ~~Preparation MUST compare production's actual runtime settings with the settings the code declares and MUST refuse the release, naming each drifted setting, until they match.~~ **Dropped by owner decision 2026-12-18 (tasks.md C9).** The owner expects console edits to be overwritten by a release. Preparation does not compare runtime settings, and the record's `drift` field stays empty.
- **FR-011**: _Behavior change_ candidates MUST state in the approval request that the automated checks cannot detect a change to the character's behavior, and MUST require the owner to confirm that a golden-set review was done.

**Identity and public-repository safety**

- **FR-012**: Production credentials MUST be short-lived and issued only to workflow runs on `main` in an owner-protected deployment environment; no long-lived AWS keys may be stored in GitHub. Pull-request runs, including Dependabot and fork pull requests, MUST receive no production access.
- **FR-013**: The delivery identity MUST be least-privilege for the scope chosen in FR-008. It MUST NOT be able to change its own permissions or trust, the approval controls, the spend controls, or any IAM entity, and MUST NOT reach an administrator-equivalent role through any chain of roles it can use.
- **FR-014**: Only the owner MUST be able to approve a release or rollback. Because the project has a single maintainer, the owner MUST be able to approve a release they triggered.
- **FR-015**: Public logs, job summaries and workflow artifacts MUST NOT contain AWS account IDs, resource ARNs, email addresses, secrets, raw stack outputs or unsanitized change previews. Full release records MUST be kept in private storage in the AWS account.

**Verification, records and recovery**

- **FR-016**: The first release MUST be a supervised pilot. It must establish the production baseline (the deployed revision, or an explicit record that it is unknown), and be verified by the owner by hand before routine approvals are enabled. Until then the release workflow MUST do nothing on its own, including on the run triggered by its own merge, so it is gated on a repository variable that is unset by default rather than on disabling the workflow. (The drift detection this requirement once named was dropped: tasks.md C9.)
- **FR-017**: After every release and rollback, the system MUST automatically verify that the changed components are healthy and that the live site serves the released build. It must also check that signed-out requests are still refused and that the site loads in a browser without startup errors. A failed verification MUST mark the release failed and notify the owner. Automated verification MUST NOT make spend-bearing calls (model, voice, memory or search). For the pilot, _behavior change_ releases and rollbacks, the release MUST prompt the owner to hold a short signed-in conversation and record the result.
- **FR-018**: Every release attempt MUST produce a record: the commit, artifact fingerprints, classification, approver, start and end times, verification result and outcome. Only a verified release becomes the known-good release.
- **FR-019**: The owner MUST be able to roll back to any retained previous known-good release on demand, with approval, redeploying its original artifacts without rebuilding. A rollback target whose artifacts are missing MUST fail explicitly.
- **FR-020**: No release or rollback may modify or restore user data, Cognito users, memory records, the allowlist, the spend ledger, the halt flag or the hard-stop state.
- **FR-021**: The owner MUST be able to pause and resume all releases without a code change. While the spend hard stop is active, a release MUST require explicit owner confirmation.

**Cost**

- **FR-022**: The feature MUST include a cost model before implementation (constitution cost-model gate), counting artifact storage, retained rollback images, requests and any verification cost against P2's $5 non-application reserve. GitHub-hosted runner minutes on this public repository are free and MUST stay on standard runners.

### Key Entities

- **Release candidate**: a prepared, not-yet-applied release for one `main` commit — its artifacts, staged change, classification and status (awaiting approval, superseded, expired, refused, approved).
- **Release record**: the immutable account of one release or rollback attempt and its outcome; the latest verified record is the **known-good release**.
- **Production baseline**: what is actually running — deployed revision, artifact fingerprints and runtime settings — read from production rather than assumed from the last record.
- **Retained artifact set**: the exact agent image and frontend bundle of a release, kept long enough to roll back to it.
- **Delivery identity**: the short-lived AWS access a protected `main` run receives, scoped per FR-013.

## Success Criteria _(mandatory)_

### Measurable Outcomes

- **SC-001**: After the pilot, 100% of production changes trace to a `main` commit that passed `CI` and `Audit` and to an owner approval, or to a recorded rollback; manual laptop deploys occur only for refused infrastructure candidates.
- **SC-002**: Releasing a routine change takes the owner no more than one action after merging (the approval), and the change is live and verified within 30 minutes of approval.
- **SC-003**: In negative testing, 0 of the attempts from fork pull requests, non-`main` refs and non-owner approvers obtain production access or release anything.
- **SC-004**: In the pilot audit, 0 sensitive identifiers (account ID, ARNs, email addresses, secrets) appear in public logs or artifacts.
- **SC-005**: A rollback to the previous known-good release completes and verifies within 30 minutes of the owner's decision, with no rebuild.
- **SC-006**: Every candidate seeded with a deletion, a replacement, an IAM change or an unclassifiable change is refused from the routine path (100% in testing). (A drifted setting was removed from this list: tasks.md C9.)
- **SC-007**: Across the pilot and the rollback drill, user data, the allowlist, the spend ledger and the hard-stop state are unchanged.
- **SC-008**: The delivery process adds no more than $0.50 per month to the AWS bill at the agreed release frequency, inside P2's $5 non-application reserve.
- **SC-009**: The owner can name the commit running in production at any time, from the release record, in under a minute.

## Assumptions

- **Production only; staging is out of scope.** There is one AWS account and it is production. Creating a second account or environment is out of scope, per the owner. This is the single biggest risk the design compensates for.
- **The owner is the only approver.** GitHub's "prevent self-review" setting is therefore off; enabling it would make every release impossible.
- **GitHub Actions and the existing CDK application are the delivery mechanism.** No CodePipeline, CodeBuild, self-hosted runners or second deployment tool. Environment required reviewers are available because the repository is public.
- **Existing gates stay as they are.** `CI` and `Audit` keep their job names (the branch ruleset depends on them) and continue to run with no AWS access on pull requests.
- **Confirmed defaults (2026-12-18):** retain the artifacts of the last **5** known-good releases for rollback; a verification that does not pass within **15 minutes** fails the release; a candidate left unapproved expires when GitHub fails the waiting job after 30 days.
- **Release frequency for the cost model:** about one release per week, with bursts when Dependabot groups merge.
- **Automatic Dependabot merging stays off.** A merged Dependabot change is released like any other change.
- **The wiki's deployment guide is stale** (it still describes a pre-deployment architecture). Reconciling it is part of this feature's documentation work, with approval before any wiki push.
- **Constitution check.** P2 (cost model), P6 (any new GitHub Action is a dependency to review) and P11 (temporary, least-privilege, Region-scoped credentials) apply. P11's list of credential mechanisms covers local developer access only; planning must confirm that federated CI credentials satisfy it or propose an amendment.

### Out of scope

- A second AWS account, staging or preview environments.
- Automated golden-set (paid model) runs per release.
- Zero-downtime or atomic frontend/backend releases.
- Automatic Dependabot merging.
- Releasing infrastructure changes (FR-008); they stay manual. The owner expects them to be rare.
- Automated signed-in, spend-bearing conversation checks (FR-017).
- Git tags, version numbers and GitHub Releases for production releases.
