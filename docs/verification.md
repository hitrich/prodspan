# Verifying a checkout

Use a dedicated, disposable stack. The live tests write fixtures and verify erasure. Never run them against a shared service or production. Run the commands on the Docker host from the repository root. Set `TURBO_TELEMETRY_DISABLED=1` and `NEXT_TELEMETRY_DISABLED=1` to turn off build-tool telemetry.

## Build and test

```sh
pnpm install --frozen-lockfile
pnpm lint
pnpm typecheck
pnpm build
pnpm test
python3 -m venv .venv
. .venv/bin/activate
python -m pip install ./packages/sdk-python
python -m unittest discover -s packages/sdk-python
pnpm --filter @prodspan/ai-expert skills:validate
pnpm evals:smoke
pnpm evals:full
pnpm test:bridge-contracts
```

The deterministic expert tests run without a provider. They check arithmetic, citation grounding, policy decisions, untrusted input, agent routing and fallback behavior. Passing these cases cannot establish a live provider's quality.

## Data and integrations

```sh
docker compose -p prodspan-ci -f compose.yaml -f compose.dev.yaml up --build --wait postgres clickhouse valkey
. ./infra/dev-env.sh
pnpm db:migrate
pnpm db:migrate
pnpm run doctor
pnpm db:verify
pnpm seed:acme
pnpm seed:verify
pnpm db:queries
pnpm db:benchmark
pnpm test:integration
```

Run timing checks in isolation on an idle host. The million-row benchmark exercises ClickHouse SQL. HTTP, rendering and ingestion timings require separate measurements. Run HTTP load generators on a different machine from the target. A fresh run of `pnpm seed:acme --reset` discards changes made to the synthetic Acme tenant. Retain both the reported percentiles and the test conditions.

### Run the 50-million-row fixture

Use **a separate, empty, migrated ClickHouse store** with the demo environment enabled. Reserve enough disk space for a second database and time for background merges. On this profile, inserting 50 million records takes several minutes. The scale script refuses other workspaces. After a memory-pressure interruption, repeat the generate step with the same dedicated store. The script verifies the existing tenant and resumes at its row count. Keep the generated dataset away from small-fixture and application tests.

```sh
PRODSPAN_SCALE_CONFIRM=empty-store pnpm db:scale generate
PRODSPAN_SCALE_CONFIRM=empty-store pnpm db:scale query
```

The query validates all three result sets and times the seven-day filter in spec 10 over 30 warm trials. Discard the isolated scale project after collecting results.

### Measure HTTP latency

On a second machine with Node.js and network access to a disposable, writable Acme instance, point `BASE_URL` at the server's private IP address. Limit access to the test client. Use the same routing as the deployment you want to measure. The demo must have a matching browser origin and contain only synthetic data.

```sh
PRODSPAN_BENCH_CONFIRM=acme-only BASE_URL=http://192.0.2.1:3000 node scripts/benchmark-http.mjs --ingest --extended
```

Replace the address and port before running. Omit `--ingest` to skip writes. The base ingest run writes 43 events. The extended run adds 43 batches of 100 distinct events and measures four additional read paths. Each operation performs three warmup requests and 40 measured requests, spaced 60 ms apart. The script checks response contents and prints JSON lines with the first request, p50, p95, p99, the target and pass status. When the endpoint reports Server-Timing, output includes the application p95 and the p95 of each request’s remaining duration. Use `PRODSPAN_BENCH_INTERVAL_MS` to compare request spacing and `PRODSPAN_BENCH_ONLY` to select a named operation. Allow rate-limit windows to expire between repeated runs. It exits with a failure if any budget is missed. These numbers include network and proxy time. They describe serial requests and do not predict capacity under load.

For a separate worker check, run the same benchmark with `--pipeline` alone while an ingest worker is running. Each of the 43 requests has a unique event ID. The script polls for the signal, follows the assigned issue and checks that its signal list contains the ID. Timings include the receipt, 55 ms polling intervals, network and result validation. Allow a minute between benchmark and browser runs using the same demo identity.

The bounded throughput checks use the same environment variables and require an isolated, writable seed and a running worker. Pass one flag per invocation. `--throughput` sends 120 requests of 1,000 distinct onboarding events, scheduled 150 ms apart with at most three writers. It checks both acceptance and visibility of the entire set at 5,000 signals per second. `--burst` uses six writers for 30 requests of 1,000 events, checks admission at 15,000 signals per second, and verifies eventual delivery. Each run uses a unique search term and reads back the Explorer count. Neither profile exercises sustained heavy qualitative enrichment. Allow the queue to drain before refreshing the demo.

## Real browser

Start a separate production build of the synthetic stack. These instructions assume web port 3000 and API port 4000 are free.

```sh
docker compose -p prodspan-browser up --build --wait web
pnpm exec playwright install --with-deps chromium
BASE_URL=http://localhost:3000 PRODSPAN_VISUAL_OUTPUT="$PWD/test-results/visual" pnpm test:e2e
```

Start only the web service and its dependencies during screenshot comparison to keep the rule catalog at the initial seed state. Start the worker with `docker compose -p prodspan-browser up --build --wait --no-deps worker` before the separate write pass.

Set `PRODSPAN_VISUAL_DIFF=1` on the Linux runner to compare the 64 baseline images in `tests/e2e/baselines`. The comparison masks time-dependent chart content and timestamps. The Overview check retains the complete capture, checks that the rendered active-user trace covers over 90% of columns, then masks only its changing canvas for the baseline. The axes, controls and readings remain visible. The keyboard test checks the sample values against the API. Surfaces checks that each rolling band is visible, spans the chart, has positive height and matches its distinct legend color. The pixel comparison excludes only the moving paths from that plot and retains the grid, axes, readings and controls. Signal Explorer uses the full 90-day fixture for the visual comparison so that the rolling cutoff does not reorder near-tied categories. Separate controls and navigation tests exercise its 24-hour default. Review the original screen captures as well. After an intentional UI change, regenerate with `pnpm vitals:ci --update-snapshots` and review every changed image. The workflow performs a separate write pass with `PRODSPAN_E2E_WRITES=acme-only pnpm exec playwright test tests/e2e/edits.spec.ts tests/e2e/product.spec.ts tests/e2e/investigation.spec.ts tests/e2e/source-setup.spec.ts tests/e2e/radar.spec.ts tests/e2e/launch.spec.ts tests/e2e/gtm-expert.spec.ts`. This changes the Acme workspace, including proposals and the decision log.

The browser suite visits the workspace with both color themes and multiple viewports. It records screen captures, layout shifts without recent input, event timing for the command palette, overflow, errors and serious or critical axe findings. This is a reproducible lab check. Real-user INP depends on device, browser and workload. Use keyboard, screen reader and touch checks before a release.

For a motion profile, run `BASE_URL=http://localhost:3000 node scripts/benchmark-motion.mjs` against the production demo on an idle host. The script opens a fresh Chromium context, follows the pointer across the welcome portrait, scrubs the synchronized metrics, moves the pointer across the ten AI helpers, scrolls a 90-day signal set, drags a draft threshold and pans the strategy canvas. It checks that the data and controls actually changed. The JSON separates animation-frame cadence, visible updates, p95 frame intervals and average main-thread task time per update. It does not save the draft. The measurements vary with CPU load, browser throttling and display cadence.

Run `BASE_URL=http://localhost:3000 pnpm test:e2e wave4` on a writable demo to check workspace activation, trace review and export, steering, cancellation, capacity, discovery and lineage. The tests restore the Core pulse tier and leave synthetic review labels in the demo. Set `PRODSPAN_SCREENSHOTS` to a directory for desktop and mobile captures.

On an idle host, run `BASE_URL=http://localhost:3000 PRODSPAN_VISUAL_DIFF=1 pnpm test:e2e wave4-steering.spec.ts --repeat-each=3` without screenshots. This test disables Playwright trace capture to avoid measuring the cost of recording each action. It keeps failure screenshots and logs slow events. The check uses Chrome event timings from plan review through completion and fails above 50 ms or on any unexpected layout shift. The slowest observed interaction bounds the sample. Collect field data before drawing conclusions about production INP.

The [helper tests](../tests/e2e/companions.spec.ts) verify that all ten poses load as complete strips, follow the current view, support touch and keyboard input and append to a draft without sending it. These tests run on the writable sample workspace with no model credentials.

The [onboarding tests](../tests/e2e/onboarding.spec.ts) exercise first launch, motion preferences, guide replay, interrupted setup and recovery from a failed session read. [Desktop checks](../desktop/README.md#test) cover the native connection flow and the handoff to the same web workspace.

Run `pnpm exec playwright test tests/e2e/journeys.spec.ts tests/e2e/connector-setup.spec.ts tests/e2e/connection-setup.spec.ts` against the signed-in demo for setup navigation, mobile accessibility, draft recovery, guided connections, error states and AI routing. Browser tests for vendor UI use local fixtures. The service suite exercises receipt storage, replay handling, credential changes and agent pairing.

Also run `tests/e2e/journeys.spec.ts` on the isolated account instance described below with the API, worker and vault key configured. It creates a temporary workspace, submits signed GitHub and Stripe fixtures to the local webhook routes, creates a bet, launch, campaign and scoped key, sends an event and imports feedback. It disables screenshots, video and tracing to keep test credentials out of saved artifacts. Use disposable storage.

The isolated account suite uses a second private instance with `PRODSPAN_DEMO=false`, `PRODSPAN_ALLOW_SIGNUP=true` and a valid session secret. Point `BASE_URL` at its loopback origin, set `PRODSPAN_ACCOUNT_TEST=isolated` and run `pnpm exec playwright test tests/e2e/account.spec.ts tests/e2e/source-setup.spec.ts tests/e2e/planning-empty.spec.ts tests/e2e/investigation-empty.spec.ts tests/e2e/pivot.spec.ts tests/e2e/growth-empty.spec.ts`. The suite creates accounts, workspaces and product surfaces. It requires an unauthenticated browser and deliberately refuses non-loopback URLs.

To inspect control geometry across four viewport widths, run `BASE_URL=http://localhost:3000 node scripts/audit-workspace.mjs test-results/review` against the seeded demo. Pass `--growth` after the output directory for an additional inspection of the evidence drawer, rejection log and all launch tabs. These read-only checks save rendered labels and screenshots. Keep the output private.

## Cleanup

```sh
docker compose -p prodspan-browser down
docker compose -p prodspan-ci -f compose.yaml -f compose.dev.yaml down
```

The commands retain the named volumes. Remove them only after confirming that all data is disposable.
