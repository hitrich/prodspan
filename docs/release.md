# Release preparation

This checkout is a source build. It does not require a registry account for the bundled demo. A release tag, package publication, public sandbox and announcement are separate operator actions. Confirm namespace ownership before using a registry name.

## Candidate checklist

1. Build a clean checkout on Linux using the pinned lock. Follow [verification](verification.md) for the six CI workflows. Record hardware, load, elapsed installation and seed times, latency percentiles and browser reports for this candidate. Keep failures visible even when a subsequent run passes.
2. Run the [private setup](../infra/README.md) and a restore drill on fresh volumes. Test sign-in, logout, workspace switching, revocation, registration policy, scheduled tasks and origin checks on the intended TLS hostname.
3. In a private test workspace, pair a disposable repository and CLI. Test a local model and any hosted routes you intend to advertise. Check provider pricing, explicit fallback policy, spending controls and revocation. Use a single API process for live bridge sessions unless the deployment implements workspace affinity. Keep hosted rubric secrets on trusted refs.
4. Test vendor integrations against dedicated development accounts. Check routing, signatures, replay protection, consent, erasure, alert links and permission revocation. Configure allowed external destinations explicitly. Verify a draft pull request only against an authorized repository.
5. Review keyboard navigation, screen-reader behavior, high contrast, reduced motion and touch on target browsers. Inspect visual changes and annotate regressions. Audit third-party notices and the dependency lock, then review the generated API schema for examples containing secrets.
6. Run the image workflow manually. Verify native scan results, both architectures, resource limits, origin configuration, Caddy streaming and the supported storage versions. Test the Helm release in an isolated namespace with backups and a rollback plan.
7. Publish approved packages and a signed version tag only after sign-off. A published GitHub release triggers [container delivery](../.github/workflows/release-docker.yml). Verify signatures, published digests and package contents before replacing checkout instructions with registry commands.
8. For a public sandbox, use a separate host with read-only mode, synthetic data and no provider keys. Install the [scheduled refresh](../infra/docker/sandbox.cron), verify denied writes after every refresh and monitor availability. Do not share the private demo.

## Assemble local release artifacts

Run in a fresh checkout with an active Python virtual environment and a private output directory. The packaging script checks OpenAPI references and operation IDs. It installs the built archives into a separate consumer directory and verifies both JavaScript module formats, the bridge CLI and the Python wheel. The consumer prefers cached packages and can fetch missing dependency metadata or packages from the configured registry. The script publishes nothing.

```sh
pnpm install --frozen-lockfile
pnpm build
python3 -m pip install ./packages/sdk-python
./scripts/package-release.sh ./dist/release
```

Use the Apache-2.0 notice with core distributions. Preserve MIT notices for the bridge, schema, SDKs and skills. Preserve the bundled Chrome UI notice and both font licenses.

## Proposed Show HN submission

**Show HN: ProdSpan – Trace product regressions from a release to customer impact**

A checkout error showed up in analytics, support tickets and a release log. The hard part was working out which customers it affected and whether the fix helped.

We built ProdSpan to keep those pieces together. The self-hosted demo starts with 90 days of synthetic events. Open the first SSO issue and follow the release, quotes and accounts behind $142k of exposed annual revenue. You can promote the issue to a bet and define what should improve after shipping.

The app works without paid AI. You can connect a local model or pair a coding agent. Proposed edits have a review history. You can inspect what changed and undo an edit if the underlying record still matches.

We would especially like feedback on the evidence trail. Which detail would you need before deciding whether to roll back the release?

