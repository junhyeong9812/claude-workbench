/**
 * "diff로 보기" on the timeline (T04): an edit row and a turn head with an edit
 * get the button, nothing else does; clicking it asks for the review of that
 * change in the clicking surface's slot (`requestDiff`), without selecting the
 * row. A subagent's edit row (timeline group and the subagent column) says which
 * agent's transcript holds it.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, type ReactNode } from "react";
import { createRoot, type Root } from "react-dom/client";

vi.mock("@tauri-apps/api/core", () => ({ invoke: vi.fn(async () => null) }));

import { TimelineView } from "./TimelineView";
import { SubagentsPane } from "./SubagentsPane";
import type { TimelineItem } from "../types";
import type { SubagentView } from "../hooks/useClaudeTimeline";
import { useTimelineReview } from "../hooks/useTimelineReview";
import { SurfaceProvider, type SurfaceId } from "../state/surfaceContext";
import { useAppStore } from "../state/store";
import type { TimelineReviewTarget } from "../state/reviewScope";

(globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const SID = "0f1e2d3c-4b5a-6978-8796-a5b4c3d2e1f0";
const it_ = (id: string, turn: number, diffs: TimelineItem["diffs"], seq = 1): TimelineItem => ({
  turn,
  session_id: SID,
  tool_call_id: id,
  seq,
  kind: diffs.length ? "edit" : "read",
  title: id,
  locations: [],
  project_label: null,
  diffs,
  content_text: null,
  raw_input: null,
  agent_status: "completed",
  write_status: "none",
  revision: 1,
});
const EDIT = it_("t-edit", 1, [{ path: "/w/a.ts", old_text: "a", new_text: "b" }], 1);
const READ = it_("t-read", 1, [], 2);
const READ2 = it_("t-read2", 2, [], 3);
const READ3 = it_("t-read3", 3, [], 4);
const SUB_EDIT = it_("t-sub", 1, [{ path: "/w/c.ts", old_text: "o", new_text: "n" }]);
const AGENT: SubagentView = {
  id: "agent-1",
  parent: null,
  turn: 2,
  total: 1,
  completed: 1,
  lastStatus: "completed",
  items: [SUB_EDIT],
  loaded: true,
  loading: false,
  failed: false,
};

let host: HTMLDivElement;
let root: Root;
beforeEach(() => {
  host = document.createElement("div");
  document.body.appendChild(host);
  root = createRoot(host);
  useAppStore.setState({ diffRequest: { primary: null, secondary: null } });
});
afterEach(() => {
  act(() => root.unmount());
  host.remove();
});

const render = (node: ReactNode) => act(async () => root.render(node));
const buttons = () => [...host.querySelectorAll<HTMLButtonElement>(".timeline-review-btn")];
const rowOf = (b: Element) => b.closest(".timeline-item, .timeline-turn-head");

function Timeline({
  onReview,
  onSelect = () => {},
}: {
  onReview?: (t: TimelineReviewTarget) => void;
  onSelect?: (it: TimelineItem) => void;
}) {
  return (
    <TimelineView
      items={[EDIT, READ, READ2, READ3]}
      turns={new Map([
        [1, "q1"],
        [2, "q2"],
        [3, "q3"],
      ])}
      answers={new Map()}
      dates={new Map()}
      subagents={[AGENT]}
      selectedId={null}
      onSelect={onSelect}
      onReview={onReview}
    />
  );
}

describe("where the entry point shows", () => {
  it("on edit rows and on a turn head whose turn edited or spawned a subagent — nowhere else", async () => {
    await render(<Timeline onReview={() => {}} />);
    const where = buttons().map((b) => {
      const row = rowOf(b)!;
      return row.getAttribute("data-tcid") ?? `turn ${row.getAttribute("data-turn")}`;
    });
    // Turn 2 has only a read of its own but spawned a subagent (whose edits a
    // turn review includes) — its head gets a button. Turn 3 only read: none.
    expect(where.sort()).toEqual(["t-edit", "t-sub", "turn 1", "turn 2"]);
  });

  it("without a handler there is no entry point at all", async () => {
    await render(<Timeline />);
    expect(buttons()).toHaveLength(0);
  });
});

describe("what a click asks for", () => {
  it("an edit row: that item; a subagent's row: also its agent; a turn head: the session and turn", async () => {
    const got: TimelineReviewTarget[] = [];
    const onSelect = vi.fn();
    await render(<Timeline onReview={(t) => got.push(t)} onSelect={onSelect} />);
    for (const b of buttons()) await act(async () => b.click());
    const asked = got.map((t) =>
      t.kind === "item" ? `item ${t.item.tool_call_id} ${t.agent ?? "-"}` : `turn ${t.session} ${t.turn}`,
    );
    expect(asked.sort()).toEqual(
      [`item t-edit -`, `item t-sub agent-1`, `turn ${SID} 1`, `turn ${SID} 2`].sort(),
    );
    expect(onSelect).not.toHaveBeenCalled(); // the button does not select the row
  });

  it("the subagent column's edit row asks for the same thing", async () => {
    const got: TimelineReviewTarget[] = [];
    await render(
      <SubagentsPane subagents={[{ ...AGENT, lastStatus: "in_progress" }]} selectedId={null} onSelect={() => {}} onReview={(t) => got.push(t)} />,
    );
    expect(buttons()).toHaveLength(1);
    await act(async () => buttons()[0].click());
    expect(got).toEqual([{ kind: "item", item: SUB_EDIT, agent: "agent-1" }]);
  });
});

describe("the request lands in the clicking surface's slot", () => {
  function Wired({ project }: { project: string | null }) {
    return <Timeline onReview={useTimelineReview(project)} />;
  }
  const mountIn = (surface: SurfaceId, project: string | null) =>
    render(
      <SurfaceProvider surfaceId={surface} project={project}>
        <Wired project={project} />
      </SurfaceProvider>,
    );

  it("an item and a turn ask for their review in the secondary surface", async () => {
    await mountIn("secondary", "/w");
    const edit = buttons().find((b) => rowOf(b)?.getAttribute("data-tcid") === "t-edit")!;
    await act(async () => edit.click());
    expect(useAppStore.getState().diffRequest).toEqual({
      primary: null,
      secondary: { title: "diff · a.ts", cwd: "/w", scope: { kind: "item", session: SID, toolCallId: "t-edit" } },
    });
    const turn = buttons().find((b) => rowOf(b)?.getAttribute("data-turn") === "1")!;
    await act(async () => turn.click());
    expect(useAppStore.getState().diffRequest.secondary).toEqual({
      title: "diff · 턴 1",
      cwd: "/w",
      scope: { kind: "turn", session: SID, turn: 1 },
    });
  });

  it("a session with no project has no entry point (its record could not be found)", async () => {
    await mountIn("primary", null);
    expect(buttons()).toHaveLength(0);
  });

  it("outside any surface (a popout window's dock) it renders, with no entry point — no dock to open the tab in", async () => {
    await render(<Wired project="/w" />);
    expect(host.querySelector(".timeline-item")).not.toBeNull(); // the timeline itself is there
    expect(buttons()).toHaveLength(0);
  });
});

// ---- T04 test worker ----

describe("a turn head's entry point — subagents spawned by its own items", () => {
  it("a turn whose only edits come from a subagent its item spawned gets the button", async () => {
    // Turn 3 only has a call that spawned an agent (parent = that call); the
    // agent's edits are not in the turn's own items.
    const spawnCall = it_("t-spawn", 3, [], 5);
    const child: SubagentView = { ...AGENT, id: "agent-2", parent: "t-spawn", turn: 3, items: [], loaded: false };
    await render(
      <TimelineView
        items={[READ, spawnCall]}
        turns={new Map([
          [1, "q1"],
          [3, "q3"],
        ])}
        answers={new Map()}
        dates={new Map()}
        subagents={[child]}
        selectedId={null}
        onSelect={() => {}}
        onReview={() => {}}
      />,
    );
    const heads = buttons()
      .map((b) => rowOf(b))
      .filter((r) => r?.classList.contains("timeline-turn-head"))
      .map((r) => r!.getAttribute("data-turn"));
    expect(heads).toEqual(["3"]);
  });
});

describe("the timeline renders as before where there is no edit", () => {
  it("a row without an edit is the same with or without a review handler", async () => {
    const html = () => [...host.querySelectorAll(`[data-tcid="t-read2"]`)].map((e) => e.outerHTML);
    await render(<Timeline />);
    const before = html();
    expect(before).toHaveLength(1);
    await render(<Timeline onReview={() => {}} />);
    expect(html()).toEqual(before);
  });

  it("an edit row only gains the button — the rest of its markup is unchanged", async () => {
    const strip = (e: Element) => {
      const c = e.cloneNode(true) as Element;
      c.querySelectorAll(".timeline-review-btn").forEach((b) => b.remove());
      return c.outerHTML;
    };
    const row = () => host.querySelector(`[data-tcid="t-edit"]`)!;
    await render(<Timeline />);
    const before = row().outerHTML;
    await render(<Timeline onReview={() => {}} />);
    expect(row().querySelectorAll(".timeline-review-btn")).toHaveLength(1);
    expect(strip(row())).toBe(before);
  });
});
