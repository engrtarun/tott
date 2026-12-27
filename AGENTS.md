<!-- BEGIN:nextjs-agent-rules -->

## This is NOT the Next.js you know

This version has breaking changes — APIs, conventions, and file structure may all differ from your training data. Read the relevant guide in `node_modules/next/dist/docs/` (resolved from this file's directory; in monorepos the `next` package may not be visible from the repo root) before writing any code. Heed deprecation notices.

This block is written and re-added by `next dev` — verify at `node_modules/next/dist/server/lib/generate-agent-files.js`. Removing it from a diff only re-creates the uncommitted change; committing it with your work keeps the tree clean.

<!-- END:nextjs-agent-rules -->

> **STOP — mandatory GitHub Issues rule (no issue, no work):** Before editing
> any file, creating a branch, committing, opening a PR, or deploying, search
> the repository issues and create or reuse a tracked issue in
> [`engrtarun/tott`](https://github.com/engrtarun/tott/issues). Every issue and
> PR must carry valid orthogonal facet labels (`type/*`, `area/*`, optional
> `status/*`, `priority/*` or `severity:*`, and context labels), a milestone,
> and an issue type (`Bug`, `Feature`, or `Task`). PRs must reference an open
> issue in this repository (`Closes #N`, `Fixes #N`, `Resolves #N`, or
> `Refs #N`) and pass the required **Issue & label gate** check. This applies to
> **every** change — features, bug fixes, performance work, docs, chores,
> skills, CI, templates, and one-line emergency fixes. There are no exceptions
> and no bypasses.

## 1. Mandatory workflow

Follow this sequence in order. Full contract, examples, and CLI snippets live in
[`docs/GITHUB_ISSUES_WORKFLOW.md`](docs/GITHUB_ISSUES_WORKFLOW.md).

1. **Search first.** Search both open and closed issues in `engrtarun/tott`
   (`gh issue list --repo engrtarun/tott --state all --search "<topic>"`, or
   `repo:engrtarun/tott is:issue <topic>`). Reuse an existing issue or reopen a
   closed issue when the problem has returned. Never open a duplicate.
2. **Create or reuse one tracked issue before touching files.** Use the issue
   forms in `.github/ISSUE_TEMPLATE/` where possible. Include concrete context,
   scope, checkable acceptance criteria, and related issues. Apply the issue
   type, orthogonal labels, assignee if owned, and a milestone.
3. **Create a conventionally named branch.** Use
   `<type>/issue-<number>-<short-kebab-description>` (for example
   `feature/issue-12-arc-live-player` or `chore/issue-11-workflow-templates`).
   Never work directly on `main` when you can open a PR.
4. **Implement in small, verifiable slices.** Keep the diff focused on the
   linked issue. Do not fold unrelated cleanup into the same change.
5. **Verify before claiming success.** Run the relevant tests, typecheck, lint,
   build, and browser/API checks for the touched surface. Record the exact
   commands and outcomes.
6. **Open a pull request.** Write a narrative description (why, what changed,
   how it was verified, risks/rollback), reference the issue in the PR
   **description** (`Closes #N` or `Refs #N`), assign the matching labels and
   milestone, and wait for `Issue & label gate` to pass. Draft PRs are skipped
   by the gate only until marked ready for review.
7. **Close only with evidence.** Post what changed, commit/PR/deploy reference,
   tests and checks run, browser or live verification when applicable, and any
   residual risk. An issue closed with only "done" is incomplete.

**No excuses, no bypasses.** Missing tools, plan mode, urgency, a tiny diff, or
a lack of an existing issue are not permission to skip the workflow. If you
cannot create or access the issue tracker, stop and tell the user what is
blocked; do not edit files and open a post-hoc issue later.

### Pull request and branch rules

- Put the issue reference in the **PR description**, not only in the title or a
  commit message. GitHub only auto-closes issues for closing keywords targeting
  the default branch (`main`).
- Do not push directly to `main`. The ruleset's repository-admin bypass exists
  only for legacy scheduled automation that writes runtime data; humans and
  coding agents must use branches and PRs even if their credentials could
  bypass the check.
- Do not weaken, disable, or bypass `.github/workflows/issue-label-gate.yml`,
  `.github/scripts/validate-pr-governance.mjs`, or the active repository
  ruleset. Changes to governance files require their own tracked issue and PR.
- Draft PRs are not exempt once marked ready for review. The required **Issue &
  label gate** check must pass before merge.

## 2. Naming and storytelling

Clear names and narrative context are part of the definition of done.

| Artifact | Convention | Example |
| --- | --- | --- |
| Issue title | `[Type] Imperative outcome`, 72 characters or less | `[Feature] Replace YouTube embeds with custom Arc-style live player` |
| Issue type | GitHub issue type `Bug`, `Feature`, or `Task` (not a replacement for `type/*` labels) | `Feature` + `type/feature` |
| Branch | `<type>/issue-<number>-<kebab-description>` | `feature/issue-12-arc-live-player` |
| Commit subject | Conventional Commits, imperative, 72 characters or less | `perf(live): serve cached snapshots before refreshing` |
| Commit body | Explain the problem, why the change was made, and trade-offs | before/after behavior and user impact |
| PR description | Summary, linked issue, changes, verification, risk/rollback | use `.github/pull_request_template.md` |

Use the repository skills in `.opencode/skill/` for detailed guidance:

| Skill | Use it for |
| --- | --- |
| [`github-issues`](.opencode/skill/github-issues/SKILL.md) | Searching, creating, triaging, labelling, milestone assignment, linking, and evidence-based closure |
| [`commit-message-storyteller`](.opencode/skill/commit-message-storyteller/SKILL.md) | Turning a diff into a why-focused Conventional Commit and clear PR narrative |
| [`conventional-branch`](.opencode/skill/conventional-branch/SKILL.md) | Creating and validating consistent branch names |

## 3. Label policy

Check the live labels before choosing one:
`gh api repos/engrtarun/tott/labels --paginate`. Prefer existing labels.
Creating a new label requires a documented deep reason in the issue or PR:
name the near-match labels that were insufficient, the recurring scope it
covers, its orthogonal namespace, and a concise description with a
namespace-consistent color. Never create vague, joke, duplicate, or single-use
labels; never rename or delete labels without owner approval.

Use **orthogonal facets** on issues and PRs (target 3–6 labels, hard limit 8):

| Facet | Rule | Examples |
| --- | --- | --- |
| What it is | Exactly one `type/*` label (legacy `bug` / `enhancement` only as fallback when no `type/*` is present) | `type/feature`, `type/bug`, `type/perf`, `type/chore`, `type/docs` |
| Where it lives | 1–2 `area/*` labels | `area/api`, `area/home`, `area/movie-player`, `area/workflow` |
| Where it is | 0–1 `status/*` label | `status/in-progress`, `status/in-review`, `status/verified` |
| Urgency / severity | 0–1 combined `priority/*` or `severity:*` label | `priority/high`, `severity:critical` |
| Extra context | Only what is needed from `platform/*`, `provider/*`, `ci/*`, `needs:*` | `ci/actions`, `needs:verification` |

Examples:

- Live performance: `type/perf`, `area/api`, `area/home`, `priority/high`,
  `status/in-review`, `needs:verification`.
- Custom live player: `type/feature`, `area/movie-player`, `area/home`,
  `priority/high`, `status/in-review`, `needs:verification`.

Avoid combined mega-labels (for example `feature-ai-bridge-deepseek`),
contradictory pairs (`status/done` + `status/in-progress`, `type/bug` +
`type/feature`), and more than 8 labels total. `area/workflow` covers
repository governance: `AGENTS.md`, issue/PR workflow, skills, and contributor
templates.

## 4. Milestones and issue types

- Every issue and PR belongs to a milestone. Use an existing open milestone
  when it matches; otherwise create a milestone for the shippable outcome
  before opening issues. Milestone titles are concise outcome names (for
  example `Live News: Fast Playback & Arc Player`).
- Every issue has a GitHub issue type: `Bug`, `Feature`, or `Task`. Issue forms
  do not set types automatically, so the maintainer or agent triaging the
  issue assigns it before work begins.
- The PR gate verifies the linked open issue, the issue type, a milestone on
  the linked issue or PR, valid label facets, and the 8-label limit. Keep
  issues and PRs updated when scope or verification changes.

## 5. Engineering guardrails

- Follow the Next.js managed block at the top of this file before writing any
  Next.js code. Prefer the project's existing patterns and shared helpers.
- This is a Next.js App Router + TypeScript project deployed on Cloudflare
  (Pages/Worker via OpenNext). Use the repository's npm scripts and Node 24
  test runner (`npm test` runs `node --test tests/*.test.mts`).
- Run the checks relevant to your change before claiming success: focused
  tests, `npm test`, `npx tsc --noEmit`, ESLint on changed files, and
  `npm run build` for user-facing or build-affecting changes. For UI changes,
  verify in a browser and include evidence when possible.
- Work only on the linked issue. Leave unrelated dirty files, generated
  artifacts, and another contributor's changes untouched.
- Never paste secrets, API keys, tokens, cookies, `.env` values, or private
  user data into issues, PRs, commits, logs, or documentation. Redact evidence.
- When reporting to the user, be concise and include what changed, what was
  verified, and any remaining risk or follow-up.

## 6. References

- [`docs/GITHUB_ISSUES_WORKFLOW.md`](docs/GITHUB_ISSUES_WORKFLOW.md) — full issue, label, milestone, PR, and closure contract.
- [`CONTRIBUTING.md`](CONTRIBUTING.md) — contributor quick start.
- [`.opencode/skill/README.md`](.opencode/skill/README.md) — repo-local skills index and attribution.
- [`.github/workflows/issue-label-gate.yml`](.github/workflows/issue-label-gate.yml) and [`.github/scripts/validate-pr-governance.mjs`](.github/scripts/validate-pr-governance.mjs) — enforced PR gate.
- [`.github/ISSUE_TEMPLATE/`](.github/ISSUE_TEMPLATE/) and [`.github/pull_request_template.md`](.github/pull_request_template.md) — forms and PR checklist.

<!-- BEGIN:issue-first-workflow -->
## Issue-first workflow (mandatory)

> **STOP — mandatory GitHub Issues rule (no issue, no work):** Before editing
> any file, creating a branch, committing, opening a PR, or deploying, search
> the repository issues and create or reuse a tracked issue in
> [`engrtarun/tott`](https://github.com/engrtarun/tott/issues). Every
> issue and PR must carry valid orthogonal facet labels (`type/*`, `area/*`,
> optional `status/*`, `priority/*` or `severity:*`, and context labels), a
> milestone, and an issue type (`Bug`, `Feature`, or `Task`). PRs must reference
> an open issue in this repository (`Closes #N`, `Fixes #N`, `Resolves #N`, or
> `Refs #N`) and pass the required **Issue & label gate** check. This applies to
> **every** change — features, bug fixes, performance work, docs, chores,
> skills, CI, templates, and one-line emergency fixes. There are no exceptions
> and no bypasses.

### 1. Mandatory workflow

Follow this sequence in order. Full contract, examples, and CLI snippets live in
[`docs/GITHUB_ISSUES_WORKFLOW.md`](docs/GITHUB_ISSUES_WORKFLOW.md).

1. **Search first.** Resolve the repository with
   `gh repo view --json nameWithOwner -q .nameWithOwner`, then search both open
   and closed issues for the topic
   (`gh issue list --repo <owner>/<repo> --state all --search "<topic>"`). Reuse
   an existing issue or reopen a closed issue when the problem has returned.
   Never open a duplicate.
2. **Create or reuse one tracked issue before touching files.** Use the issue
   forms in `.github/ISSUE_TEMPLATE/` where possible. Include concrete context,
   scope, checkable acceptance criteria, and related issues. Apply the issue
   type, orthogonal labels, assignee if owned, and a milestone.
3. **Create a conventionally named branch.** Use
   `<type>/issue-<number>-<short-kebab-description>` (for example
   `feature/issue-12-add-oauth-login` or
   `chore/issue-11-workflow-templates`). Never work directly on `main` when you
   can open a PR.
4. **Implement in small, verifiable slices.** Keep the diff focused on the
   linked issue. Do not fold unrelated cleanup into the same change.
5. **Verify before claiming success.** Run the relevant tests, typecheck, lint,
   build, and browser/API checks for the touched surface. Record the exact
   commands and outcomes.
6. **Open a pull request.** Write a narrative description (why, what changed,
   how it was verified, risks/rollback), reference the issue in the PR
   **description** (`Closes #N` or `Refs #N`), assign the matching labels and
   milestone, and wait for `Issue & label gate` to pass. Draft PRs are skipped
   by the gate only until marked ready for review.
7. **Close only with evidence.** Post what changed, commit/PR/deploy reference,
   tests and checks run, browser or live verification when applicable, and any
   residual risk. An issue closed with only "done" is incomplete.

**No excuses, no bypasses.** Missing tools, plan mode, urgency, a tiny diff, or
a lack of an existing issue are not permission to skip the workflow. If you
cannot create or access the issue tracker, stop and tell the user what is
blocked; do not edit files and open a post-hoc issue later.

#### Pull request and branch rules

- Put the issue reference in the **PR description**, not only in the title or a
  commit message. GitHub only auto-closes issues for closing keywords targeting
  the default branch (`main`).
- Do not push directly to `main`. Use branches and PRs even if your credentials
  could bypass the ruleset.
- Do not weaken, disable, or bypass `.github/workflows/issue-label-gate.yml`,
  `.github/scripts/validate-pr-governance.mjs`, or the active repository
  ruleset. Changes to governance files require their own tracked issue and PR.
- Draft PRs are not exempt once marked ready for review. The required **Issue &
  label gate** check must pass before merge.

### 2. Naming and storytelling

Clear names and narrative context are part of the definition of done.

| Artifact | Convention | Example |
| --- | --- | --- |
| Issue title | `[Type] Imperative outcome`, 72 characters or less | `[Feature] Add OAuth login for workspace members` |
| Issue type | GitHub issue type `Bug`, `Feature`, or `Task` (not a replacement for `type/*` labels) | `Feature` + `type/feature` |
| Branch | `<type>/issue-<number>-<kebab-description>` | `feature/issue-12-add-oauth-login` |
| Commit subject | Conventional Commits, imperative, 72 characters or less | `feat(auth): add OAuth login for workspace members` |
| Commit body | Explain the problem, why the change was made, and trade-offs | before/after behavior and user impact |
| PR description | Summary, linked issue, changes, verification, risk/rollback | use `.github/pull_request_template.md` |

Use the repository skills in `.opencode/skill/` for detailed guidance:

| Skill | Use it for |
| --- | --- |
| [`github-issues`](.opencode/skill/github-issues/SKILL.md) | Searching, creating, triaging, labelling, milestone assignment, linking, and evidence-based closure |
| [`commit-message-storyteller`](.opencode/skill/commit-message-storyteller/SKILL.md) | Turning a diff into a why-focused Conventional Commit and clear PR narrative |
| [`conventional-branch`](.opencode/skill/conventional-branch/SKILL.md) | Creating and validating consistent branch names |

### 3. Label policy

Check the live labels before choosing one:
`gh api repos/<owner>/<repo>/labels --paginate`. Prefer existing labels.
Creating a new label requires a documented deep reason in the issue or PR:
name the near-match labels that were insufficient, the recurring scope it
covers, its orthogonal namespace, and a concise description with a
namespace-consistent color. Never create vague, joke, duplicate, or single-use
labels; never rename or delete labels without owner approval.

Use **orthogonal facets** on issues and PRs (target 3–6 labels, hard limit 8):

| Facet | Rule | Examples |
| --- | --- | --- |
| What it is | Exactly one `type/*` label (legacy `bug` / `enhancement` only as fallback when no `type/*` is present) | `type/feature`, `type/bug`, `type/perf`, `type/chore`, `type/docs` |
| Where it lives | 1–2 `area/*` labels | `area/api`, `area/ui`, `area/data`, `area/workflow` |
| Where it is | 0–1 `status/*` label | `status/in-progress`, `status/in-review`, `status/verified` |
| Urgency / severity | 0–1 combined `priority/*` or `severity:*` label | `priority/high`, `severity:critical` |
| Extra context | Only what is needed from `platform/*`, `provider/*`, `ci/*`, `needs:*` | `ci/actions`, `needs:verification` |

Examples:

- API performance: `type/perf`, `area/api`, `priority/high`,
  `status/in-review`, `needs:verification`.
- New login flow: `type/feature`, `area/ui`, `area/api`, `priority/high`,
  `status/in-review`, `needs:verification`.

Avoid combined mega-labels (for example `feature-ai-bridge-deepseek`),
contradictory pairs (`status/done` + `status/in-progress`, `type/bug` +
`type/feature`), and more than 8 labels total. `area/workflow` covers repository
governance: `AGENTS.md`, issue/PR workflow, skills, and contributor templates.

### 4. Milestones and issue types

- Every issue and PR belongs to a milestone. Use an existing open milestone
  when it matches; otherwise create a milestone for the shippable outcome
  before opening issues. Milestone titles are concise outcome names (for
  example `Workspace Authentication`).
- Every issue has a GitHub issue type: `Bug`, `Feature`, or `Task`. Issue forms
  do not set types automatically, so the maintainer or agent triaging the
  issue assigns it before work begins.
- The PR gate verifies the linked open issue, the issue type, a milestone on
  the linked issue or PR, valid label facets, and the 8-label limit. Keep
  issues and PRs updated when scope or verification changes.

### 5. Engineering guardrails

- Follow the project's own stack conventions, setup docs, and existing shared
  helpers. Read the managed agent section of this file (if any) before writing
  code.
- Use the repository's documented package manager, scripts, and test runner.
  Run the checks relevant to your change before claiming success: focused
  tests, the full test suite, typecheck, lint, and build for user-facing or
  build-affecting changes. For UI changes, verify in a browser and include
  evidence when possible.
- Work only on the linked issue. Leave unrelated dirty files, generated
  artifacts, and another contributor's changes untouched.
- Never paste secrets, API keys, tokens, cookies, `.env` values, or private
  user data into issues, PRs, commits, logs, or documentation. Redact evidence.
- When reporting to the user, be concise and include what changed, what was
  verified, and any remaining risk or follow-up.

### 6. References

- [`docs/GITHUB_ISSUES_WORKFLOW.md`](docs/GITHUB_ISSUES_WORKFLOW.md) — full issue, label, milestone, PR, and closure contract.
- [`CONTRIBUTING.md`](CONTRIBUTING.md) — contributor quick start.
- [`.opencode/skill/README.md`](.opencode/skill/README.md) — repo-local skills index and attribution.
- [`.github/workflows/issue-label-gate.yml`](.github/workflows/issue-label-gate.yml) and [`.github/scripts/validate-pr-governance.mjs`](.github/scripts/validate-pr-governance.mjs) — enforced PR gate.
- [`.github/ISSUE_TEMPLATE/`](.github/ISSUE_TEMPLATE/) and [`.github/pull_request_template.md`](.github/pull_request_template.md) — forms and PR checklist.
<!-- END:issue-first-workflow -->

<!-- BEGIN:ai-usage-stack -->
## AI usage optimization stack

> Reduce token spend without cutting correctness. Full guide:
> [`docs/AI_USAGE_OPTIMIZATION.md`](docs/AI_USAGE_OPTIMIZATION.md).

- **CodeGraph first for code questions.** If this repo has `.codegraph/`, use
  the `codegraph_explore` MCP tool (or `codegraph explore "<symbols>"`) before
  grep/read loops. It returns verbatim source plus call paths from a local
  SQLite symbol graph. After installing globally (`npm i -g @colbymchenry/codegraph`,
  `codegraph install --target opencode --location global --yes`), index with
  `codegraph init` in the repo root.
- **RTK compresses terminal output.** If `rtk` is installed, route noisy commands
  through it (`rtk git status`, `rtk npm test`, `rtk gain` to see savings). The
  OpenCode plugin rewrites shell calls automatically after `rtk init -g --opencode`.
- **Caveman for terse output.** Load the `caveman` skill (or `/caveman`) when the
  user asks for short answers. Code, paths, numbers, and errors stay verbatim.
- **Ponytail for minimal code.** Apply the `ponytail` skill on coding tasks: the
  smallest complete change, no unrequested abstractions or features.
- **billion-context for long sessions.** Keep it enabled globally for multi-hour
  sessions; it summarizes history instead of re-reading it. Compacting the
  context window around 30-40% usage keeps recall strong.
- **Model per task.** Use the strongest model for planning and the cheapest
  capable model for implementation and mechanical edits.
<!-- END:ai-usage-stack -->
