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
