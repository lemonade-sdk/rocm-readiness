import { z } from "zod";
import { buildDate } from "./overview/buildTimeline";

export const POINTER_URL =
  "https://raw.githubusercontent.com/lemonade-sdk/rocm-readiness/main/data/latest.json";
/**
 * Local preview only: a dataset directory served by the Vite dev server (see
 * vite.config.ts). When set, the app reads that directory's index.json instead
 * of the published pointer, so a locally collected dataset can be inspected
 * before it is published. Production builds never set it.
 */
declare const __LOCAL_DATA__: string | null;
export const LOCAL_DATA: string | null = import.meta.env.DEV
  ? __LOCAL_DATA__
  : null;
const time = z
  .string()
  .refine(
    (value) => Number.isFinite(Date.parse(value)),
    "Expected an ISO timestamp",
  );
const count = z.number().int().nonnegative();
const testsSchema = z
  .object({
    passed: count,
    failed: count,
    warned: count.optional(),
    skipped: count.optional(),
    missing: count.optional(),
    not_applicable: count.optional(),
    total: count,
  })
  .refine((value) => {
    const sum =
      value.passed +
      value.failed +
      (value.warned ?? 0) +
      (value.skipped ?? 0) +
      (value.missing ?? 0) +
      (value.not_applicable ?? 0);
    const complete =
      value.warned !== undefined &&
      value.skipped !== undefined &&
      value.missing !== undefined;
    return complete ? sum === value.total : sum <= value.total;
  }, "Check counts do not match the total");
const collectionAttemptSchema = z.object({
  attempted_at: time,
  status: z.enum(["success", "failed"]),
  errors: z.array(
    z.object({
      source_id: z.string(),
      record: z.string(),
      field: z.string(),
      reason: z.string(),
    }),
  ),
});
export const syncSchema = collectionAttemptSchema.extend({
  last_successful_at: time.nullable(),
  attempts: z.array(collectionAttemptSchema.refine(
    attempt => attempt.status !== "success" || attempt.errors.length === 0,
    "Successful collection attempts cannot contain errors",
  )).optional(),
}).refine(sync => !sync.attempts?.some(
  attempt => Date.parse(attempt.attempted_at) > Date.parse(sync.attempted_at),
), "Recorded collection attempt cannot follow latest attempt");
export type CollectionAttempt = z.infer<typeof collectionAttemptSchema>;
/** CI decides which cells a finding explains; the UI only matches its scopes. */
export const findingSchema = z.object({
  id: z.string(),
  kind: z.string(),
  applies_to: z.literal("missing_observation"),
  scopes: z.array(z.object({
    date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
    source_id: z.string().optional(),
  })).min(1),
  finding: z.string().min(1),
  status: z.string().min(1).optional(),
  evidence: z.array(z.object({ label: z.string(), url: z.url({ protocol: /^https$/ }) })),
});
export type Finding = z.infer<typeof findingSchema>;
const pointerSchema = z.object({
  schema_version: z.literal(1),
  data_commit: z
    .string()
    .regex(/^[a-f0-9]{40}$/)
    .nullable(),
  index_url: z.string().nullable(),
  notifications_url: z.literal("https://raw.githubusercontent.com/lemonade-sdk/rocm-readiness/main/data/notifications.json").optional(),
  sync: syncSchema,
  findings: z.array(findingSchema).optional(),
});
const httpsUrl = z.url({ protocol: /^https$/ });
const releaseSchema = z.object({
  version: z.string(),
  tag: z.string(),
  published_at: time,
  url: httpsUrl,
  archives: z.array(z.object({
    name: z.string(),
    url: httpsUrl,
    report_url: httpsUrl.optional(),
    qualified: z.boolean().nullish(),
    overall: z.string().nullish(),
  })).min(1),
});
export type PublishedRelease = z.infer<typeof releaseSchema>;

const indexSchema = z.object({
  schema_version: z.literal(2),
  generated_at: time,
  default_version: z.string().nullable(),
  readiness: z.object({ stable_anchor: z.string().min(1) }).optional(),
  notifications: z.string().optional(),
  findings: z.array(findingSchema).optional(),
  sources: z
    .array(
      z.object({
        id: z.string(),
        engine: z.string(),
        channel: z.string(),
        adapter: z.string().optional(),
        status: z.string(),
        repository: z.string().optional(),
        record_count: count.optional(),
        stale_after_hours: z.number().nonnegative().nullable().optional(),
      }),
    )
    .optional(),
  upstream: z
    .object({
      schema_version: z.literal(1),
      overview: z.string(),
      project_count: count,
      status: z.enum(["fresh", "partial"]),
    })
    .optional(),
  versions: z.array(
    z.object({
      rocm_version: z.string().min(1),
      overview: z.string(),
      build_count: count,
      build_days: z.array(z.iso.date()).optional(),
      release: releaseSchema.optional(),
    }),
  ),
});
const buildSchema = z.preprocess((value) => {
  if (typeof value !== "object" || value === null || Array.isArray(value)) return value;
  const row = value as Record<string, unknown>;
  const numberedTiers = Object.fromEntries(Object.entries(row).filter(([key, verdict]) =>
    /^tier\d+$/i.test(key) && typeof verdict === "string",
  ));
  if (Object.keys(numberedTiers).length === 0) return value;
  const explicit = row.tier_verdicts;
  if (explicit != null && (typeof explicit !== "object" || Array.isArray(explicit))) return value;
  return { ...row, tier_verdicts: { ...numberedTiers, ...explicit } };
}, z.object({
  build_id: z.string(),
  engine: z.string(),
  channel: z.enum(["stable", "nightly"]),
  rocm_version: z.string(),
  os: z.string(),
  tag: z.string().nullable().optional(),
  producer_rocm_version: z.string().nullable().optional(),
  gfx_family: z.string().nullable().optional(),
  artifact: z.string().nullable().optional(),
  source_id: z.string().nullable().optional(),
  upstream_sha: z.string().nullable().optional(),
  event: z.string().nullable().optional(),
  run_id: z.string().nullable().optional(),
  run_attempt: z.number().int().nonnegative().nullable().optional(),
  source_url: z.string().nullable().optional(),
  blocked_by: z.array(z.string()).nullable().optional(),
  blocking_tests: z.array(z.string()).nullable().optional(),
  results: z.record(z.string(), z.string()).nullable().optional(),
  tier_verdicts: z.record(z.string(), z.string()).nullable().optional(),
  generated_at: time,
  qualified: z.boolean().nullable().optional(),
  version_qualified: z.boolean().nullable().optional(),
  build_result: z.enum(["pass", "fail", "cancelled", "skipped", "unknown"]).nullable().optional(),
  published: z.boolean().nullable().optional(),
  already_published: z.boolean().nullable().optional(),
  on_release: z.boolean().nullable().optional(),
  uploaded_at: z.string().nullable().optional(),
  overall: z.string().nullable().optional(),
  hardware_validated: z.boolean().nullable().optional(),
  qualification_labels: z.object({
    tiers: z.record(z.string(), z.string().min(1)),
    checks: z.record(z.string(), z.string().min(1)),
  }).optional(),
  report_url: z.string().nullable().optional(),
  report_snapshot: z.object({
    source_url: z.string(),
    path: z.string().regex(/^reports\/[a-f0-9]{64}\.json$/),
    url: z.string().optional(),
  }).optional(),
  gfx_target: z.string().nullable().optional(),
  tests: testsSchema.nullable().optional(),
  gfx: z
    .object({ requested: count, present: count, missing: z.array(z.string()) })
    .nullable()
    .optional(),
}));
const historySchema = z.object({
  schema_version: z.literal(2),
  rocm_version: z.string(),
  month: z.string(),
  builds: z.array(buildSchema),
});
const overviewSchema = z.object({
  schema_version: z.literal(2),
  generated_at: time,
  rocm_version: z.string(),
  execution: z
    .object({
      path: z.string(),
      attempt_count: count,
      summaries: z.array(z.unknown()),
    })
    .optional(),
  engines: z.array(
    z.object({
      id: z.string(),
      label: z.string(),
      build_count: count,
      platforms: z.array(z.string()),
      latest_builds: z.array(buildSchema),
    }),
  ),
  history: z.array(
    z.object({ month: z.string(), path: z.string(), build_count: count }),
  ),
  performance: z.discriminatedUnion("status", [
    z.object({
      status: z.literal("available"),
      measurement_count: count,
      path: z.string(),
    }),
    z.object({
      status: z.literal("not_measured"),
      measurement_count: z.undefined().optional(),
      path: z.undefined().optional(),
    }),
  ]),
});

export type Sync = z.infer<typeof syncSchema>;
export type Pointer = z.infer<typeof pointerSchema>;
export type Overview = z.infer<typeof overviewSchema>;
export type Build = z.infer<typeof buildSchema>;
export type Session = {
  pointer: Pointer;
  index: z.infer<typeof indexSchema>;
  indexUrl: string;
  version: string | null;
  overview: Overview | null;
  versionFilterErrors?: string[];
};
export type Fetcher = typeof fetch;

function resolveReportSnapshot(build: Build, indexUrl: string): Build {
  if (!build.report_snapshot) return build;
  return { ...build, report_snapshot: { ...build.report_snapshot,
    url: resolveDatasetPath(indexUrl, build.report_snapshot.path) } };
}

export async function loadHistory(
  session: Session,
  fetcher: Fetcher = fetch,
  signal?: AbortSignal,
): Promise<Build[]> {
  if (!session.overview) return [];
  const chunks = await Promise.all(
    session.overview.history.map(async (chunk) => {
      const url = resolveDatasetPath(session.indexUrl, chunk.path);
      const data = await read(url, historySchema, fetcher, signal);
      if (
        data.rocm_version !== session.version ||
        data.month !== chunk.month ||
        data.builds.length !== chunk.build_count
      )
        throw new Error(
          `${url}: history does not match its version, month or build count`,
        );
      if (data.builds.some((build) => build.rocm_version !== session.version))
        throw new Error(
          `${url}: history build version does not match the selected version`,
        );
      return data.builds.map((build) => resolveReportSnapshot(build, session.indexUrl));
    }),
  );
  const builds = chunks.flat();
  const identities = new Set(
    builds.map((build) =>
      JSON.stringify([build.source_id, build.engine, build.os, build.build_id]),
    ),
  );
  if (identities.size !== builds.length)
    throw new Error("Duplicate build identities in retained history");
  return builds;
}

export async function readJson<T>(
  url: string,
  schema: z.ZodType<T>,
  fetcher: Fetcher,
  signal?: AbortSignal,
): Promise<T> {
  return read(url, schema, fetcher, signal);
}

async function read<T>(
  url: string,
  schema: z.ZodType<T>,
  fetcher: Fetcher,
  signal?: AbortSignal,
): Promise<T> {
  const timeout = AbortSignal.timeout(20_000);
  const response = await fetcher(url, {
    cache: "no-store",
    signal: signal ? AbortSignal.any([signal, timeout]) : timeout,
    redirect: "error",
  });
  if (!response.ok)
    throw new Error(
      `${url}: HTTP ${response.status}. Retry or check the published data.`,
    );
  let raw: unknown;
  try {
    raw = await response.json();
  } catch {
    throw new Error(`${url}: invalid JSON. Retry or check the published file.`);
  }
  const parsed = schema.safeParse(raw);
  if (!parsed.success) {
    const issue = parsed.error.issues[0];
    throw new Error(
      `${url}: invalid ${issue.path.join(".") || "document"} — ${issue.message}`,
    );
  }
  return parsed.data;
}

export function resolveDatasetPath(indexUrl: string, path: string): string {
  if (
    !/^[a-zA-Z0-9_-]+(?:\/[a-zA-Z0-9_.-]+)*\.json$/.test(path) ||
    path.split("/").some((part) => part === "." || part === "..")
  ) {
    throw new Error(`Invalid dataset path: ${path}`);
  }
  const root = new URL(".", indexUrl);
  const resolved = new URL(path, root);
  if (!resolved.href.startsWith(root.href))
    throw new Error(`Invalid dataset path: ${path}`);
  return resolved.href;
}

export async function loadVersion(
  session: Session,
  version: string,
  fetcher: Fetcher = fetch,
  signal?: AbortSignal,
): Promise<Session> {
  const row = session.index.versions.find(
    (entry) => entry.rocm_version === version,
  );
  if (!row)
    throw new Error(
      `ROCm ${version} is not available in this dataset. Choose an available version.`,
    );
  const url = resolveDatasetPath(session.indexUrl, row.overview);
  const overview = await read(url, overviewSchema, fetcher, signal);
  if (overview.rocm_version !== version)
    throw new Error(`${url}: overview does not match ROCm ${version}`);
  for (const chunk of overview.history)
    resolveDatasetPath(session.indexUrl, chunk.path);
  if (overview.performance.path)
    resolveDatasetPath(session.indexUrl, overview.performance.path);
  for (const engine of overview.engines) {
    engine.latest_builds = engine.latest_builds.map((build) => resolveReportSnapshot(build, session.indexUrl));
    for (const build of engine.latest_builds) {
      if (build.rocm_version !== version || build.engine !== engine.id) {
        throw new Error(
          `${url}: build ${build.build_id} does not match its version or engine`,
        );
      }
    }
  }
  return { ...session, version, overview };
}

/** The collector selects nightly SDKs only from major/minor tracks newer than stable. */
export function isCurrentReadinessTrack(version: string, stable?: string) {
  if (!stable || version === stable) return true;
  const minorTrack = (value: string) => value.split(".").slice(0, 2).join(".");
  return minorTrack(version).localeCompare(minorTrack(stable), "en", { numeric: true }) > 0;
}

/** Recover observation dates once per pinned legacy dataset when opening detail filters. */
export async function withBuildDays(session: Session, fetcher: Fetcher, signal: AbortSignal): Promise<Session> {
  if (session.versionFilterErrors || session.index.versions.every((row) => row.build_days !== undefined))
    return session;
  const errors: string[] = [];
  const versions = await Promise.all(session.index.versions.map(async (row) => {
    if (row.build_days !== undefined || !isCurrentReadinessTrack(row.rocm_version, session.index.readiness?.stable_anchor))
      return row;
    if (!row.build_count) return { ...row, build_days: [] };
    try {
      const scoped = row.rocm_version === session.version
        ? session
        : await loadVersion(session, row.rocm_version, fetcher, signal);
      const builds = await loadHistory(scoped, fetcher, signal);
      if (builds.length !== row.build_count) throw new Error("Build count does not match retained history");
      return { ...row, build_days: [...new Set(builds.map(buildDate))].sort() };
    } catch (error) {
      errors.push(`ROCm ${row.rocm_version}: ${error instanceof Error ? error.message : "Unable to read build history"}`);
      return row;
    }
  }));
  return { ...session, index: { ...session.index, versions }, versionFilterErrors: errors };
}

export async function loadSession(
  version?: string,
  fetcher: Fetcher = fetch,
  signal?: AbortSignal,
  onPointer?: (pointer: Pointer) => void,
  includeOverview = true,
): Promise<Session> {
  if (LOCAL_DATA)
    return loadLocalSession(
      LOCAL_DATA,
      version,
      fetcher,
      signal,
      onPointer,
      includeOverview,
    );
  const pointer = await read(POINTER_URL, pointerSchema, fetcher, signal);
  const expected = `https://raw.githubusercontent.com/lemonade-sdk/rocm-readiness/${pointer.data_commit}/data/index.json`;
  if (pointer.data_commit !== null && pointer.index_url !== expected) {
    throw new Error(
      `${POINTER_URL}: index_url must identify the immutable data_commit`,
    );
  }
  if (pointer.data_commit === null && pointer.index_url !== null)
    throw new Error("Invalid publication pointer");
  onPointer?.(pointer);
  if (pointer.data_commit === null || pointer.index_url === null) {
    throw new Error(
      "No successful dataset has been published yet. Check ingestion status and retry.",
    );
  }
  const index = await read(pointer.index_url, indexSchema, fetcher, signal);
  if (
    new Set(index.versions.map((entry) => entry.rocm_version)).size !==
    index.versions.length
  ) {
    throw new Error(`${pointer.index_url}: Duplicate ROCm versions`);
  }
  for (const row of index.versions)
    resolveDatasetPath(pointer.index_url, row.overview);
  if (
    index.versions.length &&
    !index.versions.some((row) => row.rocm_version === index.default_version)
  ) {
    throw new Error(
      `${pointer.index_url}: default_version is not in the catalog`,
    );
  }
  if (!index.versions.length && index.default_version !== null)
    throw new Error(
      `${pointer.index_url}: empty catalog must have a null default_version`,
    );
  const session: Session = {
    pointer,
    index,
    indexUrl: pointer.index_url,
    version: null,
    overview: null,
  };
  const selected = version || index.default_version;
  return includeOverview && selected
    ? loadVersion(session, selected, fetcher, signal)
    : session;
}

async function loadLocalSession(
  root: string,
  version: string | undefined,
  fetcher: Fetcher,
  signal?: AbortSignal,
  onPointer?: (pointer: Pointer) => void,
  includeOverview = true,
): Promise<Session> {
  const base = new URL(
    root.endsWith("/") ? root : `${root}/`,
    window.location.href,
  );
  const indexUrl = new URL("index.json", base).href;
  const index = await read(indexUrl, indexSchema, fetcher, signal);
  const raw = index as { sync?: Sync };
  const pointer: Pointer = {
    schema_version: 1,
    data_commit: null,
    index_url: indexUrl,
    sync: raw.sync ?? {
      attempted_at: index.generated_at,
      status: "success",
      last_successful_at: index.generated_at,
      errors: [],
    },
    findings: index.findings ?? [],
  };
  onPointer?.(pointer);
  const session: Session = {
    pointer,
    index,
    indexUrl,
    version: null,
    overview: null,
  };
  const selected = version || index.default_version;
  return includeOverview && selected
    ? loadVersion(session, selected, fetcher, signal)
    : session;
}
