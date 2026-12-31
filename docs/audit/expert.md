# Product Expert and Agent Bridge audit

## Changes and evidence

| Specs | Findings and corrections | Coverage |
| --- | --- | --- |
| 03, 08 | Briefings used an ad hoc ranking and broad competitor criteria. They now use stored issue impact, up to two redacted excerpts, active alerts, verified or watched moves with churn or active opportunity evidence, noise counts and names, D30 calibration and duration calibration. The archive distinguishes workspace reports from filtered reports and accepts ISO day or week and surface IDs. Briefing and expert archives support title and message search, cursor pagination and direct links. | Disposable Acme tests create reports, verify metadata and archive filtering and confirm filtered reports never replace the global latest edition. |
| 08, 09 | Added workspace schedule settings, daily and weekly switches, local time and an optional unrestricted Slack or webhook channel. Scheduled reports use transaction locks and a recoverable queue submission. Daily delivery requires an active breach or verified threat. | Tested updates, a failed weekly enqueue, retry with the original thread ID, and suppression after success. External delivery is handled by the worker and connector package. |
| 08, 13 | The preview used a random action ID. A proposed specification now runs its guardrail against 30 days of ClickHouse data before staging. Preview IDs remain null until a ledger entry exists. Added scope resolution, source signal IDs, customer retrieval with full-text and pgvector ranking, and recorded competitor moat values. | Exercised six lenses, proposed specs, opportunity and decision drafts, statistical comparisons, forecasts, simulated margins and playbooks. |
| 09, 13 | Messages could bypass replay protection. Enforced `Idempotency-Key` and a stream store. Added a five-zone prompt, eleven sorted tool definitions, verified history, nested argument deduplication and read deadlines. Incorrectly shaped provider JSON now triggers fallback. Hosted models require a price entry. Missing hosted usage reserves a conservative maximum before fallback. | Checked replay after an SSE frame, changed payload conflicts, missing keys, malformed JSON, wrong field types and a successful loopback completion with measured token costs. |
| 13, 15 | Added a signed five-minute read-only MCP credential per invocation. The API binds it to the sponsor, active connection and workspace, and deletes its verification key at completion. Added acceptance checks and branch metadata to fenced handoffs. Polling receipts transition through queued and dispatched states, with serialized terminal updates. The CLI supports ephemeral pairing. | Signed HTTP and WebSocket tests cover nonce reuse, workspace mismatch, token invalidation, handoff completion and connection revocation. A child process runs the real CLI, pairs against the local API, declines unattended work and disconnects. |
| 16, 19 | The read-only demo now serves cached, rate-limited, deterministic expert answers by workspace and lens. It skips provider calls, repository calls and proposal writes. The completion event includes the provider, model and measured first text latency. | Demo tests check shared cache entries per lens, separate entries for other lenses, and unchanged thread lists. The regression suite checks first text, first tool and completion timing. |

## Verification

The Ubuntu project directory was `/data/prodspan/review-expert`. The isolated Compose project used loopback ports 25087–25089 for PostgreSQL, ClickHouse and Valkey. A fresh schema and the Acme seed backed the service tests. All three services were stopped after testing. Logs are in `artifacts/all.log` and `artifacts/evals.log` in that directory.

- `PRODSPAN_DEMO=true PRODSPAN_AI_INTEGRATION=true pnpm exec vitest run --no-file-parallelism packages/ai-expert packages/agent-bridge evals` passed 60 checks across four files, including 24 service-backed integration checks.
- `pnpm evals:full` passed 36 deterministic cases across suites A through G.
- `pnpm typecheck` passed on the integrated snapshot. `pnpm exec biome lint packages/ai-expert packages/agent-bridge evals` checked 48 files with no findings.

The isolated pass preceded the follow-up archive filters and directional calibration corrections. The follow-up tests in `packages/ai-expert/test/briefing.test.ts` and `evals/integration.test.ts` passed in the central verification run.

The following are server timings in milliseconds from the final offline functional pass. First text is measured after evidence collection and verification, before the first text frame. Tool start is relative to analysis start. Total includes persistence and trace submission.

| Profile | Turns | First text p50 / p95 | Tool start p95 | Total p50 / p95 |
| --- | ---: | ---: | ---: | ---: |
| Interactive | 5 | 144 / 163 | 14 | 237 / 276 |
| Deep | 9 | 160 / 268 | 16 | 252 / 367 |

Both profiles met the numerical limits in spec 13 for this small serial sample. Hosted model latency, browser rendering, peak concurrency and a production latency distribution remain outside this measurement.

## Briefing checks

A request to read the latest briefing with an empty archive now builds a preview without inserting a thread. Explicit generation and scheduled reports retain their archive behavior. Tied metric updates, account quotes, alerts and competitor changes use a stable ID as the last sort term. Metric citations point directly to the corresponding strategy metric.

## Boundaries and remaining gaps

- The app assembles deterministic tool calls and validated provider JSON through HTTP adapters. The design's autonomous model-driven tool loop and Vercel AI SDK adapter stack remain distinct from this implementation. The eleven prompt tool descriptions cover the current engine's supported arguments.
- The bridge uses signed ProdSpan frames over TLS WebSocket or HTTP polling. Dispatch requires one API replica or workspace affinity. It does not coordinate pending responses across processes. The bundled CLI keeps MCP credentials out of model prompts. An external MCP-aware bridge can consume the scoped metadata directly.
- The test environment exercised local providers and an ephemeral terminal client. No billed model, live judge, OS keychain, third-party CLI execution, external Git server or Slack/webhook recipient was contacted. Hosted spending is an estimate based on operator-configured rates and response usage.
- Calibration uses the worker’s aggregate checkpoint verdict. Only measured D30 outcomes enter the denominator. For older records, comparisons use the checkpoint or success criterion direction, matching North Star metric direction or known lower-is-better aliases. Missing measurements and target bands without bounds stay unscored. A missed D30 or D90 checkpoint triggers review.
- Overhead warnings use `settings.sprint_length_days` with a ten-day default. Evidence matching checks promoted issues, linked specifications, opportunities and Cagan evidence IDs against recent qualitative reports and interviews. A surface-level check remains the fallback for bets with no linked IDs.
- Briefing generation remains deterministic. External delivery after the queue handoff and corresponding UI interactions are covered separately by the connector and browser audits.
