# Product expert evaluations

Run these commands from the repository root after installing the pinned workspace dependencies.

| Command | Checks |
| --- | --- |
| `pnpm evals:smoke` | Eight high-priority cases. |
| `pnpm evals:full` | All 54 deterministic cases in suites A through J. `pnpm harness:fast-gate` runs the same checks. |
| `pnpm test:bridge-contracts` | TLS, direction and signature checks, replay rejection, working-directory limits and revocation. |
| `pnpm exec vitest run packages/ai-expert evals/live-rubric.test.ts` | Calculator, citation, endpoint and rubric harness tests with no provider calls. |

Use a **disposable seeded Acme workspace** for integration. The suite writes threads, proposals, playbooks, briefings and temporary connections. The [bridge workflow](../.github/workflows/agent-bridge-contract.yml) shows the connection variables, migrations and seed command. With those services configured, run `PRODSPAN_DEMO=true PRODSPAN_AI_INTEGRATION=true pnpm exec vitest run evals/integration.test.ts`. A loopback provider exercises routing and fallback. The suite starts the bundled bridge in ephemeral mode, completes device pairing and verifies that non-interactive execution is declined. No paid provider or developer CLI is invoked. The suite also measures first text, first tool and total response times from the recorded offline SSE turns. These small samples are regression checks. Load testing uses a separate machine.

The [workspace guide](../docs/workspace-and-reviews.md) explains how to prepare a held-out benchmark and evaluate a skill revision. The demo uses synthetic data and cannot certify a judge.

## Optional live rubric

`pnpm exec tsx evals/live-rubric.ts` sends eleven **synthetic** questions and skill instructions to a configured model. An independent model grades the answers against the dataset rubrics after positive and negative control checks. The grader checks citation integrity before scoring each answer. The script sends no workspace data.

Configure `PRODSPAN_EVAL_URL` as an OpenAI-compatible HTTPS base URL ending in `/v1`, `PRODSPAN_EVAL_MODEL` and `PRODSPAN_EVAL_JUDGE` as distinct pinned model IDs, and `PRODSPAN_EVAL_TOKEN` as a secret if required. Supply `PRODSPAN_MODEL_PRICES` for both models using the [price format](../packages/ai-expert/README.md). The runner checks its estimated spend against a $1.10 ceiling before each call. Provider billing can differ from estimates.

Live calls are disabled by default. The optional GitHub job requires the repository variable `PRODSPAN_ENABLE_LIVE_EVALS=true`, the named variables above and a token stored in Actions secrets. It runs on schedule or manual dispatch on the default branch. Pull requests run deterministic checks without provider credentials.
