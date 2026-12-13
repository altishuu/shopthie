# Shopthie contributor rules

## Start every change from remote development

**`origin/development` → dedicated branch → PR into `development`.** This applies to features, bug fixes, refactors, tests, configuration, migrations and documentation. Never work directly on `development` or `main`. A local `development` branch can have different history even if its files look identical.

Before editing, check the project board and current checkout. Fetch the remote branch and create a new branch for this task. Replace `docs/example` with a descriptive name such as `feat/saved-searches` or `fix/profile-return`.

Run `git status --short --branch` and choose **one** of the following. In a clean checkout:

```sh
git fetch origin development &&
  git switch --no-track -c docs/example origin/development &&
  git rev-parse HEAD origin/development
```

If the checkout contains unrelated work, use a separate worktree instead:

```sh
git fetch origin development &&
  git worktree add --no-track -b docs/example ../shopthie-example origin/development &&
  git -C ../shopthie-example rev-parse HEAD origin/development
```

Stop if any command fails or the two SHAs differ. Work only in the new branch’s checkout. Do not reset, stash or overwrite another contributor’s changes.

## Verify and submit

1. Run the [checks relevant to the change](README.md#commands). For documentation, check links, file paths and affected readers or generators. Get independent review before committing only the reviewed paths.
2. Fetch `origin/development` again. Inspect `git log --oneline origin/development..HEAD`, `git diff --stat origin/development...HEAD` and `git diff --check origin/development...HEAD`. Resolve unexpected history or unrelated changes before submission. Recheck after any rebase.
3. When authorized to publish, push only the task branch. Open the PR with `gh pr create --base development --head <task-branch>` and verify the base and head on GitHub. Do not rely on the repository’s default branch.
4. A local commit does not authorize pushing, merging, rewriting remote history, deploying or changing hosted data. Check automation before any authorized push or merge. **Only a separately requested release PR from `development` may target `main`.**

See the [documentation index](docs/README.md) for setup, contracts and historical evidence.

<!-- BEGIN:nextjs-agent-rules -->

## This is NOT the Next.js you know

This version has breaking changes — APIs, conventions, and file structure may all differ from your training data. Read the relevant guide in `node_modules/next/dist/docs/` (resolved from this file's directory; in monorepos the `next` package may not be visible from the repo root) before writing any code. Heed deprecation notices.

This block is written and re-added by `next dev` — verify at `node_modules/next/dist/server/lib/generate-agent-files.js`. Removing it from a diff only re-creates the uncommitted change; committing it with your work keeps the tree clean.

<!-- END:nextjs-agent-rules -->