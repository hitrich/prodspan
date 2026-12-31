# Data and operations audit

I used a separate Ubuntu Compose project and synthetic Acme data. The logs are under `/data/prodspan/review-infra/qa`. All earlier migration files remain unchanged.

| Specs | Findings and changes | Verification and limits |
| --- | --- | --- |
| 03, 09, 10, 18 | The database treated ungraded AI spans as passes. ClickHouse migration 0004 accepts absent grades and tracks independent denominators. PostgreSQL checks now exercise tenant isolation across the protected tables. | Upgraded an existing 8,000-trace fixture, replayed migrations, ran doctor and verified 38 business tables, 37 forced RLS policies, both writers, erasure and all four materialized views. Existing stored grades are preserved. |
| 04, 06, 10, 16 | The seed lacked the 47 SSO rage clicks, used the wrong ticket source, used incompatible vector labels and stored previews in place of artifacts. New seeds also calculate exposed ARR from the active critical and high issues. | Verified 120,000 distinct signals, 19 Zendesk tickets, 47 clicks, 450 normalized feedback vectors, 24 embedded competitor changes and their stored evidence. A refreshed fixture took 11.82 s. Existing demos need an explicit fixture refresh to see the changes. |
| 15 | Pinned the pgvector build for new installations, routed API, seeds and workers through a shared local or S3 store, added worker health checks, and constrained Helm API replicas for the process-local bridge. Restore drills now extract and hash artifacts and verify every public table. | Tested concurrent local writes and signed S3 requests against an isolated HTTP fixture. Strict Helm lint and default and S3 rendering passed. An encrypted backup restored into fresh PostgreSQL, ClickHouse and artifact volumes with 45 logical counts verified. Full logical backups require separate protection for external object buckets, environment secrets and queued work. Live Kubernetes, cloud storage and public registry publication remain untested. |
| 15, 18 | Added Fly and Railway service files, a same-origin Caddy gateway, OCI chart release packaging and weekly full plus daily incremental ClickHouse backups on S3. | Validated Python contracts, shell syntax, Compose overlays, Docker build checks, Caddy config and the ClickHouse 24.8 SQL parser. Public hosting, publishing and remote incremental recovery require operator environments. The working artifact adapter retains digest keys and uses a workspace prefix. It does not implement the per-type compressed layout proposed in spec 10. |
| 04, 15 | The public sandbox now has its own project, requires explicit consent and read-only mode, and includes a smoke test. | With the production API on a private port, the viewer loaded Explorer and a cited Expert answer. The write returned HTTP 403. Public DNS and TLS were left untouched. |

## Performance against specs 09, 10, 16 and 18

The new `packages/db/src/plan-benchmark.ts` checks returned records and reports p95 over 30 warm samples on 120,000 events. Q1 uses seven days of SSO friction with five facet groups. Q2 through Q5 cover both stores. The simultaneous development workloads on the eight-core host pushed one-minute load to 22.78. The integration rerun paused those workloads. Production concurrency remains unverified. A dedicated ClickHouse store then ran the [50-million-row Q1 fixture](../../packages/db/src/scale.ts). Across 30 warm runs, p50 was 31.56 ms and p95 was 49.78 ms against 85 ms. The seven-day filter returned 2,975 matching signals. Each run checked the histogram, all five facet group totals and the 100-row page. The fixture generated 90 days of timestamps and four surfaces. It uses a single writer and can resume after a ClickHouse memory-limit interruption.

| Query | Budget in ms | Busy p95 in ms | Isolated p95 in ms |
| --- | ---: | ---: | ---: |
| Filtered Explorer | 85 | 104.17 | 21.12 |
| Surface health | 45 | 73.63 | 8.34 |
| Evidence and traces | 65 | 112.81 | 15.09 |
| Competitor churn | 95 | 52.37 | 10.62 |
| AI margin | 30 | 31.51 | 7.80 |

The separate `pnpm seed:verify` run measured isolated p95 of 39.25 ms for Explorer, 12.18 ms for Command Center, 12.22 ms for Evidence, 9.85 ms for competitor correlation, 6.51 ms for Margin and 4.11 ms for feedback neighbors. All six passed. Under contention Command Center reached 53.23 ms and Margin reached 22.39 ms, both above 20 ms.
