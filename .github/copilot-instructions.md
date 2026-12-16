# Copilot Instructions — Agent004 (Max Height)

> This file is a **small, stable steering layer** for Copilot. It does **not** restate the project's design.
> All project-specific decisions live in the spec files listed below. Read them — don't infer.

---

## 0. Stop — before you write any code

Two methodology questions must be answered **out loud, in your first response**,
before implementation starts. Never skip them because the user didn't mention
them.

1. **Does this need a spec?** If the request trips any Spec Kit trigger (§3),
   say so and recommend `/speckit.specify` before writing code.
2. **What is the failing test?** TDD is mandatory for all production code (§3).

The user may decline either one — but only **explicitly, with a reason**, and you
must record that reason in the PR or issue. Silence is not a decision. If the
user says "just build it," push back once, state the specific risk, and ask them
to confirm. Then proceed as instructed and note the exception.

---

## 1. Knowing what is true

This project keeps **current-state truth in the GitHub wiki**
(<https://github.com/quattro004/Agent004/wiki>) and uses **spec-driven
development (SDD)** via GitHub Spec Kit for large new features. Do not infer
requirements, architecture, or tech choices — read the sources.

Source-of-truth order (highest authority first):

1. `.specify/memory/constitution.md` — non-negotiable principles and quality gates. Supreme; the wiki never overrides it.
2. **The wiki** — current-state truth for completed work. Start at its `Index` page. When the wiki and a _completed_ spec disagree, the wiki wins and the disagreement is appended to the wiki's `Log` page.
3. `specs/` — feature specifications. Authoritative for a feature _while it is being implemented_; frozen and point-in-time afterwards.
4. `docs/` — supporting design documents. Useful background only.

Session start ritual: ensure `./wiki` is cloned (clone it if missing), run
`git -C wiki fetch origin` and `git -C wiki status -sb` to check for local
changes or upstream commits, and fast-forward with `git -C wiki pull --ff-only`
if clean and behind; then read the wiki's `Index`. Check the wiki's `Gotchas`
page before rediscovering a known trap. The `wiki` skill carries this ritual and
the ingest, query, trap, and removal workflows.

A wiki page earns its place only if it holds **what someone would otherwise have
to re-learn** — how Max Height works now, why it is that way, or what will bite
you, and that is not already readable in one repo file. Update the **one** page
that owns a fact and link from elsewhere; keep `Source-*` pages for external
material still referenced by a Decision; keep `Log` and `Gotchas` to one line
per entry; fold and delete pages whose subject is gone or superseded.

---

## 2. How to work in this repo

- **Read before writing.** Before generating or modifying code, read the constitution, the wiki `Index`, and the relevant feature or spec page. If a user request references a number, behavior, or component you can't find, **ask** rather than invent.
- **Don't duplicate.** Point to the wiki page or spec section — don't restate it in code comments, commit messages, or other docs.
- **Wiki or Spec Kit?** See §3a. Recommend a spec when a trigger fires — don't wait to be asked.
- **Propose, don't assume.** If every source is silent on something material, propose a wiki page or a spec clarification rather than making the call inline.
- **Record traps.** When you hit a non-obvious trap, write it on the wiki page that owns it and link it from `Gotchas`, in the same change.

---

## 3. Methodology is mandatory — SDD for scope, TDD for code

### 3a. Spec-Driven Development — recommend it, don't wait to be asked

**Use Spec Kit** (`specs/NNN-*`, feature branch, full pipeline) when _any_ of
these triggers fire:

- a new user-facing capability,
- a new AWS resource or a change to the cost model,
- a constitution check is required,
- research or clarification is needed before the work is understood.

**Use the wiki** (a `Feature-*` page plus GitHub issues, no branch) for changes
to existing behavior, bug fixes, refactors, tooling, dependency and CI work, and
knowledge capture.

When a trigger fires and the user has not mentioned a spec, **say so before
writing code**:

> This looks like a new user-facing capability, so our hybrid rule says it wants
> a spec. I'd suggest `/speckit.specify` first — it'll force the clarify and
> constitution-check steps we'd otherwise skip. Want me to start there, or would
> you rather go straight to code?

Push back **once**, concretely — name which trigger fired and what the skip
costs (usually: a hard number invented instead of decided, or a constitution
check never run). If the user declines, record the reason and continue. Do not
nag twice, and do not silently comply the first time.

Large or ambiguous changes get both: a spec for the _what_, TDD for the _how_.

### 3b. Test-Driven Development is not optional

This project uses **extreme programming (XP)** practices. Specs drive what we build; tests prove the code behaves as specified. **TDD is not optional — it is the development methodology.**

**Always invoke the `tdd` skill before writing or modifying any production code.** Do not write implementation code first and add tests after. The cycle is:

1. **RED** — Write a test that asserts the desired behavior. Run it. It **must fail for the specific intended reason** — not a random import error, not a type mismatch, not an unrelated assertion. If it fails for the wrong reason, fix the test setup until the failure message matches the behavioral gap you're targeting.
2. **GREEN** — Write the minimum production code to make the test pass. Run the test. If it still fails, iterate on the implementation (not the test) until it passes.
3. **REFACTOR** — Review the code for clarity, duplication, and design. If the refactor changes behavior, write a new test for that behavior first (it should fail), then update the code until it passes. Re-run all related tests. Review **the test** here too: RED→GREEN needs a failing test to drive the change, not to survive it. This step is iterative — repeat until the code is clean and all tests are green.

**This cycle repeats for each behavior.** A single user request may require multiple Red-Green-Refactor cycles.

When the user asks to fix a bug, add a feature, or change behavior — even without mentioning TDD — start by writing a failing test. Do not ask "should I use TDD?" — the answer is always yes.

**The subject is behavior, not files touched.** A few changes have no behavioral delta and so cannot have a RED test — removing a dependency nothing imports, a rename, formatting, docs. Manufacturing a test for those produces a test with no subject, and then pressure to keep it. Name the absence out loud and state the check replacing RED→GREEN (normally: the suite stays green). That is following the method, not skipping it — and if you are unsure whether the delta is real, assume it is and write the test. The skill covers this, plus which tests are worth checking in.

---

## 4. Project identity

- **Name: "Max Height"** — in code, copy, UI, and commits. Never "Max Headroom" in any user-facing or repo-visible string. ("Inspired by Max Headroom" is acceptable in the README/About only.)
- Non-commercial fan project, friends-and-family audience.
- IP guardrails: no Matt Frewer voice cloning, no exact visual replica.

---

## 5. When generating code, verify

- Does this respect the constitutional principles? If not, stop.
- Is there a hard number involved (limit, threshold, timeout, budget)? If yes, did it come from a spec, or did I invent it?
- Does this introduce a new dependency or cloud resource? If yes, has it been justified per the constitution's supply-chain and budget rules?
- Am I about to write "Max Headroom" anywhere a user could see it? Use "Max Height."

---

## 6. After making changes — always validate

Run the full validation pipeline before considering any task complete:

```sh
pnpm run validate
```

This chains: **lint → format:check → typecheck → build → test**. All five must pass. If any step fails, fix it before committing.

Individual scripts (for targeted fixes):

| Command                 | Purpose                |
| ----------------------- | ---------------------- |
| `pnpm run lint`         | ESLint errors/warnings |
| `pnpm run lint:fix`     | Auto-fix lint issues   |
| `pnpm run format:check` | Prettier formatting    |
| `pnpm run format`       | Auto-fix formatting    |
| `pnpm run typecheck`    | TypeScript type errors |
| `pnpm run build`        | Workspace builds       |
| `pnpm run test`         | Unit/integration tests |

The wiki is an ordinary git repo cloned to `./wiki`, so it needs no tooling of
its own — only the linter, which enforces conventions git knows nothing about:

| Command              | Purpose                                                   |
| -------------------- | --------------------------------------------------------- |
| `pnpm run wiki:lint` | Lint the wiki against its conventions (not in `validate`) |

```sh
git clone https://github.com/quattro004/Agent004.wiki.git wiki   # first time
git -C wiki fetch origin && git -C wiki status -sb               # check state
git -C wiki pull --ff-only                                       # update if clean & behind
git -C wiki add -A; git -C wiki commit -m "Message"; git -C wiki push
```

Separate those last three with `;`, not `&&`: `commit` exits non-zero on a
clean tree, so `&&` silently skips the push.

---

## 7. When in doubt

- Prefer asking the user a focused question over guessing.
- Prefer linking to the relevant wiki page or spec section over restating it.
- If nothing covers the topic, suggest creating a wiki page — or a spec, if the hybrid rule in §2 calls for one.

<!-- SPECKIT START -->

For additional context about technologies to be used, project structure,
shell commands, and other important information, read the current plan
at `specs/001-max-height-ai-character/plan.md` and its companion artifacts:

- `specs/001-max-height-ai-character/research.md` — resolved technical decisions
- `specs/001-max-height-ai-character/data-model.md` — entity definitions
- `specs/001-max-height-ai-character/contracts/` — API and integration contracts
- `specs/001-max-height-ai-character/quickstart.md` — developer setup guide

<!-- SPECKIT END -->
