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

## Release candidates

Larger features (for example the AI features) go through a release candidate before the release:

- Tag `v<papra version>-ai.<n>-rc.<m>` on `main`, e.g. `v26.7.1-ai.3-rc.1`. The same workflow and approval apply. It publishes `<version>`, `<version>-rootless` and `<version>-root`, but never moves the `latest` tags.
- Publish the GitHub release as a pre-release.
- If something has to change, merge the fix and tag the next `-rc.<m+1>`. The final tag `v<papra version>-ai.<n>` points to the same commit as the last release candidate, nothing is added in between.

## Testing

1. **CI:** unit and end-to-end tests on every pull request. Features that call an AI provider are tested against a fake provider (fixed answers, errors, timeouts), tests against real providers are not needed.
2. **Local:** before opening a pull request, the built server or image is run with made-up documents and the UI is checked in a headless browser.
3. **Release candidate:** run by a maintainer on a real instance after checking that its backups are recent, with new features disabled first, then enabled.
4. **Release:** the tested release candidate, tagged as release.
