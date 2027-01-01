# Release preparation

This checkout is a source build. It does not require a registry account for the bundled demo. A release tag, package publication, public sandbox and announcement are separate operator actions. Confirm namespace ownership before using a registry name.

## Candidate checklist

1. Build a clean checkout on Linux using the pinned lock. Follow [verification](verification.md) for the six CI workflows. Record hardware, load, elapsed installation and seed times, latency percentiles and browser reports for this candidate. Keep failures visible even when a subsequent run passes.
2. Run the [private setup](../infra/README.md) and a restore drill on fresh volumes. Test sign-in, logout, workspace switching, revocation, registration policy, scheduled tasks and origin checks on the intended TLS hostname.
3. In a private test workspace, pair a disposable repository and CLI. Test a local model and any hosted routes you intend to advertise. Check provider pricing, explicit fallback policy, spending controls and revocation. Use a single API process for live bridge sessions unless the deployment implements workspace affinity. Keep hosted rubric secrets on trusted refs.
4. Test vendor integrations against dedicated development accounts. Check routing, signatures, replay protection, consent, erasure, alert links and permission revocation. Configure allowed external destinations explicitly. Verify a draft pull request only against an authorized repository.
5. Review keyboard navigation, screen-reader behavior, high contrast, reduced motion and touch on target browsers. Inspect visual changes and annotate regressions. Audit third-party notices and the dependency lock, then review the generated API schema for examples containing secrets.
6. Run the image workflow manually. Verify native scan results, both architectures, resource limits, origin configuration, Caddy streaming and the supported storage versions. Test the Helm release in an isolated namespace with backups and a rollback plan.
7. Publish approved packages and a signed version tag only after sign-off. Published server releases trigger [container delivery](../.github/workflows/release-docker.yml). Desktop tags are excluded. Verify signatures, published digests and package contents before replacing checkout instructions with registry commands.
8. For a public sandbox, use a separate host with read-only mode, synthetic data and no provider keys. Install the [scheduled refresh](../infra/docker/sandbox.cron), verify denied writes after every refresh and monitor availability. Do not share the private demo.

## Desktop releases

Use `desktop-v<version>` for the desktop app. The version comes from [desktop/package.json](../desktop/package.json). This tag prefix keeps the independent Docker and Helm publication workflow from running.

The [Desktop clients workflow](../.github/workflows/desktop.yml) runs the policy and Electron checks on native Apple silicon, Intel Mac and Windows x64 runners. Each installer must open an empty workspace with the renderer offline, verify local AI CLI discovery, save a product surface, import four reports, check a cited Ask expert response without any configured model and reopen the same product and conversation in a separate process. The Windows test also reinstalls the application over the same profile. On `main`, the workflow collects the tested disk images and Windows installer, calculates SHA-256 checksums and creates [GitHub build attestations](https://docs.github.com/en/actions/how-tos/secure-your-work/use-artifact-attestations/use-artifact-attestations). The workflow has no release publishing permission.

1. Select a successful run on `main`. Check that its commit matches the intended source and all three native jobs passed. Review the signing status and supported platforms in the release notes.
2. Download the four artifacts into an empty directory. Verify each file against the checksum list and the source commit.
3. Create a draft for that commit with both DMGs, the setup EXE and `SHA256SUMS.txt`. Leave CI archives and raw build directories out. After publication, verify the public downloads before updating the [README](../README.md) links.

To transfer all four files inside GitHub, create an empty draft for the exact build commit. Run [Stage desktop installers](../.github/workflows/desktop-draft.yml) on `main` with that draft tag and the successful desktop run ID. The workflow checks the source commit and SHA-256 list, uploads the files and leaves publication for manual review.

On macOS or Linux with GitHub CLI installed, set `RUN_ID` to the desktop workflow run number from its URL and `COMMIT` to the full commit ID on that run. Run these commands from the empty directory.

```sh
for artifact in desktop-checksums desktop-ProdSpan-macOS-arm64.dmg desktop-ProdSpan-macOS-x64.dmg desktop-ProdSpan-Windows-x64-Setup.exe
do
  gh run download "${RUN_ID:?Set RUN_ID}" --repo hitrich/prodspan --name "$artifact" || exit 1
done
shasum -a 256 --check SHA256SUMS.txt || exit 1
for file in ProdSpan-macOS-arm64.dmg ProdSpan-macOS-x64.dmg ProdSpan-Windows-x64-Setup.exe
do
  gh attestation verify "$file" --repo hitrich/prodspan \
    --signer-workflow hitrich/prodspan/.github/workflows/desktop.yml \
    --source-digest "${COMMIT:?Set COMMIT to the desktop workflow commit}" || exit 1
done
```

The attestation links a file to a GitHub workflow and source commit. Apple notarization and Windows publisher signing are separate checks. Keep the [installation guide](../desktop/README.md#install) accurate for each release.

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
