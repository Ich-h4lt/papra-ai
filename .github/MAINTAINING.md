# Maintaining papra-ai

## Branches

- `upstream`: points to the latest Papra release commit (`@papra/app@<version>` tag). Only moved forward, never edited.
- `main`: papra-ai. Changes only via pull request with green CI (`ci`, `dco`). Never force-pushed.

## Backports from Papra

`main` only contains Papra releases. Single commits from Papra's `main` may be taken over before the next release only if they change tests, CI or fix a security issue; never migrations or features.

- Pull request titled `chore(upstream): backport #<Papra PR>` with `git cherry-pick -x -s <commit>` (keeps the original author, adds your sign-off).
- When the next Papra release is merged, the backport is part of it and needs no further action.

## Merging a new Papra release

1. Read the Papra release notes (breaking changes, migrations).
2. Move `upstream` to the new release commit.
3. Branch `chore/upstream-<version>` from `main`, `git merge upstream`, resolve conflicts (the DCO check skips commits already on `upstream`, so move it first):
   keep ours for `CONTRIBUTING.md`, `SECURITY.md`, `CODEOWNERS` (root and `.github/`), `.github/ISSUE_TEMPLATE/config.yml`; check every papra-ai module against changed upstream code.
4. If upstream fixed something papra-ai patched (e.g. #1561, #1594), drop our change in the same pull request.
5. Pull request, green CI, merge, tag `v<version>-ai.1`.

## Releases

Only maintainers release:

- Release tags `v*` can only be created by repository admins (tag ruleset). Contributors never need write access; they work through pull requests.
- The workflow `papra-ai-docker` runs in the environment `release` and waits until a maintainer approves the deployment before building and pushing to `ghcr.io/ich-h4lt/papra-ai`.

Steps: tag `v<papra version>-ai.<n>` on `main`, approve the waiting deployment, check the images, publish the GitHub release notes (Papra version, papra-ai changes, migrations, configuration changes).
