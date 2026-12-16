---
'@papra/app': patch
---

AI processing: up to 20 tag prefixes per list (was 10), e.g. for many kinds of senders. A document can have several senders: the main sender fills the "Sender" field and `{sender}` in the name, further senders (at most three) are added as tags. Choosing a sender in the field replaces the main sender; a sender tag added from the tag list is a further sender.
PDF text extraction: pdf.js warnings (e.g. one line per missing Type3 font glyph) are no longer written to the log; errors still are.
