papra-ai is installed like Papra (see [Using Docker](https://docs.papra.app/self-hosting/using-docker) and [Using Docker Compose](https://docs.papra.app/self-hosting/using-docker-compose)), only the image is different.

## Images

```
ghcr.io/ich-h4lt/papra-ai
```

| Tag | Meaning |
| --- | --- |
| `<version>-rootless` | Recommended. Runs as a non-root user, like Papra's rootless image. |
| `<version>-root` | Runs as root, like Papra's root image. |
| `<version>` | Same as `<version>-rootless`. |
| `latest`, `latest-rootless` | The latest final release. Never points to a release candidate. |

Images are built for `linux/amd64` and `linux/arm64`.

**Pin a version** (e.g. `26.7.1-ai.3-rootless`) instead of using `latest`, so an update only happens when you decide to.

## Versions

A version looks like `26.7.1-ai.3`:

- `26.7.1` is the Papra release it is based on.
- `ai.3` counts the papra-ai releases on top of that Papra release.
- `ai.3-rc.1`, `ai.3-rc.2`, … are **release candidates**: larger features are published as release candidates first, so they can be tested before the release. The final release is the last release candidate, unchanged.

Each release lists its changes, migrations and new settings in the [release notes](https://github.com/Ich-h4lt/papra-ai/releases).

## Switching from Papra

1. Make a backup of the database and the documents.
2. Replace `ghcr.io/papra-hq/papra:<version>` by `ghcr.io/ich-h4lt/papra-ai:<version>-ai.<n>-rootless` with the same Papra version or a newer one.
3. Recreate the container. Migrations run on start.

Going back to Papra works with the same Papra version or a newer one: Papra skips the papra-ai migrations it does not know, and the tables they added stay unused. A papra-ai fix that Papra does not have yet (see [[Fixes to Papra]]) is then missing again.

## Updating

1. Read the release notes of every version you skip: breaking changes, migrations, new settings.
2. Make sure you have a recent backup (see [[Database backups]]).
3. Change the image tag and recreate the container (`docker compose pull` and `docker compose up -d`).
4. Check the logs: migrations applied, no errors.

**New features:** update first with the feature disabled, check that everything works, then enable it in the [[Configuration]] and restart.

**Release candidates:** only run them with a recent backup, and expect changes until the final release.
