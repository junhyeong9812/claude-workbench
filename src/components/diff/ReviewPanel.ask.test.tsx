/**
 * "이 변경에 대해 묻기" (T05): the review tab fills a reference to the shown change
 * into a Claude session's input — through the app's fill request (`"fill"`, a
 * bracketed paste — never a submit) — then brings that session's terminal
 * forward. Checked here: which session it goes to (the change's own session for
 * a timeline change; this surface's sessions of the repository for a git change,
 * the user's choice when there are several), what is asked of the store (the
 * request's session, mode and text; the focus), that what it asks for is written
 * as a fill (no submit — `injectWrite`), and
 * that every way it cannot fill is said: no session, a closed session (with
 * "이어서 열기"), a busy slot, a session waiting on a prompt, a failed write.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import type { IDockviewPanelProps } from "dockview-react";
import type { DockviewApi } from "dockview-react";
import { EditorView } from "@codemirror/view";

const invoke = vi.hoisted(() => vi.fn());
vi.mock("@tauri-apps/api/core", () => ({ invoke }));

import { ReviewPanel } from "./ReviewPanel";
import type { ReviewParams, ReviewScope } from "../../state/reviewScope";
import { useAppStore } from "../../state/store";
import { registerDevDock, registerSurface, unregisterDevDock, unregisterSurface } from "../../state/surfaceRegistry";
import { recallArea } from "../../state/panelFocus";
import { useClaudeStatus } from "../../state/claudeStatus";
import { injectWrite } from "../../state/promptRefine";
import { useAskNotes } from "./askSession";
import type { ChangeItem } from "./timelineChanges";

class NoopResizeObserver {
  observe() {}
  unobserve() {}
  disconnect() {}
}
const emptyRects = Object.assign([] as unknown as DOMRectList, { item: () => null });
Range.prototype.getClientRects = () => emptyRects;
Range.prototype.getBoundingClientRect = () => new DOMRect();
(globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const SID = "0f1e2d3c-4b5a-6978-8796-a5b4c3d2e1f0";
const OTHER = "99999999-8888-7777-6666-555555555555";
const H = "a".repeat(40);
const text = (t: string) => ({ kind: "text" as const, text: t });
const REVIEW_PANEL = "review:the-tab";

/** A dock panel as the surface registry sees one. */
const panel = (id: string, params: Record<string, unknown>, title = id) => ({
  id,
  title,
  params,
  api: { setActive: () => {} },
});
const claude = (id: string, uuid: string, project = "/r", title = id) =>
  panel(id, { kind: "claudeterm", sessionUuid: uuid, project }, title);

/** Register a fake dock for `surface` holding `panels` (and this review tab). */
function dock(panels: ReturnType<typeof panel>[], surface: "primary" | "secondary" = "primary") {
  const all = [...panels, panel(REVIEW_PANEL, { kind: "review" })];
  registerSurface(surface, {
    panels: all,
    getPanel: (id: string) => all.find((p) => p.id === id),
  } as unknown as DockviewApi);
}

let host: HTMLDivElement;
let root: Root;

beforeEach(() => {
  (globalThis as unknown as { ResizeObserver: unknown }).ResizeObserver = NoopResizeObserver;
  invoke.mockReset();
  localStorage.clear();
  useAppStore.setState({
    diffLayout: "unified",
    claudeInjectRequest: null,
    claudeInjectAcks: [],
    focusSessionRequest: null,
    sessionResumeRequest: { primary: null, secondary: null },
  });
  useAskNotes.setState({ notes: {} });
  useClaudeStatus.setState({ entries: {} });
  host = document.createElement("div");
  document.body.appendChild(host);
  root = createRoot(host);
});

afterEach(() => {
  act(() => root.unmount());
  host.remove();
  unregisterSurface("primary");
  unregisterSurface("secondary");
});

const flush = () =>
  act(async () => {
    for (let i = 0; i < 8; i++) await Promise.resolve();
  });

function answer(map: Record<string, unknown>) {
  invoke.mockImplementation(async (cmd: string, args: unknown) => {
    if (!(cmd in map)) throw new Error(`unexpected ${cmd}`);
    const v = map[cmd];
    return typeof v === "function" ? (v as (a: unknown) => unknown)(args) : v;
  });
}

async function mount(scope: ReviewScope, cwd = "/r") {
  const props = {
    params: { kind: "review", cwd, scope },
    api: { id: REVIEW_PANEL },
  } as unknown as IDockviewPanelProps<ReviewParams>;
  await act(async () => root.render(<ReviewPanel {...props} />));
  await flush();
}

const button = (label: string) =>
  [...host.querySelectorAll("button")].find((b) => b.textContent?.trim() === label);
const click = async (label: string) => {
  const b = button(label);
  if (!b) throw new Error(`no button ${label}: ${[...host.querySelectorAll("button")].map((x) => x.textContent)}`);
  await act(async () => b.click());
  await flush();
};
const ASK = "이 변경에 대해 묻기";
const notes = () => [...host.querySelectorAll(".diff-review-msg")].map((e) => e.textContent ?? "").join(" | ");
const injected = () => useAppStore.getState().claudeInjectRequest;

const ITEM_ANSWER = {
  items: [
    {
      tool_call_id: "toolu_1",
      turn: 3,
      seq: 1,
      title: "Edit",
      diffs: [{ path: "/w/src/a.ts", old_text: "let a = 1;\n", new_text: "let a = 2;\n" }],
    },
  ] satisfies ChangeItem[],
  unattributed_agents: 0,
  body_budget: 5 * 1024 * 1024,
};
const ITEM: ReviewScope = { kind: "item", session: SID, toolCallId: "toolu_1" };

const worktree = () =>
  answer({
    git_compare_files: {
      left: { kind: "commit", hash: H },
      right: { kind: "worktree" },
      base_ref: null,
      files: [{ path: "src/a.ts", old_path: null, status: "M" }],
    },
    git_compare_file: { left: text("one\ntwo\n"), right: text("one\nTWO\n") },
  });

describe("a timeline change goes to the session that made it — filled, never sent", () => {
  it("asks the store to FILL that session's input with the reference, focuses its terminal, sends nothing", async () => {
    dock([claude("claude-m-1", SID, "/w"), claude("claude-m-2", OTHER, "/w")]);
    answer({ claude_change_items: ITEM_ANSWER });
    await mount(ITEM, "/w");
    await click(ASK);

    const req = injected()!;
    expect(req).toMatchObject({ uuid: SID, mode: "fill" });
    expect(req.text).toContain(`변경 id: ${SID}:toolu_1\n`);
    expect(req.text).toContain("파일: /w/src/a.ts\n");
    expect(req.text).toContain("-let a = 1;\n+let a = 2;\n");
    // What the session panel writes for this request (its inject effect calls
    // `injectWrite`; the bytes per mode are fixed in promptRefine.test "injectWrite"):
    // one paste, nothing after its end, no CR.
    const w = injectWrite(req);
    if (w.kind !== "fill") throw new Error(`not a fill: ${w.kind}`);
    expect(w.bytes.includes("\r")).toBe(false);
    expect(w.bytes.endsWith("\x1b[201~")).toBe(true);
    // The session's tab is brought forward with its terminal focused.
    expect(useAppStore.getState().focusSessionRequest?.uuid).toBe(SID);
    expect(recallArea("claude-m-1")).toBe("term");
    expect(notes()).toContain("세션 입력창에 채우는 중");
  });

  it("a resumed tab is found by its loadSessionId, and the request carries the uuid its panel answers to", async () => {
    dock([panel("claude-m-9", { kind: "claudeterm", loadSessionId: SID, project: "/w" })]);
    answer({ claude_change_items: ITEM_ANSWER });
    await mount(ITEM, "/w");
    await click(ASK);
    expect(injected()).toMatchObject({ uuid: SID, mode: "fill" });
  });

  it("the delivery result is said: filled (and not sent), or why it was not", async () => {
    dock([claude("claude-m-1", SID, "/w", "작업 세션")]);
    answer({ claude_change_items: ITEM_ANSWER });
    await mount(ITEM, "/w");
    await click(ASK);
    const id = injected()!.id;
    await act(async () => {
      useAppStore.getState().requestClaudeInject(null);
      useAppStore.getState().reportClaudeInjectAck({ id, ok: true });
    });
    expect(notes()).toContain("‘작업 세션’ 세션 입력창에 참조를 채웠습니다 — 보내지 않았습니다");
    expect(useAppStore.getState().claudeInjectAcks).toHaveLength(0); // our result, collected

    await click("닫기");
    await click(ASK);
    const id2 = injected()!.id;
    await act(async () => {
      useAppStore.getState().requestClaudeInject(null);
      useAppStore.getState().reportClaudeInjectAck({ id: id2, ok: false, reason: "이 창이 세션의 입력 권한을 갖고 있지 않습니다." });
    });
    expect(host.querySelector("[role=alert]")?.textContent).toContain(
      "채우지 못했습니다 — 이 창이 세션의 입력 권한을 갖고 있지 않습니다.",
    );
  });

  it("someone else's ack is not ours; a result that lands while the tab is unmounted is there when it shows again", async () => {
    dock([claude("claude-m-1", SID, "/w", "작업 세션")]);
    answer({ claude_change_items: ITEM_ANSWER });
    await mount(ITEM, "/w");
    await click(ASK);
    const id = injected()!.id;
    await act(async () => useAppStore.getState().reportClaudeInjectAck({ id: "not-ours", ok: true }));
    expect(notes()).toContain("채우는 중");
    // Activating the session in the same group hides (unmounts) the review tab.
    act(() => root.unmount());
    await act(async () => useAppStore.getState().reportClaudeInjectAck({ id, ok: false, reason: "쓰기 실패" }));
    root = createRoot(host);
    await mount(ITEM, "/w");
    expect(host.querySelector("[role=alert]")?.textContent).toContain("채우지 못했습니다 — 쓰기 실패");
  });

  it("a closed session: says it could not fill, and offers to resume it (the archive's path) — nothing injected", async () => {
    dock([claude("claude-m-2", OTHER, "/w")]);
    answer({ claude_change_items: ITEM_ANSWER });
    await mount(ITEM, "/w");
    await click(ASK);
    expect(injected()).toBeNull();
    expect(host.querySelector("[role=alert]")?.textContent).toContain(
      `이 변경을 만든 세션(${SID.slice(0, 8)})이 이 창에 열려 있지 않아 채우지 못했습니다`,
    );
    await click("이어서 열기");
    expect(useAppStore.getState().sessionResumeRequest.primary).toMatchObject({ uuid: SID, project: "/w" });
    expect(notes()).toContain("열리면 \"묻기\"를 다시 눌러 주세요");
    expect(injected()).toBeNull();
  });

  it("a deferred (big) edit not read yet: fills the address only and says why there is no excerpt", async () => {
    dock([claude("claude-m-1", SID, "/w")]);
    answer({
      claude_change_items: (a: { toolCallId: string | null }) =>
        a.toolCallId
          ? new Promise(() => {}) // the body read never comes back
          : {
              items: [{ tool_call_id: "toolu_big", turn: 3, seq: 1, title: "Write /w/big.txt", diffs: [], deferred: true, paths: ["/w/big.txt"], body_bytes: 9e6 }],
              unattributed_agents: 0,
              body_budget: 5 * 1024 * 1024,
            },
    });
    await mount({ kind: "turn", session: SID, turn: 3 }, "/w");
    await click(ASK);
    const t = injected()!.text;
    expect(t).toContain(`변경 id: ${SID}:toolu_big\n`);
    expect(t).toContain("발췌 없음 — 큰 수정이라 본문을 아직 불러오지 않았습니다");
    expect(t).not.toContain("```");
  });
});

describe("a git change goes to this surface's Claude session of that repository", () => {
  it("one session: filled directly; codex, prompt-refine, other-project and other-surface tabs are not targets", async () => {
    dock([
      claude("claude-m-1", SID, "/r/sub"),
      panel("codex-m-1", { kind: "codexterm", sessionUuid: "c1", project: "/r" }),
      panel("refine", { kind: "claudeterm", sessionUuid: "r1", project: "/r", refineKind: "promptrefine" }),
      claude("claude-m-3", "x1", "/elsewhere"),
    ]);
    dock([claude("claude-s-1", OTHER, "/r")], "secondary");
    worktree();
    await mount({ kind: "worktree" });
    await click(ASK);
    expect(injected()).toMatchObject({ uuid: SID, mode: "fill" });
    expect(injected()!.text).toContain("위치: src/a.ts:2 (이후 = 작업트리 의 줄 · 바뀐 곳 1군데)");
  });

  it("no session: says so — nothing injected", async () => {
    dock([claude("claude-m-3", "x1", "/elsewhere")]);
    worktree();
    await mount({ kind: "worktree" });
    await click(ASK);
    expect(injected()).toBeNull();
    expect(host.querySelector("[role=alert]")?.textContent).toContain("이 표면에 이 저장소의 Claude 세션이 열려 있지 않습니다");
  });

  it("a session of this repository only on the other surface: says it looked at this surface only — nothing injected", async () => {
    dock([claude("claude-m-3", "x1", "/elsewhere")]);
    dock([claude("claude-s-1", OTHER, "/r")], "secondary");
    worktree();
    await mount({ kind: "worktree" });
    await click(ASK);
    expect(injected()).toBeNull();
    const said = host.querySelector("[role=alert]")?.textContent ?? "";
    expect(said).toContain("이 표면에 이 저장소의 Claude 세션이 열려 있지 않습니다");
    expect(said).toContain("다른 표면의 세션은 보지 않습니다");
    expect(said).not.toContain("이 프로젝트에 열린 Claude 세션이 없습니다");
  });

  it("several sessions: does not pick one — the user chooses, then it fills that one", async () => {
    dock([claude("claude-m-1", SID, "/r", "첫째"), claude("claude-m-2", OTHER, "/r", "둘째")]);
    worktree();
    await mount({ kind: "worktree" });
    await click(ASK);
    expect(injected()).toBeNull();
    expect(notes()).toContain("이 표면에 열린 이 저장소의 Claude 세션이 2개입니다");
    await click("둘째");
    expect(injected()).toMatchObject({ uuid: OTHER, mode: "fill" });
    expect(recallArea("claude-m-2")).toBe("term");
  });

  it("a session chosen from the list that has closed since: says so — nothing injected, never a wait that cannot end", async () => {
    dock([claude("claude-m-1", SID, "/r", "첫째"), claude("claude-m-2", OTHER, "/r", "둘째")]);
    worktree();
    await mount({ kind: "worktree" });
    await click(ASK);
    // The list is what was open when it was asked; "둘째" closes before the pick.
    dock([claude("claude-m-1", SID, "/r", "첫째")]);
    await click("둘째");
    expect(injected()).toBeNull();
    expect(host.querySelector("[role=alert]")?.textContent).toContain("고른 세션 ‘둘째’이(가) 이제 이 표면에 열려 있지 않습니다");
    expect(notes()).not.toContain("채우는 중");
    expect(button(ASK)?.disabled).toBe(false);
  });

  it("a branch: the reference names the real base and both ends, not @{base}", async () => {
    dock([claude("claude-m-1", SID)]);
    answer({
      git_compare_files: {
        left: { kind: "commit", hash: "b".repeat(40) },
        right: { kind: "commit", hash: H },
        base_ref: { name: "origin/main", hash: "c".repeat(40) },
        files: [{ path: "src/a.ts", old_path: null, status: "M" }],
      },
      git_branches: { current: "feature/x" },
      git_compare_file: { left: text("1\n"), right: text("2\n") },
    });
    await mount({ kind: "branch" });
    await click(ASK);
    const t = injected()!.text;
    expect(t).toContain(`브랜치 feature/x — origin/main 대비 · merge-base bbbbbbbb..HEAD ${H.slice(0, 8)}`);
    expect(t).toContain(`변경 id: range:/r:${"b".repeat(40)}..${H}\n`);
    expect(t).not.toContain("@{base}");
  });

  it("a selection in the diff: the button says so and the reference is those lines", async () => {
    dock([claude("claude-m-1", SID)]);
    worktree();
    await mount({ kind: "worktree" });
    const view = EditorView.findFromDOM(host.querySelector(".cm-editor") as HTMLElement)!;
    await act(async () => view.dispatch({ selection: { anchor: 4, head: 7 } }));
    await click("선택한 줄에 대해 묻기");
    expect(injected()!.text).toContain("위치: src/a.ts:2 (선택 · 이후 = 작업트리 의 줄)\n```\nTWO\n```");
  });
});

describe("it refuses, and says why, rather than drop or misplace a fill", () => {
  it("another inject still pending: its request is left alone", async () => {
    dock([claude("claude-m-1", SID)]);
    worktree();
    await mount({ kind: "worktree" });
    const theirs = { id: "theirs", uuid: OTHER, text: "x", mode: "fill" as const };
    useAppStore.setState({ claudeInjectRequest: theirs });
    await click(ASK);
    expect(injected()).toBe(theirs);
    expect(host.querySelector("[role=alert]")?.textContent).toContain("다른 입력 채우기가 아직 끝나지 않았습니다");
  });

  it("the session waits on a prompt (a paste would become key presses): not filled", async () => {
    dock([claude("claude-m-1", SID)]);
    useClaudeStatus.setState({
      entries: {
        [SID]: {
          status: "blocked",
          unseen: false,
          activity: "quiet",
          questionBlocked: false,
          screenBlocked: true,
          seen: false,
          seenDuringHold: false,
          hookBacked: false,
          hookBlocked: false,
        },
      },
    });
    worktree();
    await mount({ kind: "worktree" });
    await click(ASK);
    expect(injected()).toBeNull();
    expect(host.querySelector("[role=alert]")?.textContent).toContain("세션이 입력을 기다리는 상태입니다");
  });

  it("a waiting fill replaced in the slot by another producer's request: says it could not fill, and the button is on again", async () => {
    dock([claude("claude-m-1", SID)]);
    worktree();
    await mount({ kind: "worktree" });
    await click(ASK);
    expect(button(ASK)?.disabled).toBe(true);
    // Dev mode ✓확인 writes the slot without checking it (DevView).
    await act(async () => useAppStore.getState().requestClaudeInject({ id: "dev", uuid: OTHER, text: "review" }));
    expect(host.querySelector("[role=alert]")?.textContent).toContain("다른 입력 요청이 자리를 차지해 채우지 못했습니다");
    expect(notes()).not.toContain("채우는 중");
    expect(button(ASK)?.disabled).toBe(false);
  });

  it("cancel takes a still-waiting request back", async () => {
    dock([claude("claude-m-1", SID)]);
    worktree();
    await mount({ kind: "worktree" });
    await click(ASK);
    expect(injected()).not.toBeNull();
    await click("취소");
    expect(injected()).toBeNull();
    expect(notes()).not.toContain("채우는 중");
  });
});

describe("more of where it goes, and one ask at a time (test worker)", () => {
  it("a subagent's item goes to the session the conversation is with (scope.session), not the agent", async () => {
    dock([claude("claude-agent", "a0b1c2", "/w"), claude("claude-m-1", SID, "/w")]);
    answer({
      claude_change_items: {
        ...ITEM_ANSWER,
        items: [{ ...ITEM_ANSWER.items[0], agent: "a0b1c2", agent_label: "구현 워커" }],
      },
    });
    await mount({ ...ITEM, agent: "a0b1c2" } as ReviewScope, "/w");
    await click(ASK);
    expect(injected()).toMatchObject({ uuid: SID, mode: "fill" });
    expect(injected()!.text).toContain("서브에이전트 구현 워커 (a0b1c2) 가 한 수정\n");
    expect(useAppStore.getState().focusSessionRequest?.uuid).toBe(SID);
  });

  it("a session of a sibling folder that only shares the name prefix (/r2 for /r) is not this repository's", async () => {
    dock([claude("claude-m-1", SID, "/r2")]);
    worktree();
    await mount({ kind: "worktree" });
    await click(ASK);
    expect(injected()).toBeNull();
    expect(host.querySelector("[role=alert]")?.textContent).toContain("이 표면에 이 저장소의 Claude 세션이 열려 있지 않습니다");
  });

  it("while a fill is pending the button is off, and clicking again makes no second request", async () => {
    dock([claude("claude-m-1", SID)]);
    worktree();
    await mount({ kind: "worktree" });
    await click(ASK);
    const first = injected();
    expect(button(ASK)?.disabled).toBe(true);
    await click(ASK);
    expect(injected()).toBe(first);
    expect(notes()).not.toContain("다른 입력 채우기가");
  });

  it("the reference that is filled is exactly what the tab built — every request this tab makes is mode fill", async () => {
    dock([claude("claude-m-1", SID)]);
    worktree();
    await mount({ kind: "worktree" });
    const seen: unknown[] = [];
    const off = useAppStore.subscribe((s) => {
      if (s.claudeInjectRequest) seen.push(s.claudeInjectRequest);
    });
    await click(ASK);
    await click("취소");
    await click(ASK);
    off();
    expect(seen.length).toBeGreaterThanOrEqual(2);
    for (const r of seen) expect(r).toMatchObject({ uuid: SID, mode: "fill" });
    // A fill request becomes one paste with no CR — promptRefine.test "injectWrite".
  });
});

describe("the dev layer's sessions are this window's sessions too", () => {
  /** A fake dev dock (DevView's) holding `panels`. */
  function devDock(panels: ReturnType<typeof panel>[]) {
    const api = { panels, getPanel: (id: string) => panels.find((p) => p.id === id) } as unknown as DockviewApi;
    registerDevDock(api);
    return api;
  }
  let dev: DockviewApi | null = null;
  afterEach(() => {
    if (dev) unregisterDevDock(dev);
    dev = null;
  });

  it("a timeline change whose session is the dev session: filled there and focused — not 'not open in this window'", async () => {
    dock([]);
    dev = devDock([panel("dev-claude", { kind: "claudeterm", loadSessionId: SID, project: "/w" }, "개발 세션")]);
    answer({ claude_change_items: ITEM_ANSWER });
    await mount(ITEM, "/w");
    await click(ASK);
    expect(injected()).toMatchObject({ uuid: SID, mode: "fill" });
    expect(useAppStore.getState().focusSessionRequest?.uuid).toBe(SID);
    expect(recallArea("dev-claude")).toBe("term");
    expect(notes()).not.toContain("열려 있지 않아");
  });

  it("a git change and the repository's only session is the dev session: filled there", async () => {
    dock([claude("claude-m-3", "x1", "/elsewhere")]);
    dev = devDock([panel("dev-claude", { kind: "claudeterm", loadSessionId: SID, project: "/r" }, "개발 세션")]);
    worktree();
    await mount({ kind: "worktree" });
    await click(ASK);
    expect(injected()).toMatchObject({ uuid: SID, mode: "fill" });
  });

  it("a secondary-surface tab does not look at the dev layer (it belongs to the primary surface)", async () => {
    // the review tab lives on the secondary surface here
    const all = [panel(REVIEW_PANEL, { kind: "review" })];
    registerSurface("secondary", { panels: all, getPanel: (id: string) => all.find((p) => p.id === id) } as unknown as DockviewApi);
    registerSurface("primary", { panels: [], getPanel: () => undefined } as unknown as DockviewApi);
    dev = devDock([panel("dev-claude", { kind: "claudeterm", loadSessionId: SID, project: "/r" }, "개발 세션")]);
    worktree();
    await mount({ kind: "worktree" });
    await click(ASK);
    expect(injected()).toBeNull();
  });
});
