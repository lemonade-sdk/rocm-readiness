import type { Build } from "../data";
import { uploadedAt } from "../overview/formatDate";

/** The feed says the archive is downloadable, uploaded by this run or an earlier one. */
export function shipped(build: Build): boolean {
  return build.published === true || build.already_published === true;
}

/** One archive's publication, as checked against its GitHub release when the collector could. */
export function publicationLabel(build: Build, unreported = "Publishing unreported"): string {
  if (build.published == null) return unreported;
  if (!shipped(build)) return "Not published";
  if (build.on_release === false) return "Missing from release";
  return build.uploaded_at ? `Published ${uploadedAt(build.uploaded_at)}` : "Published";
}

/** Publication of one platform's archives in a run, dated by the latest upload. */
export function publicationSummary(builds: Build[]): string {
  const known = builds.filter((build) => build.published != null);
  if (!known.length) return "Publishing unreported";
  const live = known.filter((build) => shipped(build) && build.on_release !== false);
  const missing = known.length - live.length - known.filter((build) => !shipped(build)).length;
  const last = live.map((build) => build.uploaded_at).filter((time): time is string => !!time).sort().at(-1);
  const label = live.length === known.length ? `Published${last ? ` ${uploadedAt(last)}` : ""}`
    : !live.length ? "Not published"
    : `${live.length}/${known.length} published${last ? ` · last ${uploadedAt(last)}` : ""}`;
  return `${label}${missing ? ` · ${missing} missing from release` : ""}`;
}
