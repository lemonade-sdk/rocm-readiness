import { GitHubIcon } from "./GitHubIcon";
import { calendarDate, producedAt } from "./overview/formatDate";
import { Link } from "react-router";
import { useMediaQuery } from "./mobile";
import { useUtcToday } from "./overview/useUtcToday";
import { hasObservationDate, observationDays } from "./overview/observationWindow";
import { Tooltip, TooltipContent } from "./overview/Tooltip";
import type { Build, Overview } from "./data";
import { buildRepository } from "./builds/packageLinks";
import { BuildOutcomeIcon } from "./overview/BuildOutcomeIcon";
import { OutcomeLegend } from "./overview/OutcomeLegend";
import { EvidenceRegion } from "./overview/EvidenceRegion";
import { CellExplanation, type AssessmentScope } from "./notifications";
import sources from "../../sources.json";
import {
  buildDate,
  buildIdentity,
  calendarMonthGroups,
  isCalendarMonthBoundary,
  qualificationBuildHref,
  qualificationOutcome,
} from "./overview/buildTimeline";
import "./overview/BuildTimeline.css";

type Props = {
  engines: Overview["engines"];
  version: string;
  history?: Build[] | null;
  now?: Date;
  nested?: boolean;
  measurementCounts?: ReadonlyMap<string, number>;
  measurementStatus?: string;
};

function platformLabel(os: string) {
  return os === "linux" ? "Linux" : os === "windows" ? "Windows" : os;
}

function BuildMark({ build, packages, measurementCounts, measurementStatus }: {
  build: Build;
  packages: Build[];
  measurementCounts?: ReadonlyMap<string, number>;
  measurementStatus?: string;
}) {
  const outcome = qualificationOutcome(build);
  const mark = outcome === "pass" && build.overall === "warn" ? "warn" : outcome ??
    (build.build_result === "cancelled" ? "cancelled" : build.build_result === "skipped" ? "skip" : null);
  const status = outcome === null ? build.build_result === "cancelled" ? "Cancelled · qualification unavailable"
    : build.build_result === "skipped" ? "Skipped · qualification unavailable" : "Evidence unavailable" : outcome === "fail" ? "Failed"
    : build.overall === "warn" ? "Qualified with warnings" : "Qualified";
  const label = `${build.tag ?? build.build_id} · ${build.build_id} · ${platformLabel(build.os)} · ${build.generated_at} · ${status}`;
  const measurementCount = packages.reduce((sum, item) => sum + (measurementCounts?.get(buildIdentity(item)) ?? 0), 0);
  const failureReasons = [...new Set([...(build.blocked_by ?? []), ...(build.blocking_tests ?? []),
    ...Object.entries(build.results ?? {}).filter(([, result]) => ["fail", "failed", "error"].includes(result.toLowerCase())).map(([test]) => `${test} failed`)])];
  const needsExplanation = mark !== "pass" || ["fail", "cancelled", "skipped"].includes(build.build_result ?? "");
  return <Tooltip side interactive
    to={qualificationBuildHref(build, "day")}
    label={`Open package qualification · ${label}${packages.length > 1 ? ` · ${packages.length} packages` : ""}`}
    triggerClassName={outcome === null ? "build-evidence-missing" : `build-mark ${outcome}`}
    content={<TooltipContent heading={`${calendarDate(build.generated_at)} · ${platformLabel(build.os)}`}
      status={<span className={`build-tooltip-status ${outcome ?? "unknown"}`}>{status}</span>}>
      <dl>
        <dt>{packages.length > 1 ? "Latest build" : "Build"}</dt><dd>{build.tag ?? build.build_id}</dd>
        {packages.length > 1 && <><dt>Packages</dt><dd>{packages.length}</dd></>}
        {outcome === "fail" && <><dt>Failure reason</dt><dd>{failureReasons.join("; ") || "Not reported"}</dd></>}
        <dt>Build job</dt><dd>{build.build_result ?? "Unreported"}</dd>
        <dt>Publication</dt><dd>{build.published == null ? "Unreported" : build.published ? "Shipped in this run" : build.already_published ? "Already shipped by an earlier run" : "Did not ship in this run"}</dd>
        <dt>Produced</dt><dd>{producedAt(build.generated_at)}</dd>
        <dt>Measured</dt><dd>{measurementCount ? `${measurementCount} benchmark ${measurementCount === 1 ? "measurement" : "measurements"}` : measurementStatus || "No matched measurements"}</dd>
      </dl>
      {needsExplanation && <CellExplanation scope={readinessScope(build.engine, build.channel, build.rocm_version, build.os, buildDate(build), build.source_id ?? undefined, build.gfx_target ?? undefined)} />}
      <dl><dt>Qualification</dt><dd><Link to={qualificationBuildHref(build, "day")}>View qualification details</Link></dd></dl>
    </TooltipContent>}
  ><BuildOutcomeIcon outcome={mark} /></Tooltip>;
}

function readinessScope(engine: string, channel: string, version: string, platform: string, date: string, sourceId?: string, target?: string): AssessmentScope & { date: string; platform: string } {
  const configured = sources.sources.filter((source) => source.engine === engine && source.channel === channel && source.adapter === "qualification-v1");
  const source = sourceId ? sources.sources.find((source) => source.id === sourceId) : configured.length === 1 ? configured[0] : undefined;
  return { source_id: sourceId ?? source?.id, repository: source?.repository, rocm_version: version, channel, platform, target, date };
}

function MissingBuild({ scope }: { scope: ReturnType<typeof readinessScope> }) {
  const label = `${scope.date} UTC · ROCm ${scope.rocm_version} ${scope.channel} · ${platformLabel(scope.platform)} · No observation`;
  return <Tooltip side interactive label={label} triggerClassName="build-no-data"
    content={<TooltipContent heading={`${scope.date} · ${platformLabel(scope.platform)}`} status="No observation">
      <CellExplanation scope={scope} observation="No qualification result collected for this date." missingObservation />
    </TooltipContent>}>
    <BuildOutcomeIcon outcome="unreported" />
  </Tooltip>;
}

export function EngineOverview({
  engines,
  version,
  history = null,
  now,
  nested = false,
  measurementCounts,
  measurementStatus = "Measurements not loaded",
}: Props) {
  const vertical = useMediaQuery("(max-width: 540px)");
  const EngineHeading = nested ? "h3" : "h2";
  const OSHeading = nested ? "h5" : "h4";
  const today = useUtcToday(now);
  const days = observationDays(today);
  const months = calendarMonthGroups(days);

  return (
    <section aria-label="Engine readiness" className="engine-readiness grid items-start">
      {history === null && (
        <p role="status">
          History loading or unavailable; showing latest recorded builds only.
        </p>
      )}
      {engines.map((engine) => {
        const records = history ?? engine.latest_builds;
        const builds = [
          ...new Map(
            records
              .filter(
                (build) =>
                  build.engine === engine.id && build.rocm_version === version &&
                  hasObservationDate(build.generated_at, days),
              )
              .map((build) => [buildIdentity(build), build]),
          ).values(),
        ].sort(
          (a, b) =>
            Date.parse(a.generated_at) - Date.parse(b.generated_at) ||
            buildIdentity(a).localeCompare(buildIdentity(b)),
        );
        if (!builds.length) return null;
        const channels = [
          ...new Set(builds.map((build) => build.channel)),
        ].sort((a, b) => Number(b === "stable") - Number(a === "stable"));
        return (
          <article
            className="build-timeline-card"
            key={engine.id}
            aria-label={engine.label}
          >
            {channels.map((channel) => {
              const channelBuilds = builds.filter(
                (build) => build.channel === channel,
              );
              const configured = sources.sources.filter((source) =>
                source.adapter === "qualification-v1" && source.engine === engine.id && source.channel === channel);
              const repositories = [...new Set(channelBuilds.flatMap((build) => {
                const repository = buildRepository(build) ?? (build.source_id
                  ? configured.find((source) => source.id === build.source_id)
                  : configured.length === 1 ? configured[0] : undefined)?.repository;
                return repository ? [repository] : [];
              }))].sort();
              const platforms = [
                ...new Set([
                  ...channelBuilds.map((build) => build.os),
                ]),
              ];
              return (
                <section
                  key={channel}
                  className="build-tile"
                  aria-label={`${engine.label} ROCm ${version} ${channel}`}
                >
                  <div className="data-table-heading">
                    <EngineHeading className="data-table-title">
                      {engine.label}
                    </EngineHeading>
                    {channels.length > 1 && (
                      <span>{channel === "stable" ? "Stable" : "Nightly"}</span>
                    )}
                    {repositories.length > 0 && (
                      <div className="engine-repositories">
                        {repositories.map((repository) => (
                          <a key={repository} href={`https://github.com/${repository}`} target="_blank" rel="noreferrer"
                            aria-label={`Source repository for ${engine.label} ${channel}: ${repository}`}>
                            <GitHubIcon size="1em" />
                            {repositories.length === 1 ? "View repository" : repository}
                          </a>
                        ))}
                      </div>
                    )}
                  </div>
                  {platforms.length > 0 && (
                    <EvidenceRegion>
                    <div
                      className="build-timeline-scroll calendar-surface"
                      tabIndex={0}
                      role="region"
                      aria-label={`${engine.label} ${channel} build history`}
                    >
                      {vertical ? <table className="build-calendar-vertical">
                        <thead><tr><th scope="col">Date · UTC</th>{platforms.map((os) => <th scope="col" key={os}><OSHeading>{platformLabel(os)}</OSHeading></th>)}</tr></thead>
                        <tbody>{[...days].reverse().map((day) => <tr key={day}>
                          <th scope="row" aria-label={`${day} UTC`} aria-current={day === today ? "date" : undefined}><time dateTime={day}>{calendarDate(day)}</time></th>
                          {platforms.map((os) => {
                            const dayBuilds = channelBuilds.filter((build) => build.os === os && buildDate(build) === day);
                            const latest = dayBuilds.at(-1);
                            const verdict = latest ? qualificationOutcome(latest) : null;
                            const status = verdict === "pass" && latest?.overall === "warn" ? "warn" : verdict;
                            return <td key={os} className="table-status" data-outcome={latest ? status ?? "unreported" : undefined}>
                              {latest ? <BuildMark build={latest} packages={dayBuilds} measurementCounts={measurementCounts} measurementStatus={measurementStatus} /> : <MissingBuild scope={readinessScope(engine.id, channel, version, os, day)} />}
                            </td>;
                          })}
                        </tr>)}</tbody>
                      </table> : <table className="build-timeline">
                        <colgroup>
                          <col />
                        </colgroup>
                        {months.map((month) => (
                          <colgroup key={month.key} span={month.days} />
                        ))}
                        <thead>
                          <tr className="calendar-months">
                            <th scope="col" rowSpan={2} className="os-column">
                              OS
                            </th>
                            {months.map((month, index) => (
                              <th
                                key={month.key}
                                scope="colgroup"
                                colSpan={month.days}
                                className={
                                  index > 0 ? "month-boundary" : undefined
                                }
                                aria-label={`${month.label} ${month.key.slice(0, 4)}`}
                              >
                                {month.label}
                              </th>
                            ))}
                          </tr>
                          <tr>
                            {days.map((day, index) => (
                              <th
                                scope="col"
                                key={day}
                                className={
                                  isCalendarMonthBoundary(days, index)
                                    ? "month-boundary"
                                    : undefined
                                }
                                aria-label={`${day} UTC`}
                                aria-current={
                                  day === today ? "date" : undefined
                                }
                              >
                                <time dateTime={day}>
                                  {Number(day.slice(8))}
                                </time>
                              </th>
                            ))}
                          </tr>
                        </thead>
                        <tbody>
                          {platforms.map((os) => {
                            const rows = channelBuilds.filter(
                              (build) => build.os === os,
                            );
                            return (
                              <tr key={os}>
                                <th scope="row">
                                  <OSHeading>{platformLabel(os)}</OSHeading>
                                  {!rows.length && (
                                    <small>No qualification evidence</small>
                                  )}
                                </th>
                                {days.map((day, index) => {
                                  const dayBuilds = rows.filter(
                                    (build) => buildDate(build) === day,
                                  );
                                  const latestBuild = dayBuilds.at(-1);
                                  const verdict = latestBuild ? qualificationOutcome(latestBuild) : null;
                                  const cellStatus = verdict === "pass" && latestBuild?.overall === "warn" ? "warn" : verdict;
                                  return (
                                    <td
                                      data-outcome={latestBuild ? cellStatus ?? "unreported" : undefined}
                                      key={day}
                                      className={
                                        isCalendarMonthBoundary(days, index)
                                          ? "table-status month-boundary"
                                          : "table-status"
                                      }
                                    >
                                      <div className="build-day">
                                        {latestBuild ? (
                                          <BuildMark
                                            build={latestBuild}
                                            packages={dayBuilds}
                                            measurementCounts={measurementCounts}
                                            measurementStatus={measurementStatus}
                                          />
                                        ) : (
                                          <MissingBuild scope={readinessScope(engine.id, channel, version, os, day)} />
                                        )}
                                      </div>
                                    </td>
                                  );
                                })}
                              </tr>
                            );
                          })}
                        </tbody>
                      </table>}
                    </div>
                  <OutcomeLegend label={`${engine.label} ${channel} qualification legend`} className="calendar-legend" items={[
                    { outcome: "pass", label: "Qualified" }, { outcome: "warn", label: "Qualified with warnings" },
                    { outcome: "fail", label: "Not qualified" }, { outcome: "unreported", label: "No qualification observation" },
                    ...(channelBuilds.some((build) => qualificationOutcome(build) === null && build.build_result === "cancelled") ? [{ outcome: "cancelled" as const, label: "Cancelled build job" }] : []),
                    ...(channelBuilds.some((build) => qualificationOutcome(build) === null && build.build_result === "skipped") ? [{ outcome: "skip" as const, label: "Skipped build job" }] : []),
                  ]} />
                    </EvidenceRegion>
                  )}
                </section>
              );
            })}
          </article>
        );
      })}
    </section>
  );
}
