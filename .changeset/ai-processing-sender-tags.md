---
'@papra/app': patch
---

AI processing: with the new organization setting "Sender tag prefixes" (e.g. `Company:, Authority:`), the AI picks the sender from the existing sender tags, like the type, and the "Sender" field shows that tag; a sender tag selected by hand becomes the sender. "Who" leaves out a person who is also part of a selected group. In the overview, "+ N more" expands the full list. Adds the migration `ai-processing-sender-tag-prefixes`.
