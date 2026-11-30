import { calendarDate, producedAt } from "../overview/formatDate";
import { archiveHref, buildRepository } from "./packageLinks";
import { useEffect, useId, useState, type CSSProperties } from "react";
import { matchedPerformanceObservations, PerformancePreview } from "../performance/PerformancePreview";
import { PlatformIcon } from "../PlatformIcon";
import type { Build, Fetcher } from "../data";
import type { PerformanceData } from "../performance/PerformanceView";
import { BuildOutcomeIcon } from "../overview/BuildOutcomeIcon";
import { qualificationOutcomeLabel } from "../overview/outcomes";
import { OutcomeLegend } from "../overview/OutcomeLegend";
import { Tooltip, TooltipContent } from "../overview/Tooltip";
import { buildDate, buildIdentity } from "../overview/buildTimeline";
import { checkOrder, pinnedReport, QualificationCheckEvidence, readQualificationReport, ReportEvidence } from "./BuildBrowser";
import "./QualificationMatrix.css";
import { usePhoneLayout } from "../mobile";
import { EvidenceRegion } from "../overview/EvidenceRegion";

type Report = Awaited<ReturnType<typeof readQualificationReport>>;
type Outcome = "pass" | "fail" | "warn" | "skip" | "not_applicable" | "unreported";

function outcome(status?: string): Outcome {
  switch (status?.toLowerCase().replace(/[ -]/g, "_")) {
    case "pass":
    case "passed":
      return "pass";
    case "fail":
    case "failed":
    case "error":
      return "fail";
    case "warn":
    case "warned":
    case "warning":
      return "warn";
    case "skip":
    case "skipped":
      return "skip";
    case "n/a":
    case "not_applicable":
      return "not_applicable";
    default:
      return "unreported";
  }
}

function platformName(os: string) {
  return os === "linux" ? "Linux" : os === "windows" ? "Windows" : os;
}

function tierLabel(id: string) {
  return id.replace(/^tier(\d+)$/i, "T$1");
}

function PackageDetails({ heading, packages, coverageFetcher, run, performanceMeasurements, initialOpen = false, triggerText }: {
  triggerText?: string;
  heading: string;
  packages: Build[];
  coverageFetcher?: Fetcher;
  run?: Build;
  initialOpen?: boolean;
  dataCommit?: string | null;
  performanceMeasurements?: Map<Build, PerformanceData["measurements"]>;
}) {
  const [inspect, setInspect] = useState(initialOpen);
  const [evidence, setEvidence] = useState<Map<Build, Report>>();
  useEffect(() => {
    if (!inspect || !coverageFetcher) return;
    const controller = new AbortController();
    void Promise.allSettled(packages.map(async (build) =>
      [build, await readQualificationReport(build, controller.signal, coverageFetcher)] as const,
    )).then((reports) => {
      if (!controller.signal.aborted) setEvidence(new Map(reports.flatMap((report) =>
        report.status === "fulfilled" ? [report.value] : [],
      )));
    });
    return () => controller.abort();
  }, [packages, inspect, coverageFetcher]);

  const observations = matchedPerformanceObservations(packages, performanceMeasurements);
  const hasPerformance = observations.length > 0;
  const source = packages[0]?.source_url;
  const sharedSource = source && packages.every((build) => build.source_url === source) ? source : null;
  return <><Tooltip side floating interactive contentClassName="qualification-popup" label={run ? `Run details for ${heading}` : `Package details for ${heading}`}
    mobilePrimary={Boolean(triggerText)} initialOpen={initialOpen} onOpen={() => setInspect(true)}
    content={<TooltipContent heading={heading}>
      {(run || sharedSource) && <dl>
        {run && <><dt>Date</dt><dd>{calendarDate(run.generated_at)}</dd><dt>Workflow run</dt><dd>
          {run.run_id && buildRepository(run) ? <a href={`https://github.com/${buildRepository(run)}/actions/runs/${encodeURIComponent(run.run_id)}`} target="_blank" rel="noreferrer">{run.run_id}</a> : run.run_id ?? "Unreported"}
        </dd></>}
        {sharedSource && <><dt>Data source</dt><dd><a href={sharedSource} target="_blank" rel="noreferrer">View data source</a></dd></>}
      </dl>}
      <ul className="qualification-popup-packages">
        {[...packages].sort((a, b) => (a.os === "windows" ? 0 : 1) - (b.os === "windows" ? 0 : 1)).map((build) => {
          const report = evidence?.get(build);
          const gfx = report?.raw.gfx;
          const present = gfx && typeof gfx === "object" && "present_in_binary" in gfx ? gfx.present_in_binary : null;
          const targets = Array.isArray(present) && present.every((target) => typeof target === "string" && /^gfx[0-9a-z]+$/i.test(target))
            ? [...new Set<string>(present)].sort(checkOrder.compare) : null;
          const reference = pinnedReport(build);
          const repository = buildRepository(build);
          return <li key={buildIdentity(build)}>
            <h4 className="qualification-platform-heading">
              <PlatformIcon platform={build.os} /> {platformName(build.os)}
              <span className={`build-tooltip-status ${build.qualified == null ? "unknown" : build.qualified ? "pass" : "fail"}`}>
                {build.qualified == null ? "Evidence unavailable" : !build.qualified ? "Failed" : build.overall === "warn" ? "Qualified with warnings" : "Qualified"}
              </span>
            </h4>
            <dl className="qualification-package-metadata">
              <dt>Feed build ID</dt><dd>{build.build_id}</dd>
              <dt>Package tag</dt><dd>{build.published === true && build.tag && repository
                ? <a href={`https://github.com/${repository}/releases/tag/${encodeURIComponent(build.tag)}`} target="_blank" rel="noreferrer">{build.tag}</a>
                : build.tag ?? "Unreported"}</dd>
              <dt>Produced</dt><dd>{producedAt(build.generated_at)}</dd>
              {build.upstream_sha && <><dt>Upstream SHA</dt><dd>{build.engine === "llamacpp" ? <a href={`https://github.com/ggml-org/llama.cpp/commit/${encodeURIComponent(build.upstream_sha)}`} target="_blank" rel="noreferrer"><code title={build.upstream_sha}>{build.upstream_sha.slice(0, 12)}</code></a> : <code title={build.upstream_sha}>{build.upstream_sha.slice(0, 12)}</code>}</dd></>}
              {!run && build.run_id && repository && <><dt>Workflow run</dt><dd><a href={`https://github.com/${repository}/actions/runs/${encodeURIComponent(build.run_id)}`} target="_blank" rel="noreferrer">{build.run_id}</a></dd></>}
              {build.artifact && <><dt>Archive</dt><dd>{archiveHref(build) ? <a href={archiveHref(build)} target="_blank" rel="noreferrer">{build.artifact}</a> : build.artifact}</dd></>}
              <dt>Qualification record</dt><dd>{typeof reference !== "string"
                ? <a href={reference.url} target="_blank" rel="noreferrer">View record source</a> : "Unavailable"}</dd>
              {!sharedSource && build.source_url && <><dt>Data source</dt><dd><a href={build.source_url} target="_blank" rel="noreferrer">View data source</a></dd></>}
              {coverageFetcher && <><dt>Compiled GPU targets</dt><dd>
                {targets?.length ? <ul className="qualification-target-list" aria-label="Compiled GPU targets">
                  {targets.map((target) => <li key={target}><code>{target}</code></li>)}
                </ul> : <span className="muted">{!evidence ? "Loading…" : targets ? "None recorded" :
                  build.gfx?.present != null ? `${build.gfx.present} compiled · exact list unavailable` : "Unavailable"}</span>}
              </dd></>}
              {coverageFetcher && build.hardware_validated && build.gfx_target &&
                <><dt>Runtime validated on</dt><dd><code>{build.gfx_target}</code></dd></>}
            </dl>
            {report ? <ReportEvidence report={report} summaryOnly /> : evidence && typeof reference !== "string" &&
              <p className="muted">Pinned producer summary unavailable.</p>}
          </li>;
        })}
      </ul>
    </TooltipContent>}>
    {triggerText ?? heading}
  </Tooltip>
  {hasPerformance && <PerformancePreview heading={heading}
    observations={observations} />}
  </>;
}

type CheckLink = { tier: string; check: string; revision: string | null };

type CheckColumns = Map<string, string[]>;

/** Check ids per tier number: the shared ids plus any other id on the page, so every row lines up by id. */
function checkColumns(shared: readonly string[], builds: Build[]): CheckColumns {
  const columns = new Map<string, Set<string>>();
  for (const id of [...shared, ...builds.flatMap((build) => Object.keys(build.results ?? {}))]) {
    const number = /^T(\d+)\./i.exec(id)?.[1];
    if (number) columns.set(number, (columns.get(number) ?? new Set()).add(id));
  }
  return new Map([...columns].map(([number, ids]) => [number, [...ids].sort((a, b) => checkOrder.compare(a, b))]));
}

function PackageCell({ build, selected, fetcher, checkLink, columns, owner }: {
  build: Build;
  selected: boolean;
  checkLink?: CheckLink;
  fetcher: Fetcher;
  columns: CheckColumns;
  owner: string;
}) {
  const [inspect, setInspect] = useState(selected);
  const [report, setReport] = useState<Report>();
  const [reportUnavailable, setReportUnavailable] = useState(false);
  useEffect(() => {
    if (!inspect || !build.report_url) return;
    const controller = new AbortController();
    readQualificationReport(build, controller.signal, fetcher).then(
      (evidence) => { if (!controller.signal.aborted) setReport(evidence); },
      () => { if (!controller.signal.aborted) setReportUnavailable(true); },
    );
    return () => controller.abort();
  }, [build, fetcher, inspect]);
  const tiers = Object.entries(build.tier_verdicts ?? {});
  const platform = platformName(build.os);
  const label = build.gfx_family ? `${platform} · ${build.gfx_family}` : `${platform} Build`;
  const byTier = new Map<string, [string, string][]>();
  for (const [id, verdict] of Object.entries(build.results ?? {}).sort(([a], [b]) => checkOrder.compare(a, b))) {
    const number = /^T(\d+)\./i.exec(id)?.[1];
    const numbered = `tier${number}`;
    const key = number ? tiers.find(([tier]) => tier.toLowerCase() === numbered)?.[0] ?? numbered : "Other checks";
    const checks = byTier.get(key) ?? [];
    checks.push([id, verdict]);
    byTier.set(key, checks);
  }
  const tierIds = [...new Set([...tiers.map(([id]) => id), ...byTier.keys(),
    ...(report?.tiers.map((tier) => tier.id) ?? [])])];
  const layoutFor = (id: string) => columns.get(/^tier(\d+)$/i.exec(id)?.[1] ?? "");
  const widestTier = Math.max(1, ...tierIds.map((id) => layoutFor(id)?.length ||
    report?.tiers.find((tier) => tier.id === id)?.checks.length || byTier.get(id)?.length || 0,
  ));
  return <div className="qualification-package"
    style={{ "--qualification-check-width": `${100 / widestTier}%` } as CSSProperties}>
      {tierIds.length > 0 ? <ul className="qualification-tier-summaries" aria-label="Reported tier outcomes">
        {tierIds.map((id) => {
          const tier = report?.tiers.find((item) => item.id === id);
          const status = outcome(tier?.verdict ?? build.tier_verdicts?.[id]);
          const tierStatusLabel = qualificationOutcomeLabel(status, build.qualification_labels?.tiers[id]);
          const checks = tier?.checks.length
            ? tier.checks
            : (byTier.get(id) ?? []).map(([id, status]) => ({ id, status, name: id, index: undefined, evidence: undefined }));
          const layout = layoutFor(id);
          const cells: ((typeof checks)[number] | { gap: string })[] = layout && checks.length ? [
            ...layout.flatMap((column): ((typeof checks)[number] | { gap: string })[] => {
              const found = checks.filter((check) => check.id === column);
              return found.length ? found : [{ gap: column }];
            }),
            ...checks.filter((check) => !layout.includes(check.id)),
          ] : checks;
          return <li key={id}>
            <code title={tier?.name} aria-label={`${id.replace(/^tier(\d+)$/i, "Tier $1")} · ${tierStatusLabel}`}>
              <span className="qualification-tier-short">{tierLabel(id)}</span>
              <span className="qualification-tier-long">{id.replace(/^tier(\d+)$/i, "Tier $1")}</span>
            </code>
            <div className="qualification-check-strip">
              {cells.map((check) => {
                if ("gap" in check) {
                  const gapLabel = `Not run by ${owner}`;
                  return <Tooltip side key={`gap:${check.gap}`} floating contentClassName="qualification-popup qualification-check-popup"
                    triggerClassName="table-status" label={`${check.gap} · ${gapLabel}`} content={<TooltipContent heading={check.gap} status={gapLabel}>
                      <dl><dt>Tier</dt><dd>{tier?.name ?? id}</dd><dt>Package</dt><dd>{label}</dd></dl>
                      <span>{owner} does not run a check with this ID.</span>
                    </TooltipContent>}>
                    <span className="table-status qualification-check-block" data-outcome="not_in_suite" aria-hidden="true"><BuildOutcomeIcon outcome="not_in_suite" /></span>
                  </Tooltip>;
                }
                const state = outcome(check.status);
                const suppliedLabel = qualificationOutcomeLabel(state, build.qualification_labels?.checks[check.id]);
                const checkLabel = `${check.id} · ${suppliedLabel}`;
                const duplicate = checks.filter((item) => item.id === check.id).length > 1;
                const linked = checkLink && id.toLowerCase() === checkLink.tier.toLowerCase() &&
                  (checkLink.check === `id:${check.id}` ? !duplicate : checkLink.check === String(check.index));
                return <Tooltip side key={JSON.stringify([duplicate ? `${check.id}:${check.index}` : check.id, Boolean(linked)])}
                  initialOpen={Boolean(linked)} floating contentClassName="qualification-popup qualification-check-popup" onOpen={() => setInspect(true)}
                  triggerClassName="table-status" label={checkLabel} content={<TooltipContent heading={check.name === check.id ? check.id : `${check.id} · ${check.name}`} status={suppliedLabel}>
                    <dl><dt>Tier</dt><dd>{tier?.name ?? id}</dd><dt>Package</dt><dd>{label}</dd></dl>
                    {check.evidence ? <QualificationCheckEvidence evidence={check.evidence} /> :
                      build.report_url && <span>{reportUnavailable || report ? "Pinned check details unavailable" : "Loading pinned check details…"}</span>}
                    {build.blocking_tests?.includes(check.id) && <span>Reported qualification blocker</span>}
                  </TooltipContent>}>
                  <span className="table-status qualification-check-block" data-outcome={state} aria-hidden="true"><BuildOutcomeIcon outcome={state} /></span>
                </Tooltip>;
              })}
              {!checks.length && <span className="qualification-check-fallback"><span className="table-status qualification-check-block" data-outcome={status} aria-hidden="true"><BuildOutcomeIcon outcome={status} /></span>{tierStatusLabel}</span>}
            </div>
          </li>;
        })}
      </ul> : <span className="muted">Tier verdicts unreported</span>}
  </div>;
}

export function QualificationMatrix({ builds, engines = [], checks = [], fetcher, selected, performanceMeasurements, openPackage, dataCommit, checkLink }: {
  builds: Build[];
  engines?: { id: string; label: string }[];
  checks?: readonly string[];
  fetcher: Fetcher;
  selected: Build | null;
  openPackage?: boolean;
  checkLink?: CheckLink;
  dataCommit?: string | null;
  performanceMeasurements?: Map<Build, PerformanceData["measurements"]>;
}) {
  const phone = usePhoneLayout();
  const title = useId();
  const engineLabel = (id: string) => engines.find((engine) => engine.id === id)?.label ?? id;
  const columns = checkColumns(checks, builds);
  const owner = (build: Build) => buildRepository(build) ?? engineLabel(build.engine);
  const selectedId = selected ? buildIdentity(selected) : null;
  const reference = selected && checkLink?.revision ? pinnedReport(selected) : null;
  const revisionMismatch = checkLink?.revision && (typeof reference === "string" || reference?.commit !== checkLink.revision);
  const runs = new Map<string, Build[]>();
  for (const build of [...builds].sort((a, b) => Date.parse(b.generated_at) - Date.parse(a.generated_at))) {
    const key = build.run_id ? JSON.stringify([build.source_id, build.run_id, build.run_attempt]) : buildIdentity(build);
    const packages = runs.get(key) ?? [];
    packages.push(build);
    runs.set(key, packages);
  }

  const platforms = [...new Set(builds.map((build) => build.os))].sort((a, b) => {
    const order = (os: string) => os === "windows" ? 0 : os === "linux" ? 1 : 2;
    return order(a) - order(b) || a.localeCompare(b);
  });

  const opens = (packages: Build[]) => Boolean(openPackage && selected && packages.includes(selected));
  const sharedStable = builds.length > 0 && builds.every((build) => build.channel === "stable" && !build.gfx_family);

  function runDetails(build: Build) {
    const release = build.tag ?? "Unreported";
    return <Tooltip side floating contentClassName="qualification-popup" label={`Run details for ${release}`}
      content={<TooltipContent heading={release}>
        <dl><dt>Date</dt><dd>{calendarDate(build.generated_at)}</dd><dt>Workflow run</dt><dd>{build.run_id ?? "Unreported"}</dd></dl>
      </TooltipContent>}>
      {release}
    </Tooltip>;
  }

  function publishing(packages: Build[]) {
    return <ul className="qualification-publishing" aria-label="Package publishing by platform">
      {platforms.map((os) => {
        const matches = packages.filter((build) => build.os === os);
        if (!matches.length) return null;
        const known = matches.filter((build) => build.published != null);
        const earlier = known.filter((build) => !build.published && build.already_published).length;
        const published = known.filter((build) => build.published).length + earlier;
        return <li key={os}>{platformName(os)} · {known.length ? `${published}/${known.length} published` : "Publishing unreported"}
          {earlier > 0 && ` · ${earlier} by an earlier run`}
          {known.length > 0 && known.length < matches.length && ` · ${matches.length - known.length} unreported`}
        </li>;
      })}
    </ul>;
  }

  function platformCells(members: Build[], details: boolean) {
    return platforms.map((os) => {
      const matches = members.filter((item) => item.os === os);
      return <td key={os} data-selected={matches.some((item) => buildIdentity(item) === selectedId) || undefined}>
        {!matches.length && <span className="muted" aria-label="No retained package">—</span>}
        {details && matches.length > 0 && <div className="qualification-shared-details">
          <PackageDetails heading={platformName(os)} packages={matches}
            key={String(opens(matches))} initialOpen={opens(matches)} dataCommit={dataCommit} coverageFetcher={fetcher} />
        </div>}
        {matches.map((item) => <div key={buildIdentity(item)} className="qualification-archive">
          <PackageCell build={item} fetcher={fetcher} selected={buildIdentity(item) === selectedId} columns={columns} owner={owner(item)}
            checkLink={!revisionMismatch && buildIdentity(item) === selectedId ? checkLink : undefined} />

        </div>)}
      </td>;
    });
  }

  const checkLegend = <OutcomeLegend label="Check outcomes" className="qualification-check-legend"
    items={(["pass", "fail", "warn", "skip", "not_applicable", "unreported", "not_in_suite"] as const).map((outcome) => ({ outcome }))} />;

  function mobileCards(packages: Build[], nightly: boolean) {
    return packages.map((build) => <article className="qualification-mobile-card" key={buildIdentity(build)} aria-label={`${build.tag ?? build.build_id} · ${platformName(build.os)}`}>
      <EvidenceRegion>
        <h5>{nightly && <>{build.tag ?? build.build_id} · </>}<PlatformIcon platform={build.os} /> {platformName(build.os)}</h5>
        <p className="muted qualification-mobile-publishing">{build.published === true ? "Published" : build.already_published ? "Published by an earlier run" : build.published === false ? "Not published" : "Publishing unreported"}{nightly && ` · ${calendarDate(build.generated_at)}`}</p>
        <PackageCell build={build} fetcher={fetcher} selected={buildIdentity(build) === selectedId} columns={columns} owner={owner(build)}
          checkLink={!revisionMismatch && buildIdentity(build) === selectedId ? checkLink : undefined} />
        <div className="qualification-mobile-details"><PackageDetails heading={build.tag ?? build.build_id} packages={[build]}
          key={String(Boolean(openPackage && buildIdentity(build) === selectedId))}
          triggerText="Evidence & configuration" initialOpen={Boolean(openPackage && buildIdentity(build) === selectedId)}
          dataCommit={dataCommit} coverageFetcher={fetcher} performanceMeasurements={performanceMeasurements} /></div>
      </EvidenceRegion>
    </article>);
  }

  if (phone) {
    const versions = [...new Set(builds.map((build) => build.rocm_version))];
    return <section aria-labelledby={title} className="qualification-matrix">
      <h2 id={title}>Package qualification</h2>
      {revisionMismatch && <p role="status">This check link points to a different producer report revision.</p>}
      {!builds.length && <p role="status">No retained packages match this scope.</p>}
      {versions.map((version) => {
        const versionRuns = [...runs].filter(([, packages]) => packages[0].rocm_version === version);
        const families = new Map<string, Build[]>();
        for (const [, packages] of versionRuns) for (const build of packages) {
          if (build.channel === "stable") continue;
          const family = build.gfx_family ?? "Shared archive";
          families.set(family, [...(families.get(family) ?? []), build]);
        }
        return <section className="qualification-mobile-version" key={version} aria-label={`ROCm ${version} packages`}>
          <h3>ROCm {version}</h3>
          {versionRuns.filter(([, packages]) => packages[0].channel === "stable").map(([key, packages]) => {
            const build = packages[0];
            return <section className="qualification-mobile-release" key={key} aria-label={`Build ${build.tag ?? build.build_id}`}>
              <header className="qualification-mobile-group-heading"><h4>{build.tag ?? build.build_id}</h4><p>{engineLabel(build.engine)} · Stable · {calendarDate(build.generated_at)}</p></header>
              {mobileCards(packages, false)}
              {checkLegend}
            </section>;
          })}
          {[...families].sort(([a], [b]) => checkOrder.compare(a, b)).map(([family, packages]) => <section className="qualification-mobile-release" key={family} aria-label={`GPU family ${family}`}>
            <header className="qualification-mobile-group-heading"><h4>{family}</h4><p>{[...new Set(packages.map((build) => engineLabel(build.engine)))].join(", ")} · {[...new Set(packages.map((build) => build.channel === "nightly" ? "Nightly" : build.channel))].join(", ")}</p></header>
            {mobileCards(packages, true)}
            {checkLegend}
          </section>)}
        </section>;
      })}
    </section>;
  }

  return <section aria-labelledby={title} className="qualification-matrix">
    <h2 id={title}>Package qualification</h2>
    {revisionMismatch && <p role="status">This check link points to a different producer report revision.</p>}
    {builds.length === 0 ? <p role="status">No retained packages match this scope.</p> :
      <div className="qualification-releases" role="region" aria-label="Qualification by release workflow run">
        {checkLegend}
        {sharedStable ? <div className="qualification-table-scroll" role="region" aria-label="Stable packages by build" tabIndex={0}>
          <table className="qualification-table qualification-stable-table" data-multiple-platforms={platforms.length > 1 || undefined}>
            <thead><tr>
              <th scope="col" className="qualification-family-column">Build</th>
              {platforms.map((os) => <th scope="col" key={os}>{platformName(os)}</th>)}
            </tr></thead>
            <tbody>{[...runs].map(([key, packages]) => <tr key={key}>
              <th scope="row">
                <PackageDetails heading={packages[0].tag ?? "Unreported"} packages={packages} key={String(opens(packages))} initialOpen={opens(packages)} dataCommit={dataCommit} coverageFetcher={fetcher} run={packages[0]} performanceMeasurements={performanceMeasurements} />
                {publishing(packages)}
              </th>
              {platformCells(packages, false)}
            </tr>)}</tbody>
          </table>
        </div> : [...runs].map(([key, packages]) => {
          const [build] = packages;
          const release = build.tag ?? "Unreported";
          const families = new Map<string, Build[]>();
          for (const item of packages) {
            const family = item.gfx_family ?? "";
            const members = families.get(family) ?? [];
            members.push(item);
            families.set(family, members);
          }
          const showFamilies = [...families.keys()].some(Boolean);
          return <section className="qualification-release" key={key}>
            <header className="qualification-release-heading">
              <span className="qualification-heading-label">Build</span>
              <h3>{runDetails(build)}</h3>
              {publishing(packages)}
            </header>
            <div className="qualification-table-scroll" role="region" aria-label={`Packages for ${release}`} tabIndex={0}>
              <table className="qualification-table" data-multiple-platforms={platforms.length > 1 || undefined}>
                <thead>
                  <tr>
                    {showFamilies && <th scope="col" className="qualification-family-column">GPU family</th>}
                    {platforms.map((os) => {
                      const platform = platformName(os);
                      const matches = packages.filter((item) => item.os === os);
                      return <th scope="col" key={os}>
                        {!showFamilies && matches.length ? <PackageDetails heading={platform} packages={matches} key={String(opens(matches))} initialOpen={opens(matches)} dataCommit={dataCommit} coverageFetcher={fetcher} /> : platform}
                      </th>;
                    })}
                  </tr>
                </thead>
                <tbody>
                  {[...families].sort(([a], [b]) => checkOrder.compare(a, b)).map(([family, members]) =>
                    <tr key={family}>
                      {showFamilies && <th scope="row">
                        <span className="qualification-family-label">{family ? <PackageDetails heading={family} packages={members} key={String(opens(members))} initialOpen={opens(members)} dataCommit={dataCommit} coverageFetcher={fetcher} performanceMeasurements={performanceMeasurements} /> : "Shared archive"}</span>
                      </th>}
                      {platformCells(members, showFamilies && !family)}
                    </tr>
                  )}
                </tbody>
              </table>
            </div>
          </section>;
        })}
      </div>}

  </section>;
}
