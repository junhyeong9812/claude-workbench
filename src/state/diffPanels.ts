import type { AddPanelOptions, DockviewApi } from "dockview-react";
import { diffPanelId, type DiffSpec } from "./store";
import { REVIEW_KIND, type ReviewParams } from "./reviewScope";

/** The part of the dockview api {@link openDiffPanel} uses (a fake in tests). */
type Dock = Pick<DockviewApi, "getPanel" | "addPanel" | "activeGroup">;

/**
 * Open what a diff request asks for in `dock`, or activate it if a tab with the
 * same id is already there (one tab per id — the id is scoped by cwd, since two
 * repos can share a path or a commit hash). A review tab opens as a right split
 * of the active group (spec §0) with only its scope's address as params; a file
 * diff opens where dockview puts a new tab.
 */
export function openDiffPanel(dock: Dock, spec: DiffSpec): void {
  const id = diffPanelId(spec);
  const existing = dock.getPanel(id);
  if (existing) {
    existing.api.setActive();
    return;
  }
  if ("scope" in spec) {
    const group = dock.activeGroup;
    const params: ReviewParams = { kind: REVIEW_KIND, cwd: spec.cwd, scope: spec.scope };
    const opts: AddPanelOptions<ReviewParams> = {
      id,
      component: REVIEW_KIND,
      title: spec.title,
      params,
      ...(group ? { position: { referenceGroup: group, direction: "right" } } : {}),
    };
    dock.addPanel(opts);
    return;
  }
  dock.addPanel({ id, component: "diff", title: spec.title, params: { kind: "diff", ...spec } });
}
