# Feature Specification: Architecture Review and First AWS Deployment

**Feature Branch**: `003-architecture-review`

**Created**: 2026-10-03

**Status**: Draft

**Input**: User description: "Architecture review and first AWS deployment for Max Height (spec 003). Much of the AWS infrastructure and AWS's own agent guidance has changed since spec 001. Review the current codebase, the project wiki, and issues #42–#61 against the latest AWS guidance for building AI agents (Well-Architected Agentic AI Lens and Generative AI Lens; Bedrock AgentCore Runtime, Memory, Identity, Observability), always under the constitution's $10/month hard budget — the builder believes an agent can run for $10/month and this feature tests that. Then take the stack to its first real deployment. The UI is close enough to MVP; UI work is limited to what deployment needs. Goal: get the AWS architecture running soon."

Primary inputs: `docs/architecture-review-plan.md` (outcomes O1–O8, questions Q1–Q8, spikes S1–S3), `docs/infra-plan.md` (Phases 2–6), Plan 1 (issue #56, merged as #62; its local TDD plan was retired after merge, so its findings are listed below), `.specify/memory/constitution.md` (v1.4.0), spec 001 (`specs/001-max-height-ai-character/`), the bodies and comments of issues #42–#61, and the project wiki (<https://github.com/quattro004/Agent004/wiki>, local clone at `2bac2b4`). This spec extends the plan's outcomes with O9–O14 and its questions with Q0 and Q9. The builder's access decisions of 2026-10-03 are also an input; see the Builder decisions note below.

Plan 1 findings, cited below as F1–F7 (verified 2026-10-01 against `budget-stack.ts` and AWS documentation; full story in #62 and the wiki's Component-Infra-Stacks and Concept-Budget-Ceiling):

- **F1** (fixed by #62): all three thresholds published to the one topic whose Lambda revokes access, so a $5 warning could have stopped service.
- **F2** (fixed by #62): no email subscriber, so P2's $5 and $8 email alarms reached nobody.
- **F3** (fixed by #62): the topic had no policy granting `budgets.amazonaws.com` `SNS:Publish`, so no notification, including the hard stop, could arrive. F3 hid F1, so they had to change together.
- **F4**: Budgets SNS message bodies are undocumented and probably plain text, so threshold filtering (SNS filter policy or parsing in the Lambda) was rejected.
- **F5**: each budget notification allows one SNS subscriber and up to ten email subscribers.
- **F6** (closed by T166/T167, FR-023): the soft-degrade signal was missing a producer. The application layer now soft-degrades at $11 of measured application spend and refuses new spend-bearing work at $15 (constitution v1.9.0, amendment A7).
- **F7** (handled by spec 001 deviation C8): T111 would have sent ops alarms to the hard-stop topic.

The $5, $8 and $10 figures in F1 and F2 are the constitution v1.5.0 tiers as verified on 2026-10-01. They are historical findings and are left as written; the 2026-11-02 ceiling decision (Clarifications) changes the targets, not those findings.

Wiki pages read as inputs:

- **Spine**: Index, Gotchas
- **Components**: Component-Agent-Runtime, Component-Infra-Stacks, Component-WebSocket-Transport, Component-State-Stores, Component-Audio-Chain, Component-Speech-Input
- **Contracts**: Contract-WebSocket-API, Contract-Message-Protocol, Contract-Polly-TTS
- **Concepts**: Concept-Budget-Ceiling, Concept-Observability, Concept-Credential-Hygiene, Concept-Graceful-Degradation, Concept-Cloud-Only-Inference, Concept-Personality-Gate
- **Decisions**: Decision-AgentCore-Runtime-V2, Decision-LLM-Model-Selection, Decision-Polly-Voice, Decision-Browser-TTS-Fallback, Decision-Strands-SDK
- **Sources**: Source-AgentCore-Platform-2026, Source-AgentCore-Pricing, Source-AgentCore-Bidirectional-Streaming, Source-AgentCore-Web-Search-Tool, Source-Amazon-Nova-Lite, Source-Nova-Sonic, Source-Amazon-Polly, Source-Bedrock-Model-Lifecycle, Source-Infra-Plan, Source-Tasks-001, Source-Strands-Harness-SDK-Docs, Source-Strands-Bidi-Agents
- **Guides**: Guide-Deployment
- **Context only** (spec 002 stays out of scope): Source-Spec-002, Feature-Volume-Knob
- **Refreshed 2026-10-09** (wiki `f03b8d9`): Source-Nova-Sonic and Source-Bedrock-Model-Lifecycle gained Nova 2.5 Sonic, and Source-Strands-Bidi-Agents is new. W16, W29 and W31 were revised and W37 and W38 added to match.
- **Pre-plan corrections 2026-10-11** (wiki `78d29ac`, Log 56): D3, D8 and D9 were checked against code and corrected with builder approval. AWS-fact discrepancies remain for plan research (FR-007, FR-040).
- **Planning gate cleared 2026-10-11**: Constitution v1.5.0 merged in #68 (`1727039`) and is now on this branch; the approved wiki reconciliation is `6a0407f` (Log 59). FR-055 is satisfied before `/speckit.plan`. The v1.4.0 references below record the original inputs and the text the amendment replaced, not current policy.

> **Reference convention.** A bare `FR-###` or `SC-###` means a requirement in this spec; spec 001 requirements are always written `spec 001 FR-###`.
>
> **Vocabulary note.** This feature is an architecture review plus a first deployment, so AWS service names, issue numbers and constitution principles are the domain vocabulary and appear deliberately. Every hard number in this spec is cited to the constitution, spec 001, or a named source document; none is invented here.
>
> **Wiki claims.** The wiki ranks second in authority, below the constitution, but under the builder's "trust but verify the wiki" rule every wiki statement is a **claim**, not a fact. A claim this spec relies on appears in [Wiki Claims Relied On](#wiki-claims-relied-on) with its status. A claim marked *Unverified* is not a requirement or an assumption; it is a fact to verify in plan or research (FR-039). Conflicts and gaps are listed in [Wiki Discrepancies to Log](#wiki-discrepancies-to-log). D12 was corrected in wiki Log 54; D3, D8 and D9 were corrected in Log 56. The remaining AWS-fact gaps are pending research.
>
> **Builder decisions (builder, 2026-10-03).** These are recorded as decided, not as open questions. They add outcome **O14**: only invited friends reach a spend-bearing action, over HTTPS, on the project's own subdomain.
>
> 1. **Sign-in is required, and guest (signed-out) access is removed entirely.** An open public site would overrun the monthly budget (P2; $10 when decided, $20 after the 2026-11-02 ceiling decision); the builder will consider scaling later if friends like it. The Cognito Identity Pool's unauthenticated access goes away. This resolved the access-gating clarification formerly at FR-015.
> 2. **Invite-only allowlist by email.** Signing in alone admits anyone with a provider account, so access also requires the signed-in, provider-verified email to be on an allowlist the builder maintains.
> 3. **Providers**: Google, Microsoft (personal accounts, through OIDC) and Login with Amazon. A provider is adopted only if registering and operating it carries no fee. Sign in with Apple was dropped later the same day for that reason: "we don't need to support Apple if it's not free" (FR-045).
> 4. **HTTPS everywhere**: the site, the sign-in pages, and every redirect and callback URL.
> 5. **Custom domain**: the site is served on a subdomain of the builder's existing domain `recipieces.com`, whose DNS is at GoDaddy.
>
> FR-041–FR-056 carry these decisions. Details they leave open are decided at plan under Q9 (FR-004). Where "guest" still appears in this spec, it describes the identity-pool path being removed or paraphrases a wiki claim.

## Clarifications

### Session 2026-10-03

- Q: Should the account stay on the AWS Free plan or be upgraded to the Paid plan before the first deployment? → A: Stay on the Free plan. The builder upgrades to Paid when the Free plan ends in December 2026, and that upgrade is out of scope. The goal is to get a deployment out, operate it for about a month, and see what it costs (FR-028, FR-033, SC-019).
- Q: Does the first deployment include long-term memory, or is it deferred with conversations kept session-only? → A: Deferred. Conversations are session-only, and long-term memory follows as spec 001's V1 feature (FR-014, FR-030). _(2026-10-11: reversed. Long-term memory ships in the first deployment; FR-014, P-03.)_
- Q: Does #61 still need to merge before `/speckit.plan`, now that the guest role it fixes is being removed? → A: No. #61 is folded into the Q6 hard-stop redesign (FR-018, FR-019), and only Plan 1 (#56) gates planning. #61 closes when the redesigned hard stop ships with its fail-loud test (FR-001, FR-038).

### Session 2026-10-04

- Q: When a friend uses up a session's cap and then starts a new session, does the new session get a fresh cap? → A: Yes. The server opens and counts sessions, and each new session started after spec 001's in-character sign-off gets a fresh cap (spec 001 FR-010). Rate limits (spec 001 FR-020) and the one-session-at-a-time rule are keyed to the sign-in identity, and no client-controlled value resets them (FR-011, US4).
- Q: After the builder removes a friend's email from the allowlist, how soon must they lose access? → A: At their next session start. The server checks the allowlist whenever it opens a session, and a session already open ends within spec 001's 30-minute session cap, which is the worst case. The plan picks the mechanism under Q9 (FR-042, SC-016).
- Q: Should the sign-in constitution amendment (FR-055) merge now, before `/speckit.plan`, or wait and go in one PR with the review's other amendments? → A: Now. It goes in its own PR off `main` (v1.4.0 → v1.5.0) and merges before `/speckit.plan`, so the plan's constitution check runs against the amended text. The review's other amendments each get their own PR once decided (FR-002, FR-055).
- Q: When should the wiki corrections D1–D11 be pushed? → A: Split them. D3 (what remains), D8 and D9 were checked against code, so they're pushed now, before planning, once the builder approves the diff. D1, D2, D5, D6, D7, D10 and D11 are builder-cited AWS facts, pushed as one approved batch during plan research once each is verified against AWS documentation (FR-007). Wiki commit `c6c193c` already resolved D4 (FR-040).
- Q: If a friend's conversation is cut off before spec 001's cap, for example because the runtime restarts or is redeployed, what happens when they send their next message? → A: It continues in a fresh session. After spec 001 FR-028's signal-lost state, the friend's next message opens a new server-counted session with a fresh cap and the same rate limits. Max acknowledges the dropout in character. The earlier transcript stays on screen, but Max no longer remembers it (FR-037, FR-014). _(2026-10-11: superseded in two ways. Under strict continuity the counted session, and its cap, carry over to the new runtime session ID (FR-037, P-05). And Max recalls what long-term memory extracted, though not the verbatim transcript (FR-014, P-03).)_

### Session 2026-10-30

- Q: While the account is still on the Free plan in November, may the deployment invoke its model through a cross-Region inference profile that spike S0 proved works, such as the global Haiku 4.5 profile? → A: Yes. Any path S0 (or a later approved probe) proves the account can invoke is eligible; cost and S1 character fidelity decide the model. The Free plan is temporary, and its documented restrictions are not grounds for rejection (builder, 2026-10-30). No automatic in-Region fallback is required (FR-025, FR-028, Q0).
- Q: Should S0 get more probes, through cross-Region profiles, so that Nova 2 Lite and Claude Haiku 5.5 can compete under Q2? → A: Yes. S0-8 probes Nova 2 Lite's US profile (`us.amazon.nova-2-lite-v1:0`) and S0-9 probes Haiku 5.5's US profile (`us.anthropic.claude-haiku-5-5`). Each is one call under 100 tokens, well under $0.01, approved 2026-10-30. S0-4 tried only the bare ID, which Haiku 5.5's model card lists with no in-Region `bedrock-runtime` endpoint (read 2026-10-30). If S0-9 is also refused as "not available for this account", the Free plan is the suspected cause, and Haiku 5.5 is probed again after the Paid upgrade for a later model review (FR-003, FR-026).
- Q: If the deployment cannot serve friends for a full month before the Free plan ends, may the cost-measurement month continue after the account moves to the Paid plan? → A: Yes. The month of operation may straddle the upgrade. Spend is measured gross of credits throughout, and remaining credits carry over. The builder still upgrades before the Free plan expires, so the account is not closed (FR-028, SC-019).

### Session 2026-11-02

- Q: With about a month left on the Free plan's credits and the goal of deploying soon and testing live, must S1 (the 65-case golden set) run and the FR-026 cheapest-model comparison close before the first deployment? → A: No. The first deployment adopts Claude Haiku 4.5, today's model (`index.ts:96`). S0-1 (global profile) and S0-2 (US profile) prove the account can invoke it, and its card lists Guardrails on `bedrock-runtime`. Because it is today's model, it needs no S1 run and does not trigger amendment A2 (the LLM row). Of its two S0-proven profiles, the one cheaper at re-verified prices is used (research.md R-cost: global $1.00/$5.00, US $1.10/$5.50 per 1M input/output tokens). S1, amendment A4 (gate 2's golden set, 50 → 65 cases) and the FR-026 comparison of cheaper candidates move to a post-upgrade model review, run once with Haiku 5.5 in the field. The candidates are Nova Lite v1, Nova 2 Lite, and Haiku 5.5 once T143's post-upgrade re-probe makes it available; Haiku 5.5 lists at about a tenth of Haiku 4.5's price. S2 runs after the first deployment, against the adopted model, and prompt caching stays off until it does (FR-029 unchanged). S4 is unchanged and still runs at first deploy. Gate 1's cost projection (T138) is still required before deploy; its candidate set is now Haiku 4.5's adopted route, which it already costs as the most expensive candidate. This narrows the 2026-10-30 answer's "cost and S1 character fidelity decide the model" to the post-upgrade review. It is a deliberate exception to FR-026 as first written: the builder explicitly declined running S1 before deploy (builder, 2026-11-02; FR-026, US5, Q2, #50). Reasons:
  1. Deploy and test for real before the Free plan's credits run out, in about a month.
  2. S1 is a cost optimization, not a deploy blocker. As today's model, Haiku 4.5 already satisfies P3 and gate 2.
  3. Haiku 5.5 is unavailable until the Paid upgrade, so running S1 now would likely be repeated next month.
  4. The model is not the dominant variable cost. A rough illustrative per-turn estimate, not a spec number: Polly voice at about 1,000 characters × $16 per 1M characters ≈ $0.016, against about $0.005 for Haiku 4.5 (assuming about 3K input tokens and the 250-token reply cap).
- **Monthly ceiling raised from $10 to $20 (builder @quattro004, 2026-11-02).** The Q/A bullets below record the decision. **F** is R-cost's projected fixed monthly cost (still unsized: T005a, T138). The constitution (v1.5.0) still reads $10, $5/$8 and an $8 gate, and it is supreme, so every $20, $10/$16 and $16 figure in this spec **takes effect only when amendment A5 merges** (FR-002, T153). Until then P2 and gate 1 as written govern, and no threshold above $10 may be set in code or infrastructure. _(2026-11-13: A5 is applied on this branch as constitution 1.6.0, so these figures are in effect; FR-002, deviation C9.)_
- Q: What does "$20" mean in P2: a hard cap, or a target the spend should stay under? → A: **The hard cap.** The hard stop fires at 100% of a $20 budget, and the in-path breaker trips at $20 − F. P2's meaning ("a rule, not a target") is preserved; only the number changes (FR-016, FR-020, SC-003).
- Q: Where do the email alarms and the soft-degrade move? → A: **Scale proportionally.** The owner is emailed at $10 and $16 (50% and 80% of $20), and soft-degrade (spec 001 FR-016, our FR-023) fires at $16 − F (FR-016, FR-023, SC-003).
- Q: Where does gate 1's mitigation threshold move? → A: **$16 (80% of $20).** Current projection, conversation lines only and before F: $9.56 for the average case passes; $16.52 for the full case still needs a mitigation plan (research.md § R-cost, "Gate 1 projection on the adopted route"; FR-024, SC-002).
- Q: Does the raised ceiling require cutting voice cost? → A: **No mandatory voice-cost cut**, but the unused viseme call question (#47) MUST be resolved before the first deployment (T154; US5, T081).
- Q: Is $20 permanent? → A: **Provisional.** After the SC-019 measured month, the gross spend is recorded; if it fits under $10, the builder proposes lowering P2 back by amendment (SC-019, T156).
- Q: Does the builder move to AWS's new account experience (enforced spend limits, minimum $20, pause at cap)? → A: **No (prior decision, confirmed 2026-11-02).** The builder stays on the existing **classic** AWS account in `us-west-2`. The new experience needs a new account pinned to `us-east-2`, cannot coexist with the Region choice, and cannot be converted to from an existing account (wiki `Source-AWS-New-Account-Experience`). The spend limit, hard stop and breaker remain this spec's own mechanisms (FR-018–FR-021); AWS's pause-at-cap is not relied on.

### Session 2026-11-26

- Q: Which Claude Haiku model and inference profile should the first deployment use? → A: Claude Haiku 5.5, through the US cross-Region inference profile `us.anthropic.claude-haiku-5-5`, after live account invocation and quota verification. The US Oregon catalog prices are $0.10 input / $0.50 output per 1M tokens and $0.01 cache read per 1M tokens. The model remains subject to live Bedrock verification before V-01 and T174.

### Session 2026-11-13

- Q: Polly Neural costs four times Standard ($16 against $4 per 1M characters) and is the largest projected line. Which engine does the first deployment use? → A: **Polly Standard, voice Matthew** (builder, 2026-11-13: "so we can get to MVP under budget let's go with Matthew standard voice"). AWS's available-voices table lists Matthew on Standard, so the voice stays the same (research.md § Q1). The gate 1 projection then passes in both cases without a mitigation (research.md § R-cost). It requires constitution amendment A6 (the TTS row; deviation C10). Standard also accepts `<prosody pitch>`, `<emphasis>` and `<amazon:effect vocal-tract-length>`, which Neural rejects. A Standard Matthew has not yet been heard: it is auditioned through the DSP when T158 regenerates the greetings, and if it fails by ear the builder re-decides. This narrows FR-027's "Polly Neural" candidate to Polly Standard; the Nova Sonic and browser-TTS comparisons stand.

### Session 2026-11-15

- **Deployment-readiness safety defaults approved.** After reviewing `docs/tdd-plans/2026-11-15-deployment-readiness-plan.md` and the proposed limits, the builder said: "I'll go with your recommendations and review the code later". This authorizes implementation and the following defaults, not AWS deployment or billable probes.
- **Per chat turn:** at most 4 model calls and 4 tool executions, 1,000 generated tokens across calls, and a 64,000 input-plus-output token loop cutoff. The existing 250-token per-call maximum remains. The SDK checks the billed-token cutoff between calls, so the last call can exceed it; conservative admission must reserve that call's maximum cost before it starts.
- **Input bounds:** 16 KiB HTTP request body, 32 KiB serialized model input and 8 KiB per tool result, measured as UTF-8 bytes. Reject an oversized body before parsing; reduce oldest history and tool-result content without invalid JSON or dropping the system prompt/current request. The existing 2,000-character message limit remains.
- **Turn deadline:** 60 seconds for model, tool and voice work together. Cancellation or timeout is not successful completion, and billed work is still accounted for.
- **Concurrency:** one active spend-bearing request per verified friend and two globally, enforced across runtime instances. Excess requests receive an in-character busy refusal, with no queue or automatic replay.
- **Accounting:** conditional, atomic admission reserves conservative maximum spend before calls. Finalization is exactly once. Missing usage/crashes retain uncertain reservations and occupied capacity and raise an operational alarm; expiry never refunds them. Operator reconciliation is required before reusing unresolved capacity.
- **Session cleanup:** a 15-minute TTL grace after the 30-minute session lifetime, for database cleanup only. Expiry and caps remain application checks based on `openedAt`.
- **Monthly protection:** reserve $5 for non-chat costs and uncertainty; application commitments soft-degrade at $11 and stop new spending at $15. Gross AWS email alerts remain $10/$16, and the $20 delayed-billing hard stop remains. This is not a guarantee that an AWS invoice never exceeds $20. The builder authorized a P2 amendment documenting bounded application spending plus headroom and delayed gross-billing protection. **The amendment is not yet applied**; deployment remains blocked until it and the reconciled cost model are reviewed/applied. The older F-only breaker formulas below are superseded target design, not permission to ship under the unchanged constitution. _(2026-11-16: the amendment is applied as constitution 1.9.0, A7, T165, and the application layer is built (T166/T167); the F-only formulas stay superseded. Deviation C43.)_
- **Memory:** enforce a true 30-day data-retention window even while a friend remains active, not merely 30 days of inactivity. Verify the available AgentCore/source timestamps before choosing the implementation; do not silently reset retention through housekeeping or consolidation.
- **Review boundary:** prepare a bounded foundation-safety batch first, with remaining migration work visible in `tasks.md`. No production deployment, new live probes, issue creation or wiki publication is authorized by this approval.

### Session 2026-11-18

- Q: How are traces exported (T169b, C47)? → A: **ADOT, with scoped overrides.** Builder: "I'd rather not create our own especially since AWS has one". Use `@aws/aws-distro-opentelemetry-node-autoinstrumentation`. Its exact OpenTelemetry pins carry advisories that fail `Audit`, so override them in `pnpm-workspace.yaml`, scoped to ADOT, and verify compatibility. Remove the overrides once an ADOT release ships patched pins. If compatibility fails, stop and report back rather than accepting the advisories. The launcher must set message-content capture to `false` and the logs and metrics exporters to `none` (research.md § R-obs, ADOT review).
- Q: How is CloudWatch Transaction Search enabled? → A: **As a CDK resource**, so it is versioned and repeatable, rather than as a one-time CLI step.
- Q: What happens when the weather or news key is absent (T178b)? → A: **The key is optional.** A parameter that does not exist, or has no value, leaves that one tool returning `missingCredential`, and Max says the feed is unavailable. The runtime still boots. Any other failure to read a parameter (access denied, throttling) still fails startup, because it means the deployment is misconfigured, not that a key was left out.
- Q: Where are web-search source links shown (T181)? → A: **In the on-screen text beside the reply.** Every result passed to the model reaches the browser as a source link next to that turn's reply. Max is not required to read URLs aloud.
- Q: How are searches metered (T181)? → A: **They are priced, and capped per session.** A new `PRICE_WEB_SEARCH_MICRO_USD` is set to 7,000: $7 per 1,000 queries (research.md, Verified). The 5,000 free queries a month are not credited, so the tally overstates search spend rather than understating it. The reservation prices the worst case: one search per allowed tool execution. A new `SESSION_MAX_WEB_SEARCHES` is set to 10. Builder: "Let's go with 10 searches for now". A search past the cap is refused before it is sent, and the tool tells Max the limit is reached.

## User Scenarios & Testing *(mandatory)*

### User Story 1 - An invited friend holds a conversation on the first real deployment (Priority: P1)

An invited friend opens Max Height on the project's own subdomain over HTTPS in an ordinary browser, signs in, types a message, and Max replies in character, served from the project's own AWS account for the first time. Infra-plan Phases 2–6 (moved out of spec 001) are complete, and the message really reaches the agent runtime. Today `packages/infra/lib/handlers/websocket-handler.ts:109` is a stub ("Route to AgentCore InvokeAgentRuntime / In production: invoke agent").

**Why this priority**: The builder's goal is to get the AWS architecture running soon, and nothing has been deployed yet. Every cost and quality claim in this project stays a projection until real traffic flows. This is outcome O12.

**Independent Test**: Deploy the stack to the pinned Region by following infra-plan Phases 2–6. From a fresh browser with no prior state, open the site's URL, sign in with an allowlisted account, send text messages, and receive in-character replies. Confirm from runtime telemetry that each reply came from the deployed agent runtime.

**Acceptance Scenarios**:

1. **Given** the stack is deployed and the hard stop is armed, **When** a signed-in, allowlisted friend sends a text message, **Then** an in-character reply arrives over the transport chosen in Q4, and runtime telemetry shows the deployed agent produced it (no stub path).
2. **Given** the deployed frontend, **When** the browser loads, **Then** every backend endpoint it uses comes from deploy-time configuration rather than a value hardcoded in source, and the page's content security policy permits exactly those endpoints, including the sign-in endpoints (FR-050).
3. **Given** the account's plan and the chosen model (Q0, Q2), **When** the deployed agent invokes the model, **Then** the invocation uses an inference path the account's plan supports, as proven by spike S0 before deployment.
4. **Given** the runtime has been idle, **When** a friend starts a fresh session, **Then** Max begins replying within spec 001 FR-011's cold-start target, with the in-character "buffering" UX covering the wait.
5. **Given** a friend composes a message, **When** it exceeds the length limit decided under FR-036, **Then** the client stops them before sending using the same limit the server enforces and the contract states. The friend never gets a server rejection for a message the UI allowed.
6. **Given** the backend becomes unavailable, **When** a friend sends a message, **Then** the existing graceful-degradation paths (spec 001 FR-014 and spec 001 FR-028) behave on the deployment as they do locally.
7. **Given** a session was cut off before spec 001's cap (for example by a runtime restart or redeploy) and the friend has seen the signal-lost state, **When** they send their next message, **Then** a new session opens, Max acknowledges the dropout in character, and the new session counts against the same rate limits (FR-011, FR-037).

---

### User Story 2 - Only invited friends get in (Priority: P1)

An invited friend signs in with Google, and talks to Max (Microsoft and Login with Amazon are deferred; FR-044). Someone who is not on the builder's allowlist can still complete sign-in at their provider, but Max Height turns them away before any spend-bearing action, with a message that reveals nothing about who is invited. Removing a friend from the allowlist takes their access away.

**Why this priority**: The builder decided on 2026-10-03 that an open public site would overrun the constitution's monthly cap (P2; $10 when decided, $20 after the 2026-11-02 ceiling decision), so sign-in plus an invite-only allowlist is the access control for the first deployment (O14). Without the allowlist, anyone with a provider account could spend the budget. Verified: today there is no sign-in at all. The identity pool admits unauthenticated identities (`packages/infra/lib/cognito-stack.ts:20`), and no user pool, OAuth flow, custom domain or certificate exists in infra or frontend code.

**Independent Test**: With a test allowlist, sign in with an allowlisted account through each adopted provider and hold a conversation. Then sign in with a provider account that is not allowlisted, and with one whose email the provider has not verified. Confirm both are turned away, and that telemetry and billing show no spend-bearing action for them. Remove an allowlisted email and confirm access ends no later than the next session start, with an already-open session ending within spec 001's 30-minute cap (FR-042).

**Acceptance Scenarios**:

1. **Given** a friend's provider-verified email is on the allowlist, **When** they sign in with any adopted provider, **Then** they reach Max and can hold a conversation.
2. **Given** a person's email is not on the allowlist, **When** they complete sign-in at their provider, **Then** Max Height turns them away before any model, voice, runtime or tool invocation, and the message they see reveals nothing about who is on the allowlist.
3. **Given** a provider returns an email it has not verified, **When** the person signs in, **Then** access is denied even if that email matches an allowlist entry (FR-043).
4. **Given** a friend has signed in before, **When** the builder removes their email from the allowlist, **Then** they cannot open another session, and a session already open ends within spec 001's 30-minute session cap (FR-042, FR-047).
5. **Given** no one is signed in, **When** any spend-bearing endpoint is called directly, **Then** it refuses the call (FR-041).
6. **Given** a request for a site, sign-in or callback URL over plain HTTP, **When** it arrives, **Then** it is redirected to HTTPS or refused (FR-048).

---

### User Story 3 - Spend is bounded, measurable and recoverable (Priority: P1)

The builder can trust that the deployed Max Height never spends more than the monthly hard cap (P2): $20 per the 2026-11-02 ceiling decision, effective when amendment A5 merges ($10 in constitution v1.5.0 until then). They get email warnings at the alert thresholds ($10 and $16; $5 and $8 until A5 merges), see true gross spend even while promotional credits are absorbing it, and have a documented way to restore service after a hard stop.

**Why this priority**: P2 is non-negotiable, and this feature exists to test whether an agent can run within the monthly cap (now $20, provisional; see Clarifications 2026-11-02). Verified gaps today:

- The hard stop deletes a policy name that CDK never synthesizes (#61).
- The hard stop treats a missing policy as success.
- The hard stop covers only the guest role, which the builder's 2026-10-03 decision removes (FR-041). It touches neither the Lambda nor the runtime spend path, nor the signed-in path that replaces the guest role (O2).
- ~~The alert topic cannot receive Budgets notifications, and no threshold sends email (#56, Plan 1).~~ Fixed on `main` by #62 (2026-10-03). Delivery stays unproven until the deployed demonstration (SC-003).
- Credits hide spend from a default budget (O10).
- Budgets data lags real usage (O11).
- Log retention defaults to never-expire (O13).

**Independent Test**: In the deployed account, drive each spend signal (alert tiers, soft-degrade, hard stop, in-path breaker) with test thresholds or simulated notifications. Confirm the builder receives email at each alert tier, the hard stop blocks every spend-bearing path, friends see the in-character break state, and the documented recovery restores service.

**Acceptance Scenarios**:

1. **Given** measured spend crosses the first or second alert threshold (P2: $10 or $16), **When** Budgets evaluates, **Then** the builder receives an email notification as Plan 1 specifies.
2. **Given** the account holds promotional credits, **When** spend is measured against the budget, **Then** the measurement reflects gross usage before credits, so alerts fire at the real spend level (O10).
3. **Given** measured spend reaches the hard-stop threshold (P2: $20, 100% of the budget), **When** the hard stop fires, **Then** every path that can incur model, voice, runtime or tool spend is blocked, including the signed-in path (FR-018). Friends see spec 001 FR-015's in-character "Max is taking a break" state.
4. **Given** the hard stop's target does not exist or cannot be modified, **When** the hard stop runs, **Then** it fails loudly and alerts the builder instead of reporting success (#61).
5. **Given** usage accrues faster than Budgets data refreshes, **When** in-path spend reaches the circuit-breaker limit decided in Q6, **Then** new spend-bearing requests are refused without waiting for the next Budgets refresh (O11).
6. **Given** the in-path tally crosses the soft-degrade threshold ($16 − F, FR-023; now $11 under A7, deviation C43; spec 001 FR-016's $8 is superseded, FR-056), **When** the soft-degrade signal is produced, **Then** the frontend's existing degrade consumer receives it, voice turns off, and replies continue as text only (Plan 1 finding F6; P-15). Spec 001 FR-016's browser-TTS fallback is recorded as unmet rather than amended, because browser TTS would itself breach P1 (research.md § Q1).
7. **Given** a hard stop has fired, **When** the recovery procedure decided in Q6 is followed, **Then** service resumes and the procedure is documented where the builder will find it.
8. **Given** the deployment is running, **When** the builder inspects observability settings, **Then** every log destination has an explicit retention period, and log levels are set deliberately. Billed observability features (such as Transaction Search) and model-invocation logging are on or off by recorded decision, and the P9 observability requirements are still met (O13).

---

### User Story 4 - A friend cannot claim another friend's budget or memory (Priority: P1)

A signed-in friend cannot reset their own caps or rate limits, impersonate another friend, or read or write another friend's memory by editing what their browser sends. Identity comes from the verified sign-in token, not from the request body.

**Why this priority**: Per-session caps (spec 001 FR-010) and rate limits (spec 001 FR-020) are part of P2's spend protection, and they mean nothing if the client picks its own identifiers. This was verified in code: `packages/agent/src/index.ts` takes `sessionId` and `actorId` from the request body with fallbacks, and `memoryAdapter.ts` builds the namespace `/max-height/${actorId}/` from that value (#55, O1, O8, spec 001 deviation C4).

**Independent Test**: Send requests with forged, omitted, and another friend's `sessionId` and `actorId` values. Confirm the server ignores them and applies caps, rate limits and memory scope from the identity in the verified sign-in token.

**Acceptance Scenarios**:

1. **Given** a friend sends a request carrying another friend's actor identifier, **When** the server processes it, **Then** the server uses the identity in the requester's verified sign-in token, and the forged value has no effect on budgets, limits or memory.
2. **Given** a friend has reached a rate limit (spec 001 FR-020) or their session's cap (spec 001 FR-010), **When** they reconnect, change or omit a session identifier, or clear browser storage, **Then** neither limit resets. The server opens and counts sessions, and rate limits are keyed to the sign-in identity. Only a new session started after the in-character sign-off gets a fresh session cap, and that session still counts against the same rate limits (FR-011). A person who signs in through a second provider is handled as FR-046 decides.
3. **Given** long-term memory has been built (it is deferred from the first deployment by FR-014), **When** memory is read, written, exported (spec 001 FR-018) or wiped (spec 001 FR-017), **Then** the operation touches only the namespace derived from the requester's verified sign-in identity.

---

### User Story 5 - Max's character holds on the cheapest model that works (Priority: P2)

Max stays recognizably himself (stuttering, editorial, evasive, ironic, per spec 001 FR-007) on whichever text model the review selects. The builder's original rule was: if the Nova models are cheaper, consider them now; otherwise defer. On 2026-11-02 the builder deferred the comparison. The first deployment keeps today's model, Claude Haiku 4.5, and cheaper candidates are compared once, at a post-upgrade model review (FR-026).

**Why this priority**: Human-read prices put Nova 2 Lite, and Haiku 5.5 once the account can invoke it, below Claude Haiku 4.5 per token. A cheaper model that loses the character, or can't be invoked on the account, is no saving. And the model is not the dominant variable cost: a rough illustrative estimate puts Polly voice above Haiku 4.5 per turn (clarified 2026-11-02). This is P2 because the first deployment proceeds on Haiku 4.5, which S0 proved invocable, and the comparison waits for the post-upgrade model review (O4, O9, #50).

**Independent Test**: For the first deployment, confirm the deployed agent invokes Haiku 4.5 through the cheaper of its two S0-proven profiles. At the post-upgrade model review, run the spike S1 golden set of real Max Height prompts against each candidate model that passed Q0 and the Guardrails gate. Judge character fidelity against `docs/max-personality-bible.md`, and compare cost at spec 001's usage assumptions using re-verified prices.

**Acceptance Scenarios**:

1. **Given** S0's results and re-verified prices, **When** Q2 is decided, **Then** the decision record adopts Haiku 4.5 for the first deployment, on the cheaper of its S0-proven global and US profiles, and records why the comparison waits (clarified 2026-11-02). At the post-upgrade model review, the record then compares the S0-eligible candidates (every model S0 or a later approved probe proves invocable, in-Region or cross-Region, per FR-028 as clarified 2026-10-30) on price, availability on the account's plan and Region, Guardrails support, and S1 character fidelity, and states which is adopted and why.
2. **Given** a candidate at the post-upgrade model review (including Nova 2 Lite, or Haiku 5.5 if its re-probe succeeds) is verified not to support Guardrails, **When** the review decides, **Then** the record says so, and #50 is resolved as not adopted unless the builder accepts an alternative enforcement point under Q8.
3. **Given** a candidate the post-upgrade model review would adopt in place of Haiku 4.5, **When** S1's golden set runs, **Then** replies stay in character, respect spec 001 FR-009's reply-length bound, and resist the prompt-injection cases of spec 001 FR-013.

---

### User Story 6 - Every architecture decision is recorded, evidenced and constitutional (Priority: P2)

The builder can open one decision register and find, for each of Q0–Q9, the options considered (including "stay as is"), the cited evidence, the decision and the reasoning. Every wiki claim the review relied on has been checked against code or a primary source. Any conflict with the constitution is resolved by conformance or by a merged amendment.

**Why this priority**: The review is what makes the first deployment trustworthy. The builder has found wiki claims that were not true ("trust but verify the wiki"), and several open issues (#47, #48, #49) show the spec 001 cost model contains errors. This is P2 because decisions feed deployment but can be recorded incrementally.

**Independent Test**: For each of Q0–Q9, read its decision record and follow every citation to a primary source. Confirm the cited source says what the record claims, and that each issue #42–#61 has a disposition.

**Acceptance Scenarios**:

1. **Given** any wiki claim used as evidence, **When** a reviewer follows its citation, **Then** it leads to code, an SDK type definition, AWS documentation, `gh` output, or a human-read pricing page. Disagreements with the wiki are appended to the wiki's `Log` page and corrected on the owning page.
2. **Given** the cost model is re-derived (Q7), **When** prompt caching is evaluated, **Then** caching is either shown reachable by spike S2's measured prompt size against the verified per-checkpoint minimum, or struck from the cost model (O6, #49).
3. **Given** the voice path is evaluated (Q1), **When** Polly, Nova Sonic (Nova 2 Sonic or its October 2026 successor, Nova 2.5 Sonic) and browser TTS are compared, **Then** the comparison counts Polly's dual billing (speech plus speech marks) and excludes free-tier usage the account's plan does not receive (#47). A Nova Sonic generation is adopted only if cheaper at spec 001's usage assumptions (O5, #48).
4. **Given** a decision conflicts with the constitution (IaC row "AWS CDK + AgentCore CLI", LLM row "Anthropic Haiku-class", P1 versus browser TTS, and the builder's sign-in decision versus P7, P11 and the Auth row per FR-055), **When** the conflict is resolved by amendment, **Then** the amendment lands in its own pull request with a MINOR version bump before dependent implementation tasks run (O7).

---

### User Story 7 - Replies appear progressively and first-token time is measured truly (Priority: P3)

A friend sees Max's reply begin to appear while it is still being generated, rather than all at once. The first-token metric measures the time to the first generated token, not to the completed reply.

**Why this priority**: Progressive replies improve perceived responsiveness, and spec 001 FR-004's latency target cannot be checked honestly without a true first-token measurement. This is P3 because the first deployment works without it, and #45 is held until Q3 and Q4 are decided (O3).

**Independent Test**: Send a message whose reply is near spec 001 FR-009's length bound. Confirm text appears in more than one increment, and the first-token span ends when the first token arrives, before the reply completes.

**Acceptance Scenarios**:

1. **Given** a friend sends a message, **When** the model begins generating, **Then** reply text appears progressively on the transport chosen in Q4.
2. **Given** a reply is generated, **When** its telemetry is inspected, **Then** the first-token measurement covers only the time to the first token, and spec 001 FR-004 is evaluated against it.

---

### Edge Cases

- **Hard stop mid-conversation**: no new spend-bearing work starts, and the friend sees the in-character break state rather than a raw error (spec 001 FR-014 and spec 001 FR-015).
- **Budgets never fires because credits absorb spend**: prevented by gross-spend measurement (FR-017).
- **Free plan ends** (6 months or credit exhaustion, then account closure without upgrade, per AWS documentation the builder cited): the builder upgrades to Paid before the plan ends in December 2026; the upgrade is out of scope, and the month of operation may continue across it (FR-028). Until then the deployment must not be stranded without warning. The plan's end date and remaining credits are recorded before deploy (FR-033), and the hard stop and breaker keep spend from exhausting the credits early.
- **Model access denied at deploy time** (for example, a cross-Region profile on the Free plan): deployment is blocked by S0's evidence before shipping, never discovered by a friend.
- **Model access denied after deploy** (for example, AWS starts enforcing the Free plan's documented cross-Region restriction during November): friends see spec 001's signal-lost state, and the builder switches the model. No automatic fallback is required (clarified 2026-10-30).
- **New-account Bedrock quotas fall below what spec 001 FR-020's rate limits could demand**: recorded as a deploy prerequisite, and requests above quota surface as in-character refusals, not system errors.
- **Hard-stop target name differs from the synthesized name** (#61): the hard stop fails loudly (FR-019).
- **Budget notification cannot publish to its topic** (#56): delivery is verified as part of the demonstration (SC-003).
- **A friend clears browser storage**: identity comes from the sign-in token, so rate limits and an open session's cap persist (FR-010, FR-011, SC-006).
- **Runtime session ends mid-conversation** (a runtime restart or redeploy; the idle timeout equals spec 001's 30-minute cap, so going idle cannot end a session early): the friend sees spec 001 FR-028's signal-lost state, and their next message continues in a fresh session that Max acknowledges in character (FR-037).
- **In-path breaker and Budgets disagree on spend**: the stricter signal wins.
- **A wiki claim proves false mid-review**: the claim is logged, corrected on its owning page, and any decision that relied on it is re-evaluated.
- **Cost-allocation tags not yet active at deploy time**: early spend is unattributable, so deployment waits for activation (FR-033).
- **Model-invocation logging would capture friends' messages**: it stays off unless a recorded decision accepts the privacy trade-off (FR-022).
- **A price changed since the wiki recorded it**: the re-verified price wins, and the wiki is corrected.
- **One person signs in through two providers**: two identities mean two sets of caps and rate limits unless they are linked. The plan decides between linking and one allowlist entry per identity (FR-046).
- **An email is removed from the allowlist mid-session**: the open session runs at most to spec 001's 30-minute cap, and the next session start is refused with an in-character state rather than a raw error (FR-042, FR-047).
- **The sign-in token expires mid-conversation**: the friend never sees a raw error. The plan decides between silent renewal and signing in again, presented in character (FR-047).
- **A sign-in provider has an outage**: sign-in through it fails gracefully per P8, in character where possible, and the other providers keep working (FR-047).
- **A provider returns an unverified email** (possible with Microsoft, unverified): the sign-in is denied even if the email matches an allowlist entry (FR-043).
- **Denied access**: the message reveals neither whether a given email is on the allowlist nor who is (FR-043).

## Requirements *(mandatory)*

### Functional Requirements

#### Sequencing and governance

- **FR-001**: Plan 1 (#56, budget warning routing) MUST be merged to `main` before `/speckit.plan` runs for this feature, so the review starts from a correct alert-routing baseline. #61 (hard-stop policy name) is **folded into this feature** and does not gate planning (builder, 2026-10-03):
  - Its policy-name fix is not made, because FR-041 removes the unauthenticated role it targets, and nothing is deployed for the latent bug to harm.
  - Its fail-loud half is FR-019, and the redesigned hard stop is decided under Q6 (FR-018).
  - #61 closes when that hard stop ships with a test that fails when the hard stop's target is missing.
  - **Satisfied 2026-10-03:** Plan 1 merged as #62 (`fb9a6e2`), which closed #56.
- **FR-002**: Any constitution amendment arising from this review MUST land in its own pull request with review of dependent artifacts, before the implementation tasks that depend on it run (constitution governance; O7). Its version bump follows what it changes (P-14): a change to a principle, a quality gate or a technology-table row is MINOR, and correcting a factual claim in a rationale is PATCH. So A3 is PATCH and A4 is MINOR. The sign-in amendment (FR-055) goes further and merges before `/speckit.plan` (clarified 2026-10-04). The ceiling amendment **A5** (P2 $10 → $20, alert tiers $5/$8 → $10/$16, gate 1 $8 → $16; clarified 2026-11-02) merges before any task that sets an alert amount, the hard stop, a breaker limit or the cost gate (T153). **Exception (builder, 2026-11-13):** A5 lands on this feature branch and merges with its pull request rather than in its own, as a MINOR bump (constitution 1.6.0; tasks.md deviation C9). A6 (the TTS row, 1.7.0; C10) and A1 (the IaC row, 1.8.0; C11) took the same route. For this spec's "until A5 merges" conditions, A5 counts as merged on this branch from that date.
- **FR-003**: Each spike (S0–S3) MUST have a written cost estimate and explicit builder approval before it runs.
  - **S0**: Free-plan probe matrix ([contracts/s0-probe-matrix.md](./contracts/s0-probe-matrix.md)): seven calls in `us-west-2` covering the Haiku 4.5 global and geo profiles (expected denial), Haiku 4.5 on the mantle endpoint, Haiku 5.5, Nova 2 Lite's bare ID (expected denial: cross-Region only, D2 refuted), Nova Lite v1 and Polly. It establishes which candidates the account can invoke (P-01). Two probes were added on 2026-10-30, each one call under 100 tokens, well under $0.01, approved: **S0-8**, Nova 2 Lite's US cross-Region profile (`us.amazon.nova-2-lite-v1:0`), and **S0-9**, Haiku 5.5's US cross-Region profile (`us.anthropic.claude-haiku-5-5`). If S0-9 is refused, Haiku 5.5 is probed again after the Paid upgrade, which does not gate the first deployment.
  - **S1**: Golden-set character check ([contracts/s1-golden-set.md](./contracts/s1-golden-set.md)): each S0-eligible candidate against an absolute rubric bar, not a comparison. It runs at the post-upgrade model review, not before the first deployment, and only after amendment A4 grows gate 2's golden set from 50 to 65 cases (clarified 2026-11-02). Haiku 4.5, today's model, needs no S1 run (FR-026).
  - **S2**: Measure real system-prompt plus tool-definition token usage from an invocation's reported usage, and verify the per-checkpoint cache minimum. It runs after the first deployment, against the adopted model. Prompt caching stays off until it does (FR-029; clarified 2026-11-02).
  - **S3**: Measure audio tokens per second and whether silence is billed, for the Nova Sonic generation Q1 would adopt. The current per-second figure is derived for Nova 2 Sonic, not published, and unchecked for Nova 2.5 Sonic (W31, W37).

#### Review and decision register

- **FR-004**: The review MUST record a decision for each question below, **in this order**, because earlier answers reshape later ones. Each record holds the options (including "stay as is"), the cited evidence, the decision and the reasoning. Q9 is the one exception to the order: the builder decided its core on 2026-10-03, and that core already constrains Q4–Q6, so its open details are decided alongside Q5.

  | Q  | Question | Issues / outcomes |
  | -- | -------- | ----------------- |
  | Q0 | Inference path. The plan is decided: the account stays on the Free plan (FR-028). Open: which models the account can invoke from the pinned Region, in-Region or cross-Region (clarified 2026-10-30); this gates Q2 | O9 |
  | Q1 | Voice: Polly Neural, Nova Sonic (Nova 2 Sonic or Nova 2.5 Sonic), browser TTS, and conformance with P1 | #47, #48, O5 |
  | Q2 | Text model. Decided for the first deployment: Claude Haiku 5.5 via `us.anthropic.claude-haiku-5-5` (clarified 2026-11-26). Live invocation remains required (FR-026) | #50, O4 |
  | Q3 | Personality placement: Strands hooks or post-processing (may be recorded as deferred with #42) | #42 |
  | Q4 | Streaming and transport: Lambda proxy, direct Runtime call with inbound JWT auth (sign-in now supplies a JWT), or native AgentCore WebSocket | #45, O3, O12 |
  | Q5 | Session identity, caps and edge rate limiting. The basis is decided: the verified sign-in identity (builder, 2026-10-03). Open: which token claim keys it, and how caps and edge rate limits apply | #55, O1, O14 |
  | Q6 | Hard-stop mechanism, recovery policy, and in-path circuit breaker | Plan 1, #61, O2, O11 |
  | Q7 | Cost-model corrections: cache rates, Polly dual billing, free-tier applicability, gross-spend measurement | #47, #49, O6, O10 |
  | Q8 | Platform and IaC ownership (CDK vs AgentCore CLI), the memory path (memory ships in the first deployment; FR-014), Strands harness, where Guardrails are enforced, observability cost | O7, O8, O13 |
  | Q9 | Access and sign-in details. The core was decided by the builder on 2026-10-03 (FR-041–FR-049). Open: the allowlist enforcement and revocation mechanism (the timing is set by FR-042), linking identities across providers, the Cognito feature plan, the sign-in page domain, the subdomain name, identity-provider secret storage, Microsoft email verification, and confirming that each adopted provider is fee-free (FR-045) | O14 |

- **FR-005**: The review MUST assess the current codebase and architecture against current AWS guidance: the Well-Architected Agentic AI Lens and Generative AI Lens, and Bedrock AgentCore Runtime, Memory, Identity and Observability. Findings are recorded in the decision register where they bear on Q0–Q9.
- **FR-006**: **Trust but verify.** Every wiki claim the review relies on MUST be verified against code or a primary source (AWS documentation, SDK type definitions, `gh` output) before it informs a decision, and each verification MUST be cited. Any disagreement MUST be appended to the wiki's `Log` page and corrected on the owning page. FR-039 and FR-040 define the record and the correction workflow.
- **FR-007**: These external facts MUST be re-verified at plan time:
  - the lifecycle status of every candidate model (Haiku 4.5, Nova 2 Lite, Nova 2 Sonic, Nova 2.5 Sonic), and which Bedrock lifecycle policy governs it. Models launched on or after 2026-09-07 fall under the current policy, which allows a 45-day Legacy period as well as six months, so each model card's *Legacy period* is read rather than assumed ([Bedrock model lifecycle](https://docs.aws.amazon.com/bedrock/latest/userguide/model-lifecycle.html); Source-Bedrock-Model-Lifecycle; W27, W37)
  - Nova 2.5 Sonic's model ID, context window, cross-Region inference support and Bedrock feature support, including Guardrails (W37)
  - latest Strands SDK version (W16)
  - Nova 2 Lite Guardrails support
  - AgentCore Runtime V2 committed-baseline pricing status
  - Google Custom Search JSON API availability for existing customers
  - model access on the account's plan
  - Nova, Haiku and Polly prices
  - the sign-in, certificate and DNS facts marked unverified in FR-043, FR-044, FR-045, FR-048, FR-051, FR-052 and FR-054, and in the DNS and certificate assumptions

  AWS pricing pages render client-side, so a human reads the prices and the reading is cited.
- **FR-008**: Each decision MUST be published as a wiki `Decision-*` page, with `Index` and `Log` updated, `wiki:lint` passing, and builder approval before any wiki push.
- **FR-009**: During close-out, spec 001's `research.md` cost entries corrected by this review (R0 for #49, R4 for #47) MUST receive dated correction annotations, not overwrites.

#### Identity and isolation

- **FR-010**: The server MUST derive session and actor identity from the verified sign-in token: the JWT `sub`, or the claim the plan decides under Q5. It MUST NOT accept identity from client-supplied request fields such as `sessionId` or `actorId` (#55). A verified sign-in identity is also what AgentCore Runtime inbound JWT authorization and AgentCore Memory fine-grained access control key on, both via the JWT `sub`. Those two are research-agent findings, unverified; verify at plan under Q4 and Q8.
- **FR-011**: Rate limits (spec 001 FR-020) and the one-session-at-a-time rule (`specs/001-max-height-ai-character/contracts/websocket-api.md:210`) MUST be keyed to the verified sign-in identity (FR-010). Per-session caps (spec 001 FR-010) MUST apply to sessions the server opens and counts (clarified 2026-10-04):
  - A new session started after spec 001's in-character sign-off gets a fresh session cap, and it still counts against the identity's rate limits.
  - No limit may be reset through a client-controlled value: a forged, changed or omitted session identifier, a reconnect, or cleared browser storage.
- **FR-012**: Memory namespaces MUST be derived only from the verified sign-in identity, providing tenant isolation between friends (O8, deviation C4).
- **FR-013**: Forget-me (spec 001 FR-017) and Export (spec 001 FR-018) MUST operate only on the requester's own data.
- **FR-014**: **Long-term memory ships in the first deployment** (builder, 2026-10-11: "seems like long term memory is within budget and I wanted it initially anyway"; P-03). It was deferred on 2026-10-03 (Clarifications), and the builder reversed that once Q8 had costed it. Q8 chose AgentCore Memory ([contracts/memory-api.md](./contracts/memory-api.md); research.md § Q8):
  - FR-010, FR-012 and FR-013 govern it. The namespace derives from the verified `sub`, and only the runtime calls Memory.
  - Long-term records follow the constitution's 30-day rolling window. A daily pruner ages records by source `timestamp` with `createdAt` as fallback, so active friends are not kept forever; a 31-day strategy TTL is only a backstop because service deletion can lag and consolidation can refresh a TTL (T172, N5).
  - A retrieval failure degrades to "no memories" (P8), loudly, never silently.

  Its cost is in the FR-024 projection and the month of operation (SC-019, P-10). Forget-me and Export (spec 001 FR-017 and FR-018) act on the requester's memory namespace as well as on browser storage (`packages/frontend/src/services/dataManager.ts:13,31`), and FR-053 extends deletion to the sign-in record.
- **FR-015**: Access MUST require sign-in, and only invited friends on the allowlist may get past it (builder, 2026-10-03; P7; O14). Guest (signed-out) access is removed entirely, including the identity pool's unauthenticated identities (`cognito-stack.ts:20`). FR-041–FR-056 define sign-in and access. This decision resolved the access-gating clarification formerly here.

#### Spend control and observability

- **FR-016**: Budget alerts MUST route as Plan 1 decides: the alert tiers (50% and 80% of the monthly budget: $10 and $16 at the $20 ceiling; amendment A5) notify the builder by email, the hard-stop tier (100%: $20) triggers the hard stop, and every notification target MUST permit the budgets service to publish to it. Until A5 merges, the constitution's $5, $8 and $10 apply.
- **FR-017**: Spend measurement for alerts and the hard stop MUST reflect gross usage before credits, so the $20 ceiling experiment is measurable while promotional credits last (O10).
- **FR-018**: The hard stop MUST block every path that can incur model, voice, runtime or tool spend (O2). Its targets are the runtime execution role, which gets a deny-all-spend policy, and the halt flag, which the runtime and pre token generation check before any spend-bearing step (P-12; research.md § Q6). There is no authenticated role to target: the Identity Pool is removed, because voice is server-side (Q1) and the browser calls the runtime with its access token (Q4). Today it touches only the unauthenticated guest role (`budget-stack.ts:68-69,78`, `cognito-stack.ts:71`), which FR-041 removes, so the existing hook is no longer enough.
- **FR-019**: The hard stop MUST fail loudly and alert the builder when its target cannot be found or modified. A missing target MUST NOT count as success (#61).
- **FR-020**: An in-path circuit breaker MUST bound spend between Budgets refreshes (O11). Amendment A7 sets the application soft-degrade limit at $11 of measured application spend and the application refusal/trip limit at $15; the gross hard stop remains at $20. The earlier $16 − F and $20 − F formulas are superseded.
- **FR-021**: The hard stop MUST have a defined recovery procedure (automatic at the start of the budget period, or manual, decided in Q6). The procedure MUST be documented and demonstrated once.
- **FR-022**: Observability MUST fit the budget while meeting P9:
  - every log destination has an explicit 14-day retention period, never the never-expire default (builder, 2026-10-11; P-07)
  - log levels are set deliberately
  - billed tracing features (such as Transaction Search) are enabled only by recorded decision
  - model-invocation logging is enabled only if a recorded decision accepts the privacy trade-off for friends' messages
  - operational alarms (infra-plan T111) use their own notification target, separate from budget alerts (Plan 1 F7, deviation C8) (O13)
  - the ADOT/provider/exporter path is a P9 release gate and must be verified against live AgentCore traces during T174, because local span structure alone does not prove export
- **FR-023**: A producer MUST emit the soft-degrade signal, so the frontend's existing consumer acts on it (Plan 1 F6). Amendment A7 sets the threshold at $11 of measured application spend (deviation C43). Spec 001 FR-016's $8 and the earlier $16 − F formula are superseded (FR-056).
- **FR-024**: Projected monthly spend at spec 001's usage assumptions, using re-verified prices, gross of credits, and including infrastructure, storage, observability, container-registry, long-term memory (FR-014; P-10) and sign-in costs (user-pool and federation MAUs, FR-051; secret storage, FR-052), MUST be at or below the constitution's cost gate (gate 1: $16, 80% of the $20 ceiling). A projection above the gate MUST carry a documented mitigation. T101 re-projects measured usage after the first deployment and does not change the $11/$15 application thresholds. The fee-free provider rule (FR-045) keeps sign-in from adding non-AWS costs. The existing domain's renewal is covered under Assumptions.

#### Model, voice and inference path

- **FR-025**: Q0 MUST be decided first, using spike S0's evidence. The model inference path used by the deployment MUST be one S0 shows the account can invoke; Free-plan documentation alone does not exclude a path (FR-028).
- **FR-026**: The first deployment MUST use Claude Haiku 5.5 through `us.anthropic.claude-haiku-5-5` as its text model (Q2; clarified 2026-11-26). Account access and the live invocation MUST be verified before deployment proceeds beyond prerequisite 4. The US Oregon catalog prices are $0.10 input / $0.50 output per 1M tokens and $0.01 cache read per 1M tokens. Any later model change requires an updated cost and live invocation check.
  - **Future model review.** It MUST compare any candidate replacement on re-verified price, availability on the account's plan and pinned Region, Guardrails support, and S1 character fidelity before changing `MODEL_ID`.
  - **Rule.** Following the builder's rule, the cheapest candidate that passes those gates is adopted.
  - **Gating.** The review gates nothing in the first deployment.
- **FR-027**: The voice path (Q1) MUST be chosen by comparing Polly Neural, Nova Sonic and browser TTS at spec 001's usage assumptions. Nova Sonic means Nova 2 Sonic or its successor Nova 2.5 Sonic, and Nova 2.5 Sonic is compared only once its W37 facts are verified. A Nova Sonic generation is adopted only if cheaper. Strands `BidiAgent` is Python-only (W38), so a Strands-based Nova Sonic path would need a Python service beside the TypeScript agent; the comparison records that cost. Any departure from P1 (cloud-only TTS) requires an amendment under FR-002.
- **FR-028**: **The account stays on the AWS Free plan** until the builder upgrades it to the Paid plan before the Free plan ends in December 2026 (builder, 2026-10-03). The first deployment's month of operation may continue past that upgrade (clarified 2026-10-30). The upgrade itself is out of scope. Consequences:
  - **Inference path.** The deployment MUST invoke its models through a path spike S0 (or a later approved probe) proves the account can invoke from the pinned Region. In-Region and cross-Region inference profiles are both eligible: the Free plan is temporary, so its documented lack of cross-Region support is recorded but is not grounds for rejection (clarified 2026-10-30). Q0 and S0 establish which models qualify (FR-025, FR-031).
  - **No Organization.** Nothing in this feature may create or join an AWS Organization, including the deploy identity (FR-034), because joining one upgrades the account to Paid automatically (builder-cited; re-verified under FR-007; D10).
  - **Always Free offers only.** Any free usage the cost projection (FR-024) counts MUST be an "Always Free" offer, because Free-plan accounts receive no 12-month trials (D5, FR-051).
  - **Spend is credit-funded.** Credits absorb the month's charges, so the gross-spend measurement (FR-017, SC-010) is what makes the month's real cost visible. The hard stop and in-path breaker are still required (P2). They protect the credits, whose exhaustion ends the Free plan and closes the account. And they must be proven working before the Paid upgrade turns spend into real money.
  - **Timeline.** The Free plan's end date and remaining credits MUST be recorded as a deploy prerequisite (FR-033). The month of operation (SC-019) may straddle the Paid upgrade; the upgrade MUST happen before the Free plan's end date, or the account closes.
- **FR-029**: Prompt caching MUST be either shown reachable for the adopted model or struck from the cost model (#49, S2).

#### First deployment

- **FR-030**: Infra-plan Phases 2–6 MUST be complete:
  - T151: snapsafe base image
  - T023b/c (AgentCore Memory) is included, because FR-014 un-defers it (P-03)
  - T152/T153: CDK deployment of AgentCore Runtime V2
  - T111/T113: alarms
  - Phase 6
- **FR-031**: The deployment Region MUST be pinned explicitly in infrastructure code, which today sets none. It defaults to infra-plan's Region, provided the adopted model is invocable from there under Q0.
- **FR-032**: The path from the signed-in friend to the agent runtime MUST be implemented end to end via the transport decided in Q4 (P-11). The browser sends `fetch` POSTs to a CloudFront path behavior, CloudFront forwards them to the AgentCore Runtime, the runtime's inbound JWT authorizer validates the Cognito access token, and the reply streams back as SSE ([contracts/transport-sse.md](./contracts/transport-sse.md)). Voice is synthesized server-side and streamed with the reply (Q1), so the browser holds no AWS credentials. Every invoking principal MUST be granted invoke permission on the specific deployed runtime only, not a wildcard.

  The WebSocket path's verified gaps (W4–W6 and W1) are superseded rather than closed, because the API Gateway WebSocket API, `websocket-handler.ts` and the browser WebSocket client are removed. They were:
  - the WebSocket handler's agent call is a stub (`websocket-handler.ts:109`)
  - the browser opens an unsigned socket (`useWebSocket.ts:75`), while the API's connect route requires IAM authorization (`agent-stack.ts:62`). The presigning helper exists but nothing calls it (`cognitoAuth.ts:76`).
  - server and client disagree on message payload fields: `connection_ack` and `session_state_change` at `websocket-handler.ts:115,121` vs `useWebSocket.ts:41,56`, and `agent_turn_complete` at `websocket-handler.ts:128`. The contracts' guest-credential auth is superseded by FR-056.
  - the identity-pool role's invoke grant (today on the unauthenticated role, which FR-041 removes) defaults to a wildcard runtime ARN (`packages/infra/bin/app.ts:11-12`, `cognito-stack.ts:43-44`)
  - the browser's Polly client is created with no credentials or Region (`packages/frontend/src/services/pollyTts.ts:28`, `new PollyClient({})`). Q1 moved voice server-side.
- **FR-033**: Deploy prerequisites MUST be completed and recorded before the first deploy:
  - CDK bootstrap
  - an ARM64 container-image build path that works from the builder's Windows machine (local emulation or a cloud build)
  - model access enabled and new-account quotas checked against spec 001's rate limits
  - cost-allocation tags activated far enough ahead of deployment for spend attribution: up to 48 hours, per AWS documentation, not the "about 24 hours" first cited (P-06)
  - the budget stack deployed first (infra-plan)
  - the third-party sign-in app registrations (FR-054)
  - the custom subdomain's certificate, its DNS validation record, and the subdomain's own DNS record at GoDaddy (FR-049), as manual steps documented in the deployment guide
  - the Free plan's end date and remaining credits, read from the account's billing console (FR-028)
- **FR-034**: Deployment MUST use a least-privilege deploy identity, with no long-lived credentials committed (P11). Whether that identity is a manual role session or GitHub OIDC is decided in planning. Neither option may create or join an AWS Organization (FR-028).
- **FR-035**: The infrastructure MUST set the runtime platform version through `aws-cdk-lib`'s typed `platformVersion` property, with a test assertion that pins it (P-04). The low-level override is no longer needed. On 2026-10-03, infra resolved 2.270.0, which had no such property (W17). Version 2.272.0 types it (research.md § Q8; W17 refuted), and so does 2.275.0, the version resolved on 2026-11-13 (`aws-bedrockagentcore/lib/bedrockagentcore.generated.d.ts:12361`). The agent uses the Strands SDK version pinned in `packages/agent/package.json`: 1.20.0 when planned, 1.24.0 on 2026-11-13.
- **FR-036**: Frontend changes MUST be limited to what deployment needs, which now includes sign-in:
  - endpoint and configuration injection at deploy time
  - the sign-in, sign-out and denied-access surfaces, and the in-character states of FR-047
  - the privacy page (FR-053)
  - content security policy allowances for exactly the deployed endpoints, including sign-in (FR-050). Today's policy (`frontend-stack.ts:24`) allows wildcard API Gateway and Cognito hosts but no voice endpoint, although the browser calls Polly directly (`useAudio.ts:13`); see D9.
  - one message-length limit shared by the client, the server and the transport contract. When specified they disagreed: the spec 001 contract allows 1–2,000 characters (`specs/001-max-height-ai-character/contracts/websocket-api.md:65,209`), and so does the client (`TextInput.tsx:10`), but the server rejects more than 500 (`websocket-handler.ts:7,97`). **Decided (P-08)**: the server enforces the contract's 2,000 characters, at most about 500 input tokens per message (research.md W7; [contracts/transport-sse.md](./contracts/transport-sse.md)).
- **FR-037**: The deployment MUST preserve cloud-only AI behavior (no browser-side model inference) and the existing graceful-degradation paths: text fallback, signal-lost state and capability fallbacks. A session cut off before spec 001's cap (for example by a runtime restart or redeploy) MUST recover through spec 001 FR-028's signal-lost flow (clarified 2026-10-04):
  - The friend's next message continues the same server-counted session under a new runtime session ID, keeping its cap, counters and rate limits (strict continuity, P-05). A fresh cap starts only after spec 001's in-character sign-off, or when the 30-minute cap expires (FR-011).
  - Max acknowledges the dropout in character.
  - The earlier transcript stays on screen but is not sent to the runtime. Max loses the verbatim in-session history, but recalls whatever long-term memory has extracted from it (FR-014, P-03).

#### Issue disposition

- **FR-038**: Every issue #42–#61 MUST be dispositioned as below (states verified with `gh` on 2026-10-03). Each in-scope issue MUST receive a resolution comment linking its decision. Any new issue MUST be proposed to the builder, never filed unprompted.

  | Disposition | Issues |
  | ----------- | ------ |
  | Done (closed issue or merged PR); no action | #43, #44, #46, #51, #52, #53, #54, #57, #59, #60 |
  | Prerequisite, merged before `/speckit.plan` | #56 (Plan 1) |
  | Open and in scope, resolved by Q0–Q9 | #45, #47, #48, #49, #55, #61 (folded into Q6, FR-018 and FR-019; FR-001) |
  | Deferred until after the first deployment | #42; #50 (its Nova 2 Lite evaluation moves to the post-upgrade model review, FR-026; clarified 2026-11-02) |
  | Related, out of scope | #58 (semantic wiki maintenance workflow; relates to FR-006) |

#### Wiki verification

- **FR-039**: The review MUST produce a **wiki-claim verification record** covering every wiki claim that informs a decision, requirement or assumption. Each entry gives:
  - the claim
  - the owning wiki page
  - the verification method and citation: `file:line`, SDK `.d.ts` path, AWS documentation URL, `gh` output, or a human-read pricing page
  - the date checked
  - the result: *Verified*, *Refuted*, or *Unverified*

  No decision may rest on an *Unverified* claim. The record starts from this spec's [Wiki Claims Relied On](#wiki-claims-relied-on) table and is completed during plan and research.
- **FR-040**: Every *Refuted* claim, and every wiki gap the review finds (a fact the wiki needs but lacks), MUST be:
  - appended to the wiki's `Log` page
  - corrected or added on its owning page, with a `Gotchas` row when it is a trap
  - checked with `wiki:lint`
  - pushed only after explicit builder approval, because wiki pushes are live and public

  This applies first to the items in [Wiki Discrepancies to Log](#wiki-discrepancies-to-log), in two batches (clarified 2026-10-04):
  - **Before `/speckit.plan`**: the items verified against code (D3, D8, D9). **Completed 2026-10-11**, wiki `78d29ac` (Log 56), after builder approval.
  - **During plan research**: the builder-cited AWS facts (D1, D2, D5, D6, D7, D10, D11), each pushed only after FR-007 verifies it against AWS documentation.

  A conflict between a builder-cited AWS fact and the constitution is resolved by amendment under FR-002, not by a wiki edit.

#### Sign-in and access (builder decisions, 2026-10-03)

- **FR-041**: **Sign-in is required.** Every spend-bearing action (a model, voice, runtime or tool invocation) MUST require a signed-in, allowlisted identity, and no signed-out path to any of them may exist. The Cognito Identity Pool's unauthenticated access MUST be removed. Today it is enabled (`packages/infra/lib/cognito-stack.ts:20`), with an unauthenticated role (`:32`) attached at `:65`.
- **FR-042**: **Invite-only allowlist.** Access MUST require the signed-in, provider-verified email to be on an allowlist the builder maintains. A person who completes sign-in at their provider but is not on the allowlist MUST be turned away before any spend-bearing action. Cognito's pre sign-up trigger runs on a user's first federated sign-in and can deny the user (AWS documentation "Pre sign-up Lambda trigger", verified by the builder on 2026-10-03). Because it runs at first sign-in, it cannot revoke access on its own. Removing an email from the allowlist MUST revoke that person's access, not only block their first sign-up (clarified 2026-10-04):
  - The server MUST check the allowlist whenever it opens a session (FR-011), and refuse to open one for an email no longer listed.
  - A session already open when the email is removed MAY continue until it ends, which spec 001's 30-minute session cap (spec 001 FR-010) bounds. That cap is the worst-case revocation time.
  - Which mechanism enforces the check is decided at plan under Q9.
- **FR-043**: **Verified emails only, and a denial that reveals nothing.** Allowlist matching MUST use only emails the provider marks as verified. A sign-in whose email claim is unverified MUST be denied, even if it matches an entry. Microsoft's `email` claim may not be verified, which would let someone spoof an invited email (unverified; verify at plan, and decide under Q9 which Microsoft claim to trust). The denied-access message MUST NOT reveal whether a given email is on the allowlist, or who is.
- **FR-044**: **Providers.** Sign-in MUST offer Google for the first deployment (builder, 2026-10-11; P-02). Google is a Cognito built-in social provider. Microsoft (personal accounts) and Login with Amazon, chosen on 2026-10-03, are deferred, and each is added later under FR-045's rule. When they are, Login with Amazon is also a built-in social provider, and Microsoft is configured as a generic OIDC provider with a fixed tenant issuer. Cognito's issuer validation likely rejects the multi-tenant "common" endpoint, and personal accounts likely need the consumer tenant's issuer. Both are unverified, and are verified when Microsoft is added (research.md § Q9).
- **FR-045**: **Fee-free providers only; Sign in with Apple excluded** (builder, 2026-10-03).
  - **Rule.** A sign-in provider is adopted only if registering and operating it with that provider carries no fee. Cognito's own charges for user-pool and federated users are a separate cost, projected under FR-051.
  - **Apple is excluded.** Sign in with Apple on the web needs a Services ID created in the Apple Developer portal, and the portal requires a paid Apple Developer Program membership ($99/year). This was verified via web search from secondary sources, not Apple's own pricing page: the Apple Community thread <https://discussions.apple.com/thread/254664133> and Firebase's "Authenticate Using Apple" documentation.
  - **Adding a provider later.** Apple, or any other provider with a fee, needs a cost decision recorded first.
  - **The three chosen on 2026-10-03.** Registering a Google Cloud OAuth client, a Microsoft Entra app, or a Login with Amazon security profile, and operating it, is believed to be free (unverified; verify at plan under FR-007).
- **FR-046**: **One person, several providers.** A person who signs in through two providers holds two identities, and so two sets of caps and rate limits, unless the identities are linked. The plan MUST choose between linking identities and one allowlist entry per identity, and record the residual risk under Q5 and Q9.
- **FR-047**: **Sign-in failures degrade gracefully (P8).** A provider outage, a sign-in token expiring mid-conversation, and an email removed from the allowlist mid-session MUST each produce an in-character state where possible, never a raw error or a blank page. Whether an expiring token is renewed silently or the friend signs in again is decided at plan.
- **FR-048**: **HTTPS everywhere.** The site, the sign-in pages, and every redirect and callback URL MUST be HTTPS-only. Verified: the CloudFront distribution already redirects HTTP to HTTPS (`packages/infra/lib/frontend-stack.ts:47`, `ViewerProtocolPolicy.REDIRECT_TO_HTTPS`). Unverified, to verify at plan: Cognito requires HTTPS callback URLs except for `localhost`.
- **FR-049**: **Custom domain.** The site MUST be served on a subdomain of the builder's existing domain `recipieces.com`. Its DNS is at GoDaddy, and its current configuration is unknown. The subdomain's name, and whether the sign-in pages use a Cognito prefix domain or a custom sign-in subdomain, are decided at plan under Q9. Verified gap: no stack declares a custom domain or certificate today (no `domainNames` or certificate anywhere in `packages/infra/lib` or `bin`). The DNS and certificate defaults are under Assumptions.
- **FR-050**: **Content security policy for sign-in.** The page's content security policy MUST allow the sign-in endpoints in every directive sign-in needs (for example `connect-src` and `form-action`), naming exact hosts as FR-036 requires. Today's policy (`frontend-stack.ts:24`) allows the identity-pool host but no user-pool or sign-in-page host, and sets no `form-action`.
- **FR-051**: **Cognito feature plan and sign-in cost.** The Cognito user-pool feature plan (Lite or Essentials) is chosen at plan. Pricing per <https://aws.amazon.com/cognito/pricing/> (fetched by the builder on 2026-10-03):
  - users who sign in through social providers bill as direct user-pool monthly active users (MAUs)
  - SAML and OIDC federation, which covers Microsoft, has a 50-MAU free tier, then $0.015 per MAU

  The plan MUST verify that the user-pool free tier is an "Always Free" offer, and so active on a Free-plan account (FR-028). Sign-in costs are included in the FR-024 projection.
- **FR-052**: **Sign-in secrets.** Identity-provider client secrets and keys MUST be stored per P11: SSM SecureString or environment variables, never in source (`constitution.md:210-211`). Their storage MUST NOT add recurring cost unless the decision record justifies it. Secrets Manager charges per secret per month, so the plan MUST check whether CloudFormation can consume an SSM SecureString for Cognito identity-provider resources.
- **FR-053**: **Privacy.** Sign-in makes friends' emails stored personal data, so P7's rationale that privacy obligations are minimal (`constitution.md:131-132`) no longer fully holds. A privacy page MUST disclose:
  - what sign-in stores
  - how long it is kept: the sign-in record and allowlist entry until the friend requests deletion or the builder removes them, long-term memories on the constitution's 30-day rolling window (FR-014), and logs for 14 days (FR-022) (P-07)
  - how to request deletion

  Deletion on request MUST remove the person's sign-in record and allowlist entry, alongside spec 001 FR-017's memory wipe. Spec 001's privacy requirements call for a privacy page (`specs/001-max-height-ai-character/spec.md:298-302`), but none exists in frontend source (search on 2026-10-03). It is therefore created, not updated.
- **FR-054**: **Third-party app registrations are deploy prerequisites** (FR-033), each with HTTPS callback URLs (FR-048) and none carrying a fee (FR-045):
  - Google Cloud OAuth client and consent screen. A consent screen in "Testing" publishing status may cap users and expire tokens (unverified; verify at plan).
  - Deferred with their providers (FR-044, P-02): the Microsoft Entra app registration for personal accounts, with the issuer per FR-044, and the Login with Amazon security profile.
- **FR-055**: **Constitution amendments for sign-in.** These constitution texts conflict with the builder's decision and MUST be amended under FR-002:
  - P7's auth posture, "Cognito guest identity + per-session caps, not full user accounts" (`constitution.md:125-126`)
  - P7's "No public registration" (`:128`). The amendment states explicitly that invite-only sign-in is not public registration.
  - P7's rationale that privacy obligations are minimal (`:131-132`; FR-053)
  - P11's "Runtime access MUST use scoped temporary credentials (Cognito guest), consistent with P7" (`:203-204`)
  - the technology table's Auth row, "Amazon Cognito Identity Pool (guest/unauthenticated)" (`:229`)
  - P2's example of a hard stop, "Lambda disables Cognito guest role" (`:67-68`), which names the role being removed. This is an editorial update to the example only; P2's rule is unchanged.

  This is a MINOR bump (v1.4.0 → v1.5.0), because the principle is materially expanded and the stack changes. It lands in its own pull request off `main` and merges **before `/speckit.plan`**, so the plan's constitution check runs against the amended text (clarified 2026-10-04). The review's other amendments (US6 scenario 4) each get their own pull request once their question is decided.

  **Satisfied 2026-10-11:** #68 merged (`1727039`). The old text above is the amendment rationale; the current constitution on this branch is v1.5.0. No sign-in infrastructure has shipped.
- **FR-056**: **Spec 001 supersession.** For access (and, for the last two items, what the session cap counts and the spend thresholds), this spec supersedes:
  - spec 001's 2026-04-20 clarification, which removed the shared-password gate in favor of the unlisted URL, rate limits and the hard stop (`specs/001-max-height-ai-character/spec.md:42`)
  - spec 001's guest-identified Visitor entity (`:289`) and its guest-identity privacy disclosure (`:302`)
  - the guest-credential auth in spec 001's WebSocket and Polly contracts (`contracts/websocket-api.md:14,22`; `contracts/polly-tts.md:15,191`)
  - what spec 001 FR-010's 20,000-token session cap counts: conversational tokens, the friend's message plus Max's reply. Billed spend, including the system prompt and tool definitions, is bounded separately by the in-path breaker (FR-020; builder, 2026-10-11; P-09)
  - spec 001's $5, $8 and $10 figures (FR-015, FR-016, SC-006 and its Assumptions) as to threshold values only, from the date A5 merges: alerts at $10 and $16, soft-degrade at $16 − F, hard stop at $20 (clarified 2026-11-02). Their behaviors (in-character break state, voice off at soft-degrade) are unchanged.

  Spec 001 is frozen and is not edited. At close-out, a wiki Decision page (for example `Decision-Access-And-Sign-In`) records the decision. The pages in [Wiki Pages to Update After the Access Decision](#wiki-pages-to-update-after-the-access-decision) are then updated under FR-040's approval rule. They are not discrepancies, because they were true when written.

### Key Entities

- **Decision Record**: One per question Q0–Q9. Holds the question, the options (including "stay as is"), cited evidence, the decision, the reasoning, the affected issues and outcomes, and any constitution impact. It is published as a wiki `Decision-*` page.
- **Verification Citation**: Links a claim (often from the wiki) to the primary source that confirms or refutes it: code location, AWS documentation, SDK type definition, `gh` output, or a human-read pricing page. It records the date checked and, when the claim was false, the resulting `Log` entry.
- **Wiki Claim Verification Record**: The FR-039 collection of wiki claims the review relies on. Each entry holds the claim, its owning page, a Verification Citation, the date checked, and a status of *Verified*, *Refuted* or *Unverified*. Refuted claims and gaps link to their `Log` entry and owning-page correction (FR-040).
- **Spike**: A bounded experiment (S0–S3) with an objective, a cost estimate, an approval record, and its result. It feeds one or more Decision Records.
- **Spend Signal**: A measured or projected spend state that drives behavior. Kinds: alert tier, soft-degrade, hard stop, in-path circuit breaker. Each records its source (gross usage, in-path tally), threshold source (constitution or spec 001), action, and recovery.
- **Invited Friend**: A person on the allowlist who has signed in. Identified by the verified identity in their sign-in token (the JWT `sub`, or the claim decided under Q5), from which rate-limit counters, the one-session-at-a-time rule and the memory namespace are derived. Session caps apply to the server-counted sessions that identity opens (FR-011). The identity is never supplied by the client. For access, it replaces spec 001's guest-identified Visitor (FR-056).
- **Allowlist**: The builder-maintained list of invited emails. Each entry holds a provider-verified email and, as the plan decides, a provider identity (FR-046). Adding an entry grants access; removing one revokes it no later than the person's next session start (FR-042).
- **Deployment Environment**: The account and its plan, the pinned Region, model access and quotas, the deploy identity, bootstrap state and cost-allocation tag status that a deployment depends on, plus the custom subdomain with its certificate and DNS records, and the third-party sign-in app registrations.
- **Issue Disposition**: The status of each issue #42–#61 (done, prerequisite, in scope, deferred, out of scope), with the decision or resolution comment that closes it.

## Success Criteria *(mandatory)*

### Measurable Outcomes

- **SC-001**: On the live deployment, an invited friend signs in from a fresh browser and holds a multi-turn, in-character conversation from first message to the friend's chosen end, with no operator intervention and no stub path.
- **SC-002**: The projected monthly spend at spec 001's usage assumptions is at or below the constitution's cost gate: $16 (80% of the $20 ceiling) once A5 merges, $8 until then. The projection uses re-verified prices and gross (pre-credit) costs, including infrastructure, storage, observability, long-term memory and sign-in.
- **SC-003**: In a demonstration, each alert tier ($10 and $16, P2 as amended by A5; $5 and $8 until A5 merges) delivers an email to the builder. The $20 hard stop ($10 until A5 merges) is followed by zero successful spend-bearing invocations on any path until recovery.
- **SC-004**: In a demonstration, the in-path circuit breaker refuses new spend-bearing requests once its limit is reached, without waiting for a Budgets refresh.
- **SC-005**: After a demonstrated hard stop, the documented recovery procedure restores service on its first attempt.
- **SC-006**: In forged-identifier tests, zero requests change the budget, rate-limit counter or memory namespace applied to the requester.
- **SC-007**: All ten questions (Q0–Q9) have a recorded decision. Every wiki claim relied on carries a primary-source citation, and every disagreement found appears on the wiki's `Log` page.
- **SC-008**: All twenty issues #42–#61 carry a disposition, and every in-scope issue has a resolution comment linking its decision.
- **SC-009**: The architecture has zero unresolved constitution conflicts: each one either conforms or is covered by a merged amendment.
- **SC-010**: The spend figure the builder sees for the budget period matches gross usage before credits, verified by comparing it with the account's billing data for the same period.
- **SC-011**: No log destination in the deployment retains data indefinitely.
- **SC-012** (P3, US7): For replies spanning more than one increment, the reported first-token time is earlier than the time to the complete reply, and spec 001 FR-004 is evaluated against it.
- **SC-013**: Every wiki claim that informs a recorded decision appears in the verification record with status *Verified* or *Refuted*, and none with *Unverified*. Every item in [Wiki Discrepancies to Log](#wiki-discrepancies-to-log), and every discrepancy found later, has a `Log` entry and an owning-page correction pushed with builder approval.
- **SC-014**: In tests, an account that completes provider sign-in but is not on the allowlist, or presents an unverified email, reaches zero spend-bearing actions: no model, voice, runtime or tool invocation is attributable to it.
- **SC-015**: An allowlisted friend can sign in with each adopted provider (Google for the first deployment, FR-044) and hold a conversation.
- **SC-016**: After the builder removes an email from the allowlist, that person opens zero new sessions, and makes zero spend-bearing actions once any session open at the time of removal has ended (at most spec 001's 30-minute session cap later).
- **SC-017**: An audit of the deployment finds no signed-out path to any spend-bearing action.
- **SC-018**: Every site, sign-in and callback URL in the deployment is served over HTTPS, and a plain-HTTP request is redirected or refused.
- **SC-019**: The first deployment serves invited friends for one month (builder, 2026-10-03: "operationalize it ideally for a month so I can see the cost"). The month may start on the Free plan and continue after the Paid upgrade (clarified 2026-10-30). That month's gross spend before credits, AgentCore Memory included (P-10), is recorded by service and compared with the FR-024 projection and with an AWS Pricing Calculator estimate of the as-built infrastructure (see Assumptions). The comparison is recorded with the Q7 cost-model decision. The $20 ceiling is provisional (clarified 2026-11-02): once the month's gross spend is recorded, if it fits under $10 the builder proposes lowering P2 back to $10 by amendment (T155).

## Assumptions

- **Methodology.** The review produces decisions, not behavior, so it has no RED test. Its checks are `speckit.analyze` and `wiki:lint`. Every implementation task that comes out of the review follows RED → GREEN → REFACTOR.
- **Usage assumptions** are spec 001's: the session-cost and sessions-per-month figures in `specs/001-max-height-ai-character/plan.md` and `research.md`. They are corrected under Q7 where #47 and #49 found errors, and are not re-invented here.
- **Account plan facts** come from AWS documentation the builder cited, and are re-verified under FR-007. The wiki records none of them (D1, D10, D11):
  - the account is on the Free plan (created after 2025-07-15). It stays there until the builder upgrades it before the plan ends in December 2026; the first deployment's month of operation may continue past the upgrade (FR-028).
  - the Free plan does not support global or geographic cross-Region inference (documented; S0-1 and S0-2 found it works in the account, and FR-028 does not treat it as a gate)
  - it excludes certain Marketplace offers that can incur charges (whether this blocks Claude models is unverified)
  - it ends after 6 months or when credits run out, with 90 days to upgrade before closure
  - joining AWS Organizations upgrades the account to Paid automatically
- **Inference paths** (from model cards the builder cited; to be re-verified): the code uses Haiku 4.5's global cross-Region profile (`index.ts:96`, W12), which `bedrock-runtime` requires for that model. Nova 2 Lite has an in-Region model ID on `bedrock-runtime`. The wiki records neither the restriction nor the in-Region ID (D1, D2).
- **Free-tier voice usage**: Free-plan accounts receive only "Always Free" offers, so Polly's 12-month free usage is assumed not to apply until verified. Several wiki pages say it may apply (D5).
- **Budgets behavior** (AWS documentation, re-verified under FR-007): credits are included by default, and data refreshes up to three times a day with a lag of hours. The hard stop is therefore a lagging backstop, and FR-020's breaker covers the gap. The wiki records neither fact (D6, D7).
- **Pricing figures** on the wiki (Source-Amazon-Nova-Lite, Decision-LLM-Model-Selection, Source-Nova-Sonic, Source-Amazon-Polly, Source-AgentCore-Pricing, Source-AgentCore-Web-Search-Tool) are treated as unverified until a human reads the pricing pages under FR-007 (W29).
- **Pricing Calculator** (builder, 2026-10-03):
  - Once the infrastructure choices are implemented, the builder prices the as-built stack in the AWS Pricing Calculator (<https://calculator.aws/#/>). That estimate is compared with the month's measured spend (SC-019).
  - The estimate comes after implementation, so it does not replace the FR-024 projection, which gates deployment.
  - The calculator renders in the browser, like the pricing pages, so a human builds the estimate and cites it.
- **Region** defaults to `us-west-2`, the Region `docs/infra-plan.md:58-60` names. That document's claim that it is one of five AgentCore Runtime V2 Regions is unverified (W24), Nova 2 Lite's in-Region availability there is refuted: it is cross-Region only (D2; S0-5 confirms in the account).
- **Message length** is 2,000 characters on the client, the server and the contract (FR-036, P-08). The server's former 500 (W7) was the outlier.
- **Session expiry**: the runtime idle timeout is the 1800 seconds decided on Decision-AgentCore-Runtime-V2 and Guide-Deployment, which matches spec 001's 30-minute session cap. The wiki's claim that the service default is shorter is unverified (W25). Because the idle timeout equals the cap, going idle cannot end a session early. A session cut off by a fault recovers as FR-037 states (clarified 2026-10-04).
- **Text-in first deployment**: speech input exists but is not wired into the app; only `TextInput` renders (`App.tsx:8,357`; W19). Wiring it is UI work beyond FR-036, so the first deployment takes typed input only, and voice output stays in scope.
- **Operator**: the builder is the sole operator, the email recipient for every alert, and maintains the allowlist manually.
- **Invited emails**: friends sign in with the email address the builder invited (FR-042).
- **DNS and certificate defaults** (builder, 2026-10-03; each verified at plan under FR-007):
  - DNS stays at GoDaddy, with no Route 53 hosted zone, to avoid a recurring charge.
  - The CloudFront certificate is an ACM certificate in us-east-1, validated by a DNS record added at GoDaddy. That Region differs from the pinned deployment Region (FR-031), so the plan decides how the certificate is provisioned.
  - GoDaddy DNS records are manual steps documented in the deployment guide, outside infrastructure code.
  - The site uses a subdomain, not the apex, because GoDaddy is believed unable to point the apex at CloudFront without ALIAS support (unverified).
- **Sign-in facts** marked unverified in FR-043, FR-044, FR-045, FR-048, FR-051, FR-052 and FR-054 are not assumptions. They are verified at plan under FR-007 before any decision rests on them.
- **Non-AWS costs**: the fee-free provider rule (FR-045) means sign-in adds none. `recipieces.com` is the builder's existing domain, so its renewal is assumed to be the builder's cost regardless of this feature and is not counted in the FR-024 projection. The constitution enforces P2 through AWS Budgets (`constitution.md:61-71`), which sees only AWS spend. If the builder wants the renewal counted, it is added to the projection as a separate line.
- **Inbound JWT auth**: AgentCore Runtime supports it (builder-cited; Source-AgentCore-Bidirectional-Streaming describes browser OAuth, unverified, W36), so direct browser-to-runtime transport is a valid Q4 option. Whether it is used is decided in Q4. Sign-in now supplies a user-pool JWT, which strengthens that option. The research findings that Runtime inbound JWT authorization and AgentCore Memory fine-grained access control both key on the JWT `sub` are unverified (FR-010).
- **UI** is close enough to MVP. No UI work beyond FR-036 is in scope; FR-036 now includes the sign-in surfaces and the privacy page.
- **Out of scope**:
  - spec 002 and issues #10–#14 (volume knob)
  - #42 personality hooks (deferred until after the first deployment)
  - #58 semantic wiki maintenance workflow
  - upgrading the account to the Paid plan (the builder does this before the Free plan ends, FR-028)
  - spec 001 V1 features not needed for the first deployment
  - public or self-service registration, and any audience beyond invited friends (the builder will consider scaling later if friends like it)
- **Dependencies**:
  - Plan 1 (#56) merges before `/speckit.plan`; #61 is folded into Q6 and does not gate planning (FR-001)
  - the sign-in constitution amendment (FR-055) merges before `/speckit.plan`; the review's other amendments merge before dependent implementation (FR-002)
  - spikes run only with approval (FR-003)
  - wiki pushes happen only with builder approval: the code-verified items were published in wiki `78d29ac` before `/speckit.plan`; the AWS-fact items await plan research (FR-040)
  - third-party sign-in app registrations and the GoDaddy DNS steps complete before the first deploy (FR-033, FR-054)

## Wiki Claims Relied On

The seed of the FR-039 verification record, checked on 2026-10-03 against the wiki clone at `2bac2b4`. W16, W29 and W31 were revised, and W37 and W38 added, on 2026-10-09 against wiki `f03b8d9`. Status meanings:

- **Verified**: confirmed against the cited source.
- **Refuted**: a primary source disagrees with the wiki; the correction is logged under FR-040 (see the D-number).
- **Conflict**: the code or a builder-cited fact disagrees; see the D-number.
- **Unverified**: verify in plan or research before relying on it.

Paths without a package prefix are in `packages/infra/lib/` (infra), `packages/agent/src/` (agent) or `packages/frontend/src/` (frontend).

| # | Claim (paraphrased) | Wiki page(s) | Status | Evidence |
| -- | ------------------- | ------------ | ------ | -------- |
| W1 | No stack sets an account or Region; the guest invoke grant defaults to a wildcard runtime ARN | Component-Infra-Stacks | Verified | `packages/infra/bin/app.ts:11-12`; `cognito-stack.ts:43-44` |
| W2 | No AgentCore Runtime or Memory resource is constructed (deviations C4, C5) | Source-Tasks-001, Component-Infra-Stacks, Guide-Deployment | Verified | `agent-stack.ts`: only `lambda.Runtime.NODEJS_22_X` (`:23`); no runtime or memory construct |
| W3 | The agent-side memory client throws, and the runtime does not use the memory adapter | Source-Tasks-001, Component-State-Stores | Verified | `memory/agentCoreMemoryClient.ts:58`; `index.ts:1-18` imports no memory module |
| W4 | The WebSocket handler's agent call is a stub, and it mints its own session id | Component-WebSocket-Transport, Component-Infra-Stacks | Verified | `handlers/websocket-handler.ts:109,115` |
| W5 | The browser hook neither presigns nor uses Cognito, though connect requires IAM | Component-WebSocket-Transport, Contract-WebSocket-API | Verified | `hooks/useWebSocket.ts:75`; `services/cognitoAuth.ts:76` (never called); `agent-stack.ts:62` |
| W6 | Server and client payload fields disagree (`sessionId`/`agentCoreSessionId`, `state`/`newState`, `agent_turn_complete`) | Component-WebSocket-Transport | Verified | `websocket-handler.ts:115,121,128`; `useWebSocket.ts:41,56` |
| W7 | Message length: the contract and client allow 2,000 characters; the server allows 500 | Contract-WebSocket-API | Verified | `specs/001-max-height-ai-character/contracts/websocket-api.md:65,209`; `components/TextInput.tsx:10`; `websocket-handler.ts:7,97` |
| W8 | The hard stop deletes a literal policy name, treats a missing policy as success, and touches only the guest role (#61) | Component-Infra-Stacks, Gotchas | Verified in code; synthesized hash-suffixed name unverified here (no synth run) | `cognito-stack.ts:71`; `budget-stack.ts:51-58,68-69` (lines as of `4d5a035`) |
| W9 | Budget notifications are at 50%, 80% and 100% of a $10 monthly amount | Component-Infra-Stacks | Verified | `budget-stack.ts:114,123,132,143` |
| W10 | The $5/$8 alarms and $10 hard stop are limits a caller cannot step around | Concept-Budget-Ceiling | **Refuted; corrected in wiki `78d29ac` (D3)**. The alarm routing was fixed by #62; the hard stop is still unenforceable | `budget-stack.ts:51-58,143-146`; #61 |
| W11 | Prompt caching is unconfigured; the system prompt (~2,990 tokens) is below Haiku 4.5's 4,096-token checkpoint minimum | Concept-Budget-Ceiling, Decision-LLM-Model-Selection, Source-Strands-Harness-SDK-Docs | No cache config: Verified. Token count and minimum: Unverified (S2) | `index.ts:96-104` has no cache option; `personality/systemPrompt.ts` is 11,171 bytes, consistent with the wiki's character count |
| W12 | The runtime uses the global Haiku 4.5 cross-Region profile with a 250-token reply cap | Component-Agent-Runtime, Decision-LLM-Model-Selection | Verified | `index.ts:96-97` |
| W13 | The live handler performs no personality post-processing or stutter injection (#42) | Concept-Personality-Gate, Source-Strands-Harness-SDK-Docs | Verified | `index.ts` has no reference to either function |
| W14 | `reply.first_token` spans the whole invocation, not the first token (#45) | Component-Agent-Runtime, Concept-Observability | Verified | `index.ts:199,203,215` |
| W15 | Disconnect cancels the invocation and tools receive the cancel signal | Component-Agent-Runtime, Source-Strands-Harness-SDK-Docs | Verified | `index.ts:61,72,83,188,204` |
| W16 | Strands SDK is pinned at 1.19.0, which is the latest release | Source-Strands-Harness-SDK-Docs, Decision-Strands-SDK | Pin Verified. "Latest" **Refuted** 2026-10-09 (D12): 1.20.0 was published 2026-10-08 | `packages/agent/package.json:17`; `npm view @strands-agents/sdk time` |
| W17 | `aws-cdk-lib` has no typed runtime `platformVersion`, so an override is needed | Guide-Deployment, Decision-AgentCore-Runtime-V2 | Verified | infra resolves 2.270.0; `aws-bedrockagentcore/lib/bedrockagentcore.generated.d.ts` has 0 `platformVersion` matches |
| W18 | The constitution names AgentCore CLI for agent deployment | Decision-AgentCore-Runtime-V2, Guide-Deployment, Source-Tasks-001 | Verified | `.specify/memory/constitution.md:233` |
| W19 | Speech input is not wired into the app | Component-Speech-Input | Verified | `App.tsx:8,357` renders only `TextInput`; `components/MicButton.tsx` is imported nowhere |
| W20 | Guest Polly access is limited to the neural engine and one voice, on resource `*` | Contract-Polly-TTS, Component-Infra-Stacks | Verified | `cognito-stack.ts:48-60` |
| W21 | The browser calls Polly directly | Component-Audio-Chain, Contract-Polly-TTS | Verified | `hooks/useAudio.ts:13` → `services/pollyTts.ts` |
| W22 | The frontend distribution sets a content security policy | Component-Infra-Stacks | Verified; its content gap was recorded in wiki `78d29ac` (D9) | `frontend-stack.ts:22-24` |
| W23 | The Organization constraint on the free plan: creating one conflicts with the budget ceiling | Concept-Credential-Hygiene | Verified against constitution; mechanism gap (D10) | `.specify/memory/constitution.md:27-28,185` |
| W24 | V2 Regions, cold start, image size, architecture, port, startup deadline and env-var limits | Decision-AgentCore-Runtime-V2, Source-AgentCore-Platform-2026 | Unverified | AWS documentation, at plan time |
| W25 | Idle-session timeout: the service default is shorter than the decided 1800 s | Guide-Deployment, Decision-AgentCore-Runtime-V2, Gotchas | Unverified (default); decided value is consistent with spec 001's 30-minute cap | AWS documentation, at plan time |
| W26 | The runtime role needs `bedrock:ListAsyncInvokes` for warm-up; deploy must poll the runtime until ready and confirm `platformVersion` | Component-Agent-Runtime, Guide-Deployment | Call in code: Verified (`bedrock/warmup.ts`). IAM and deploy behavior: Unverified | AWS documentation, at plan time |
| W27 | Haiku 4.5 is Active, and "EOL no sooner than" is a floor, not a date | Source-Bedrock-Model-Lifecycle, Decision-LLM-Model-Selection | Unverified (FR-007) | Model card and lifecycle page |
| W28 | Claude bills through AWS Marketplace | Concept-Budget-Ceiling, Source-Amazon-Nova-Lite | Unverified; bears on the Free-plan Marketplace exclusion (FR-028, D11) | Billing data or AWS documentation |
| W29 | Unit prices: Nova 2 Lite, Haiku 4.5 including cache rates, Nova 2 Sonic, Nova 2.5 Sonic (announced at Nova 2 Sonic's price), Polly Neural (speech marks billed like speech), Runtime V2, Memory, web search | Source-Amazon-Nova-Lite, Decision-LLM-Model-Selection, Source-Nova-Sonic, Source-Amazon-Polly, Source-AgentCore-Pricing, Source-AgentCore-Web-Search-Tool | Unverified (FR-007; human-read) | Pricing pages |
| W30 | Polly Neural's 12-month free tier may apply if the account is eligible | Source-Amazon-Polly, Decision-Polly-Voice, Gotchas | **Conflict with builder-cited fact (D5)** | AWS Free plan documentation (builder-cited) |
| W31 | Nova 2 Sonic: in-Region only, a per-connection time limit, no Guardrails, no visemes. AWS says Nova 2.5 Sonic keeps "the same API surface, voices, and language support" | Source-Nova-Sonic | Unverified (S3, FR-007) | Model card; Nova 2.5 Sonic service card |
| W32 | Nova 2 Lite Guardrails support is unconfirmed | Source-Amazon-Nova-Lite | Unverified (FR-007; gates S1) | AWS documentation |
| W33 | `CountTokens` is unsupported for cross-Region-only Claude models | Gotchas, Decision-AgentCore-Runtime-V2 | Unverified; S2 uses invocation-reported usage regardless | AWS documentation |
| W34 | Strands caching `strategy: 'auto'` skips application inference profile ARNs; native invocation limits reset per call | Source-Strands-Harness-SDK-Docs | Unverified (check the 1.19.0 `.d.ts` at plan time) | SDK type definitions |
| W35 | AgentCore Memory and Strands session persistence are alternatives for the same job | Source-AgentCore-Platform-2026, Source-Strands-Harness-SDK-Docs | Resolved under Q8: AgentCore Memory for long-term memory, runtime state for in-session history (research.md W35; FR-014) | AWS and SDK documentation |
| W36 | AgentCore Runtime accepts browser OAuth over WebSocket | Source-AgentCore-Bidirectional-Streaming | Unverified (Q4) | AWS documentation |
| W37 | Nova 2.5 Sonic: same Regions and price as Nova 2 Sonic, model ID `amazon.nova-2-5-sonic`, a 256K context window, and governed by the current lifecycle policy (Legacy period of six months or 45 days) | Source-Nova-Sonic, Source-Bedrock-Model-Lifecycle | Unverified (FR-007). No Bedrock model card existed on 2026-10-09; the ID appears only in Strands examples and the context window only in the announcement. The policy's 45-day period is Verified | Nova 2.5 Sonic model card, when published; [Bedrock model lifecycle](https://docs.aws.amazon.com/bedrock/latest/userguide/model-lifecycle.html) |
| W38 | Strands `BidiAgent` is GA in Python only; the TypeScript SDK has no bidirectional agent | Source-Strands-Bidi-Agents, Decision-Strands-SDK | Verified 2026-10-09 | 1.19.0 `dist/**/*.d.ts` declares no Bidi type (the only "bidi" match is a comment in `mime.d.ts`); none of 1.20.0's 43 `exports` subpaths mentions bidi, realtime, voice or audio (`npm view @strands-agents/sdk@1.20.0 exports`) |

## Wiki Discrepancies to Log

Found while writing this spec, against wiki clone `2bac2b4`. D3, D8, D9 and D12 have since been corrected and logged; the other items require builder approval before publication under FR-040. FR-040 sets the timing: code-verified items before `/speckit.plan` (completed in wiki `78d29ac`, Log 56), builder-cited AWS facts during plan research. Builder-cited AWS facts below are themselves re-verified under FR-007 before the wiki states them as fact. Rows D3 and D4 were re-checked on 2026-10-04 against wiki `abf3608`, after wiki commit `c6c193c` (Log 46) recorded the #62 fix.

| # | Kind | Owning page (others affected) | Discrepancy | Evidence |
| -- | ---- | ----------------------------- | ----------- | -------- |
| D1 | Gap | Decision-LLM-Model-Selection (Component-Agent-Runtime, Decision-AgentCore-Runtime-V2, Source-Amazon-Nova-Lite, Gotchas) | No page says the AWS Free plan does not support global or geographic cross-Region inference. Every page assumes the global Haiku 4.5 profile the code uses (`index.ts:96`) is invocable. | AWS "Supported AWS services for Sign up for AWS (new)" (builder-cited) |
| D2 | Gap | Source-Amazon-Nova-Lite (Decision-LLM-Model-Selection) | Nova 2 Lite's in-Region model ID `amazon.nova-2-lite-v1:0` on `bedrock-runtime` is absent; the page prices only global cross-Region inference. Also absent: Haiku 4.5 being in-Region only via the `bedrock-mantle` endpoint. | Nova 2 Lite and Haiku 4.5 model cards (builder-cited) |
| D3 | **Resolved 2026-10-11**, wiki `78d29ac` (Log 56) | Concept-Budget-Ceiling | The old page called the $5/$8 warnings and the broken $10 hard stop unbypassable (`Concept-Budget-Ceiling.md:152-154` at `abf3608`). The correction explains the policy-name mismatch, false success, and the WebSocket Lambda path still outside the stop. The code itself is **not** fixed (#61, W8). | `budget-stack.ts:51-58`; `cognito-stack.ts:71`; W8 |
| D4 | **Resolved 2026-10-03** by wiki `c6c193c` (Log 46) | Component-Infra-Stacks | It was incomplete. It recorded #61 but omitted that the 50% and 80% notifications reached the hard-stop topic (Plan 1 F1), that no email subscriber existed (F2), and that the publish grant was missing (F3). The page now records all three and the fix (lines 65-86 at `abf3608`). No action. | `budget-stack.ts:86-89,104,143-146` |
| D5 | Conflict with builder-cited fact | Source-Amazon-Polly (Decision-Polly-Voice, Concept-Budget-Ceiling, Decision-LLM-Model-Selection, Source-Amazon-Nova-Lite, Source-Nova-Sonic, Gotchas) | Pages treat Polly Neural's 12-month free tier as possibly applying "if the account is eligible". No page mentions the post-2025-07-15 Free plan, whose accounts receive "Always Free" offers and credits, not 12-month trials. | AWS Free plan documentation (builder-cited) |
| D6 | Gap | Concept-Budget-Ceiling | AWS Budgets includes credits by default (`IncludeCredit`), so a $10 budget on a credit-funded account shows near-zero spend and never fires. The page says the account-wide budget and hard stop are "unaffected" by Marketplace billing; that holds only gross of credits. | AWS Budgets documentation (builder-cited) |
| D7 | Gap | Concept-Budget-Ceiling | Budgets data refreshes up to three times a day with hours of lag, so the hard stop is a lagging backstop. No page says so or names an in-path breaker. | AWS Budgets documentation (builder-cited) |
| D8 | **Resolved 2026-10-11**, wiki `78d29ac` (Log 56) | Concept-Observability (Component-Infra-Stacks, Gotchas) | The wiki now records that neither Lambda explicitly configures log retention or level, and cites AWS's default indefinite CloudWatch retention and storage charges. The deployment's retention policy and projected cost are still to be decided under FR-022. | Code search; [AWS Lambda log-cost guidance](https://aws.amazon.com/blogs/compute/optimizing-your-aws-lambda-costs-part-2/) |
| D9 | **Resolved 2026-10-11**, wiki `78d29ac` (Log 56) | Component-Infra-Stacks (Component-Audio-Chain, Gotchas) | The wiki now records that the CSP omits Polly from `connect-src` while the browser calls Polly directly. This predicts a deployed voice failure once the path has working credentials; it is **not** a browser-tested failure. FR-032, FR-036 and FR-050 own the fix. | `frontend-stack.ts:24`; `hooks/useAudio.ts:13`; `services/pollyTts.ts:28` |
| D10 | Gap | Concept-Credential-Hygiene | The page says creating an Organization on the free plan conflicts with the budget ceiling. The constitution says it expires remaining credits (`constitution.md:27-28`). The builder-cited fact is that joining Organizations upgrades the account to the Paid plan automatically. The mechanism is missing, and whether credits survive the upgrade is unverified; if AWS contradicts the constitution, that is an FR-002 amendment, not a wiki edit. | `.specify/memory/constitution.md:27-28,185`; AWS Free plan documentation (builder-cited) |
| D11 | Gap | Concept-Budget-Ceiling (or a new source page, proposed to the builder) | No page records the Free plan's lifecycle (it ends after 6 months or when credits run out, then the account closes unless upgraded within 90 days) or its exclusion of certain charge-incurring Marketplace offers, which may bear on Claude (W28). | AWS Free plan documentation (builder-cited) |
| D12 | **Refuted; corrected 2026-10-09** in wiki Log 54 | Source-Strands-Harness-SDK-Docs | It said 1.19.0 "is still the latest release", but 1.20.0 was published on 2026-10-08 (W16). Found by this spec's own verification record, after the original D1–D11 pass. The page now dates both releases, and the pin is unchanged. | `npm view @strands-agents/sdk time`; `packages/agent/package.json:17` |

Not discrepancies, checked and recorded here so they are not re-investigated:

- The wiki's "the constitution mandates AgentCore CLI" is accurate (W18).
- The message-length disagreement is recorded correctly on Contract-WebSocket-API; it was this spec's earlier draft that was wrong.
- Decision-Strands-SDK's stale 1.4.0/1.15.0 references are already flagged on that page and on Source-Strands-Harness-SDK-Docs.

## Wiki Pages to Update After the Access Decision

These pages describe the guest (unauthenticated) access the builder removed on 2026-10-03 (FR-041). They were true when written, so they are **not discrepancies** and are not logged as such. After the access decision is published (FR-056), each is updated under FR-040's approval rule. Found by searching the wiki clone (`2bac2b4`) for "guest", "Cognito" and "unauthenticated" on 2026-10-03; line numbers refer to that clone.

| Page | What describes guest access |
| ---- | --------------------------- |
| Component-Infra-Stacks | CognitoStack as a guest identity pool with an unauthenticated role (17, 78-85); the hard stop's unauthenticated-role target (30-36, 64, 70-72) |
| Component-WebSocket-Transport | Guest credentials and the presigning helpers (27, 45-46, 99) |
| Contract-WebSocket-API | Auth by guest credentials, and the guest-identity connection lifecycle (24, 31) |
| Concept-Budget-Ceiling | A hard stop "such as disabling the Cognito guest role" (23-24) |
| Concept-IP-And-Legal-Posture | "Cognito guest identity plus per-session caps, not full public user accounts" (35, 48) |
| Concept-Credential-Hygiene | Runtime access tied to the friends-and-family posture (35-36); update after the P11 amendment (FR-055) |
| Guide-Deployment | CognitoStack as the guest identity pool (73) |
| Source-Constitution | P7's guest identity and the Auth row (47, 75); update when the amendment is ingested |
| Feature-Max-Height-Core | `/invocations` accepts unauthenticated, client-supplied identity (36); update when #55 is resolved |
| Gotchas | The #61 row names the unauthenticated role's policy (121); revisit once that role is removed |

These are not updated:

- `Log`, which is append-only.
- Source-Initial-Plan and Source-Infra-Plan, which summarize point-in-time documents.

Pages that use "guest" only as a word for the person talking to Max (Component-Agent-Runtime:137, Gotchas:124, Source-Strands-Harness-Docs, Concept-Budget-Ceiling:190) need at most a terminology refresh.

**Governance sync 2026-10-11:** Wiki `6a0407f` (Log 59) updated the
constitution and its P2/P7/P11 concept pages. The infrastructure and transport
pages still describe the as-built guest code, with the new access requirement
marked separately; the WebSocket contract labels spec 001's guest auth as
superseded. The table records the original 2026-10-03 discovery, not a claim
that every implementation follow-up is complete. The access Decision page and
remaining as-built updates wait for implementation and FR-056 close-out.
