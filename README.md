# ROCm Readiness

[Open the ROCm Readiness dashboard](https://lemonade-sdk.github.io/rocm-readiness/)

A data pipeline for ROCm engine qualification and model performance. GitHub Actions
collects producer feeds and publishes JSON under `main/data/`. It includes stable
ROCm builds of llama.cpp and stable-diffusion.cpp, and llama.cpp benchmark results.

The dashboard has two views of that dataset. **ROCm readiness** shows each
engine's builds and model performance for a ROCm version, with stable and
nightly channels. **Upstream health** shows Radeon and Ryzen AI CI in each
project's own repository on its default branch, configured in
[sources.json](sources.json). See [Upstream health](docs/upstream-health.md).

## Run locally

Requires `uv` and an authenticated GitHub CLI (`gh`) for benchmark package evidence.

```sh
uv run --no-project --python 3.12 python scripts/check.py --output-dir data/local-preview
```

This runs the tests and collection used by CI. Readiness discovers published
ROCm binaries from GitHub releases and matches qualification reports to the
selected archives. Set `GH_TOKEN` for GitHub API access. `UPSTREAM_API_BUDGET`
caps calls for the upstream health view. Add `--previous-data data/local-preview`
with a different output directory to reuse the release inventory. PR checks
use `--fresh` to rebuild from source. The preview includes source copies and
diagnostics for inspection.

Actions runs on PRs, main pushes, manual dispatch, and a twice-daily schedule. Its
`readiness-data-*` artifacts are retained for 30 days. Main runs publish successful
data; failed runs preserve the last good pointer and report errors in sync status.

- [Data flow](docs/data-flow.md): ingestion and published-file diagrams.
- [Data pipeline](docs/data-pipeline.md): source setup, adapters, channels, and package mappings.
- [Upstream health](docs/upstream-health.md): sources.json, collection rules, the upstream badge and local runs.
- [Data publication](docs/data-publication.md): runtime files and ROCm directory names.
- [Build-issue notifications](docs/notifications.md): post-collection build alerts, delivery state, and safe setup.
- [JSON reference](docs/reference/README.md): field contracts, source mappings, and validation.
- [Dashboard UI](ui/README.md): local browser preview, static build and UI checks.
- [Signal Deck design language](docs/ui-design-reference.md) governs dashboard UI changes.
