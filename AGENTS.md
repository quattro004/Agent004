# AGENTS.md

## Project overview

Max Height is a clone of Max Headroom and is a non-commercial fan project: an interactive AI character web experience.

This is a pnpm workspace monorepo:

- `packages/frontend` — React + Vite web app
- `packages/agent` — Strands agent (Bedrock/AgentCore runtime)
- `packages/infra` — AWS CDK infrastructure
- `packages/repo-tools` — repository hygiene tooling (wiki linter)

## Source of truth (read before coding)

1. `.specify/memory/constitution.md` (non-negotiable principles) — supreme.
2. **The GitHub wiki** — <https://github.com/quattro004/Agent004/wiki>. Current-state truth for completed work.
3. Relevant feature folder in `specs/` (spec/plan/tasks/clarifications) — authoritative _while_ a feature is being implemented; frozen and point-in-time afterwards.
4. `docs/` (supporting background only)

When the wiki and a _completed_ spec disagree, the wiki wins **and the
disagreement is appended to the wiki's `Log` page** rather than silently
resolved.

If behavior, thresholds, or architecture choices are not defined there, do not invent them — ask for clarification or propose a spec update.

## The wiki

> **What the wiki is for:** A page earns its place if it holds **what someone
> would otherwise have to re-learn** — how Max Height works now, why it is that
> way, or what will bite you, and that is not already readable in one repo file.
> The wiki is where project knowledge learned by doing lives; it is not a
> summary of what is already written down.

The wiki is the project's compounding knowledge base. It is a **separate git
repo** cloned to a gitignored `./wiki` directory. Its default branch is
`master`, not `main`.

The pattern comes from Karpathy's ["LLM wiki" idea file](https://gist.github.com/karpathy/442a6bf555914893e9891c11519de94f):
three layers (immutable raw sources, an LLM-owned wiki, a schema the human and
LLM co-evolve), three operations (ingest, query, lint), and an `Index` plus a
`Log` to navigate them. Our adaptations are deliberate — see
`Source-LLM-Wiki-Pattern` on the wiki for what we kept, changed and dropped.

**External sources arrive as research, not as a reading list.** The original
pattern assumes you drop articles into a folder. Here, outside knowledge shows
up because someone building on the project went and found it — AWS or SDK
documentation, an upstream changelog, a GitHub issue that explains a behavior.
Treat that the same as any other ingest: cite it, give it a `Source-*` page
only if it is an **external** source still referenced by a Decision, and update
the one page that owns the fact. In-repo files are linked directly from the
owning page, never summarized as `Source-*` pages. Research that only ever
reaches a pull request description has evaporated.

**Session start ritual:** ensure `./wiki` is cloned, run
`git -C wiki fetch origin` and `git -C wiki status -sb`, and fast-forward with
`git -C wiki pull --ff-only` if clean and behind; then read the wiki's `Index`
page. Check `Gotchas` before rediscovering a known trap.

The workflows, documented in full on the wiki's `Wiki-Conventions` page and
available as the **`wiki` skill** (`.github/skills/wiki/`, or the `/wiki`
prompt):

- **Ingest** — read the new source → update the **one** page that owns the fact and link from elsewhere (only create/refresh a `Source-*` page for external sources still referenced by a Decision) → update `Index` → append a one-sentence row to `Log` stating _why_ (no edited-page lists) → `pnpm run wiki:lint` → push with plain `git`.
- **Query** — read `Index` first, drill in, answer **with citations**. If the answer is durable, file it back on the owning page.
- **Record a trap** — write it on the page that owns it and add a one-line pointer in `Gotchas`, in the same change; prune the `Gotchas` row once the trap is fixed in code.
- **Remove stale pages** — removal is a normal operation. Fold any lasting conclusion into the owning Decision or Component and delete pages whose subject is gone or superseded, rather than marking them historical.

**Wiki or Spec Kit?** Use Spec Kit (`specs/NNN-*`, feature branch, full
pipeline) for a new user-facing capability, a new AWS resource or cost-model
change, work needing a constitution check, or work needing research first.
Use the wiki (a `Feature-*` page plus GitHub issues, no branch) for changes to
existing behavior, bug fixes, refactors, tooling, dependency and CI work, and
documentation.

**Wiki edits are live.** Wikis have no branches, no pull requests and no CI, so
a push publishes immediately — and wiki content therefore goes public _before_
the main-repo PR that accompanies it merges. If that PR is reworked, revert the
wiki separately via its own git history.

## Setup and core commands

| Task                     | Command                 |
| ------------------------ | ----------------------- |
| Install dependencies     | `pnpm install`          |
| Run full validation gate | `pnpm run validate`     |
| Lint                     | `pnpm run lint`         |
| Format check             | `pnpm run format:check` |
| Type-check               | `pnpm run typecheck`    |
| Build all workspaces     | `pnpm run build`        |
| Test all workspaces      | `pnpm run test`         |
| Lint the wiki            | `pnpm run wiki:lint`    |

`wiki:lint` is deliberately **not** part of `validate`: the `wiki/` clone is
optional and gitignored, so `validate` must pass without it.

The wiki is an ordinary git repo cloned to `./wiki`, so it needs no tooling of
its own — use `git -C wiki` and you cannot mistake it for the main repo:

```sh
git clone https://github.com/quattro004/Agent004.wiki.git wiki   # first time
git -C wiki fetch origin && git -C wiki status -sb               # check state
git -C wiki pull --ff-only                                       # update if clean & behind
git -C wiki add -A; git -C wiki commit -m "Message"; git -C wiki push
```

Separate those last three with `;`, not `&&`: `commit` exits non-zero on a
clean tree, so `&&` silently skips the push and the wiki looks published when
it is not.

Package-level commands:

- Frontend: `cd packages/frontend && pnpm run dev` / `pnpm run test` / `pnpm run test:e2e`
- Agent: `cd packages/agent && pnpm run dev` / `pnpm run test`
- Infra: `cd packages/infra && pnpm run build` / `pnpm run test` / `npx cdk diff -c budgetAlertEmail=<owner email> -c cognitoDomainPrefix=<prefix> -c googleClientId=<client id>` (every `cdk synth`, `diff` and `deploy` needs all three; never commit the owner address). Add `-c publishSite=true` only when deploying `MaxHeight-Frontend` with a finished `MAX_HEIGHT_DEPLOY=1` frontend build; without it no stack reads `dist`
- Repo tools: `cd packages/repo-tools && pnpm run test`

## Releases and manual deploys

- Releases of `MaxHeight-Agent` and `MaxHeight-Frontend` go through `.github/workflows/release.yml` (spec `specs/004-continuous-delivery`). It stays off (the repository variable `RELEASE_ENABLED` must be exactly `true`; it does not exist until the owner sets it) until the owner finishes the supervised pilot. The workflow is live the moment it merges, so `gh workflow disable` alone cannot stop the merge's own CI run. The gate job's `if:` and the concurrency group must both test it and stay equal (`release-workflow.test.ts`).
- A manual deploy of Agent or Frontend must pass `--role-arn arn:aws:iam::<acct>:role/cdk-hnb659fds-cfn-exec-role-<acct>-us-west-2`. CloudFormation otherwise reuses the narrow service role stored on the stack, which cannot make every change.
- Never pass or trust a `cdk-*` bootstrap role from a delivery role. The delivery roles must not be able to reach the bootstrap admin chain.
- The two released stacks publish assets under the bucket key prefix `md-release/` and image tag prefix `md-release-` (`CliCredentialsStackSynthesizer` in `max-height-app.ts`); `prepare` may write the shared bootstrap bucket only under that prefix. In the release store `prepare` writes only `candidates/*` and `pointers/latest-candidate.json`, and only `release` may write `releases/*` and `pointers/known-good.json`. Do not widen either (`delivery-stack.test.ts`).
- Infrastructure stacks (`MaxHeight-Cognito`, `MaxHeight-Delivery`, budget and hard stop) stay a manual deploy; the workflow never touches them.
- **Decisions live in the tested CLI** (`packages/infra/lib/delivery/`, exit 0 ok, 1 refusal, 2 bad input). `release.yml` and `.github/scripts/release-lib.sh` stay thin glue, and neither is linted or unit tested. Call AWS through `aws_run`, write and read records through `record_put`/`record_get` (the ETag chain), and give a `while read` loop its input on fd 3 (`<&3`) so `aws` and `gh` cannot swallow it.
- **`errexit` is off inside `$(...)`, `if` conditions and `&&`/`||` lists.** A read that feeds a decision (`git diff`, a store read) must run at the step's top level, write to a file, and let the CLI treat a missing file as an error. A failed `git diff` in `$(...)` once classified a persona change as routine.
- **Never pass an ARN between jobs as a job output.** The runner drops any output containing a masked value, and the account ID is masked; pass the change set UUID.
- **Only a run that can prepare joins the `max-height-production` concurrency group**; every other run takes `release-ignored-<run_id>`, so a skipped run cannot replace the one pending candidate. Keep the group expression equal to the `gate` job's `if:`.
- **The site marker (`release.json`) is a content hash, not the commit SHA.** A SHA would change the site asset hash on every commit and defeat no-op classification.
- **`aws ecr batch-delete-image` exits 0 and returns HTTP 200 with a `failures` list**; read the list (`ImageNotFound` is success).
- **An image tag that existed before the run is not proof of its content.** cdk skips the build and the push when `md-release-<hash>` exists, so `prepare` runs `check-image-provenance` before it records a digest: an image this run built must match the registry, and a reused one must equal the known-good record's or the running image's digest. Do not remove it, and do not rely on `release` comparing the live image to the recorded digest alone; that is circular.
- **A header check reads values, not names** (`checkSecurity`), and `s3api get-object --version-id` needs `s3:GetObjectVersion`, which only `prepare` holds, on `md-release/*`.
- `deployment: false` on the `prepare` and `release` environment jobs is **unverified** until the pilot: the OIDC `sub` claim and the approvals API are still to be observed (`specs/004-continuous-delivery/tasks.md` T063). Do not treat it as proven.
- **Both GitHub roles pin the OIDC `ref` claim to `refs/heads/main`** (`delivery-stack.ts`), because the environment subject omits the branch. The `release` job re-reads `RELEASE_ENABLED` after approval, before any credentials.
- **Each change set is named `md-release-<releaseId>`, and `prepare` deletes every other `md-release-*` change set on the released stacks.** A release may execute only the change set `pointers/latest-candidate.json` names, so a superseded or refused one must not stay executable.
- **A reused image is vouched only as an `(assetHash, digest)` pair** (`check-image-provenance`). A digest that an attested release made under another hash does not count.
- The stories and the review that found these are on the wiki's `Component-Release-Workflow` (draft until the pilot).
- **`release.yml` does nothing unless the repository variable `RELEASE_ENABLED` is `'true'`**; the gate `if:` and the concurrency group both test it (C39).
- **Every step that uses a lib helper sources `release-lib.sh` itself**, and a loop reads its list from a file on a dedicated fd, never from stdin or a process substitution (`release-workflow.test.ts`).
- **The prepare role needs `ecr:DescribeRepositories`** on the bootstrap repository: the asset publisher resolves the repository URI before each push.
- **A validation error never echoes a field name or value from a stored record**; the text reaches the public log.
- **`prepare` trusts the known-good commit as the diff base only while production's live template hashes match it (C40); `plan-execute` rereads freshness itself (C41); the site archive carries an S3 `versionId` that `check-site-bundle` rechecks around the frontend stack (C42).** After that stack the check only detects.
- **Cleanup deletes only images the repository listing shows with every tag `md-release-*` and outside the keep set; a release record can protect an image but never makes one deletable**, because the prepare role writes `candidates/` records (C43).
- **Cleanup also keeps the digest the Agent runtime is running when it starts (`liveDigest`), and rechecks each image's tags with `check-image-tags` (a non-empty list, all `md-release-*`)** (C44). A manual Agent deploy publishes `md-release-*` images and bypasses the concurrency group, so never deploy the Agent by hand while a release runs. The prepare role's `PutImage` can still tag an unrelated image into the delete set; that is an accepted residual, deferred as T066.
- **`prepare` checks each change set's original template against the synthesized one (`check-change-set-templates`) and compares the recorded site archive version with `cdk.out/asset.<hash>` (C45)**; both assumptions are unverified until the pilot (T063). On a known-good mismatch the record's `deployedCommitBefore` is `unknown` (C46).
- **The summary sanitizer has no hex-neighbour exemption**: it removes only the two validated commit SHAs and the compare link, then scans everything else strictly (C46).

## Required engineering workflow

**Open every piece of work by naming the methodology.** Before writing code,
state (a) whether this needs a spec and (b) what the failing test is. Both
questions get answered in your first response, even when the user didn't raise
them.

- If a Spec Kit trigger fires — new user-facing capability, new AWS resource or
  cost-model change, a required constitution check, or research needed first —
  **recommend `/speckit.specify` before coding.** Name the trigger and the
  concrete cost of skipping it (typically an invented hard number, or a
  constitution check never run).
- The user can decline either methodology, but only **explicitly and with a
  reason**, recorded in the PR or issue. Silence is not consent. Push back once,
  then respect the decision and note the exception.
- Use TDD for production code: **RED → GREEN → REFACTOR**. Its subject is **behavior** — a change with no behavioral delta (removing an unimported dependency, a rename, formatting, docs) cannot have a RED test, so name that out loud and state the check replacing it rather than manufacturing one. See the `tdd` skill.
- Add or update tests for any non-trivial behavior change.
- Reuse existing patterns/helpers before introducing new abstractions.
- Never call a deprecated API. `@typescript-eslint/no-deprecated` enforces
  this through each package's `tsconfig.eslint.json`, which covers sources,
  tests and configs; a new TypeScript file outside those globs is not
  type-checked. Do not silence it with a disable comment — use the replacement
  the deprecation names.
- Agent spend safety: provider `maxTokens` bounds one model call, not a tool
  loop. SDK invocation limits are checked between turns and can overshoot;
  do not claim a strict ceiling from those limits alone. Reused Agents report lifetime `accumulatedUsage`,
  so prove per-invocation accounting before enabling reuse (see wiki
  `Component-Agent-Runtime`).
- A geographic Bedrock `us.` inference profile is not interchangeable with a
  `global.` profile: grant the profile in the source Region and the underlying
  foundation-model ARN in every US destination Region, conditionally through
  `bedrock:InferenceProfileArn`. Never retain the global profile's Region-less
  ARN pattern when adopting a `us.` model.
- `ControlTable.putSession` creates only absent items. Updates/replacements must
  pass the previously read snapshot; a condition conflict is not success and
  must not replay model work that has already spent money.
- A cancelled Strands turn **resolves** with `stopReason: 'cancelled'` rather
  than throwing, so abort handling must inspect the result as well as `catch`.
  An error after response headers are sent must end the response, never
  `writeHead` again, which crashes the process (wiki `Gotchas`).
- Do not hide failures with broad catches or silent fallbacks; surface errors clearly.
- Keep dependency hygiene strict: review new dependencies and keep `pnpm-lock.yaml` committed.

## Dependencies and advisories

`AGENTS.md` states the rules; the wiki's `Concept-Supply-Chain-Discipline`
tells the story, with dates and worked examples.

- **A red `pnpm audit` on an unchanged commit is news, not a regression.** It
  queries the live advisory database. Check the patched version's npm publish
  date before assuming new exposure — fixes often ship weeks before disclosure.
- **Add a new `@aws-sdk/client-*` at the version the lockfile already resolves
  for the others** (`pnpm add <pkg>@<x.y.z>`, then restore the `^x.y.z`
  specifier). The SDK publishes daily, and a plain `pnpm add` takes the newest
  release, which pulls a second `@aws-sdk/core` alongside the existing one.
  Dependabot's `dependencies` group then bumps all clients together.
- **pnpm will not re-resolve a transitive dependency the lockfile already
  satisfies.** `pnpm update <pkg> -r` and `--depth Infinity` both no-op on one.
  Use an `overrides:` entry in `pnpm-workspace.yaml` (pnpm 11 reads them nowhere
  else). Two vulnerable major lines need a selector override per line; a
  convergence override (`"pkg@": <exact version>`) takes one exact version.
- **A duplicate that is only stale needs `pnpm dedupe`, not an override.** When
  a second copy (such as a second `@aws-sdk/core`) is held by a range the newer
  copy already satisfies, `pnpm dedupe` collapses it with no override to remove
  later; preview it with `pnpm dedupe --check`. Use an override only when a
  range or exact pin actually excludes the version you want.
- **An override is normally a one-time nudge.** Once the lockfile holds the
  patch, remove it in the same PR or the next one, and verify no resolved
  version changes and `pnpm audit` stays clean. Keep one only while a parent
  still requires the vulnerable line (an exact pin or an unpatched major).
  A cross-major override must be scoped to that parent and its API
  compatibility verified with affected behavior tests.
- **Keep `@opentelemetry/api` at the exact version ADOT pins.** ADOT
  registers the global tracer provider through its own API copy, and a newer
  API minor's `getGlobal` rejects an older-minor global, so our spans go to a
  silent no-op tracer that no test catches. `pnpm peers check` must be clean
  after any OpenTelemetry bump.
- **No patch? Ask whether a fresh install would even have the package.** A
  lockfile can keep an optional peer that fresh resolution never adds. Probe
  with `pnpm add <parent>@<version> --lockfile-only` in an empty directory. A
  `-` override does not remove such a peer, and remove/re-add re-resolves the
  parent's whole subtree. Prune the unreachable entries instead, and prove the
  result with `pnpm install --frozen-lockfile` in a clean `git worktree`. If
  the dependency is required, check whether its parent uses only APIs that
  remain compatible with a maintained major before overriding that edge.
- **Dependabot PRs arriving do not prove security updates are on** — that half
  is a repo setting, not `dependabot.yml`. Verify settings and the alert list
  directly rather than inferring either from the other:

```sh
gh api /repos/quattro004/Agent004/vulnerability-alerts          # 204 = on, 404 = off
gh api /repos/quattro004/Agent004 --jq '.security_and_analysis.dependabot_security_updates'
gh api /repos/quattro004/Agent004/dependabot/alerts             # [] only when nothing is open
```

- **A green `Audit` job does not mean a clean alert list — read both.** GitHub
  does index our pnpm 11 `pnpm-lock.yaml` (first alert 2026-10-31,
  `manifest_path: pnpm-lock.yaml`), so Dependabot alerts and the `Audit` CI job
  are two independent transitive-advisory checks that disagree by design: the
  alert list reports every severity, while CI runs
  `pnpm audit --audit-level=moderate` and exits 0 on a `low`.
- **Do not trust an alert's `scope` on a lockfile-only manifest.** GitHub
  labelled alert #1 `runtime` for a `packages/infra` jest devDependency.
  Establish reach with `pnpm why <pkg> -r` before treating an alert as
  shipping code.
- **An unpatchable advisory is a decision to record, not a task to retry.**
  When `first_patched_version` is `null` there is nothing to bump to; choose
  between accepting it, dismissing it in the UI with a reason, and removing the
  parent dependency — and write down which, with its reach and severity.

## When a guard test earns its keep

Most tests here assert **behavior** and need no justification. A **guard test**
asserts on configuration, dependencies, or toolchain state —
`mcp-config.test.ts`, `workflow-pins.test.ts`, `toolchain.test.ts`,
`speckit-hooks.test.ts`. They are cheap to write and easy to over-produce; two
have been written and deleted in review (wiki `Log` entries 25 and 28).

A guard test must satisfy **all four** conditions:

1. **We author the file it guards.** Not generated, not vendored, not a third
   party's.
2. **The failure names a human mistake, and the fix is an action we are allowed
   to take.** A guard whose red build pressures someone toward a forbidden
   remedy is worse than no guard.
3. **No earlier or cheaper gate already catches it.** If `tsc`, ESLint, the
   build, or the package manager fails on the same mistake, the guard is
   redundant.
4. **It does not expire.** If planned work makes it redundant, it is scaffolding,
   not a guard.

**Corollary for TDD.** RED → GREEN requires a failing test to _drive_ the
change; it does not require that test to survive it. When the change is a
deletion or a config edit, the test is often scaffolding. Delete it in REFACTOR
and keep the reasoning in the PR or on the wiki. Never delete a test that pins
behavior.

## Code reviews are not artifacts — their findings are

A code review is transient. The repo does **not** check review documents in,
and `docs/reviews/` is not a place to put one. A review that produced nothing
durable produced nothing.

Before a review session ends, convert every finding that matters into something
with an owner:

- a task in the relevant `specs/NNN-*/tasks.md`,
- a GitHub issue (ask first — see the issue-tracking rule),
- or a wiki page, if the finding is durable project knowledge.

**Never cite a review file as the source of a task.** Spec 003's Phase 15 cites
`docs/reviews/2026-11-15-agent-infra-deployment-review.md`, which was never
committed; a reader cannot check a Phase 15 task against what the review
actually said (`tasks.md` deviation C21). Cite the clarification session, the
spec section or the issue instead — all of which are in git.

**A review finding is not implemented because a review happened.** Verify
against the code before treating one as closed, exactly as with a `[x]` task
below.

## Trust, but verify, task status and wiki claims

A task marked `[x]` in `tasks.md` is a claim, not proof (see the deviations
table in `specs/001-max-height-ai-character/tasks.md` and wiki `Gotchas`).
Before building on one, confirm the code exists — grep for the import, not just
the `package.json` entry. When you find drift, record it in the deviations table
at the top of `tasks.md` (`C1`, `C2`, …) and split the task rather than silently
re-scoping it.

**A wiki page is a claim too.** It is the best current summary, not proof: the
wiki has recorded APIs that never existed (`Source-Strands-Harness-SDK-Docs`,
corrected 2026-10-01). Before a wiki claim drives a decision, a spec
requirement or code, verify it against the code (`file:line`), the pinned
package's `.d.ts`, or a primary source, and cite what you checked. Reuse the
wiki's research rather than redoing it. Just confirm the facts a decision depends on.

- When the wiki is wrong, correct the owning page **and** append the
  disagreement to `Log`. When it is silent, that is an ingest. Either way, get
  approval before pushing the wiki.
- Unverified wiki claims may inform a spec only when labelled as unverified.
  Verification then becomes plan or research work.
- Verification happens at the point of use. Issue #58 proposes a periodic
  sweep; until it lands, nothing else catches a stale page.

## External facts go stale — verify before relying on them

Package names, versions, prices and service limits in `specs/` were true when
written. When a spec drives an external action (install, deploy, API call),
check the current reality first and update the spec in the same change.

- **Some AWS pricing tables render client-side.** Research missing rates with
  AWS's public regional Price List offer files; no account credentials are
  needed. Check free-tier conditions on the official pricing page, and keep
  spec-required human confirmation separate from automated verification. Ask
  for a browser read only when the primary sources leave a gap. See wiki
  `Source-AWS-Infrastructure-Pricing`. Prefer `aws___read_documentation` over
  a plain fetch for `docs.aws.amazon.com`.
- **A provider's own page is not a proxy for Bedrock's** — rates differ by
  Region, and Bedrock serves models the provider lists as retired.
- **"EOL no sooner than" is a floor, not a schedule.** The clock that matters is
  a Legacy model entering public extended access after ~3 months, at higher
  provider-set prices.

Stories on the wiki: `Decision-LLM-Model-Selection`,
`Source-Bedrock-Model-Lifecycle`, and `Gotchas`.

## Maintaining the Spec Kit toolchain

Read the wiki's `Guide-Spec-Kit-Iteration` before changing a feature's
artifacts after the `specify → clarify → plan → tasks` pipeline has run, and
`Decision-Spec-Kit-Upgrade` before upgrading. The rules:

- `speckit.plan` and `speckit.tasks` **regenerate destructively**;
  `speckit.analyze` is read-only; `speckit.converge` is append-only and is the
  default for closing code-versus-artifact drift.
- Upgrade with the manifest-aware path, never `specify init --here --force`:

  ```sh
  uv tool install specify-cli --force --from git+https://github.com/github/spec-kit.git@<tag>
  specify integration status                  # review before changing anything
  specify integration upgrade copilot --force
  specify extension update
  ```

- On Windows, use the `uv tool install` line above, never
  `specify self upgrade` (wiki `Decision-Spec-Kit-Upgrade`).
- Keep `.specify/scripts/powershell/*.ps1` pinned to **LF** in
  `.gitattributes`. Never relax it to quiet `integration status`; the
  advertised remedy, `--force`, overwrites real customizations.
- Never patch files under `.specify/extensions/` — `extension update` reinstalls
  without a diff. Our own skills and prompts go in `.github/skills/` and
  `.github/prompts/`, which no Spec Kit command deletes.
- Keep the default catalog (`extensions/catalog.json`) in
  `.specify/extension-catalogs.yml`, because that file **replaces** the built-in
  stack. Leave unvetted public catalogs at `install_allowed: false`.
- Never hand-edit `.specify/extensions.yml`; it is regenerated. Disable a hook
  in the extension's own config instead (git: `auto_commit` in
  `.specify/extensions/git/git-config.yml`). Hooks are pull-based, so a stale
  stanza is inert — do not add a CI guard for it.
- `.specify/feature.json` is machine-local and gitignored.

## MCP configuration

`.mcp.json` is for AI coding assistants only; it is not part of the build.

**There are two repo-shared MCP config files and they must be edited together.**
`.mcp.json` keys servers under `mcpServers`; `.vscode/mcp.json` uses VS Code's
`servers` key. Adding a server to one and not the other silently leaves that
client short. Parity is enforced by `packages/infra/test/mcp-config.test.ts`.

**Every entry in these two checked-in configs must be a plain HTTP endpoint.**
Do not add `stdio` servers that shell out to `uvx`, `npx`, or similar — that
makes a package manager a new onboarding prerequisite for every contributor.
This restriction applies to repo-shared configuration; it does not prohibit
personal or session-scoped stdio servers outside these files. Before using one,
review its source, version and dependencies, exposed tools and side effects,
data shared with the model provider, and possible service charges. Use
temporary, least-privilege AWS credentials per constitution P11. Do not commit
personal server entries or credentials. A team-shared stdio server would need
an explicit onboarding and security decision before changing the configs or
their test. Prefer AWS-hosted servers with OAuth over local proxies holding
credentials (constitution P11). See
`specs/001-max-height-ai-character/quickstart.md` § MCP servers.

## Git conventions

- Branches: `type/kebab-case-description` (e.g. `docs/agentcore-v2-infra-plan`).
- Commits: Conventional Commits (`docs:`, `fix:`, `feat:`).
- Explain _why_ in the body, not just what; note trade-offs taken.

**`main` is protected — never push to it directly.** Since 2026-09-30 the
"Main Branch Protection" ruleset requires a pull request and requires the `CI`
and `Audit` checks to pass before merge. Branches are deleted on merge. A repo
admin can bypass, but bypassing is a deliberate act with a reason, not a way
around a red build.

- `pnpm audit` hits the live advisory database, so a new advisory can turn every
  open PR red at once. That is the gate working: fix the advisory rather than
  bypassing, unless the fix is blocked upstream.
- Required checks match the Actions **job name**. Renaming `CI` or `Audit`
  without updating the ruleset leaves the old check pending and blocks merging.
  See the wiki's `Guide-Validation-Gate`.

## TypeScript types

- Prefer the SDK, API, or domain type that already defines a value. Use
  `unknown` only at an untrusted external boundary, then validate and narrow
  before reading fields. Prefer `unknown` over `any` when the shape is truly
  not known.
- Do not replace a known SDK/API type with `unknown` merely to make code compile.
  Import exported types such as `SystemPrompt` and `ToolSpec` instead.
- For test doubles and test-only casts, keep the minimum boundary shape explicit
  instead of adding `unknown` or `any` broadly.

## Keep this file current

When you learn something durable about this repo — a convention, a constraint, a
correction to a documented fact — update the relevant AI steering file
(`AGENTS.md`, `.github/copilot-instructions.md`, or a skill) as part of the same
change. Keep `.github/copilot-instructions.md` a small, stable steering layer;
operational conventions belong here.

Knowledge that is about the _project_ rather than about _working in this repo_
belongs on the wiki instead.

**Durability decides where a fact goes; a memory is a cache.** Storing an agent
memory does not by itself mean publishing anything. Copilot memories come in two
scopes: a **user** memory follows one builder across their repos, and a
**repository** memory is shared with every contributor whose agent has Copilot
Memory enabled. Both reach agents only, never a human reader, and repository
memories expire after 28 days unless something reuses them. Knowledge that
expires cannot compound, so no durable fact may live _only_ in a repository
memory. That was the alternative `Decision-Wiki-As-Knowledge-Base` rejected.

| If the fact is…                                                        | It goes…                                                                                       |
| ---------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------- |
| Builder-specific — one person's workflow, tools or preferences         | User memory only                                                                               |
| Durable, about working here — conventions, verified commands           | A rule in `AGENTS.md` or a skill (the schema layer)                                            |
| A durable trap, whether in the tooling or the project                  | The story on the owning wiki page plus a `Gotchas` row; a one-line rule here if agents need it |
| Durable, about the project — architecture, decisions, current behavior | The owning wiki page                                                                           |
| Short-lived, or a shortcut to any of the above                         | Repository memory — losing it costs nothing                                                    |

**State rules here; tell stories on the wiki.** Agents always load `AGENTS.md`,
but the `wiki/` clone is optional, so a rule an agent must follow belongs here
even when the wiki explains it. The incident behind the rule — dates, evidence,
what broke — belongs on the wiki, linked rather than restated.

A repository memory may cache a fact recorded in the schema or on the wiki, and
should cite where it lives. When something reaches the wiki, follow the ingest
workflow — update `Index`, append to `Log`, run `pnpm run wiki:lint` — and get
approval before pushing, because wiki pushes are live and public.

## Test output is a signal — keep it silent

A passing `pnpm run validate` prints no console output from tests, so any new
line is news. Keep it that way:

- **Audit with `npx vitest run --silent=false`.** Vitest showed no test console
  output in a piped (non-TTY) run, so a warning visible in a terminal can be
  invisible to an agent's shell.
- **An intentional log is asserted, not tolerated.** Spy on the console method,
  assert the message, and restore the spy (`vi.restoreAllMocks()` in
  `afterEach`, or `mockRestore()`).
- **Frontend: never `vi.waitFor` around React state.** It polls outside `act`,
  so React warns on every run. Use RTL's `waitFor` or `findBy*`;
  `tests/setup.ts` fails any test that logs `not wrapped in act(...)`. RTL's
  `waitFor` does not advance Vitest fake timers — advance them explicitly.
- **Agent: unit tests never reach AWS.** `tests/setup.ts` fails any test whose
  code calls a real SDK client's `send`, even when production code swallows the
  error. Mock the module with `vi.mock` or the client with
  `aws-sdk-client-mock`; an `index.*` test not about memory uses
  `emptyMemoryClient()` from `tests/fixtures/memory.ts`.
- **Infra: acknowledge a test-only CloudFormation-Validate finding** on the
  stack it concerns with `cdk.Validations.of(stack).acknowledge({ id, reason })`
  rather than padding a stand-in stack with resources.

## Windows CDK test serialization

Keep workspace tests serialized through `pnpm run validate` and
`pnpm run test`, and keep the infra Jest suite in band:
`pnpm -r --workspace-concurrency=1 --if-present test` plus
`jest --runInBand`. CDK asset staging has reproduced Windows
`EPERM` temp-directory rename races when Jest or workspace packages
run test asset synthesis concurrently. The package scripts and
`publishSite` context test avoid that shared environment failure;
do not re-enable parallel CDK/infra test staging without an
equivalent Windows race check.

Serializing is not enough on its own: the rename also fails with `EPERM`
in a single in-band run, presumably when antivirus or the indexer still
holds a handle on the freshly copied files. Any test `App` that synthesizes
the agent image (or another directory asset) must pass
`context: { 'aws:cdk:disable-asset-staging': true }`, as `app.test.ts`
and `agent-stack.test.ts` do. The one exception is a test that asserts on the
staged copy itself (`frontend-stack.test.ts`, build-marker exclusion).
Do not set the flag globally through `CDK_CONTEXT_JSON`: it overrides
per-`App` context, so that test could no longer opt back in.

The infra Jest run points `TMPDIR`/`TMP`/`TEMP` at a private directory
(`test/global-setup.ts`) and deletes it afterwards (`test/global-teardown.ts`),
because every outdir-less `new cdk.App()` leaves a `cdk.out*` directory in
`%TEMP%`; that leaked about 9.5 GB before the fix. Leftover
`max-height-infra-jest-*` directories mean a run was killed before teardown,
and are safe to delete.

## Root scripts are invisible to the toolchain

`eslint.config.mjs` ignores both `scripts/` and `*.mjs`, and
`vitest.workspace.ts` covers only the workspace packages, so a root-level script
is neither linted nor tested. A root script may **chain** commands; the moment
it encodes a **decision**, it belongs in a workspace package —
`packages/repo-tools` exists for exactly this.

**Do not build tooling a tool already provides.** Prefer the underlying command,
and add a script only when it encodes a decision, enforces a convention, or
fixes something the tool genuinely gets wrong. `wiki:pull` and `wiki:push`
existed to run git against the `./wiki` clone. Between them they produced three
bugs — an `&&` chain that skipped the push on a clean tree, a bin that read
`process.argv[2]` and committed the literal `--message` to the live public
wiki, and a `|| git clone` fallback that replaced git's real error with
`destination path 'wiki' already exists`. Every one was created by the wrapper;
plain `git` had none of them. Both were deleted on 2026-11-01 in favour of
`git -C wiki ...`.

`wiki:lint` stays, and shows the other side of the line: it enforces `Index`,
`Log`, frontmatter and link conventions that git knows nothing about. That is
a decision worth testing. Wrapping `git push` was not.

## Product and legal guardrails

Greeting voice auditions use the existing `generate:greetings` command:
`--experiment --only <id>` compares pronunciation and `--pace-experiment
--only <id>` compares the latest stutter-timing candidate (see
`docs/audio-plan.md` § T158). Retuning uses new candidate folders; never
overwrite a previously approved audition.
Do not add a wrapper.
Keep trial clips outside `public`; listen through the playback DSP and approve
pronunciation and pacing before regenerating the production pool. Validate measured
durations before overwriting production audio; do not clamp them to fit.
For DSP claims, check actual coefficients and trigger call sites rather than
trusting comments or node presence; see wiki `Component-Audio-Chain`.

Polly IAM supports no `polly:Engine` or `polly:VoiceId` condition keys. Scope
`SynthesizeSpeech` by `aws:RequestedRegion`; voice and engine are application
settings, not IAM restrictions. Check the service authorization reference
before copying condition-key examples, including P11's illustrative examples.

Every IAM action granted to the runtime role that can bill (a model, voice,
memory or search call) must also be in `DENIED_ACTIONS` in
`packages/infra/lib/handlers/hard-stop.ts`, with a test in `hard-stop.test.ts`.
The hard stop only denies what it lists, so an unlisted action keeps spending
after the cap. Web search is `bedrock-agentcore:InvokeWebSearch`: IAM only, no
key (wiki `Decision-Web-Search-Provider`). AWS's terms require showing a
result's source link, so a result with no URL is dropped.

- User-facing/project-facing name is **Max Height**.
- Do not use **Max Headroom** in product/UI copy (README/About inspiration references are acceptable).
- No Matt Frewer voice cloning or exact visual replica.
- Preserve cloud-only AI behavior (no browser-side model inference).
- Preserve graceful degradation paths (text fallback, signal-lost state, capability fallbacks).

## Completion criteria

Before considering work done, run:

`pnpm run validate`

This repository treats that command as the final quality gate.
