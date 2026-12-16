---
name: wiki
description: 'Work with the project wiki — the current-state knowledge base at https://github.com/quattro004/Agent004/wiki. Invoke this skill to ingest a new source (spec, doc, issue, merged PR, AWS documentation), to answer a question from the wiki with citations, to record a trap, or to publish a durable fact you just learned. Also invoke it at session start to pull the wiki and read the Index. The wiki is a separate git repo cloned to a gitignored ./wiki directory whose default branch is master, and pushes are live and public, so they require approval.'
---

# Working With the Wiki

> **What the wiki is for:** A page earns its place if it holds **what someone
> would otherwise have to re-learn** — how Max Height works now, why it is that
> way, or what will bite you, and that is not already readable in one repo file.
> The wiki is where project knowledge learned by doing lives; it is not a
> summary of what is already written down.

The wiki is this project's **compounding knowledge base** and the current-state
source of truth for completed work. It is a separate git repository cloned to a
gitignored `./wiki` directory.

**The schema — page naming, metadata, precedence, content rules — lives on the
wiki's `Wiki-Conventions` page. Read it; this skill does not restate it.** That
separation is deliberate: two copies of the rules would drift, and the wiki's
copy is the one human contributors editing in the browser will see.

## Before anything else

1. Check whether `./wiki` exists. If not, clone it first:

   ```sh
   git clone https://github.com/quattro004/Agent004.wiki.git wiki
   ```

   An **empty** wiki cannot be cloned at all — the first page must be created in
   the browser.

2. Fetch remote changes and inspect local state before pulling:

   ```sh
   git -C wiki fetch origin
   git -C wiki status -sb
   ```

   If the working tree is clean and `status -sb` shows `[behind N]`, fast-forward:

   ```sh
   git -C wiki pull --ff-only
   ```

   If there are uncommitted changes or unpushed commits, inspect them before
   pulling so you do not clobber or merge over local work.

3. Read `wiki/Index.md` (it lists every page) and check `wiki/Gotchas.md` before
   rediscovering a known trap.

## The workflows

### 1. Ingest — a new source arrived

Use when you have read something the wiki does not yet know: a spec, a design
doc, a GitHub issue, a merged PR, or external material such as AWS or SDK
documentation.

External sources count — research that only ever reaches a PR description has
evaporated. Give an **external** source a `Source-*` page only when a Decision
still references it. Never create a `Source-*` summary of an in-repo file; link
the repo file directly from the owning page instead.

Run every step, in order. Steps 4 and 5 are the ones that get skipped:

1. Read the source properly — not just its title.
2. If it is an external source still referenced by a Decision, write or refresh
   its `Source-*` page (must cite at least one external URL).
3. Update the **one** page that owns the fact (`Component-`, `Decision-`,
   `Contract-`, `Concept-`, or `Feature-`), and link from elsewhere rather than
   restating the fact across pages.
4. **Update `Index.md`** if you added or removed a page. The linter fails on
   unindexed pages and on orphans, so any new page also needs at least one
   inbound `[[wikilink]]` from a page body — `related:` in the metadata block
   does **not** count.
5. **Append a one-sentence row to `Log.md`** stating *why* (not a list of edited
   pages; max 300 characters). Newest last. Never leave a blank line between
   table rows — GitHub ends the table there and everything below renders as
   literal pipe-prefixed prose.
6. Run `pnpm run wiki:lint` and fix every finding.
7. Ask for approval, then push with `git -C wiki ...` (see below).

### 2. Query — answer a question from the wiki

1. Read `Index.md` first, then drill into the specific pages.
2. Answer **with citations** — name the page you got it from.
3. **Trust, but verify.** A wiki page is a claim, not proof. Before an answer
   drives a decision, a spec or code, check the load-bearing facts against the
   code, the pinned package's `.d.ts`, or a primary source. Cite what you
   checked, or label the claim unverified. If the page is wrong, correct it and
   append to `Log` (see `AGENTS.md` § Trust, but verify).
4. If the answer is durable and the wiki did not already hold it, **file it back
   on the owning page.** This is what makes exploration compound instead of
   evaporating into chat history.

### 3. Record or prune a trap

The standing rule: when you hit a non-obvious trap, write it on the page that
owns it **and** add a one-line pointer to `Gotchas.md`, in the same change. Both
halves, always — `Gotchas` is an index, so the full story belongs in context on
the owning page. When a trap is fixed in code, prune its `Gotchas.md` row so
only live traps remain.

### 4. Remove stale pages

**Removal is a normal operation.** When a page's subject is gone, superseded, or
no longer live (for example, rejected external research or an event write-up
whose conclusions have settled), fold any lasting conclusion into the owning
`Decision-` or `Component-` page, remove the page from `Index.md` and inbound
links, delete the file, and record why in one `Log.md` row. Do not keep dead
pages around marked "historical."

### 5. Memory or wiki?

Durability decides where a fact goes; a memory is a cache. Storing a memory does
not by itself mean publishing anything. A **user** memory follows one builder; a
**repository** memory is shared with every contributor whose agent has Copilot
Memory enabled, but it expires after 28 days unless reused and no human reads
it. Knowledge that expires cannot compound, so no durable fact lives _only_ in a
repository memory.

| If the fact is… | It goes… |
| --- | --- |
| Builder-specific (workflow, tools, preferences) | User memory only |
| Durable, about working here (conventions, verified commands) | A rule in `AGENTS.md` or a skill — the schema layer |
| A durable trap, tooling or project | The story on the owning page plus a `Gotchas` row; a one-line rule in `AGENTS.md` if agents need it |
| Durable, about the project (architecture, decisions, current behavior) | The owning wiki page |
| Short-lived, or a shortcut to any of the above | Repository memory, citing where the fact lives |

State rules in `AGENTS.md`; tell the story here, linked rather than restated.

The test for durability: *would it still be true, and still cost someone an
hour, in a month?* See `AGENTS.md` § Keep this file current.

## Validating

```sh
pnpm run wiki:lint
```

The linter lives in `packages/repo-tools`, so it is itself linted, typechecked
and tested. It is deliberately **not** part of `pnpm run validate` — the `wiki/`
clone is optional and gitignored, so `validate` must pass without it. Run both
when a change spans the wiki and the main repo.

Browser edits on github.com bypass the linter entirely.

## Pushing — live, public, and gated on approval

```sh
git -C wiki add -A
git -C wiki commit -m "Record the CRLF trap"
git -C wiki push
```

Run those as three separate commands, or chain them with `;` — **never `&&`**.
`git commit` exits non-zero when the tree is clean, so `&&` skips the push and
the wiki looks published when it is not.

`git -C wiki` rather than `cd wiki` keeps the target unambiguous: the wiki is a
separate repo nested inside the main repo's working tree, so a bare `git push`
at the root pushes Agent004 instead.

It stages and commits **only when the working tree is dirty**, then pushes
whether or not this run committed anything — so committing by hand first with a
real message works, and is usually better. A clean, up-to-date clone reports
"nothing to push" and exits 0.

**Always ask the user before pushing.** A GitHub wiki has no branches, no pull
requests, no review and no CI: the push *is* the publication, to everyone,
immediately.

Two consequences worth stating out loud when a change spans both repos:

- The wiki half goes public **before** the accompanying main-repo PR merges. If
  that PR is later reworked or rejected, the wiki must be reverted separately
  via its own git history (`cd wiki && git revert <sha> && git push origin master`).
- The wiki's default branch is **`master`**, not `main`. Never assume otherwise
  in a script.

## Writing a page — the short version

Full rules on `Wiki-Conventions`. The ones most often got wrong:

- Open with the `<!--meta ... -->` HTML-comment block. **Not YAML frontmatter** —
  the wiki renders frontmatter as visible junk rather than stripping it.
- Set `verified:` to the date you actually checked the claims against the code,
  not the date you edited the page. A page asserting "implemented" carries the
  same hazard as a `[x]` in `tasks.md`: it is a claim, not proof.
- Filenames use an allowed prefix and are **globally unique** — the namespace is
  flat and folders do not nest in the UI.
- Keep pages at or under 300 lines; split longer ones.
- Cite a source that has left the tree by pinned permalink, `path@sha`.

## Hard content rules — this wiki is world-readable

- The project name is **Max Height**. Never write "Max Headroom" in
  project-visible copy (P4).
- Never write a credential, access key, AWS account ID, or an ARN containing
  one (P11). The linter checks for credential-shaped strings, but it is a
  backstop, not a substitute for care.

## Wiki or Spec Kit?

Use the **wiki** (a `Feature-*` page plus GitHub issues, no branch) for changes
to existing behavior, bug fixes, refactors, tooling, dependency and CI work, and
knowledge capture.

Use **Spec Kit** (`specs/NNN-*`, feature branch, full pipeline) for a new
user-facing capability, a new AWS resource or cost-model change, work needing a
constitution check, or work needing research first.

When iterating on artifacts Spec Kit already generated, read the wiki's
`Guide-Spec-Kit-Iteration` first — `speckit.plan` and `speckit.tasks` regenerate
destructively.
