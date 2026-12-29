# Contributing to papra-ai

Thanks for helping. papra-ai is an unofficial variant of [Papra](https://github.com/papra-hq/papra). Please read this page before opening a pull request.

## Where does it belong?

- **Bug or idea for Papra itself** (also present in upstream Papra): please report it to [papra-hq/papra](https://github.com/papra-hq/papra/issues). We merge upstream releases regularly.
- **Bug or idea for papra-ai** (AI review, OCR reprocessing, backups, fixes listed in the README): open an issue here first, so we can agree on the approach before you write code.

## Workflow

1. Fork, create a branch from `main`.
2. Keep changes small and focused. New features live in their own modules and are opt-in by configuration; touch Papra's core only where needed (this keeps upstream merges easy).
3. Commit messages follow [Conventional Commits](https://www.conventionalcommits.org), e.g. `fix(auth): …`, `feat(ai-review): …`.
4. Sign off every commit (DCO, see below): `git commit -s`.
5. Before pushing: `pnpm check` and `pnpm test` must pass. Add or update tests for every behaviour change.
   Features that call an AI provider are tested against a fake provider; tests against real providers are not needed.
6. Open a pull request and fill in the template, including the AI usage section.

No CLA is required. Contributions are accepted under the project license (AGPL-3.0).

## Developer Certificate of Origin (DCO)

By adding `Signed-off-by: Your Name <email>` to a commit you certify the [Developer Certificate of Origin 1.1](https://developercertificate.org): you wrote the change or have the right to submit it under the project license. A pseudonym and a GitHub noreply address are fine. A CI check verifies the sign-off.

## AI-assisted contributions

AI tools are allowed. Because they make it easy to produce code nobody fully understands, these rules apply:

1. **Disclose it.** State in the pull request that you used AI, for which parts (code, tests, docs) and how you verified the result. A general description such as "AI coding assistant" is enough, you don't have to name the product or model. In commits, you can add the trailer `Assisted-by: AI coding assistant`.
2. **Own it.** You have read and understood every line, and you can explain and maintain it. "The AI wrote it" is not an answer in review.
3. **Test it.** Every behaviour change comes with tests, and you ran them yourself. Untested AI-generated code is not merged.
4. **Keep data out of it.** Do not put secrets, personal documents or other private data into prompts, fixtures or tests. Test data is made up.
5. **Justify dependencies.** New dependencies need a reason in the pull request.

Maintainers additionally run a dedicated review of AI-assisted pull requests (correctness, security, licensing of copied code) before merging, and may ask for more tests or a smaller change. This applies to the maintainers' own AI-assisted work as well.

## Code of conduct

Papra's [Code of Conduct](CODE_OF_CONDUCT.md) applies.
