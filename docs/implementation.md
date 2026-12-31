# Implementation map

This index ties each of the 47 roadmap items to the checkout. A source reference shows where a feature lives. Public releases, hosted services, real provider behavior and machine-dependent timing targets require separate evidence. See [the integrated audit](audit/README.md), [verification](verification.md) and [release preparation](release.md).

## How a signal becomes a decision

A source submits an OpenProductSignal event, OTLP envelope, signed delivery or import. Fastify checks workspace access, then the connectors package validates, redacts and deduplicates the event. A BullMQ worker batches writes to ClickHouse. PostgreSQL keeps issue, release, evidence, decision and strategy links. The browser sends a time range and PQL filters. The query compiler binds the values and applies workspace and deletion predicates.

The expert retrieves workspace records, runs calculators and checks evidence references before returning cards. A suggested edit carries an actor, target, patch and policy tier. The server decides whether to stage, apply or deny it. Approval and rollback check the current record to detect intervening edits. The outcome worker evaluates shipped bets at the scheduled checkpoints.

```mermaid
flowchart LR
  sources[SDK · Webhook · Import · OTLP] --> api[Fastify API]
  api --> queue[Valkey queues]
  queue --> worker[Worker]
  worker --> events[ClickHouse]
  worker --> records[PostgreSQL]
  ui[Next.js workspace] --> api
  api --> events
  api --> records
  api --> expert[Product expert]
  expert --> router[Provider router]
  bridge[Outbound CLI bridge] --> api
  mcp[MCP client] --> api
  expert --> policy[Mutation policy]
  policy --> records
  worker --> proxy[Egress proxy]
  worker --> renderer[Offline renderer]
```

## Phase 0 · Foundation

| Ticket | Implementation | Check |
| --- | --- | --- |
| PROD-001 | [pnpm workspace](../pnpm-workspace.yaml), [Turbo tasks](../turbo.json), [strict TS](../tsconfig.base.json), [Biome](../biome.json) | [Base CI](../.github/workflows/ci-base.yml) |
| PROD-002 | [Compose](../compose.yaml), [resource limits](../infra/check-resources.mjs), [doctor](../scripts/doctor.ts) | `pnpm run doctor`, Compose health |
| PROD-003 | [Model and invariants](../packages/domain/src), [PG and CH migrations](../packages/db/migrations) | `pnpm db:verify`, migration replay |
| PROD-004 | [Fastify and OpenAPI](../apps/api/src/app.ts), [request policies](../apps/api/src/http.ts), [worker](../apps/worker/src/index.ts) | [API tests](../apps/api/src/integration.test.ts) |
| PROD-005 | [Seed generator and four investigations](../seeds/acme-ai-saas) | `pnpm seed:verify`, `pnpm db:benchmark` |
| PROD-006 | [Shared primitives](../packages/ui/src), [Chrome UI](../packages/chrome-ui), [theme contract](../packages/ui/src/theme.test.ts) | 451 distinct CSS properties and 68 contrast checks across Ink and Satin |
| PROD-007 | [Shell, shortcuts and command palette](../apps/web/src/workspace.tsx), [query state](../apps/web/src/core/url.ts) | [Navigation and keyboard flows](../tests/e2e/workspace.spec.ts) |

## Phase 1 · Investigation and review

| Ticket | Implementation | Check |
| --- | --- | --- |
| PROD-008 | [Ingest](../packages/connectors/src/ingest.ts), [redaction](../packages/connectors/src/scrubber.ts), [queues](../packages/connectors/src/queue.ts), [TypeScript](../packages/sdk) and [Python](../packages/sdk-python) | [Live delivery and replay](../packages/connectors/src/live.test.ts) |
| PROD-009 | [Adapters](../packages/connectors/src/adapters.ts), [sources and imports](../apps/web/src/core/settings.tsx) | Adapter fixtures and CSV browser import |
| PROD-010 | [Clustering and impact](../packages/connectors/src/flush.ts), [issues, split and merge](../apps/api/src/issues.ts) | Real PG and CH integration |
| PROD-011 | [PQL parser, registry and bound compiler](../packages/query-lang/src/index.ts) | [Grammar and 5,000 fuzz inputs](../packages/query-lang/src/query.test.ts) |
| PROD-012 | [Overview](../apps/api/src/overview.ts), [Explorer](../apps/api/src/signals.ts), [waterfall](../apps/api/src/issues.ts) | API integration and SQL benchmark |
| PROD-013 | [Metrics, surface grid, attention feed](../apps/web/src/core/overview.tsx), [linked readings](../apps/web/src/core/metric-tray.tsx), [trend chart](../apps/web/src/core/trend-chart.tsx), [gauges](../packages/ui/src/telemetry.tsx) | [Keyboard, pointer and comparison flows](../tests/e2e/controls.spec.ts) |
| PROD-014 | [Filters](../apps/web/src/core/filters.tsx), [histogram](../apps/web/src/core/histogram.tsx), [time](../apps/web/src/core/time.tsx) | Keyboard zoom, URL replay and pinned filters |
| PROD-015 | [Virtual table, facets and live stream](../apps/web/src/core/signals.tsx) | Raw and clustered drill-down, SSE replay, [scroll measurements](audit/interface.md#motion-profile) |
| PROD-016 | [Evidence inspector and full issue](../apps/web/src/core/evidence.tsx) | Quotes, commit, playbook and mobile dismissal |
| PROD-017 | [Expert tools](../packages/ai-expert/src/tools.ts), [citation and handoff checks](../packages/ai-expert/src/grounding), [playbooks](../packages/ai-expert/src/playbooks.ts) | [Acme integration](../evals/integration.test.ts) |
| PROD-018 | [Expert drawer](../apps/web/src/product/copilot.tsx), [OpenUI library](../apps/web/src/product/open-answer.tsx), [response cards](../apps/web/src/product/cards.tsx), [resumption](../apps/web/src/product/stream.ts) | `pnpm evals:smoke` and stream tests |
| PROD-037 | [Bridge](../packages/agent-bridge), [routing](../packages/ai-expert/src/runtime), [change ledger](../apps/api/src/ledger.ts) | [Bridge contracts](../.github/workflows/agent-bridge-contract.yml) |
| PROD-038 | [Connections](../apps/web/src/product/connections.tsx), [AI inbox](../apps/web/src/product/inbox.tsx), [playbook](../apps/web/src/product/playbook.tsx) | [Review and undo](../tests/e2e/edits.spec.ts) |

## Phase 2 · Strategy, competitors and alerts

| Ticket | Implementation | Check |
| --- | --- | --- |
| PROD-019 | [Strategy records](../apps/api/src/product.ts), [outcome evaluation](../packages/domain/src/outcomes.ts) | Checkpoint idempotence and accepted decisions |
| PROD-020 | [Canvas](../apps/web/src/product/canvas.tsx), [worker layout](../apps/web/src/product/layout.worker.ts), [tree outline](../apps/web/src/product/strategy.tsx), [bets](../apps/web/src/product/bets.tsx) | [Graph tests](../apps/web/src/product/graph.test.ts) and browser flows |
| PROD-021 | [Egress proxy](../apps/egress-proxy), [destination policy](../packages/security/src/ssrf.ts), [crawler](../packages/comp-intel/src/crawler.ts) | Proxy and crawler fixtures |
| PROD-022 | [Competitive comparison](../packages/comp-intel/src), [monitoring jobs](../packages/connectors/src/monitors.ts) | Churn overlap and direct account checks |
| PROD-023 | [Capability matrix, feed, manual clip and teardowns](../apps/web/src/product/competitors.tsx) | Manual clip integration and view checks |
| PROD-024 | [Backtests](../packages/connectors/src/backtest.ts), [state transitions](../packages/query-lang/src/rules.ts), [evaluation](../packages/connectors/src/rules.ts) | Live firing, acknowledgment and resolution |
| PROD-025 | [Rule builder and history](../apps/web/src/product/rules.tsx), [interactive replay](../apps/web/src/product/rules.worker.ts) | Threshold, preview and channel views |
| PROD-026 | [Alert delivery](../packages/connectors/src/dispatch.ts) | [Transport fixtures](../packages/connectors/src/transport.test.ts) |
| PROD-027 | [Provider polling](../packages/connectors/src/sync.ts) and [event adapters](../packages/connectors/src/adapters.ts) | Provider fixtures, encryption and retry |
| PROD-039 | [Autonomy policy](../packages/security/src/autonomy-policy.ts), [ledger](../apps/api/src/ledger.ts), [duration model](../packages/ai-expert/src/calculators/duration-model.ts) | Circuit breaker, stale rollback and forecast tests |
| PROD-040 | [Natural-language queries, auto-tune and alert guidance](../packages/ai-expert/src/api.ts) | Validated PQL, playbook and mutation integration |

## Phase 3 · Expert, integrations and distribution

| Ticket | Implementation | Check |
| --- | --- | --- |
| PROD-028 | [Seven lenses](../packages/ai-expert/skills), [provider clients](../packages/ai-expert/src/runtime/providers.ts), [calculators](../packages/ai-expert/src/calculators) | Expert and skill validation |
| PROD-029 | [Expert cards](../apps/web/src/product/cards.tsx), [competitor evidence](../apps/web/src/product/competitors.tsx), [spec export](../apps/web/src/product/bets.tsx) | Simulations and drafts. External PR creation requires a private connection |
| PROD-030 | [Briefing service](../packages/ai-expert/src/briefing.ts), [reader](../apps/web/src/product/briefing.tsx) | Scheduled deterministic briefings and citation tests |
| PROD-031 | [MCP server and stdio relay](../packages/mcp-server), [workspace binding](../apps/api/src/mcp.ts) | Protocol and key revocation tests |
| PROD-032 | [54 golden cases](../evals/dataset/golden_v1.jsonl), [CI](../.github/workflows/ai-expert-evals.yml) | `pnpm evals:full` and optional hosted rubric |
| PROD-033 | [Authentication and keys](../apps/api/src/auth.ts), [vault and policy](../packages/security/src), [tenant checks](../packages/db/src/verify.ts) | Membership, tenancy, CSRF, revocation and erasure |
| PROD-034 | [Browser measurements](../tests/e2e/vitals.spec.ts), [motion profile](../scripts/benchmark-motion.mjs), [CI workflow](../.github/workflows/web-vitals.yml) | 16 routes × 2 themes × 2 desktop sizes plus mobile flows |
| PROD-035 | [Optional renderer](../apps/browser-renderer), [deployment](../infra), [release workflow](../.github/workflows/release-docker.yml) | Compose smoke, restore drill, Helm rendering. Public hosting and publishing are operator actions |
| PROD-036 | [README](../README.md), [pledge](../OPEN_CORE_PLEDGE.md), [starters](../templates), [launch material](release.md) | Package dry runs and public launch checklist |
| PROD-041 | [Connection routing](../packages/ai-expert/src/runtime/connections.ts), [bridge and handoff](../packages/ai-expert/src/runtime/bridge.ts) | Local provider doubles, outbound TLS, allowed and blocked transfers |
| PROD-042 | [MCP proposals](../apps/api/src/mcp.ts), [review API](../apps/api/src/ledger.ts), [bridge CI](../.github/workflows/agent-bridge-contract.yml) | Human review, actor attribution, reversal and revocation |

## Wave 3 · Opportunity selection and distribution

| Ticket | Implementation | Check |
| --- | --- | --- |
| PROD-043 | [Idea Radar](../apps/web/src/product/radar.tsx), [source adapters](../apps/api/src/radar-mine.ts), [decision gate](../packages/idea-gtm/src/radar.ts) | [Evidence, rejection and promotion](../tests/e2e/radar.spec.ts) |
| PROD-044 | [Pivot Studio](../apps/web/src/product/pivot.tsx), [cohort analysis](../apps/api/src/pivot.ts), [path scoring](../packages/idea-gtm/src/pivot.ts) | [Demo and empty workspace tests](../tests/e2e/pivot.spec.ts) |
| PROD-045 | [Launch](../apps/web/src/product/launch.tsx) and [clip studio](../apps/web/src/product/launch-clips.tsx) | [Campaign, clip, readiness and timeline tests](../tests/e2e/launch.spec.ts) |
| PROD-046 | [Economics](../packages/idea-gtm/src/launch.ts), [attribution](../packages/connectors/src/distribution.ts), [MCP actions](../apps/api/src/mcp.ts) and [expert](../packages/ai-expert/skills) | [Unit tests](../packages/idea-gtm/src/launch.test.ts), [API integration](../apps/api/src/integration.test.ts) and GTM-1 |
| PROD-047 | [Suite H](../evals/growth.ts) | Run `pnpm evals:full` to check all ten suites |

## Wave 4 · Workspace, evidence and review

The [workspace guide](workspace-and-reviews.md) describes the controls, the data needed to use them and the limits of offline evaluation.

| Ticket | Implementation | Check |
| --- | --- | --- |
| PROD-048 | [Navigation](../apps/web/src/workspace.tsx), [worker](../apps/web/src/product/stream-parser.worker.ts) and [playbooks](../apps/web/src/product/playbook.tsx) | [Browser flows](../tests/e2e/wave4.spec.ts) |
| PROD-049 | [Rules and run context](../packages/ai-expert/src/runtime/harness.ts), [checkpoints](../packages/ai-expert/src/runtime/checkpoints.ts) and [watchdogs](../apps/worker/src/watchdogs.ts) | `pnpm db:verify` and `pnpm test:integration` |
| PROD-050 | [Trace review](../apps/web/src/core/traces.tsx), [calibration](../apps/api/src/evals.ts) and [burn](../packages/connectors/src/backtest.ts) | Suites I–J and the ClickHouse trial checks |
| PROD-051 | [Outbound MCP](../packages/ai-expert/src/runtime/mcp-firewall.ts) and [skill manifest](../packages/ai-expert/skills/SKILL_MANIFEST.lock.json) | Schema drift, collisions and integrity checks |
| PROD-052 | [Plan controls](../apps/web/src/product/copilot.tsx), [value matrix](../packages/ai-expert/src/calculators/value-matrix.ts), [settings](../apps/web/src/product/control-plane.tsx) | `pnpm test:e2e wave4.spec.ts` |
| PROD-053 | [Review and rollback](../apps/api/src/ledger.ts), [lineage](../packages/db/migrations/postgres/0007_lineage.sql) and [skill gate](../scripts/evaluate-skill.ts) | [Integration tests](../apps/api/src/integration.test.ts) |
| PROD-054 | [Discovery and allocation](../packages/idea-gtm/src/calculators/voi-and-bandits.ts), [RITE](../apps/web/src/product/pivot.tsx) and [capacity](../packages/ai-expert/src/calculators/margin-model.ts) | `pnpm test` |
| PROD-055 | [Suites I and J](../evals/harness.ts) | `pnpm harness:fast-gate` |

