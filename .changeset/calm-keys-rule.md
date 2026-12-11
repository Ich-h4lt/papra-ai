---
'@papra/app': patch
---

Tagging rules can now be managed with API keys: listing and reading rules requires the `tags:read` permission, creating `tags:create`, updating `tags:update`, deleting `tags:delete`, and applying a rule requires `tags:read` and `documents:update`.
