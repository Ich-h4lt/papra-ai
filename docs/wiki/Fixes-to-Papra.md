papra-ai contains fixes for Papra issues that are not part of a Papra release yet. When Papra fixes them itself, papra-ai drops its own change with the next Papra release.

## Sign-in with OIDC providers without a `name` claim

[papra-hq/papra#1561](https://github.com/papra-hq/papra/issues/1561)

Some OIDC providers (e.g. Synology SSO Server, Stalwart) do not return the `name` claim, so the sign-in failed with `name_is_missing`. With papra-ai, custom OAuth providers fall back to the `preferred_username` claim, then to the email address. Nothing needs to be configured.

## Tagging rules with API keys

[papra-hq/papra#1594](https://github.com/papra-hq/papra/issues/1594)

The tagging rule endpoints rejected every API key. With papra-ai they accept API keys with the matching permissions:

| Endpoint | Permissions |
| --- | --- |
| list and get rules | `tags:read` |
| create | `tags:create` |
| update | `tags:update` |
| delete | `tags:delete` |
| apply to existing documents | `tags:read` and `documents:update` |

Note that a key with these tag permissions can therefore also change tagging rules.
