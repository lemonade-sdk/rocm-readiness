# Data pipeline

[sources.json](../sources.json) lists the feeds. [scripts/collect.py](../scripts/collect.py)
fetches them, validates their fields, and maps them into the dashboard dataset.
See [data flow](data-flow.md) for the overview and [data publication](data-publication.md)
for the published files. [JSON reference](reference/README.md) provides
field types, nullability and [producer mappings](reference/mappings.md).

## Published release discovery

`views.readiness.release_repositories` in [sources.json](../sources.json) sets
the [stable repository](https://github.com/lemonade-sdk/llama.cpp/releases) and
the [nightly repository](https://github.com/lemonade-sdk/llamacpp-rocm/releases).
The collector reads uploaded ROCm binary archives from published releases. It
takes the stable SDK version from the archive filename and the exact nightly SDK
version from the release's ROCm Version field.

The first run paginates through both release histories. Later runs restore
`release-inventory.json`, paginate through new observations until they reach
the previous first release, and merge those observations by repository and tag.
If the marker has disappeared, the scan continues through the full history.
A weekly full scan picks up changes on older releases beyond the marker.
The collector fetches each proposed release by tag again to check its archives.
If a release has been removed or has lost its binaries, the collector recomputes
the selection. A discovery request failure fails the collection and preserves
the last successful publication. A successful scan with fewer eligible nightlies
publishes the available tracks.

Separately, for every retained qualification row whose producer reports the
archive as shipped, the collector fetches that tag's release from the producer
repository, about one request per tag. The dashboard shows the archive's upload
time from the release, or that the release no longer holds it. A failed lookup
leaves those rows unverified and does not fail the collection.

The dashboard selects the latest published release in the highest numeric
stable minor track, then the latest published release in every
available newer nightly minor track in numeric order. An older nightly can
remain eligible while its binaries are published. The CI log lists observed
tracks, selected tags and qualification coverage for each release.

Qualification joins by repository, channel, exact SDK version, tag and archive.
The collector uses the pinned qualification feed when it contains a matching
report. If the feed is unavailable or has no matching entry, it checks the release-attached report and verifies its tag,
SDK version and archive. When neither provides evidence, the dashboard keeps the
download links and shows “Qualification data unavailable.” Qualification and
performance records are rebuilt from current producer snapshots.

## Current sources

| Data | Repository / branch | Entry file |
| --- | --- | --- |
| llama.cpp stable qualification | [lemonade-sdk/llama.cpp · qualification-data](https://github.com/lemonade-sdk/llama.cpp/tree/qualification-data) | [qualification/index.json](https://github.com/lemonade-sdk/llama.cpp/blob/qualification-data/qualification/index.json) |
| stable-diffusion.cpp stable qualification | [lemonade-sdk/stable-diffusion.cpp · qualification-data](https://github.com/lemonade-sdk/stable-diffusion.cpp/tree/qualification-data) | [qualification/index.json](https://github.com/lemonade-sdk/stable-diffusion.cpp/blob/qualification-data/qualification/index.json) |
| llama.cpp nightly qualification | [lemonade-sdk/llamacpp-rocm · qualification-data](https://github.com/lemonade-sdk/llamacpp-rocm/tree/qualification-data) | [qualification/index.json](https://github.com/lemonade-sdk/llamacpp-rocm/blob/qualification-data/qualification/index.json) |
| Model performance | [lemonade-sdk/lemonade · benchmark-data](https://github.com/lemonade-sdk/lemonade/tree/benchmark-data) | [leaderboard.json](https://github.com/lemonade-sdk/lemonade/blob/benchmark-data/leaderboard.json) |

The Lemonade leaderboard allowlist selects `llamacpp-rocm-stable` and
`llamacpp-rocm-nightly` before package attribution. Both channels contribute
model measurements to the per-ROCm-version dataset. Detailed execution reports
are collected for the stable fork.

## Qualification feed contracts

Each producer maintains `.github/qualify-rocm/FEED.md` and mirrors it as
`qualification/SCHEMA.md` alongside the live index on the `qualification-data`
branch. Consult the mirrored schema when inspecting a pinned feed revision.

- Stable publishes one archive per OS and ROCm SDK version. Each
  archive covers multiple compiled GFX targets. [llama.cpp FEED.md](https://github.com/lemonade-sdk/llama.cpp/blob/lemonade/.github/qualify-rocm/FEED.md) · [llama.cpp schema mirror](https://github.com/lemonade-sdk/llama.cpp/blob/qualification-data/qualification/SCHEMA.md) · [stable-diffusion.cpp FEED.md](https://github.com/lemonade-sdk/stable-diffusion.cpp/blob/lemonade/.github/qualify-rocm/FEED.md) · [stable-diffusion.cpp schema mirror](https://github.com/lemonade-sdk/stable-diffusion.cpp/blob/qualification-data/qualification/SCHEMA.md)
- Nightly publishes one archive per OS and configured GFX family.
  Each run pins one exact TheRock SDK version, bundled in its archives. The
  target matrix determines the row count. [Nightly FEED.md](https://github.com/lemonade-sdk/llamacpp-rocm/blob/main/.github/qualify-rocm/FEED.md) · [Nightly schema mirror](https://github.com/lemonade-sdk/llamacpp-rocm/blob/qualification-data/qualification/SCHEMA.md)

Use `gfx_family` for nightly package coverage, `gfx` for the compiled-target
audit, and `gfx_target` with `hardware_validated` for actual GPU testing.
Archive qualification, publication, and hardware validation are separate.
Stable attached reports call their verdict `promoted`. Nightly attached
reports use `qualified`.

## What we retain

Published readiness records cover the current UTC date and preceding 13 dates,
using build `generated_at` and measurement/execution `measured_at`. Previous-data
reuse cannot extend this window. Only report snapshots referenced by retained
builds remain; obsolete generated history, performance and execution files are
removed after rebuilding their summaries. Release asset metadata remains available,
while qualification links to expired builds are removed. Upstream CI records and
scanned-run checkpoints use the same 14-day window.

| Source | File ingested | Data retained |
| --- | --- | --- |
| `lemonade-sdk/llama.cpp` · `qualification-data` | [qualification/index.json](https://github.com/lemonade-sdk/llama.cpp/blob/qualification-data/qualification/index.json) | Stable build IDs/tags, packages, ROCm/OS, qualification verdicts, test counts, GPU coverage, hardware-validation flags, dates, and evidence links |
| `lemonade-sdk/lemonade` · `benchmark-data` | [leaderboard.json](https://github.com/lemonade-sdk/lemonade/blob/benchmark-data/leaderboard.json) | Stable and nightly llama.cpp models, workloads, quantization, throughput/latency/VRAM metrics, hardware, available accuracy results, benchmark dates/run links, and engine tag/package/ROCm associations |

## Adding or changing a source

A source points to one entry file on a producer branch. For example:

```json
{
  "id": "llamacpp-stable-qualification",
  "engine": "llamacpp",
  "repository": "lemonade-sdk/llama.cpp",
  "ref": "qualification-data",
  "path": "qualification/index.json",
  "adapter": "qualification-v1",
  "channel": "stable",
  "stale_after_hours": 72
}
```

`id` uniquely names the feed; `engine` must match an entry in `engines`.
`repository`, `ref`, and `path` locate the JSON. The collector resolves the branch
to a commit before fetching, so links refer to the version it actually read.
`stale_after_hours` marks a feed stale when its newest observation exceeds that age.

### Adapter: how to read the JSON

An adapter is Python code in [scripts/collect.py](../scripts/collect.py), selected
by the `adapter` name. It checks the producer's schema and converts its fields
into build or model-measurement records.

| Adapter | Function | Expected contents |
| --- | --- | --- |
| `qualification-v1` | `normalize_qualification()` | Stable `schema_version` 1, 2 or 3, or nightly `schema_version` 1 or 2, and a `builds` array with build tags, ROCm versions, test results, and report links |
| `lemonade-leaderboard-v1` | `normalize_performance()` | `systems`, `by_model_scenario`, and `history`, containing hardware and model benchmark results |

Choose the adapter by inspecting the producer JSON. Qualification format details:
[llama.cpp schema](https://github.com/lemonade-sdk/llama.cpp/blob/qualification-data/qualification/SCHEMA.md).
A different format requires a new normalizer, registration in `ADAPTERS`, and
fixture tests under [tests/](../tests/).

The qualification index contains build summaries. Each build's `report_url`
points to a deeper JSON report under `qualification/reports/`. The collector
retains each report link alongside its build summary. The leaderboard entry file
contains both latest measurements and history.

### Channel: which build track a result belongs to

Channel labels distinguish release tracks; they are separate from ROCm versions.
Check the producer's release workflow or its record's `channel` field when
configuring a source.

| Source setting | How the result gets its channel |
| --- | --- |
| `stable` or `nightly` | Apply that label to every qualification record in the feed |
| `from-record` | Read each qualification record's `channel` (`stable` or `nightly`) |
| `from-fork` | Look up each benchmark's `fork_id` in the source's `forks` mapping |

Performance fork mappings name the engine, repository, backend, and channel.
The current llama.cpp mapping is `stable` / `rocm` / `lemonade-sdk/llama.cpp`.
`include_forks` lists which producer fork IDs to read; other forks are skipped.
Selected records must match their configured repository and backend.

### Validate the change

1. Edit `sources.json`. Add an `engines` entry if introducing an engine.
   Performance feeds need the `forks` mapping.
2. Run the test-and-ingestion command in the [README](../README.md).
3. Open a PR and inspect its Actions artifact. After merge, the main workflow
   publishes the dataset; daily runs continue using the updated source list.

## Why package mappings are saved

Lemonade's benchmark run ID identifies the measurement job.
[scripts/attribution.py](../scripts/attribution.py) identifies the stable package
used by that job. Its filename supplies the engine tag and ROCm version. Matching
repository, tag, package filename, OS, and ROCm version associates a measurement
with its qualification build. Older measurements keep their verified tag/package
when the producer index no longer lists that build.
Missing or conflicting package evidence fails collection.

Package mappings come from current benchmark-job evidence or matching observations
in the previous dataset. An optional `--package-evidence` file can supply verified
mappings for retained observations. A permanent historical bootstrap file is not
required.

CI saves source copies and a generated `provenance/packages.json` diagnostic copy
in its artifact. These diagnostic copies are excluded from the published portal
dataset. Artifacts expire after 14 days; attribution evidence embedded in retained
measurements remains available with those measurements.
