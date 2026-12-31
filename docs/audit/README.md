# ProdSpan implementation audit

The [latest interface review](rounds.md) covers the full workspace and the [growth workflows](../growth.md) added in specification 20. The [implementation map](../implementation.md) now lists 47 roadmap items.

The original review below covered the first 42 roadmap items and 19 supporting specifications. Five reviewers divided the platform, ingestion, expert, product, and infrastructure work. The integrated checks also cover the workspace shell and the investigation flow. The exercise uses synthetic workspaces. Public deployment and vendor delivery require separate verification.

The [interface verification report](interface.md) covers the subsequent ChromeUI redesign. The measurements below describe the initial audit and its HTTP latency findings still apply.

The [chart and helper review](chrome.md) records the current chart behavior, helper artwork, interaction changes and browser measurements.

## Results by specification

| Spec | What was checked or changed | Evidence |
| --- | --- | --- |
| 01 · Dash0 teardown | Fast filtering, linked release markers, histogram brushing, drawer navigation, signed Slack actions and issue grouping | [Investigation tests](../../tests/e2e/investigation.spec.ts), [ingestion](ingestion.md) |
| 02 · UX audit | Restorable links, narrow screens, keyboard controls, separate draft and send behavior, shared time ranges | [Workspace tests](../../tests/e2e/workspace.spec.ts), [narrow screen tests](../../tests/e2e/narrow.spec.ts) |
| 03 · Product model | Guarded lifecycle transitions, evidence owners, outcome windows, severity and metric direction | [Platform](platform.md), [expert](expert.md) |
| 04 · Distribution and brand | Demo fixture, project identity, local SDK installation, operator-controlled release process | [Deployment](infra.md), [release checklist](../release.md) |
| 05 · Design tokens | Imported Chrome UI controls, lighter and darker modes, label contrast, motion preferences and stable row sizes | [UI package](../../packages/ui), [visual checks](../../tests/e2e/vitals.spec.ts) |
| 06 · Investigation | Scoped metrics and attention feed, high and critical ARR, thresholds, previous-period overlay, group lift, saved views, issue links, assignment and deep links | [Overview queries](../../apps/api/src/overview.ts), [investigation tests](../../tests/e2e/investigation.spec.ts) |
| 07 · Strategy and competitors | Tree traversal, opportunity links, bet approval and release flow, filters, comparison views and preview validation | [Product](product.md), [browser tests](../../tests/e2e/product.spec.ts) |
| 08 · Copilot | Thread history, pending counts, search, lenses, one-shot prompts, verified replies, change review and rollback | [Expert](expert.md), [edit tests](../../tests/e2e/edits.spec.ts) |
| 09 · Backend | Route documentation, bounded caches, server timings, keyset cursors, surface-scoped permissions and evidence invalidation | [Platform](platform.md), [HTTP timings](#http-timings) |
| 10 · Storage | PostgreSQL isolation, nullable grades, migration reruns, five cross-store queries and a dedicated scale fixture | [Infrastructure](infra.md), [scale gate](../../packages/db/src/scale.ts) |
| 11 · Ingestion | SDK batching, signatures, redaction, retries, overload response, actor mapping and import receipts | [Connector checks](ingestion.md) |
| 12 · Competitive intelligence | Archived snapshots, deterministic change detection, visual evidence, cleanup and threat classification | [Engine checks](ingestion.md), [comparison tests](../../tests/e2e/product.spec.ts) |
| 13 · Expert runtime | Scoped MCP access, evidence lookup, proposal replay, citations, skills, dispatch receipts, fallbacks and latency | [Runtime checks](expert.md) |
| 14 · PQL and rules | Filter validation, tenant boundaries, autocomplete, rule preview, state changes, direction and fixed baselines | [Ingestion](ingestion.md), [query tests](../../packages/query-lang/src/query.test.ts) |
| 15 · Operations and OSS | Authenticated setup, API keys, worker readiness, release packaging, resource ceilings, restores and deployment templates | [Platform](platform.md), [hosting](../../infra/hosting.md), [infrastructure](infra.md) |
| 16 · Roadmap | Reviewed implementation locations for every phase and compared measured budgets with acceptance criteria | [Implementation map](../implementation.md), [verification](../verification.md) |
| 17 · UX verification | Production Chromium builds, axe, cross-theme screenshots, frame timing, desktop and small screens | [Browser harness](../../tests/e2e) |
| 18 · Architecture verification | Database policies, storage limits, read-only demo, health, backups and isolation drills | [Infrastructure](infra.md), [self-hosted account test](../../tests/e2e/account.spec.ts) |
| 19 · Product and AI verification | Grounding, policy checks, typed actions, user approval, rollback, thread replay and tool contracts | [Expert](expert.md), [platform](platform.md) |

## Desktop and first launch

See the [first-run review](onboarding.md) for the native setup, the web guide, permissions and empty states. The [desktop guide](../../desktop/README.md) lists system requirements and platform-specific checks.

## Integrated verification

All 14 build tasks passed. Lint, TypeScript, 267 regular Vitest cases, 41 integration cases with PostgreSQL, Valkey and ClickHouse, the separate Chromium renderer case, two Python SDK tests and 36 deterministic Expert evaluations passed. The 42 environment-dependent Vitest cases are skipped in the default run and were exercised in their corresponding service runs. These results cover the test fixtures and do not establish feature parity with every line of the specifications.

## Browser and package checks

The Chromium runs passed 79 checks across separate fixtures. This count includes 52 comparisons of 13 screens at two viewport widths in light and dark mode, 17 navigation and investigation checks, nine writes and one password-based account flow. The visual pass measured peak layout shift of 0.00297 and a maximum keyboard interaction of 112 ms. The checks found no serious or critical axe findings, page exceptions or horizontal page overflow. The additional render checks passed for text contrast on all 13 screens in both themes and 257 Overview control states per theme. The small-screen checks include 320 and 390 px widths, the evidence drawer and reduced-motion paging through more than 100,000 signals.

The separate navigation pass ran after concurrent contrast and navigation scans exhausted the shared demo user's rate limit. The retry kept the original limits and ran the checks one at a time. The subsequent rate policy change assigns reads to the appropriate tier and tests the separate burst ceilings from spec 09. Write tests use only the synthetic workspace. In particular, the two-proposal test now checks that multiple title suggestions cannot hide a classification change and that both proposals remain accessible in the scoped inbox.

A clean install verified the TypeScript SDK, Python SDK and agent bridge archives. The OpenAPI export checked 184 unique operation IDs across 132 paths and resolved local references. The release test exercises both module formats and the bridge CLI. It does not establish payload compatibility for every provider.

## HTTP timings

The Mac issued serial HTTP requests against a separate Ubuntu server through the private preview proxy. Each operation used three warm-ups and 40 recorded responses. Spec 11 sets a stricter 25 ms receipt budget than the 40 ms roadmap threshold. The script and table now use 25 ms. Every response had to pass its content check. The client times include serialization, transport, proxy and response decoding. Server timings end at Fastify's response hook. For overlapping targets, the stricter p95 limit applies. The following results are from the final HTTP run with 60 ms between requests. [Machine-readable measurements](measurements.json) include p50, p95, p99, server and client timings, two worker delivery profiles, database results and per-screen browser metrics.

| Operation | Limit, ms | Server p95, ms | Client p95, ms | Client gate |
| --- | ---: | ---: | ---: | --- |
| Overview | 25 | 1.67 | 99.43 | Miss |
| Signal Explorer | 150 | 44.54 | 113.56 | Pass |
| Rule preview | 220 | 30.71 | 87.16 | Pass |
| Surface health | 25 | 1.24 | 97.00 | Miss |
| Attention feed | 25 | 1.25 | 96.29 | Miss |
| Autocomplete | 35 | 2.34 | 92.17 | Miss |
| Evidence waterfall | 110 | 4.75 | 81.87 | Pass |
| One signal | 25 | 6.17 | 92.60 | Miss |
| 100 distinct signals | 25 | 22.52 | 104.15 | Miss |

All nine server timings were below the thresholds on this run. Server time for the 100-event batch had reached 27.06 ms on the preceding run. The revised validator reuses equal scalar dimensions while applying field-specific validation, storage range checks and redaction to varying values. The observed p95 outside the application for the batch was 92.73 ms. Percentiles of the individual timing components are calculated independently.

### Earlier request-spacing comparison

These runs measured an intermediate integrated build before the final changes to feed counts, admission and surface lookup.

| Operation | Limit, ms | 60 ms spacing, server p95 | 60 ms spacing, client p95 | 5 ms spacing, server p95 | 5 ms spacing, client p95 |
| --- | ---: | ---: | ---: | ---: | ---: |
| Overview | 25 | 1.03 | **89.67** | 1.15 | 17.80 |
| Signal Explorer | 150 | 33.89 | 106.11 | 32.29 | 116.93 |
| Rule preview | 220 | 30.22 | 82.97 | 27.69 | 108.56 |
| Surface health | 25 | 1.07 | **93.42** | 1.14 | **29.48** |
| Attention feed | 25 | 1.24 | **89.88** | 1.14 | 16.92 |
| Autocomplete | 35 | 1.18 | **81.83** | 0.89 | 16.08 |
| Evidence waterfall | 110 | 2.49 | 88.96 | 2.01 | 19.90 |
| One signal | 25 | 3.67 | **87.12** | 4.78 | **32.98** |
| 100 distinct signals | 25 | 17.43 | **102.64** | 19.38 | **103.57** |

**The end-to-end latency gate remains open.** At the original 60 ms interval, the measured p95 outside the application on Overview was 88.92 ms in the earlier run and 98.45 ms in the final run. Both Node fetch and a separate persistent HTTP agent reproduced the stalls. No single cause for the network delay was established. Changing the interval alone altered the result. A 5 ms run is diagnostic, and neither interval proves sustained throughput. The [benchmark](../../scripts/benchmark-http.mjs) uses the complete client measurement for pass or fail and exits nonzero on a miss.

## Asynchronous ingestion

In 40 measured trials after three warm-ups, the new signal was visible in the Explorer API in 211.92 ms p95 against a limit of 1,500 ms. Following its assigned issue and finding the same signal ID took 292.21 ms p95 against 5,000 ms. These durations include transport and polling. The worker was running on Ubuntu and the requests were sent from the Mac.

| Workload | Rows sent / visible | Accepted per second | Visible per second | Target | Result |
| --- | ---: | ---: | ---: | ---: | --- |
| Paced, three writers | 120,000 / 120,000 | 6,695 | 6,493 | 5,000 visible/s | Pass |
| Burst, six writers | 30,000 / 30,000 | 22,467 | 6,331 | 15,000 accepted/s | Pass |

The paced test took 18.48 seconds through readback. The burst took 1.34 seconds to acknowledge and 4.74 seconds through readback. The API accepted 1,000-event requests at p95 of 134.51 ms paced and 336.26 ms in the burst, above the 25 ms receipt target under these loads. The worker reported 154,386 flushed events across all four profiles, no flush errors, no pending signals and no failed jobs. This bounded exercise used adoption signals for throughput. Long-running mixed-event ingestion, visibility at burst rates and the upper 30,000 per second burst target are unproven.

## Data and functional verification

The [database report](infra.md) records the 120,000-signal checks including failures under contention. In a separate 1,000,000-row SQL fixture, the 30-day Explorer measured 39.11 ms p95 against 150 ms and the Command Center measured 14.18 ms against 20 ms. Each used 40 warm samples. The test compared the keyset page to a full-range read, checked counts and deleted only its temporary workspace data.

The separate 50-million-row check measured 31.56 ms p50 and 49.78 ms p95 against the 85 ms Q1 limit. Each of 30 warm requests read the seven-day histogram, five facet groups and the top 100 matching events. The data contains 2,975 matches for the compound filter. [Reproduction instructions](../verification.md#run-the-50-million-row-fixture) use a dedicated store.

Account testing used a loopback-only process with signup explicitly enabled and demo login disabled. The test created a new workspace, set its attention threshold and sprint length, created a surface, signed out, signed back in and retrieved that surface. Other tests used a resettable Acme workspace. The Expert test verified one explicit send, a persisted user and assistant pair, and retrieval without a second send on reload.

## Boundaries

- The release remains a local candidate. External OAuth accounts, paid models, live notification recipients, public registries, cloud infrastructure and real S3 recovery were outside the test environment.
- The expert uses deterministic orchestration and provider adapters. The [expert report](expert.md) explains differences from the proposed autonomous tool loop, dispatch affinity and external consent requirements.
- Browser results cover Chromium on Linux. The interaction timing harness exercises a specific keyboard flow. Production field percentiles, real assistive technology and native mobile browsers require separate measurements.
- The [platform](platform.md), [engine](ingestion.md), [product](product.md) and [operations](infra.md) reports distinguish verified paths from remaining architecture and integration limits.

