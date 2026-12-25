# Repository-local skills (`engrtarun/tott`)

These skills are committed with the repository so every coding agent and
contributor follows the same issue-first workflow, naming conventions, and
storytelling standards.

## Skills

| Skill | Source | Use it for |
| --- | --- | --- |
| [`github-issues`](github-issues/SKILL.md) | Adapted from `github/awesome-copilot` (MIT) | Search, create, triage, label, assign milestones, link, and close GitHub issues in `engrtarun/tott` |
| [`commit-message-storyteller`](commit-message-storyteller/SKILL.md) | Vendored from `github/awesome-copilot` (MIT) | Write Conventional Commits and PR narratives that explain **why**, not just what changed |
| [`conventional-branch`](conventional-branch/SKILL.md) | Vendored from `github/awesome-copilot` (MIT) | Create and validate branch names following the Conventional Branch specification |

## Mandatory pairing

Before any work in this repository:

1. Load or read `github-issues` and search/create the tracked issue in
   `engrtarun/tott` (`AGENTS.md`: no issue, no work).
2. Use `conventional-branch` for the branch name.
3. Use `commit-message-storyteller` for the commit message and PR narrative, and
   reference the issue (`Refs #N` / `Closes #N`) in the PR description.
4. Attach valid orthogonal labels and a milestone, then pass the required
   **Issue & label gate** check.

## Attribution

All three skills are derived from
[`github/awesome-copilot`](https://github.com/github/awesome-copilot) at commit
`72b50b3a8e3730d0d4f715cb8202740894414f74` under the MIT License. See each
skill's `ATTRIBUTION.md` and `LICENSE` for details.
