import { useMemo } from "react";
import { useAppStore } from "../state/store";
import { useSurfaceId } from "../state/surfaceContext";
import { timelineReview, type TimelineReviewTarget } from "../state/reviewScope";

/**
 * The timeline's "diff로 보기" handler for a session of `project`: it asks for a
 * review tab in THIS surface's dock (the same surface slot the Git panel's
 * review buttons use — `requestDiff`). No project → no handler, and the
 * timeline then shows no entry point (the tab could not find the session's
 * saved snapshot without it).
 */
export function useTimelineReview(project: string | null): ((t: TimelineReviewTarget) => void) | undefined {
  const surfaceId = useSurfaceId();
  const requestDiff = useAppStore((s) => s.requestDiff);
  return useMemo(
    () => (project ? (t: TimelineReviewTarget) => requestDiff(timelineReview(project, t), surfaceId) : undefined),
    [project, surfaceId, requestDiff],
  );
}
