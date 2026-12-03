import { useEffect, useId, useMemo, useRef, useState } from "react";
import type { ReactNode } from "react";
import { Link } from "react-router";
import { useMediaQuery } from "../mobile";
import { useUtcToday } from "../overview/useUtcToday";
import { observationDays } from "../overview/observationWindow";
import { EvidenceRegion } from "../overview/EvidenceRegion";
import { EvidenceBody } from "../overview/EvidenceDisclosure";
import { MobileFilters } from "../MobileFilters";
import { PlatformIcon } from "../PlatformIcon";
import type { Fetcher, Session } from "../data";
import { Tooltip, TooltipContent } from "../overview/Tooltip";
import { BuildOutcomeIcon } from "../overview/BuildOutcomeIcon";
import { OutcomeLegend } from "../overview/OutcomeLegend";
import { CellExplanation } from "../notifications";
import { calendarMonthGroups, isCalendarMonthBoundary } from "../overview/buildTimeline";
import {
  CATEGORIES,
  cellState,
  loadRuns,
  loadUpstream,
  mergedRed,
  notRunning,
  rate,
  sumCells,
  windowDays,
} from "./data";
import type { Cell, Job, Project, Run, UpstreamOverview } from "./data";
import "../builds/BuildViews.css";
import "../builds/QualificationCharts.css";
import "./upstream.css";

const GH = "https://github.com/";
const VERDICT_TEXT = {
  passed: "Passed on the merged commit",
  failed: "Failed on the merged commit",
  not_triggered: "Not run on the pull request",
  no_result: "No result on the pull request",
};

type Props = {
  session: Session;
  fetcher: Fetcher;
  params: URLSearchParams;
  onNavigate: (next: URLSearchParams) => void;
};

function query(
  params: URLSearchParams,
  changes: Record<string, string | null>,
) {
  const next = new URLSearchParams(params);
  for (const [key, value] of Object.entries(changes)) {
    if (value === null) next.delete(key);
    else next.set(key, value);
  }
  return next;
}

export function UpstreamView({ session, fetcher, params, onNavigate }: Props) {
  const [state, setState] = useState<{
    session: Session;
    data: UpstreamOverview | null;
    error: string | null;
  } | null>(null);

  useEffect(() => {
    const controller = new AbortController();
    setState(null);
    loadUpstream(session, fetcher, controller.signal)
      .then((data) => {
        if (!controller.signal.aborted)
          setState({ session, data, error: null });
      })
      .catch((reason: unknown) => {
        if (!controller.signal.aborted)
          setState({
            session,
            data: null,
            error:
              reason instanceof Error
                ? reason.message
                : "Unable to load upstream health",
          });
      });
    return () => controller.abort();
  }, [session, fetcher]);

  if (!state || state.session !== session)
    return (
      <div className="empty" role="status">
        <h1>Loading upstream health…</h1>
      </div>
    );
  if (state.error)
    return (
      <div className="notice error" role="alert">
        <strong>Couldn’t load upstream health</strong>
        <p>{state.error}</p>
      </div>
    );
  if (!state.data)
    return (
      <div className="empty">
        <h1>No upstream health in this dataset</h1>
        <p>This dataset was published before the upstream view existed.</p>
      </div>
    );
  const data = state.data;
  const activity = params.get("view") === "ci" || (!params.has("view") && params.has("project"));
  const selected = data.projects.find((p) => p.id === params.get("project")) ??
    (!params.has("project") ? data.projects[0] : undefined);
  if (activity && params.get("project") && !selected)
    return (
      <div className="notice" role="alert">
        <h1>Unknown project</h1>
        <a href={`?${query(params, { view: "overview", project: null, lens: null })}`}>
          Back to all projects
        </a>
      </div>
    );
  return activity && selected ? (
      <ProjectPage
        key={selected.id}
        overview={data}
        project={selected}
        session={session}
        fetcher={fetcher}
        params={params}
        onNavigate={onNavigate}
      />
  ) : (
    <ProjectGrid overview={data} params={params} onNavigate={onNavigate} />
  );
}

/* ---- shared pieces ------------------------------------------------------------ */

function ProjectLabels({ project, hoverOnly = false }: { project: Project; hoverOnly?: boolean }) {
  return <div className="up-status-labels">
    {(project.status_labels ?? []).map((label) => <Tooltip key={label.id} hoverOnly={hoverOnly} floating
      label={label.text} triggerClassName="up-status-trigger" content={
        <TooltipContent heading={label.text}><span>{label.tooltip}</span></TooltipContent>
      }><span className={`up-badge up-badge-${label.tone}`}>{label.text}</span></Tooltip>)}
  </div>;
}

function ActivityAssessment({ project, jobs }: { project: Project; jobs: Job[] }) {
  const assessment = project.activity_assessment;
  const visible = new Set(jobs.map((job) => job.id));
  return <>{[
    { id: "no_starts", label: "No runs observed" },
    { id: "later_requests", label: "Requests not started" },
  ].map(({ id, label }) => {
    const metric = assessment?.metrics.find((item) => item.id === id);
    const count = metric?.job_ids.filter((jobId) => visible.has(jobId)).length ?? 0;
    return <Stat key={id} value={count} label={label}
      description={project.metric_descriptions?.[id as "no_starts" | "later_requests"]}
      bad={metric?.tone === "negative" && count > 0} />;
  })}</>;
}

function ProjectSources({ project }: { project: Project }) {
  return (
    <div className="up-sources" role="group" aria-label={`${project.label} source repositories`}>
      <ul className="up-source-list">
        <li><a aria-label={`Repository: ${project.repository}`} href={GH + project.repository} target="_blank" rel="noreferrer">{project.repository}</a><span className="muted">upstream</span></li>
        {project.forks.map((fork) => (
          <li key={fork.repository}>
            <a href={GH + fork.repository} target="_blank" rel="noreferrer">{fork.repository}</a>
            <span className="muted">{fork.role}{fork.channel ? ` · ${fork.channel}` : ""}</span>
          </li>
        ))}
      </ul>
    </div>
  );
}

const activityStates = {
  good: { label: "95–100% passed" },
  warn: { label: "80–<95% passed" },
  bad: { label: "Below 80% passed" },
  stall: { label: "Requested, no runs" },
  skip: { label: "Skipped" },
  idle: { label: "No observation" },
  none: { label: "Running / other recorded result" },
} as const;

const activityOutcomes = { good: "pass", warn: "warn", bad: "fail", stall: "not_run", skip: "skip", idle: "unreported", none: "pending" } as const;

function ActivityMark({ state }: { state: keyof typeof activityStates }) {
  return <span className={`up-activity-symbol up-activity-${state}`}><BuildOutcomeIcon outcome={activityOutcomes[state]} /></span>;
}

/** One outcome mark per day, with its counts available in the label. */
export function Ticks({
  days,
  cellOf,
  onPick,
  label,
}: {
  days: string[];
  cellOf: (day: string) => Cell | undefined;
  onPick?: (day: string) => void;
  label: string;
}) {
  return (
    <div className="up-ticks" role="group" aria-label={label}>
      {days.map((day) => {
        const cell = cellOf(day);
        const state = cellState(cell);
        const text = describe(day, cell);
        return onPick ? (
          <button
            key={day}
            type="button"
            className="up-tick table-status"
            data-outcome={activityOutcomes[state]}
            title={text}
            aria-label={text}
            onClick={() => onPick(day)}
          >
            <ActivityMark state={state} />
          </button>
        ) : (
          <span
            key={day}
            role="img"
            className="up-tick table-status"
            data-outcome={activityOutcomes[state]}
            title={text}
            aria-label={text}
          >
            <ActivityMark state={state} />
          </span>
        );
      })}
    </div>
  );
}

function describe(day: string, cell: Cell | undefined) {
  if (!cell) return `${day}: No observation`;
  const ran = cell.passed + cell.failed + cell.other + cell.running;
  if (!ran)
    return cell.stalled
      ? `${day}: ${cell.stalled} requested, none ran`
      : cell.skipped
        ? `${day}: ${cell.skipped} skipped`
        : `${day}: No observation`;
  return `${day}: ${cell.passed} passed, ${cell.failed} failed of ${ran} runs${cell.running ? `, ${cell.running} running` : ""}${cell.other ? `, ${cell.other} other results` : ""}`;
}

function allResultsPassed(cell: Cell) {
  return cell.passed > 0 &&
    cell.failed + cell.other + cell.stalled + cell.skipped + cell.running === 0;
}

function ActivitySummary({ cell }: { cell: Cell }) {
  if (cellState(cell) === "idle") return null;
  return <dl className="up-run-summary up-tooltip-details">
    <div className="up-tooltip-detail"><dt>Passed</dt><dd>{cell.passed}</dd></div>
    <div className="up-tooltip-detail"><dt>Failed</dt><dd>{cell.failed}</dd></div>
    <div className="up-tooltip-detail"><dt>Total runs</dt><dd>{cell.passed + cell.failed + cell.running + cell.other}</dd></div>
    {cell.running > 0 && <div className="up-tooltip-detail"><dt>Running</dt><dd>{cell.running}</dd></div>}
    {cell.other > 0 && <div className="up-tooltip-detail"><dt>Other results</dt><dd>{cell.other}</dd></div>}
    {cell.skipped > 0 && <div className="up-tooltip-detail"><dt>Skipped</dt><dd>{cell.skipped}</dd></div>}
    {cell.stalled > 0 && <div className="up-tooltip-detail"><dt>Requested, no runs</dt><dd>{cell.stalled}</dd></div>}
  </dl>;
}

function ActivityNavigation({ to }: { to: string }) {
  return <dl><dt>Activity</dt><dd><Link to={to}>View CI activity</Link></dd></dl>;
}

function UpstreamExplanation({ project, jobs, day }: { project: Project; jobs: Job[]; day: string }) {
  const cell = sumCells(jobs, day);
  if (allResultsPassed(cell)) return null;
  const state = cellState(cell);
  const observation = state === "idle" ? "No run collected for this date."
    : state === "skip" ? "Skipped; no test verdict."
    : state === "stall" ? "Requested; no run observed."
    : state === "none" ? `${cell.running} running; ${cell.other} other results.`
    : undefined;
  return <CellExplanation observation={observation} missingObservation={state === "idle"} scope={jobs.map((job) => ({
    repository: project.repository, source_id: `${project.id}-upstream`, workflow: job.workflow,
    job: job.id, platform: job.os, target: job.target, date: day,
  }))} />;
}

function hasRecentObservation(job: Job, days: readonly string[]) {
  return days.some((day) => {
    const cell = job.daily[day];
    return cell && cell.passed + cell.failed + cell.other + cell.running + cell.skipped + cell.stalled > 0;
  });
}

/* ---- home: one card per project ------------------------------------------------ */

function ProjectGrid({
  overview,
  params,
  onNavigate,
}: {
  overview: UpstreamOverview;
  params: URLSearchParams;
  onNavigate: (next: URLSearchParams) => void;
}) {
  const days = observationDays(useUtcToday());
  const projects = overview.projects.filter((project) =>
    !project.coverage.complete || project.coverage.error || project.jobs.some((job) => hasRecentObservation(job, days)),
  );
  return (
    <section aria-label="Upstream projects" className="up-home">
      {!projects.length && <p>No upstream observations in the last 14 days.</p>}
      <div className="up-cards">
        {projects.map((project) => {
          const jobs = project.jobs.filter((job) => hasRecentObservation(job, days));
          return (
            <article
              key={project.id}
              className="up-card"
            >
              <div className="up-card-head">
                <h2>
                <a
                  className="up-project-link"
                  href={`?${query(params, { view: "ci", project: project.id, lens: null, stack: null, target: null, platform: null, day: null, activity: null })}`}
                  onClick={(event) => {
                    if (event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
                    event.preventDefault();
                    onNavigate(query(params, { view: "ci", project: project.id, lens: null, stack: null, target: null, platform: null, day: null, activity: null }));
                  }}
                >
                  {project.label}
                </a>
                </h2>
                <ProjectLabels project={project} />
              </div>
              {project.coverage.error ? <CollectionFailure error={project.coverage.error} />
                : !project.coverage.complete && <p className="up-collection-status" role="status">Collection incomplete — oldest days may be missing</p>}
              {jobs.length > 0 && <ProjectActivity project={project} jobs={jobs} days={days} params={params} />}

            </article>
          );
        })}
      </div>
    </section>
  );
}

type MobileDayProps = {
  day: string; jobs: Job[]; categories: string[]; scale: number;
  selected?: { key: string; day: string } | null;
  onPick: (category: string, day: string) => void;
  renderDay?: (category: string, day: string) => ReactNode;
};

function MobileActivityDay({ day, jobs, categories, scale, selected, onPick, renderDay }: MobileDayProps) {
  const id = useId();
  const toggle = useRef<HTMLButtonElement>(null);
  const cell = sumCells(jobs, day);
  const total = cell.passed + cell.failed + cell.running + cell.other;
  const requested = selected?.key.startsWith("cat:") ? selected.key.slice(4) : undefined;
  const category = requested && categories.includes(requested) ? requested : categories.find((category) => {
    const cell = sumCells(jobs.filter((job) => job.category === category), day);
    return cell.passed + cell.failed + cell.running + cell.other + cell.stalled + cell.skipped > 0;
  }) ?? categories[0];
  const expanded = selected?.day === day && selected.key === `cat:${category}`;
  const close = () => { onPick(category, day); toggle.current?.focus(); };
  return <article className="up-mobile-day" aria-label={`CI activity on ${day} UTC`} data-open={expanded || undefined}
    onKeyDown={(event) => { if (event.key === "Escape" && expanded) { event.preventDefault(); event.stopPropagation(); close(); } }}>
    <button ref={toggle} type="button" className="up-mobile-day-toggle" aria-label={describe(day, cell)}
      aria-expanded={expanded} aria-controls={id} onClick={() => onPick(category, day)}>
      <span className="up-mobile-day-title"><time dateTime={day}>{day} UTC</time><span>{total ? `${total} runs` : activityStates[cellState(cell)].label}</span></span>
      <span className="up-day-chevron" aria-hidden="true" />
      <span className="up-horizontal-chart" aria-hidden="true">
        {cell.passed > 0 && <span className="qualification-segment pass" style={{ width: `${100 * cell.passed / scale}%` }} />}
        {cell.failed > 0 && <span className="qualification-segment fail" style={{ width: `${100 * cell.failed / scale}%` }} />}
        {cell.running + cell.other > 0 && <span className="qualification-segment unknown" style={{ width: `${100 * (cell.running + cell.other) / scale}%` }} />}
        {!total && <ActivityMark state={cellState(cell)} />}
      </span>
    </button>
    <div id={id} hidden={!expanded}>
      {expanded && <>
        <div className="up-mobile-categories" role="group" aria-label={`Activity category on ${day}`}>
          {categories.map((item) => {
            const cell = sumCells(jobs.filter((job) => job.category === item), day);
            const total = cell.passed + cell.failed + cell.running + cell.other;
            return <button type="button" key={item} aria-label={`${item} · ${describe(day, cell)}`} aria-pressed={item === category}
              onClick={() => { if (item !== category) onPick(item, day); }}>
              {item} <span>{total ? `${total} runs` : activityStates[cellState(cell)].label}</span>
            </button>;
          })}
        </div>
        <EvidenceBody className="up-run-tooltip up-mobile-day-evidence">{renderDay?.(category, day)}</EvidenceBody>
      </>}
    </div>
  </article>;
}

function ProjectActivity({ project, jobs, days, params, onPick, selected, renderDay }: {
  project: Project; jobs: Job[]; days: string[]; params: URLSearchParams;
  onPick?: (category: string, day: string) => void;
  selected?: { key: string; day: string } | null;
  renderDay?: (category: string, day: string) => ReactNode;
}) {
  const vertical = useMediaQuery("(max-width: 540px)");
  const last14 = days;
  const months = calendarMonthGroups(last14);
  const totalRuns = (cell: Cell) => cell.passed + cell.failed + cell.running + cell.other;
  const scale = Math.max(1, ...CATEGORIES.flatMap((category) => {
    const group = jobs.filter((job) => job.category === category);
    return days.map((day) => totalRuns(sumCells(group, day)));
  }));
  if (vertical && onPick) {
    const categories = CATEGORIES.filter((category) => jobs.some((job) => job.category === category));
    const dayScale = Math.max(1, ...days.map((day) => totalRuns(sumCells(jobs, day))));
    if (!categories.length) return null;
    return <section className="up-detail-activity" aria-label="Daily CI activity">
      <div className="up-mobile-days">{[...days].reverse().map((day) => <MobileActivityDay key={day} day={day} jobs={jobs} categories={categories}
        scale={dayScale} selected={selected} onPick={onPick} renderDay={renderDay} />)}</div>
      <OutcomeLegend label="Daily CI activity legend" className="calendar-legend" items={[
        { outcome: "pass", label: "Passed", mark: "bar" }, { outcome: "fail", label: "Failed", mark: "bar" },
        { outcome: "pending", label: "Running / other", mark: "bar" }, { outcome: "not_run" }, { outcome: "skip" }, { outcome: "unreported", label: "No observation" },
      ]} />
    </section>;
  }
  if (vertical) {
    const categories = CATEGORIES.filter((category) => jobs.some((job) => job.category === category));
    return <section className="up-detail-activity" aria-label="Daily CI activity">
      <EvidenceRegion>
        <div className="calendar-surface up-vertical-calendar" role="region" aria-label={`${project.label} activity calendar`}>
          <table className="up-activity-vertical" aria-label="Daily CI activity">
            <thead><tr><th scope="col">Date · UTC</th>{categories.map((category) => <th scope="col" key={category}>{category}</th>)}</tr></thead>
            <tbody>{[...days].reverse().map((day) => <tr key={day}>
              <th scope="row"><time dateTime={day}>{day}</time></th>
              {categories.map((category) => {
                const cell = sumCells(jobs.filter((job) => job.category === category), day);
                const state = cellState(cell), text = describe(day, cell);
                const healthy = allResultsPassed(cell);
                const activityHref = `?${query(params, { view: "ci", project: project.id, lens: null, stack: null, target: null, platform: null, day, activity: `cat:${category}` })}`;
                return <td key={category} className={onPick ? "up-vertical-bar-cell" : "table-status"} data-outcome={activityOutcomes[state]}>
                  {onPick ? <Tooltip interactive label={text} triggerClassName="up-vertical-day-trigger" contentClassName="up-run-tooltip"
                    isOpen={selected?.key === `cat:${category}` && selected.day === day}
                    onOpenChange={(next) => { if (next !== (selected?.key === `cat:${category}` && selected.day === day)) onPick(category, day); }}
                    content={renderDay?.(category, day)}>
                    <span className="up-horizontal-chart up-daily-chart" aria-hidden="true">
                      {cell.passed > 0 && <span className="qualification-segment pass" style={{ width: `${100 * cell.passed / scale}%` }} />}
                      {cell.failed > 0 && <span className="qualification-segment fail" style={{ width: `${100 * cell.failed / scale}%` }} />}
                      {cell.other + cell.running > 0 && <span className="qualification-segment unknown" style={{ width: `${100 * (cell.other + cell.running) / scale}%` }} />}
                      {!totalRuns(cell) && <ActivityMark state={state} />}
                    </span>
                  </Tooltip> : <Tooltip interactive hoverCard label={text} triggerClassName="up-tick"
                    to={healthy ? activityHref : undefined}
                    content={<TooltipContent heading={day} status={activityStates[state].label}>
                      <ActivitySummary cell={cell} />
                      <UpstreamExplanation project={project} jobs={jobs.filter((job) => job.category === category)} day={day} />
                      <ActivityNavigation to={activityHref} />
                    </TooltipContent>}><ActivityMark state={state} /></Tooltip>}
                </td>;
              })}
            </tr>)}</tbody>
          </table>
        </div>
      <OutcomeLegend label="Daily CI activity legend" className="calendar-legend" items={onPick ? [
        { outcome: "pass", label: "Passed", mark: "bar" }, { outcome: "fail", label: "Failed", mark: "bar" },
        { outcome: "pending", label: "Running / other", mark: "bar" }, { outcome: "not_run" }, { outcome: "skip" }, { outcome: "unreported", label: "No observation" },
      ] : (Object.keys(activityStates) as (keyof typeof activityStates)[]).map((state) => ({ outcome: activityOutcomes[state], label: activityStates[state].label }))} />
      </EvidenceRegion>
    </section>;
  }
  return (
    <section className="up-detail-activity" aria-label="Daily CI activity">
    <EvidenceRegion>
    <div
      className="up-project-activity calendar-surface"
      role="region"
      aria-label={`${project.label} activity calendar`}
      tabIndex={0}
    >
      <table className={`up-activity-table${onPick ? " up-daily-detail" : ""}`} aria-label="Daily CI activity">
        <colgroup><col /></colgroup>
        {months.map((month) => <colgroup key={month.key} span={month.days} />)}
        <thead>
          <tr className="calendar-months">
            <th scope="col" rowSpan={2}>Category</th>
            {months.map((month, index) => (
              <th key={month.key} scope="colgroup" colSpan={month.days}
                className={index ? "month-boundary" : undefined}
                aria-label={`${month.label} ${month.key.slice(0, 4)}`}>
                {month.days === 1 ? month.label.slice(0, 3) : month.label}
              </th>
            ))}
          </tr>
          <tr>
            {last14.map((day, index) => (
              <th key={day} scope="col" aria-label={`${day} UTC`}
                className={isCalendarMonthBoundary(last14, index) ? "month-boundary" : undefined}>
                <time dateTime={day}>{Number(day.slice(8))}</time>
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {CATEGORIES.map((category) => {
            const group = jobs.filter((job) => job.category === category);
            if (!group.length) return null;
            return (
              <tr key={category}>
                <th scope="row">{category}{onPick && <span className="up-daily-axis" aria-hidden="true"><span>{scale}</span><span>0</span></span>}</th>
                {last14.map((day, index) => {
                  const cell = sumCells(group, day);
                  const state = cellState(cell);
                  const text = describe(day, cell);
                  const healthy = allResultsPassed(cell);
                  const activityHref = `?${query(params, { view: "ci", project: project.id, lens: null, stack: null, target: null, platform: null, day, activity: `cat:${category}` })}`;
                  return (
                    <td key={day} data-outcome={activityOutcomes[state]} className={`${onPick ? "up-daily-cell" : "table-status"}${isCalendarMonthBoundary(last14, index) ? " month-boundary" : ""}`}>
                      {onPick ? (
                        <Tooltip side interactive label={text} triggerClassName="up-daily-trigger"
                          contentClassName="up-run-tooltip"
                          isOpen={selected?.key === `cat:${category}` && selected.day === day}
                          onOpenChange={(next) => {
                            const active = selected?.key === `cat:${category}` && selected.day === day;
                            if (next !== active) onPick(category, day);
                          }}
                          content={renderDay?.(category, day)}>
                          <span className="qualification-trend-stack up-daily-chart" aria-hidden="true">
                            {cell.passed > 0 && <span className="qualification-segment pass up-pass" style={{ height: `${100 * cell.passed / scale}%` }} />}
                            {cell.failed > 0 && <span className="qualification-segment fail up-fail" style={{ height: `${100 * cell.failed / scale}%` }} />}
                            {cell.other + cell.running > 0 && <span className="qualification-segment unknown" style={{ height: `${100 * (cell.other + cell.running) / scale}%` }} />}
                            {!totalRuns(cell) && <span className="up-daily-special"><ActivityMark state={state} /></span>}
                          </span>
                        </Tooltip>
                      ) : (
                        <Tooltip side floating interactive hoverCard label={text} triggerClassName="up-tick"
                          to={healthy ? activityHref : undefined}
                          content={<TooltipContent heading={day} status={activityStates[state].label}>
                            <ActivitySummary cell={cell} />
                            <UpstreamExplanation project={project} jobs={group} day={day} />
                            <ActivityNavigation to={activityHref} />
                          </TooltipContent>}>
                          <ActivityMark state={state} />
                        </Tooltip>
                      )}
                    </td>
                  );
                })}
              </tr>
            );
          })}
        </tbody>
      </table>
    </div>
    <OutcomeLegend label="Daily CI activity legend" className="calendar-legend"
      items={onPick ? [
        { outcome: "pass", label: "Passed", mark: "bar" },
        { outcome: "fail", label: "Failed", mark: "bar" },
        { outcome: "pending", label: "Running / other", mark: "bar" },
        { outcome: "not_run" }, { outcome: "skip" },
        { outcome: "unreported", label: "No observation" },
      ] : (Object.keys(activityStates) as (keyof typeof activityStates)[]).map((state) => ({ outcome: activityOutcomes[state], label: activityStates[state].label }))} />
    </EvidenceRegion>
    </section>
  );
}

function CollectionFailure({ error }: { error: string }) {
  return (
    <div className="notice error" role="alert" onClick={(event) => event.stopPropagation()}>
      <p>Collection failed. The displayed results may be incomplete.</p>
      <details>
        <summary>Technical details</summary>
        <p>{error}</p>
      </details>
    </div>
  );
}

function CollectionNotice({ error }: { error: string }) {
  return (
    <div className="up-finding-notice up-collection-notice" role="status">
      <span aria-hidden="true">△</span>
      <div>
        <p>Some CI data could not be retrieved. Results may be incomplete.</p>
        <details>
          <summary>Technical details</summary>
          <p>{error}</p>
        </details>
      </div>
    </div>
  );
}

function Stat({
  value,
  label,
  bad = false,
  description,
}: {
  description?: string;
  value: ReactNode;
  label: string;
  bad?: boolean;
}) {
  return (
    <div className={`up-stat${bad ? " bad" : ""}`}>
      {description ? <Tooltip hoverOnly label={label} triggerClassName="up-stat-trigger"
        content={<TooltipContent heading={label}><span>{description}</span></TooltipContent>}>
        <strong>{value}</strong><span>{label}</span>
      </Tooltip> : <><strong>{value}</strong><span>{label}</span></>}
    </div>
  );
}

/* ---- project page ---------------------------------------------------------------- */

function ProjectPage({
  overview,
  project,
  session,
  fetcher,
  params,
  onNavigate,
}: {
  overview: UpstreamOverview;
  project: Project;
  session: Session;
  fetcher: Fetcher;
  params: URLSearchParams;
  onNavigate: (next: URLSearchParams) => void;
}) {
  const vertical = useMediaQuery("(max-width: 540px)");
  const stacks = [...new Set(project.jobs.map((job) => job.stack))].sort();
  const targets = [...new Set(project.jobs.map((job) => job.target))].sort();
  // Legacy lens links still select their original stack or target.
  const lens = params.get("lens");
  const selection = (key: string, options: string[]) => {
    const requested = params.get(key)?.split(",") ?? (lens && options.includes(lens) ? [lens] : options);
    const valid = options.filter((value) => requested.includes(value));
    return valid.length ? valid : options;
  };
  const selectedStacks = selection("stack", stacks);
  const selectedTargets = selection("target", targets);
  const scopedJobs = project.jobs.filter((job) => selectedStacks.includes(job.stack) && selectedTargets.includes(job.target));
  const platforms = [...new Set(project.jobs.map((job) => job.os))];
  const requestedPlatform = params.get("platform");
  const platform = requestedPlatform && platforms.includes(requestedPlatform as "linux" | "windows") ? requestedPlatform : null;
  const jobs = scopedJobs.filter((job) => platform === null || job.os === platform);
  const days14 = observationDays(useUtcToday());
  const calendarJobs = jobs.filter((job) => hasRecentObservation(job, days14));
  const allDays = windowDays(overview);
  const [runs, setRuns] = useState<{
    rows: Run[] | null;
    error: string | null;
  }>({ rows: null, error: null });
  const selectedDay = params.get("day");
  const open = selectedDay && allDays.includes(selectedDay)
    ? { key: params.get("activity") ?? "all", day: selectedDay, jobs: [] as string[] }
    : null;
  const setOpen = (next: { key: string; day: string; jobs: string[] } | null) =>
    onNavigate(query(params, { day: next?.day ?? null, activity: next?.key ?? null }));
  const r = rate(jobs);
  const red = mergedRed(jobs);
  const findings = project.coverage.complete ? project.findings : project.findings.filter((f) => !["not_running", "never_ran"].includes(f.kind));

  useEffect(() => {
    const controller = new AbortController();
    setRuns({ rows: null, error: null });
    loadRuns(session, project, fetcher, controller.signal)
      .then(
        (rows) => !controller.signal.aborted && setRuns({ rows, error: null }),
      )
      .catch((reason: unknown) => {
        if (!controller.signal.aborted)
          setRuns({
            rows: null,
            error:
              reason instanceof Error ? reason.message : "Unable to load runs",
          });
      });
    return () => controller.abort();
  }, [session, project, fetcher]);

  const steps = useMemo(() => {
    const totals: Record<string, { n: number; jobs: Map<string, string> }> = {};
    for (const job of jobs)
      for (const [step, n] of Object.entries(job.failed_steps)) {
        totals[step] ??= { n: 0, jobs: new Map() };
        totals[step].n += n;
        totals[step].jobs.set(job.id, job.label);
      }
    return Object.entries(totals)
      .sort((a, b) => b[1].n - a[1].n)
      .slice(0, 6);
  }, [jobs]);

  const toggle = (key: "stack" | "target", value: string) => {
    const current = key === "stack" ? selectedStacks : selectedTargets;
    const options = key === "stack" ? stacks : targets;
    const next = current.includes(value) ? current.filter((item) => item !== value) : [...current, value];
    if (!next.length) return;
    onNavigate(query(params, {
      lens: null,
      stack: selectedStacks.length === stacks.length ? null : selectedStacks.join(","),
      target: selectedTargets.length === targets.length ? null : selectedTargets.join(","),
      [key]: next.length === options.length ? null : next.join(","),
    }));
  };
  const pick = (key: string, day: string, ids: string[]) =>
    setOpen(
      open && open.key === key && open.day === day
        ? null
        : { key, day, jobs: ids },
    );

  return (
    <section
      aria-label={`${project.label} upstream health`}
      className="up-page"
    >
      <div className="up-project-summary">
      <header className="up-project-header">
        <div className="up-page-head">
          <h2>{project.label}</h2>
          <ProjectLabels project={project} hoverOnly />
        </div>
        {!project.coverage.complete && !project.coverage.error && (
          <p className="up-collection-status" role="status"><span aria-hidden="true">△</span> <span>Collection incomplete — oldest days may be missing</span></p>
        )}
      </header>
      <div className="up-kpis up-kpis-page" role="group" aria-label="CI metrics">
        <Stat
          value={<>{r.pct === null ? "–" : `${r.pct}%`} <small>of {r.decided}</small></>}
          label="Collected results passed"
          description={project.metric_descriptions?.pass_rate}
        />
        <ActivityAssessment project={project} jobs={jobs} />
        {project.jobs.some((j) => j.gate) && (
          <Stat value={<>{red} <small>{red === 1 ? "PR" : "PRs"}</small></>} label="Merged with failed checks" description={project.metric_descriptions?.merged_red} bad={red > 0} />
        )}
      </div>
      </div>
      <MobileFilters label="CI filters" count={[platform, params.get("stack"), params.get("target")].filter(Boolean).length}>
      <div className="build-browser-toolbar build-filters" role="group" aria-label="Filter">
        <fieldset className="build-filter-options" aria-label="Project">
          <legend><Tooltip mobileDisclosure={false} label="About Project" content={<TooltipContent heading="Project"><span>Select the project whose configured CI jobs and collected evidence are shown. Source: {project.repository}; default branch: {project.default_branch}.</span></TooltipContent>}>Project</Tooltip></legend>
          {overview.projects.map((item) => (
            <button key={item.id} type="button" aria-pressed={project.id === item.id}
              onClick={() => onNavigate(query(params, { view: "ci", project: item.id, lens: null, stack: null, target: null, platform: null, day: null, activity: null }))}>
              {item.label}
            </button>
          ))}
        </fieldset>
        <fieldset className="build-filter-options">
          <legend>Platform</legend>
          {(["linux", "windows"] as const).map((os) => {
            const available = platforms.includes(os);
            return <button key={os} type="button" aria-pressed={available && (platform === null || platform === os)}
              disabled={!available || platform === os || platforms.length === 1}
              onClick={() => onNavigate(query(params, { platform: platform === null ? (os === "linux" ? "windows" : "linux") : null }))}>
              <PlatformIcon platform={os} />{os === "linux" ? "Linux" : "Windows"}
            </button>;
          })}
        </fieldset>
        {([{ key: "stack", label: "Stack", options: stacks, selected: selectedStacks },
          { key: "target", label: "Target", options: targets, selected: selectedTargets }] as const).map((group) => (
          <fieldset key={group.key} className="build-filter-options" aria-label={group.label}>
            <legend><Tooltip mobileDisclosure={false} label={`About ${group.label}`} content={<TooltipContent heading={group.label}>
              <span>{group.key === "stack" ? "Filter jobs by their configured software stack" : "Filter jobs by their configured hardware target"}: {group.options.join(", ")}. Selected values are included together; keep at least one. These are job configurations, not verified hardware availability.</span>
            </TooltipContent>}>{group.label}</Tooltip></legend>
            {group.options.map((value) => <button key={value} type="button"
              aria-pressed={group.selected.includes(value)}
              disabled={group.selected.length === 1 && group.selected.includes(value)}
              onClick={() => toggle(group.key, value)}>{value}</button>)}
          </fieldset>
        ))}
      </div>
      </MobileFilters>
      {open?.key === "all" && <div className="up-selected-day">Selected day: <strong><time dateTime={open.day}>{open.day}</time> UTC</strong></div>}
      {open?.key === "all" && <DayPanel project={project} jobs={jobs} day={open.day} runs={runs}
        onClose={() => setOpen(null)} />}
      <div className="up-cols">
        <div className="up-activity-analysis">
          <section className="up-panel" aria-label="Daily activity">
            <h2>Daily activity <span className="muted">Branch {project.default_branch} · last 14 days · UTC</span></h2>
            {jobs.length === 0 ? <p className="muted">No configured jobs match these filters.</p> : !calendarJobs.length && <p className="muted">No collected runs on the default branch in the last 14 days.</p>}
            <ProjectActivity project={project} jobs={calendarJobs} days={days14} params={params}
              selected={open} onPick={(category, day) => pick(`cat:${category}`, day, [])}
              renderDay={(category, day) => <DayPanel project={project}
                jobs={jobs.filter((job) => job.category === category)} day={day}
                runs={runs}
                onClose={() => setOpen(null)} />} />
            {open?.key.startsWith("cat:") &&
              (!days14.includes(open.day) || !calendarJobs.some((job) => `cat:${job.category}` === open.key)) && (
              <DayPanel project={project} jobs={jobs.filter((job) => `cat:${job.category}` === open.key)}
                day={open.day} runs={runs}
                onClose={() => setOpen(null)} />
            )}
          </section>
          <section
            className="up-panel up-failures"
            aria-label="Failing steps on main"
          >
            <h2>Failing steps on main</h2>
            <div className="up-failures-surface calendar-surface">
            <p className="muted up-failures-caption">Most frequent failed steps · {overview.window.days} days · main</p>
            <EvidenceRegion>
            {steps.length ? (
              <table className="up-failures-table" aria-label="Failing steps on main">
                <thead><tr><th scope="col">Failed step</th><th scope="col">Failures</th><th scope="col" title="Number of affected CI jobs">Jobs</th></tr></thead>
                <tbody>{steps.map(([step, info]) => (
                  <tr key={step}>
                    <th scope="row">
                      <Tooltip label={step} triggerClassName="up-step-label"
                        content={<TooltipContent heading={step} status="Failed step">
                          <dl className="up-tooltip-details">
                            <dt>Observed failures</dt><dd>{info.n}</dd>
                            <dt>Affected jobs</dt><dd>{info.jobs.size}</dd>
                          </dl>
                          <div className="up-tooltip-section"><strong>Jobs</strong><ul>{[...info.jobs.values()].map((name, index) => <li key={index}>{name}</li>)}</ul></div>
                        </TooltipContent>}>
                        <span>{step}</span>
                      </Tooltip>
                    </th>
                    <td className="up-failure-count">{info.n}</td>
                    <td>{info.jobs.size}</td>
                  </tr>
                ))}</tbody>
              </table>
            ) : <p className="muted">No collected failing-step details.</p>}
            </EvidenceRegion>
            </div>
          </section>
        </div>
        <div className="up-project-coverage">
          <Platforms project={project} />
          <MergeGate jobs={jobs} complete={project.coverage.complete} />

        </div>
      </div>
      <section className="up-panel up-jobs" aria-label="CI jobs">
        <h2>CI jobs <span className="muted">{calendarJobs.length} jobs · {days14.length} days · UTC</span></h2>
        {vertical ? <div className="up-mobile-jobs">{calendarJobs.map((job) => {
          const key = `job:${job.id}`;
          const passed = days14.reduce((total, day) => total + (job.daily[day]?.passed ?? 0), 0);
          const failed = days14.reduce((total, day) => total + (job.daily[day]?.failed ?? 0), 0);
          return <details className="up-mobile-job" key={job.id} open={open?.key === key}>
            <summary>{job.label} <span className="muted">· {job.os === "windows" ? "Windows" : "Linux"}</span></summary>
            <EvidenceBody><TooltipContent heading="Job configuration"><dl>
              <LatestJobDetails job={job} />
              <dt>Stack / target</dt><dd>{job.stack} · {job.target}</dd><dt>Workflow</dt><dd>{job.workflow}</dd>
              <dt>Configured runner</dt><dd>{job.where}</dd><dt>Cadence</dt><dd>{job.cadence}</dd>
              <dt>Pass rate ({days14.length} days)</dt><dd>{passed + failed ? `${Math.round(100 * passed / (passed + failed))}%` : "Unavailable"} · {passed} passed of {passed + failed} decided</dd>
            </dl></TooltipContent></EvidenceBody>
            <EvidenceRegion><table className="up-activity-vertical" aria-label={`${job.label} daily outcomes`}>
              <thead><tr><th scope="col">Date · UTC</th><th scope="col">Outcome</th></tr></thead>
              <tbody>{[...days14].reverse().map((day) => {
                const cell = job.daily[day];
                const state = cell?.failed ? "bad" : cell && (cell.running + cell.other > 0) ? "none" : cellState(cell);
                const label = `${job.label} · ${describe(day, cell)}`;
                return <tr key={day}><th scope="row"><time dateTime={day}>{day}</time></th><td className="table-status" data-outcome={activityOutcomes[state]}>
                  <Tooltip label={label} contentClassName="up-run-tooltip" triggerClassName="up-tick" isOpen={open?.key === key && open.day === day}
                    onOpenChange={(next) => { if (next !== (open?.key === key && open.day === day)) pick(key, day, [job.id]); }}
                    content={<DayPanel project={project} jobs={[job]} day={day} runs={runs} onClose={() => setOpen(null)} />}><ActivityMark state={state} /></Tooltip>
                </td></tr>;
              })}</tbody>
            </table></EvidenceRegion>
          </details>;
        })}</div> : <EvidenceRegion>
        <div className="up-table-scroll calendar-surface" role="region" aria-label="CI jobs table" tabIndex={0}>
          <table className="up-activity-table up-jobs-table" aria-label="CI jobs">
            <thead>
              <tr className="calendar-months">
                {["Job", "Platform"].map((label) => <th key={label} scope="col" rowSpan={2} aria-label={label}>{label === "Platform" ? "OS" : label}</th>)}
                {calendarMonthGroups(days14).map((month, index) => <th key={month.key} scope="colgroup" colSpan={month.days}
                  className={index ? "month-boundary" : undefined} aria-label={`${month.label} ${month.key.slice(0, 4)}`}>{month.days === 1 ? month.label.slice(0, 3) : month.label}</th>)}
              </tr>
              <tr>{days14.map((day, index) => <th key={day} scope="col" aria-label={`${day} UTC`}
                className={isCalendarMonthBoundary(days14, index) ? "month-boundary" : undefined}><time dateTime={day}>{Number(day.slice(8))}</time></th>)}</tr>
            </thead>
            <tbody>{calendarJobs.map((job) => {
              const key = `job:${job.id}`;
              const passed = days14.reduce((total, day) => total + (job.daily[day]?.passed ?? 0), 0);
              const failed = days14.reduce((total, day) => total + (job.daily[day]?.failed ?? 0), 0);
              const decided = passed + failed;
              return <tr key={job.id}>
                <th scope="row">
                  <Tooltip interactive label={job.label} triggerClassName="up-job-label"
                    content={<TooltipContent heading={job.label} status={job.os === "windows" ? "Windows" : "Linux"}>
                      <dl className="up-tooltip-details">
                        <LatestJobDetails job={job} />
                        <dt>Category</dt><dd>{job.category}</dd>
                        <dt>Workflow</dt><dd>{job.workflow}</dd>
                        <dt>Cadence</dt><dd>{job.cadence}</dd>
                        <dt>Stack</dt><dd>{job.stack}</dd>
                        <dt>Target</dt><dd>{job.target}</dd>
                        <dt>Configured runner</dt><dd>{job.where}</dd>
                        <dt>Pass rate ({days14.length} days)</dt><dd>{decided ? `${Math.round(100 * passed / decided)}%` : "Unavailable"}</dd>
                        <dt>Decided results</dt><dd>{passed} passed of {decided}</dd>
                        {project.coverage.complete && notRunning(job) && <><dt>Activity</dt><dd>{job.last_ran ? `Unrun requests after last observed start on ${job.last_ran}` : "No observed starts in collection window"}</dd></>}
                      </dl>
                    </TooltipContent>}><span>{job.label}</span></Tooltip>
                </th>
                <td className="up-job-platform" aria-label={job.os === "windows" ? "Windows" : "Linux"} title={job.os === "windows" ? "Windows" : "Linux"}><PlatformIcon platform={job.os} /></td>
                {days14.map((day, index) => {
                  const cell = job.daily[day];
                  const state = cell?.failed ? "bad" : cell && (cell.running + cell.other > 0) ? "none" : cellState(cell);
                  const label = `${job.label} · ${describe(day, cell)}`;
                  const active = open?.key === key && open.day === day;
                  return <td key={day} className={`table-status${isCalendarMonthBoundary(days14, index) ? " month-boundary" : ""}`} data-outcome={activityOutcomes[state]}>
                    <Tooltip interactive label={label} triggerClassName="up-tick" contentClassName="up-run-tooltip"
                      isOpen={active} onOpenChange={(next) => { if (next !== active) pick(key, day, [job.id]); }}
                      content={<DayPanel project={project} jobs={[job]} day={day} runs={runs}
                        onClose={() => setOpen(null)} />}>
                      <ActivityMark state={state} />
                    </Tooltip>
                  </td>;
                })}
              </tr>;
            })}</tbody>
          </table>
        </div>
        </EvidenceRegion>}
        <OutcomeLegend label="CI job outcomes" className="calendar-legend" items={[
          { outcome: "pass" }, { outcome: "fail" }, { outcome: "skip" },
          { outcome: "not_run" }, { outcome: "unreported", label: "No observation" }, { outcome: "pending" },
        ]} />
        {open?.key.startsWith("job:") && (!days14.includes(open.day) || !calendarJobs.some((job) => `job:${job.id}` === open.key)) && jobs.some((job) => `job:${job.id}` === open.key) &&
          <DayPanel project={project} jobs={jobs.filter((job) => `job:${job.id}` === open.key)} day={open.day}
            runs={runs} onClose={() => setOpen(null)} />}
      </section>
      <div className="up-project-context">
        <section className="up-panel" aria-label="Repositories">
          <h2>Repositories</h2>
          <ProjectSources project={project} />
        </section>
        <section className="up-panel up-findings" aria-label="Project findings">
          <h2>Project findings</h2>
          {project.coverage.error && <CollectionNotice error={project.coverage.error} />}
          {findings.length ? findings.map((finding) => (
            <p key={finding.head} className="up-finding-notice"><span aria-hidden="true">△</span><span><strong>{finding.head}</strong> {finding.body}</span></p>
          )) : !project.coverage.error && <p className="muted">No project-wide findings recorded.</p>}
        </section>
      </div>
    </section>
  );
}

const runResults = {
  passed: { outcome: "pass", label: "Passed" },
  failed: { outcome: "fail", label: "Failed" },
  skipped: { outcome: "skip", label: "Skipped" },
  stalled: { outcome: "not_run", label: "Requested, no runs" },
  running: { outcome: "running", label: "Running" },
  other: { outcome: "pending", label: "Other result" },
} as const;

function RunResult({ state, conclusion }: { state: Run["state"]; conclusion?: string | null }) {
  const labels: Record<string, string> = { cancelled: "Cancelled", timed_out: "Timed out", neutral: "Neutral", action_required: "Action required", stale: "Stale" };
  const result = runResults[state];
  return <><BuildOutcomeIcon outcome={conclusion === "cancelled" ? "cancelled" : result.outcome} />{state === "other" ? labels[conclusion ?? ""] ?? result.label : result.label}</>;
}

function LatestJobDetails({ job }: { job: Job }) {
  const latest = job.latest;
  return <>
    <dt>Latest recorded result</dt><dd className="up-latest-result">{latest ? <RunResult state={latest.state} conclusion={latest.conclusion} /> : <><BuildOutcomeIcon outcome="unreported" />Unavailable</>}</dd>
    {latest && <>
      <dt>Completed</dt><dd><time dateTime={latest.at}>{new Date(latest.at).toISOString().slice(0, 16).replace("T", " ")} UTC</time></dd>
      <dt>Evidence</dt><dd><a href={latest.url} target="_blank" rel="noreferrer">View latest job log</a></dd>
      {latest.runner && <><dt>Observed runner</dt><dd>{latest.runner}</dd></>}
    </>}
    {job.runner_evidence_text && <><dt>Runner evidence</dt><dd>{job.runner_evidence_text}</dd></>}
  </>;
}

function DayPanel({
  project,
  jobs,
  day,
  runs,
  onClose,
}: {
  project: Project;
  jobs: Job[];
  day: string;
  runs: { rows: Run[] | null; error: string | null };
  onClose: () => void;
}) {
  const ids = new Set(jobs.map((j) => j.id));
  const label = Object.fromEntries(jobs.map((j) => [j.id, j.label]));
  const cell = sumCells(jobs, day);
  const rows = (runs.rows ?? [])
    .filter((r) => r.day === day && ids.has(r.job))
    .sort(
      (a, b) =>
        Number(b.state === "failed") - Number(a.state === "failed") ||
        a.created_at.localeCompare(b.created_at),
    );
  return (
    <div className="up-daypanel" role="region" aria-label={`Runs on ${day}`}>
      <TooltipContent heading={<><span className="up-tooltip-context">{jobs.length === 1 ? jobs[0].label : `${project.label} · ${jobs[0]?.category ?? "CI activity"}`}</span><time dateTime={day}>{day} UTC</time></>}
        status={`${cell.passed + cell.failed + cell.running + cell.other} runs`}>
        <button type="button" className="up-inline-close" onClick={onClose} aria-label="Close">×</button>
        <dl className="up-run-summary up-tooltip-details">
          <div className="up-tooltip-detail"><dt>Passed</dt><dd>{cell.passed}</dd></div>
          <div className="up-tooltip-detail"><dt>Failed</dt><dd>{cell.failed}</dd></div>
          {cell.stalled > 0 && <div className="up-tooltip-detail"><dt>Requested, no runs</dt><dd>{cell.stalled}</dd></div>}
          {cell.skipped > 0 && <div className="up-tooltip-detail"><dt>Skipped</dt><dd>{cell.skipped}</dd></div>}
          {cell.running > 0 && <div className="up-tooltip-detail"><dt>Running</dt><dd>{cell.running}</dd></div>}
          {cell.other > 0 && <div className="up-tooltip-detail"><dt>Other results</dt><dd>{cell.other}</dd></div>}
        </dl>
        <UpstreamExplanation project={project} jobs={jobs} day={day} />
      {runs.error ? (
        <p className="bad">{runs.error}</p>
      ) : !runs.rows ? (
        <p className="muted">Loading runs…</p>
      ) : rows.length ? (
        <div className="up-tooltip-section"><strong>Run evidence</strong><ul className="up-runs">
          {rows.map((run) => (
            <li
              key={`${run.job}:${run.job_id}`}
              className={`up-run up-run-${run.state}`}
            >
              <strong className="up-run-title">{label[run.job]} · <time dateTime={run.created_at}>{run.created_at.slice(11, 16)} UTC</time></strong>
              <dl>
                <dt>Result</dt><dd className="up-run-result"><RunResult state={run.state} conclusion={run.conclusion} /></dd>
                {run.completed_at && <><dt>Completed</dt><dd><time dateTime={run.completed_at}>{new Date(run.completed_at).toISOString().slice(0, 16).replace("T", " ")} UTC</time></dd></>}
                {run.runner && <><dt>Observed runner</dt><dd>{run.runner}</dd></>}
                <dt>Job log</dt><dd><a href={run.url} target="_blank" rel="noreferrer"
                  aria-label={`Job log at ${run.created_at.slice(11, 16)} UTC · ${run.state}`}>View log</a></dd>
                {run.failed_step && <><dt>Failed step</dt><dd>{run.failed_step}</dd></>}
                {run.sha && <><dt>Commit</dt><dd><a href={`${GH}${project.repository}/commit/${run.sha}`} target="_blank" rel="noreferrer"
                  aria-label={`Commit ${run.sha.slice(0, 8)}`}>{run.sha.slice(0, 8)}</a></dd></>}
                {run.ref && run.ref !== project.default_branch && <><dt>Branch</dt><dd>{run.ref}</dd></>}
                {run.pr && <>
                  <dt>Pull request</dt><dd><a href={run.pr.url} target="_blank" rel="noreferrer">#{run.pr.number}</a></dd>
                  <dt>PR CI result</dt><dd>{VERDICT_TEXT[run.pr.verdict]}</dd>
                </>}
              </dl>
            </li>
          ))}
        </ul></div>
      ) : cell.passed + cell.failed > 0 ? <p className="muted">No run details collected.</p> : null}
      </TooltipContent>
    </div>
  );
}

function Platforms({ project }: { project: Project }) {
  const cell = (ok: boolean, text: string | null, gap = false) => (
    <td className={ok ? "good" : "muted"} aria-label={`${ok ? "Observed" : gap ? "Not observed" : "Unreported"}${text ? ` · ${text}` : ""}`}>
      <BuildOutcomeIcon outcome={ok ? "pass" : "unreported"} /> {text ?? ""}
    </td>
  );
  return (
    <section className="up-panel" aria-label="Platforms">
      <h2>
        Platforms <span className="muted">project-wide configured targets</span>
      </h2>
      <div className="up-table-scroll" role="region" aria-label="Platform coverage table" tabIndex={0}>
        <table className="up-table">
          <thead>
            <tr>
              <th />
              <th>Built in CI</th>
              <th>Configured test target observed</th>
              <th>Configured distribution</th>
            </tr>
          </thead>
          <tbody>
            {(["linux", "windows"] as const).map((os) => {
              const p = project.platforms[os];
              return (
                <tr key={os}>
                  <th scope="row">{os === "linux" ? "Linux" : "Windows"}</th>
                  {cell(
                    p.built,
                    p.built_rate !== null ? `${p.built_rate}%` : null,
                  )}
                  {cell(
                    p.tested,
                    p.tested_rate !== null ? `${p.tested_rate}%` : null,
                    !p.tested && !!p.shipped && project.coverage.complete && project.jobs.length > 0,
                  )}
                  <td
                    className="muted"
                    title={p.shipped ?? undefined}
                  >
                    {p.shipped ?? "–"}
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
      <OutcomeLegend label="Platform coverage legend" className="calendar-legend" items={[
        { outcome: "pass", label: "Observed" }, { outcome: "unreported", label: "Not observed / unreported" },
      ]} />
    </section>
  );
}

function MergeGate({ jobs, complete }: { jobs: Job[]; complete: boolean }) {
  const gated = jobs.filter((j) => j.gate);
  const [list, setList] = useState<{
    job: string;
    kind: "red" | "escaped";
  } | null>(null);
  if (!gated.length) return null;
  const shown = list && gated.find((j) => j.id === list.job);
  return (
    <section className="up-panel" aria-label="Merge gate">
      <h2>
        Merge gate{" "}
        <span className="muted">{complete ? "the job on the commit that merged" : "collected evidence on the commit that merged; incomplete"}</span>
      </h2>
      <div className="up-table-scroll" role="region" aria-label="Merge gate results table" tabIndex={0}>
        <table className="up-table">
          <thead>
            <tr>
              <th>Job</th>
              <th title="pull requests merged">Merged</th>
              <th title="green on the merged commit">Passed</th>
              <th title="red on the merged commit, merged anyway">Red</th>
              <th title="never ran on the pull request">No run</th>
              <th title="historical pull request result is unknown">Unknown</th>
              <th title="no run or unknown result on the pull request, then failed on main">
                Broke main
              </th>
            </tr>
          </thead>
          <tbody>
            {gated.map((job) => {
              const g = job.gate!;
              return (
                <tr key={job.id}>
                  <th scope="row">{job.label}</th>
                  <td>{g.merged}</td>
                  <td>{g.passed}</td>
                  <td>
                    {g.failed ? (
                      <button
                        type="button"
                        className="up-link bad"
                        onClick={() => setList({ job: job.id, kind: "red" })}
                      >
                        {g.failed}
                      </button>
                    ) : (
                      0
                    )}
                  </td>
                  <td>{g.not_triggered}</td>
                  <td>{g.no_result}</td>
                  <td>
                    {g.escaped.length ? (
                      <button
                        type="button"
                        className="up-link"
                        onClick={() => setList({ job: job.id, kind: "escaped" })}
                      >
                        {g.escaped.length}
                      </button>
                    ) : (
                      0
                    )}
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
      {shown && list && (
        <div
          className="up-daypanel"
          role="region"
          aria-label={`${shown.label} pull requests`}
        >
          <div className="up-daypanel-head">
            <strong>{shown.label}</strong>
            <span className="muted">
              {list.kind === "red"
                ? "merged while failing"
                : "no run or unknown result on the PR, then failed on main"}
            </span>
            <button
              type="button"
              onClick={() => setList(null)}
              aria-label="Close"
            >
              ×
            </button>
          </div>
          <ul className="up-runs">
            {shown.gate![list.kind].map((g) => (
              <li key={g.number} className="up-run up-run-failed">
                <span className="up-dot" aria-hidden="true" />
                <a href={g.url} target="_blank" rel="noreferrer">
                  #{g.number}
                </a>
                <span className="muted">{g.author}</span>
                {list.kind === "escaped" && (
                  <span className="muted">{g.verdict === "not_triggered" ? "never ran on the pull request" : "historical result unknown"}</span>
                )}
                {list.kind === "red" && g.check_url && (
                  <a
                    className="up-chip up-chip-failed"
                    href={g.check_url}
                    target="_blank"
                    rel="noreferrer"
                  >
                    failing check
                  </a>
                )}
                {g.main_url && (
                  <a
                    className={`up-chip${g.main === "failed" ? " up-chip-failed" : ""}`}
                    href={g.main_url}
                    target="_blank"
                    rel="noreferrer"
                  >
                    main {g.main}
                  </a>
                )}
              </li>
            ))}
          </ul>
        </div>
      )}
    </section>
  );
}
