import { useMemo } from "react";
import { useAppStore } from "../state/store";
import { useSurfaceIdOrNull } from "../state/surfaceContext";
import { timelineReview, type TimelineReviewTarget } from "../state/reviewScope";

/**
 * The timeline's "diff로 보기" handler for a session of `project`: it asks for a
 * review tab in THIS surface's dock (the same surface slot the Git panel's
 * review buttons use — `requestDiff`). No project → no handler, and the
 * timeline then shows no entry point (the tab could not find the session's
 * saved snapshot without it). Outside a surface — a Claude tab in a popout
 * window's dock — no handler either: no dock there takes review requests.
 */
export function useTimelineReview(project: string | null): ((t: TimelineReviewTarget) => void) | undefined {
  const surfaceId = useSurfaceIdOrNull();
  const requestDiff = useAppStore((s) => s.requestDiff);
  return useMemo(
    () =>
      project && surfaceId
        ? (t: TimelineReviewTarget) => requestDiff(timelineReview(project, t), surfaceId)
        : undefined,
    [project, surfaceId, requestDiff],
  );
}
