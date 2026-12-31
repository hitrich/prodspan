# Contributing to ProdSpan

You can help by reproducing a bug, improving a setup guide, adding a test or building a feature. A one-line fix is welcome. If a change spans several parts of the app, [opening an issue](https://github.com/hitrich/prodspan/issues/new/choose) first can help others weigh in on the approach.

**Found a vulnerability?** Follow the [private reporting instructions](SECURITY.md) before sharing details. Keep credentials, customer data and tenant identifiers out of issues, branches, logs, screenshots and recordings. Use the fictional Acme workspace or make up a small example.

## Find a starting point

| If you want to… | Start here | A useful first check |
| --- | --- | --- |
| Improve a guide | [Setup paths](docs/setup-paths.md) | Follow one path in the demo and compare each instruction with the screen. |
| Animate a mascot | [README crew](scripts/readme-crew.mjs) | After installing dependencies, run `pnpm exec playwright install chromium` and `node scripts/readme-crew.mjs`. Check the wave and the [reduced-motion portrait](docs/readme/crew.png) on light and dark backgrounds. |
| Work on charts | [Trend scale](apps/web/src/core/trend-scale.ts) | Try a missing value or a date range that crosses midnight in the [scale tests](apps/web/src/core/trend-scale.test.ts). |
| Change a filter | [Query language](packages/query-lang/src) | Add an example to the [parser tests](packages/query-lang/src/query.test.ts) and check the bound values. |
| Connect a new source | [Connector starter](templates/connector-starter) | Test a duplicate delivery. The ingestion layer handles validation, scrubbing, tenant isolation and deduplication. |
| Extend an AI helper | [Skill starter](templates/skill-starter) | Add a deterministic evaluation for a question with too little evidence to answer. |

See the [implementation map](docs/implementation.md) for other features and their tests. To run the whole app, follow the [local development guide](README.md#develop-locally).

## Try one test

Fork the repository, clone your fork and open its root directory. With Node.js 22.14 or newer and pnpm 10.30.3, you can run the chart tests without Docker, a database or an AI account.

```sh
git switch -c improve-chart-labels
pnpm install --frozen-lockfile
pnpm test apps/web/src/core/trend-scale.test.ts
```

Choose a branch name that fits your change. For a documentation fix, preview the Markdown and check the affected links and instructions.

## Check your change

For code changes, run the standard checks from the repository root.

```sh
pnpm lint
pnpm typecheck
pnpm build
pnpm test
```

- **Interface.** Follow the [browser setup](docs/verification.md#real-browser) with Docker Engine and Compose v2. Run `pnpm test:e2e` against a disposable seeded stack. Check both themes, a narrow screen, keyboard focus and reduced motion. The [design notes](DESIGN.md) explain the interactions.
- **Data and permissions.** Include a regression test for changes to authorization, query binding, policy, redaction or persistence. Add a new migration for changes to an existing schema. Leave previously applied migrations intact.
- **AI skills.** Run `pnpm --filter @prodspan/ai-expert skills:validate` and `pnpm evals:smoke`. Include evaluation cases that exercise the behavior you changed.

The [verification guide](docs/verification.md) covers integration tests and platform-specific checks. Use a dedicated test stack with synthetic records and local credentials. Some suites write and erase data. Keep the demo bound to loopback because it signs visitors in as an owner.

## Open a pull request

1. Review and stage the files you intend to share. Check `git diff --cached` for unrelated changes or private data.
2. Sign off **each commit** with `git commit -s` to certify the [Developer Certificate of Origin](https://developercertificate.org/). Git uses your configured name and email in the public sign-off. No separate contributor agreement is required.
3. Push your branch with `git push --set-upstream origin HEAD`. Open a pull request from your fork to the upstream repository.
4. Describe what changed for the person using ProdSpan. Link any related issue, explain how to try the change and list the checks you ran. Mention any checks you could not run. For a visual change, include a screenshot or short recording with synthetic data.

