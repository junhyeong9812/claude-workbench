import type { AddPanelOptions, DockviewApi } from "dockview-react";
import { diffPanelId, type DiffSpec } from "./store";
import { REVIEW_KIND, type ReviewParams } from "./reviewScope";

/** The part of the dockview api {@link openDiffPanel} uses (a fake in tests). */
type Dock = Pick<DockviewApi, "getPanel" | "addPanel" | "activeGroup">;

/**
 * "Asked for again" listeners, keyed by the open panel's api object (a panel id
 * is not unique across the two surfaces of a window). The review tab registers
 * here; {@link openDiffPanel} calls it when a request activates an open tab. Not
 * in params, so nothing variable is saved into the layout.
 */
const rerequested = new WeakMap<object, () => void>();

/** Listen for "this open tab was asked for again" — returns the unsubscribe. */
export function onRerequest(panelApi: object, cb: () => void): () => void {
  rerequested.set(panelApi, cb);
  return () => {
    if (rerequested.get(panelApi) === cb) rerequested.delete(panelApi);
  };
}

/**
 * The id of the tab `spec` lands on in `dock`: an open tab of that change, else
 * the id a new tab gets. A commit review is also the restored commit-diff tab of
 * a layout saved before the review tab (`diff:<cwd>:<hash>` — `DiffPanel` shows
 * that commit's review in place), so that tab counts as open. One function for
 * both the dock and whoever places something beside the tab (🤖 리뷰).
 */
export function diffTabId(dock: Pick<DockviewApi, "getPanel"> | null, spec: DiffSpec): string {
  const id = diffPanelId(spec);
  if (!dock || dock.getPanel(id)) return id;
  if ("scope" in spec && spec.scope.kind === "commit") {
    const legacy = `diff:${spec.cwd}:${spec.scope.hash}`;
    if (dock.getPanel(legacy)) return legacy;
  }
  return id;
}

/**
 * Open what a diff request asks for in `dock`, or activate it if a tab with the
 * same id is already there (one tab per id — the id is scoped by cwd, since two
 * repos can share a path or a commit hash). A review tab opens as a right split
 * of the active group (spec §0) with only its scope's address as params; a file
 * diff opens where dockview puts a new tab.
 */
export function openDiffPanel(dock: Dock, spec: DiffSpec): void {
  const id = diffTabId(dock, spec);
  const existing = dock.getPanel(id);
  if (existing) {
    existing.api.setActive();
    rerequested.get(existing.api)?.();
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
