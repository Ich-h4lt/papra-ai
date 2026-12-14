# Wiki publishing

The canonical wiki sources are in `docs/wiki/` on `main`. Submit changes through normal pull requests. The [GitHub wiki](https://github.com/Ich-h4lt/papra-ai/wiki) is a generated publication, not an editing target.

The workflow `papra-ai-wiki-publish.yaml` publishes after relevant changes to `main` or on manual dispatch. It synchronizes tracked sources, including removals, to the wiki repository without force-pushing. Direct wiki edits can be overwritten; recover them from wiki Git history if needed.

The workflow first uses the built-in GitHub token unless the optional repository Actions secret `WIKI_PUBLISH_TOKEN` is configured. If GitHub refuses wiki writes, configure a dedicated credential with wiki write access as that secret. Never commit credentials. Verify the initial publication in Actions and the public wiki.

There is no reverse wiki-to-repository synchronization.
